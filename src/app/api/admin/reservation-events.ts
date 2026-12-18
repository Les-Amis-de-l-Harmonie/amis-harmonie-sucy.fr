import { z } from "zod";
import { env } from "cloudflare:workers";
import { verifySession } from "@/app/api/auth";
import { isAdmin } from "@/db/types";
import { canManageHelloAsso } from "@/lib/helloasso/access";
import { HelloAssoClient, HelloAssoError } from "@/lib/helloasso/client";
import { readHelloAssoConfig } from "@/lib/helloasso/config";
import { deriveReservationsForEvent } from "@/lib/helloasso/derive";
import { isHelloAssoFormType, isHelloAssoSlug } from "@/lib/helloasso/types";
import type { HaForm } from "@/lib/helloasso/types";
import { logger, getRequestLogContext } from "@/lib/logger";
import {
  getReservationEvent,
  isEventSlug,
  listReservationEvents,
  toEventView,
} from "@/lib/reservations/events";
import { isObject, jsonResponse, parseId, readJson } from "@/lib/reservations/http";
import { LEDGER_CATEGORIES } from "@/lib/reservations/model";

/**
 * Configuration des événements de réservation : capacité, lien HelloAsso, tarifs, et lignes
 * du bilan hors billetterie. Route `/api/admin/reservations/events`, ouverte à tous les admins.
 */

const NOW = "strftime('%Y-%m-%dT%H:%M:%SZ', 'now')";

const text = (max: number, message: string) =>
  z.string({ message }).trim().min(1, message).max(max, `${max} caractères au maximum.`);
const nullableText = (max: number) =>
  z
    .union([z.string().trim().max(max, `${max} caractères au maximum.`), z.null()])
    .optional()
    .transform((value) => (value === undefined ? undefined : value || null));
const cents = z
  .number({ message: "Montant invalide." })
  .int("Montant invalide.")
  .min(0, "Le montant ne peut pas être négatif.")
  .max(100_000_000, "Montant trop élevé.");

const eventSchema = z.object({
  title: text(150, "Indiquez le nom de l'événement.").optional(),
  startsAt: z
    .union([
      z
        .string()
        .refine((value) => !Number.isNaN(Date.parse(value)), "Date invalide.")
        .transform((value) => new Date(value).toISOString()),
      z.null(),
    ])
    .optional(),
  place: nullableText(200),
  capacity: z
    .union([
      z
        .number({ message: "Capacité invalide." })
        .int("Capacité invalide.")
        .min(1, "La capacité doit être d'au moins 1 place.")
        .max(100_000, "Capacité trop élevée."),
      z.null(),
    ])
    .optional(),
  kind: z.enum(["free", "paid"], { message: "Type d'événement invalide." }).optional(),
  helloassoFormType: z.union([z.string(), z.null()]).optional(),
  helloassoFormSlug: z.union([z.string().trim(), z.null()]).optional(),
  archived: z.boolean().optional(),
});

const rateSchema = z.object({
  label: text(150, "Indiquez le nom du tarif.").optional(),
  priceCents: cents.optional(),
  seats: z.union([z.literal(0), z.literal(1)]).optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
  active: z.boolean().optional(),
});

const ledgerSchema = z.object({
  kind: z.enum(["income", "expense"], { message: "Choisissez recette ou dépense." }).optional(),
  category: text(60, "Indiquez une catégorie.").optional(),
  label: text(200, "Indiquez un libellé.").optional(),
  amountCents: cents.optional(),
  paymentMeans: nullableText(40),
  entryDate: z
    .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide."), z.literal(""), z.null()])
    .optional()
    .transform((value) => (value === undefined ? undefined : value || null)),
  note: nullableText(500),
});

function invalid(error: z.ZodError): Response {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const path = issue.path[0];
    if (typeof path === "string" && fields[path] === undefined) fields[path] = issue.message;
  }
  return jsonResponse({ error: "Vérifiez les informations indiquées.", fields }, 400);
}

function slugify(title: string): string {
  return title
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

/** Lien vers un formulaire HelloAsso : les deux champs ensemble, ou aucun. */
function readFormLink(
  type: string | null | undefined,
  slug: string | null | undefined
): { type: string | null; slug: string | null } | { error: string } | undefined {
  if (type === undefined && slug === undefined) return undefined;
  if (!slug) return { type: null, slug: null };
  if (!isHelloAssoFormType(type) || !isHelloAssoSlug(slug)) {
    return { error: "Formulaire HelloAsso invalide." };
  }
  return { type, slug };
}

async function listEvents(role: Parameters<typeof canManageHelloAsso>[0]): Promise<Response> {
  const [events, forms] = await Promise.all([
    listReservationEvents(env.DB),
    env.DB.prepare(
      "SELECT form_type, form_slug, title, state FROM helloasso_forms ORDER BY synced_at DESC, form_slug DESC"
    ).all<{ form_type: string; form_slug: string; title: string | null; state: string | null }>(),
  ]);
  return jsonResponse({
    events: events.map(toEventView),
    helloassoForms: forms.results.map((form) => ({
      formType: form.form_type,
      formSlug: form.form_slug,
      title: form.title,
      state: form.state,
    })),
    helloassoConfigured: readHelloAssoConfig(env) !== null,
    canManageHelloAsso: canManageHelloAsso(role),
  });
}

async function createEvent(body: unknown): Promise<Response> {
  const parsed = eventSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error);
  const data = parsed.data;
  if (!data.title) {
    return jsonResponse(
      {
        error: "Vérifiez les informations indiquées.",
        fields: { title: "Indiquez le nom de l'événement." },
      },
      400
    );
  }
  const link = readFormLink(data.helloassoFormType, data.helloassoFormSlug);
  if (link && "error" in link) return jsonResponse({ error: link.error }, 400);
  const base = slugify(data.title);
  if (!isEventSlug(base)) return jsonResponse({ error: "Nom d'événement invalide." }, 400);
  let slug = base;
  for (let suffix = 2; await getReservationEvent(env.DB, slug); suffix += 1) {
    slug = `${base}-${suffix}`;
    if (suffix > 20) return jsonResponse({ error: "Un événement porte déjà ce nom." }, 409);
  }
  const kind = data.kind ?? "paid";
  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO reservation_events (
          slug, title, starts_at, place, capacity, kind, helloasso_form_type, helloasso_form_slug
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        slug,
        data.title,
        data.startsAt ?? null,
        data.place ?? null,
        data.capacity ?? null,
        kind,
        link?.type ?? null,
        link?.slug ?? null
      ),
      env.DB.prepare(
        "INSERT INTO reservation_rates (event_slug, label, price_cents, sort_order) VALUES (?, ?, 0, 100)"
      ).bind(slug, kind === "free" ? "Entrée gratuite" : "Offert"),
    ]);
  } catch (error) {
    if (error instanceof Error && /UNIQUE/i.test(error.message)) {
      return jsonResponse(
        { error: "Ce formulaire HelloAsso est déjà lié à un autre événement." },
        409
      );
    }
    throw error;
  }
  if (link?.slug) await deriveReservationsForEvent(env.DB, slug);
  return jsonResponse({ success: true, slug }, 201);
}

async function updateEvent(url: URL, body: unknown): Promise<Response> {
  const event = await getReservationEvent(env.DB, url.searchParams.get("slug"));
  if (!event) return jsonResponse({ error: "Événement introuvable." }, 404);
  const parsed = eventSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error);
  const data = parsed.data;
  const link = readFormLink(
    data.helloassoFormType === undefined ? event.helloasso_form_type : data.helloassoFormType,
    data.helloassoFormSlug
  );
  if (link && "error" in link) return jsonResponse({ error: link.error }, 400);
  const updates: string[] = [];
  const values: Array<string | number | null> = [];
  const set = (column: string, value: string | number | null) => {
    updates.push(`${column} = ?`);
    values.push(value);
  };
  if (data.title !== undefined) set("title", data.title);
  if (data.startsAt !== undefined) set("starts_at", data.startsAt);
  if (data.place !== undefined) set("place", data.place);
  if (data.capacity !== undefined) set("capacity", data.capacity);
  const linkChanged =
    link !== undefined &&
    data.helloassoFormSlug !== undefined &&
    (link.slug !== event.helloasso_form_slug || link.type !== event.helloasso_form_type);
  if (linkChanged && link) {
    set("helloasso_form_type", link.type);
    set("helloasso_form_slug", link.slug);
  }
  if (data.archived !== undefined) {
    updates.push(`archived_at = ${data.archived ? NOW : "NULL"}`);
  }
  if (updates.length === 0) return jsonResponse({ success: true });
  try {
    await env.DB.prepare(
      `UPDATE reservation_events SET ${updates.join(", ")}, updated_at = ${NOW} WHERE slug = ?`
    )
      .bind(...values, event.slug)
      .run();
  } catch (error) {
    if (error instanceof Error && /UNIQUE/i.test(error.message)) {
      return jsonResponse(
        { error: "Ce formulaire HelloAsso est déjà lié à un autre événement." },
        409
      );
    }
    throw error;
  }
  const derived =
    linkChanged && link?.slug ? await deriveReservationsForEvent(env.DB, event.slug) : null;
  return jsonResponse({ success: true, imported: derived?.created ?? 0 });
}

async function saveRate(url: URL, body: unknown, create: boolean): Promise<Response> {
  const parsed = rateSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error);
  const data = parsed.data;
  if (create) {
    const event = await getReservationEvent(env.DB, url.searchParams.get("slug"));
    if (!event) return jsonResponse({ error: "Événement introuvable." }, 404);
    if (!data.label) {
      return jsonResponse(
        {
          error: "Vérifiez les informations indiquées.",
          fields: { label: "Indiquez le nom du tarif." },
        },
        400
      );
    }
    const result = await env.DB.prepare(
      `INSERT INTO reservation_rates (event_slug, label, price_cents, seats, sort_order)
       VALUES (?, ?, ?, ?, ?)`
    )
      .bind(
        event.slug,
        data.label,
        event.kind === "free" ? 0 : (data.priceCents ?? 0),
        data.seats ?? 1,
        data.sortOrder ?? 50
      )
      .run();
    return jsonResponse({ success: true, id: Number(result.meta.last_row_id) }, 201);
  }
  const id = parseId(url.searchParams.get("id"));
  if (id === null) return jsonResponse({ error: "Identifiant invalide." }, 400);
  const rate = await env.DB.prepare("SELECT id, event_slug FROM reservation_rates WHERE id = ?")
    .bind(id)
    .first<{ id: number; event_slug: string }>();
  if (!rate) return jsonResponse({ error: "Tarif introuvable." }, 404);
  const updates: string[] = ["needs_review = 0"];
  const values: Array<string | number> = [];
  if (data.label !== undefined) {
    updates.push("label = ?");
    values.push(data.label);
  }
  if (data.priceCents !== undefined) {
    updates.push("price_cents = ?");
    values.push(data.priceCents);
  }
  if (data.seats !== undefined) {
    updates.push("seats = ?");
    values.push(data.seats);
  }
  if (data.sortOrder !== undefined) {
    updates.push("sort_order = ?");
    values.push(data.sortOrder);
  }
  if (data.active !== undefined) {
    updates.push("active = ?");
    values.push(data.active ? 1 : 0);
  }
  await env.DB.prepare(
    `UPDATE reservation_rates SET ${updates.join(", ")}, updated_at = ${NOW} WHERE id = ?`
  )
    .bind(...values, id)
    .run();
  // « Pas une place » ou « une place » change les réservations HelloAsso tirées de ce tarif.
  if (data.seats !== undefined) await deriveReservationsForEvent(env.DB, rate.event_slug);
  return jsonResponse({ success: true });
}

async function deleteRate(url: URL): Promise<Response> {
  const id = parseId(url.searchParams.get("id"));
  if (id === null) return jsonResponse({ error: "Identifiant invalide." }, 400);
  const result = await env.DB.prepare(
    `DELETE FROM reservation_rates WHERE id = ? AND helloasso_tier_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM reservations r WHERE r.rate_id = reservation_rates.id)`
  )
    .bind(id)
    .run();
  if (!result.meta.changes) {
    return jsonResponse(
      {
        error:
          "Ce tarif est utilisé par des réservations ou vient de HelloAsso : désactivez-le plutôt.",
      },
      409
    );
  }
  return jsonResponse({ success: true });
}

async function importRates(url: URL): Promise<Response> {
  const event = await getReservationEvent(env.DB, url.searchParams.get("slug"));
  if (!event) return jsonResponse({ error: "Événement introuvable." }, 404);
  if (
    !isHelloAssoFormType(event.helloasso_form_type) ||
    !isHelloAssoSlug(event.helloasso_form_slug)
  ) {
    return jsonResponse({ error: "Liez d'abord l'événement à un formulaire HelloAsso." }, 400);
  }
  const config = readHelloAssoConfig(env);
  if (!config) {
    return jsonResponse({ error: "La clé API HelloAsso n'est pas configurée." }, 503);
  }
  const client = new HelloAssoClient(env.DB, config);
  let form: HaForm;
  try {
    form = await client.get<HaForm>(
      `/organizations/${client.organizationSlug}/forms/${event.helloasso_form_type}/${event.helloasso_form_slug}/public`
    );
  } catch (error) {
    const status = error instanceof HelloAssoError ? error.status : null;
    return jsonResponse(
      {
        error:
          status === 404
            ? "Formulaire introuvable sur HelloAsso : vérifiez le lien de l'événement."
            : "HelloAsso n'a pas pu être interrogé. Réessayez dans quelques minutes.",
      },
      502
    );
  }
  const tiers = Array.isArray(form.tiers) ? form.tiers : [];
  const statements: D1PreparedStatement[] = [];
  let position = 0;
  for (const tier of tiers) {
    if (typeof tier.id !== "number" || !Number.isSafeInteger(tier.id)) continue;
    const label =
      typeof tier.label === "string" && tier.label.trim()
        ? tier.label.trim().slice(0, 150)
        : "Tarif HelloAsso";
    const price =
      typeof tier.price === "number" && Number.isSafeInteger(tier.price) && tier.price >= 0
        ? tier.price
        : 0;
    position += 1;
    statements.push(
      env.DB.prepare(
        `INSERT INTO reservation_rates (
          event_slug, label, price_cents, helloasso_tier_id, seats, sort_order
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(event_slug, helloasso_tier_id) WHERE helloasso_tier_id IS NOT NULL
        DO UPDATE SET label = excluded.label, price_cents = excluded.price_cents,
          needs_review = 0, updated_at = ${NOW}`
      ).bind(event.slug, label, price, tier.id, tier.tierType === "Registration" ? 1 : 0, position)
    );
  }
  if (statements.length > 0) await env.DB.batch(statements);
  await deriveReservationsForEvent(env.DB, event.slug);
  return jsonResponse({ success: true, imported: statements.length });
}

async function saveLedger(url: URL, body: unknown, create: boolean, operator: string) {
  const parsed = ledgerSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error);
  const data = parsed.data;
  if (create) {
    const event = await getReservationEvent(env.DB, url.searchParams.get("slug"));
    if (!event) return jsonResponse({ error: "Événement introuvable." }, 404);
    if (!data.kind || !data.label || data.amountCents === undefined) {
      return jsonResponse({ error: "Indiquez le type, le libellé et le montant." }, 400);
    }
    const result = await env.DB.prepare(
      `INSERT INTO reservation_ledger (
        event_slug, kind, category, label, amount_cents, payment_means, entry_date, note, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        event.slug,
        data.kind,
        data.category ?? LEDGER_CATEGORIES[data.kind].at(-1) ?? "Autre",
        data.label,
        data.amountCents,
        data.paymentMeans ?? null,
        data.entryDate ?? null,
        data.note ?? null,
        operator
      )
      .run();
    return jsonResponse({ success: true, id: Number(result.meta.last_row_id) }, 201);
  }
  const id = parseId(url.searchParams.get("id"));
  if (id === null) return jsonResponse({ error: "Identifiant invalide." }, 400);
  const updates: string[] = [];
  const values: Array<string | number | null> = [];
  const columns: Array<[keyof typeof data, string]> = [
    ["kind", "kind"],
    ["category", "category"],
    ["label", "label"],
    ["amountCents", "amount_cents"],
    ["paymentMeans", "payment_means"],
    ["entryDate", "entry_date"],
    ["note", "note"],
  ];
  for (const [key, column] of columns) {
    const value = data[key];
    if (value === undefined) continue;
    updates.push(`${column} = ?`);
    values.push(value);
  }
  if (updates.length === 0) return jsonResponse({ success: true });
  const result = await env.DB.prepare(
    `UPDATE reservation_ledger SET ${updates.join(", ")}, updated_at = ${NOW} WHERE id = ?`
  )
    .bind(...values, id)
    .run();
  if (!result.meta.changes) return jsonResponse({ error: "Ligne introuvable." }, 404);
  return jsonResponse({ success: true });
}

async function deleteLedger(url: URL): Promise<Response> {
  const id = parseId(url.searchParams.get("id"));
  if (id === null) return jsonResponse({ error: "Identifiant invalide." }, 400);
  const result = await env.DB.prepare("DELETE FROM reservation_ledger WHERE id = ?").bind(id).run();
  if (!result.meta.changes) return jsonResponse({ error: "Ligne introuvable." }, 404);
  return jsonResponse({ success: true });
}

export async function handleReservationEventsApi(request: Request): Promise<Response> {
  try {
    const user = await verifySession(request, "admin");
    if (!user || !isAdmin(user.role)) return jsonResponse({ error: "Unauthorized" }, 401);
    const url = new URL(request.url);
    const action = url.searchParams.get("action");
    const method = request.method;

    if (method === "GET") return await listEvents(user.role);
    if (method === "DELETE") {
      if (action === "rate") return await deleteRate(url);
      if (action === "ledger") return await deleteLedger(url);
      return jsonResponse({ error: "Action inconnue." }, 400);
    }
    if (method !== "POST" && method !== "PATCH") {
      return jsonResponse({ error: "Méthode non autorisée." }, 405);
    }
    if (method === "POST" && action === "import-rates") return await importRates(url);
    const body = await readJson(request);
    if (!isObject(body)) return jsonResponse({ error: "Contenu de la requête invalide." }, 400);
    if (action === "rate") return await saveRate(url, body, method === "POST");
    if (action === "ledger") return await saveLedger(url, body, method === "POST", user.email);
    if (action !== null) return jsonResponse({ error: "Action inconnue." }, 400);
    return method === "POST" ? await createEvent(body) : await updateEvent(url, body);
  } catch (error) {
    logger.error(
      "Erreur API des événements de réservation",
      new Error(error instanceof Error ? error.message : "Erreur inconnue"),
      getRequestLogContext(request)
    );
    return jsonResponse({ error: "Une erreur est survenue." }, 500);
  }
}
