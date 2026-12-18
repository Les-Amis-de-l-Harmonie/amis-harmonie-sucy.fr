import { z } from "zod";
import { env } from "cloudflare:workers";
import { deriveReservationsForOrders } from "@/lib/helloasso/derive";
import {
  listLedger,
  listRates,
  toEventView,
  toLedgerView,
  toRateView,
  toReservationView,
} from "@/lib/reservations/events";
import type { GenericReservationRow, ReservationEventRow } from "@/lib/reservations/events";
import {
  csvEuros,
  csvResponse,
  isObject,
  jsonResponse,
  parseId,
  readJson,
} from "@/lib/reservations/http";
import {
  ORIGIN_LABELS,
  PAYMENT_MEANS_LABELS,
  computeDashboard,
  isEventOver,
  statusLabel,
  unitDiscountCents,
} from "@/lib/reservations/model";
import type { ReservationView } from "@/lib/reservations/model";

/**
 * Réservations d'un événement générique (payant, HelloAsso et saisies manuelles), servies par
 * `/api/admin/reservations` pour tout événement qui n'a pas de formulaire gratuit sur le site.
 * Aucun e-mail n'est envoyé d'ici.
 */

const RESERVATION_COLUMNS = `id, event_slug, origin, status, payment_status, payment_means,
  rate_id, rate_label, unit_price_cents, initial_price_cents, discount_code, party_size,
  requester_name, last_name, first_name,
  email, phone, partner_association, dance_club, group_label, comment, helloasso_order_id,
  helloasso_item_id, status_locked, reserved_at, created_at, updated_at, anonymized_at`;

const optionalText = (max: number) =>
  z
    .union([z.string().trim().max(max, `${max} caractères au maximum.`), z.null()])
    .optional()
    .transform((value) => (value === undefined ? undefined : value || null));

const emailField = z
  .union([
    z.literal(""),
    z.string().trim().max(254, "Adresse e-mail invalide.").email("Adresse e-mail invalide."),
    z.null(),
  ])
  .optional()
  .transform((value) => (value === undefined ? undefined : value || null));

const fields = {
  lastName: z
    .string({ message: "Indiquez le nom." })
    .trim()
    .min(1, "Indiquez le nom.")
    .max(100, "Le nom ne peut pas dépasser 100 caractères."),
  firstName: optionalText(100),
  requesterName: optionalText(200),
  email: emailField,
  phone: optionalText(30),
  partnerAssociation: optionalText(200),
  danceClub: optionalText(200),
  groupLabel: optionalText(60),
  comment: optionalText(1000),
  rateId: z
    .number({ message: "Choisissez un tarif." })
    .int("Choisissez un tarif.")
    .positive("Choisissez un tarif."),
  unitPriceCents: z
    .number({ message: "Prix invalide." })
    .int("Prix invalide.")
    .min(0, "Le prix ne peut pas être négatif.")
    .max(1_000_000, "Prix trop élevé."),
  partySize: z
    .number({ message: "Indiquez un nombre de personnes entre 1 et 50." })
    .int("Indiquez un nombre entier de personnes entre 1 et 50.")
    .min(1, "Indiquez un nombre de personnes entre 1 et 50.")
    .max(50, "Indiquez un nombre de personnes entre 1 et 50."),
  status: z.enum(["active", "pending", "cancelled"], { message: "Statut invalide." }),
  paymentStatus: z.enum(["none", "paid", "unpaid", "offered", "refunded"], {
    message: "État du paiement invalide.",
  }),
  paymentMeans: z
    .union([
      z.enum(["card", "cash", "check"], { message: "Moyen de paiement invalide." }),
      z.null(),
    ])
    .optional(),
};

const createSchema = z.object({
  lastName: fields.lastName,
  firstName: fields.firstName,
  requesterName: fields.requesterName,
  email: fields.email,
  phone: fields.phone,
  partnerAssociation: fields.partnerAssociation,
  danceClub: fields.danceClub,
  groupLabel: fields.groupLabel,
  comment: fields.comment,
  rateId: fields.rateId,
  unitPriceCents: fields.unitPriceCents.optional(),
  partySize: fields.partySize,
  status: fields.status.optional().default("active"),
  paymentStatus: fields.paymentStatus.optional(),
  paymentMeans: fields.paymentMeans,
});

const patchSchema = z.object({
  lastName: fields.lastName.optional(),
  firstName: fields.firstName,
  requesterName: fields.requesterName,
  email: fields.email,
  phone: fields.phone,
  partnerAssociation: fields.partnerAssociation,
  danceClub: fields.danceClub,
  groupLabel: fields.groupLabel,
  comment: fields.comment,
  rateId: fields.rateId.optional(),
  unitPriceCents: fields.unitPriceCents.optional(),
  partySize: fields.partySize.optional(),
  status: fields.status.optional(),
  paymentStatus: fields.paymentStatus.optional(),
  paymentMeans: fields.paymentMeans,
  /** Réservation HelloAsso : rend la main à la synchronisation. */
  followHelloAsso: z.literal(true).optional(),
});

function validationFields(error: z.ZodError): Record<string, string> {
  const result: Record<string, string> = {};
  for (const issue of error.issues) {
    const path = issue.path[0];
    if (typeof path === "string" && result[path] === undefined) result[path] = issue.message;
  }
  return result;
}

function invalid(error: z.ZodError): Response {
  return jsonResponse(
    { error: "Vérifiez les informations indiquées.", fields: validationFields(error) },
    400
  );
}

/** Cohérence entre l'état du paiement, le moyen et le prix. */
function settlePayment(
  kind: string,
  unitPriceCents: number,
  paymentStatus: string | undefined,
  paymentMeans: string | null | undefined
): { paymentStatus: string; paymentMeans: string | null } | { error: string; field: string } {
  if (kind === "free") return { paymentStatus: "none", paymentMeans: null };
  const status = paymentStatus ?? (unitPriceCents === 0 ? "offered" : "unpaid");
  if (status === "none") {
    return { error: "Indiquez l'état du paiement.", field: "paymentStatus" };
  }
  if (status === "paid") {
    if (unitPriceCents === 0) return { paymentStatus: "offered", paymentMeans: null };
    if (!paymentMeans) {
      return { error: "Indiquez le moyen de paiement.", field: "paymentMeans" };
    }
    return { paymentStatus: "paid", paymentMeans };
  }
  if (status === "refunded")
    return { paymentStatus: "refunded", paymentMeans: paymentMeans ?? null };
  return { paymentStatus: status, paymentMeans: null };
}

async function loadReservations(event: ReservationEventRow): Promise<ReservationView[]> {
  const [rows, checkins] = await Promise.all([
    env.DB.prepare(
      `SELECT ${RESERVATION_COLUMNS} FROM reservations WHERE event_slug = ?
       ORDER BY COALESCE(reserved_at, created_at) DESC, id DESC`
    )
      .bind(event.slug)
      .all<GenericReservationRow>(),
    env.DB.prepare(
      `SELECT reservation_id, SUM(delta) AS checked_in FROM reservation_checkins
       WHERE event_slug = ? AND reservation_id IS NOT NULL GROUP BY reservation_id`
    )
      .bind(event.slug)
      .all<{ reservation_id: number; checked_in: number }>(),
  ]);
  const checkedIn = new Map(checkins.results.map((row) => [row.reservation_id, row.checked_in]));
  return rows.results.map((row) => toReservationView(row, checkedIn.get(row.id) ?? 0));
}

async function getOverview(event: ReservationEventRow): Promise<Response> {
  const [reservations, rateRows, ledgerRows, walkIns, sync] = await Promise.all([
    loadReservations(event),
    listRates(env.DB, event.slug),
    listLedger(env.DB, event.slug),
    env.DB.prepare(
      `SELECT COALESCE(SUM(delta), 0) AS count FROM reservation_checkins
       WHERE event_slug = ? AND reservation_id IS NULL`
    )
      .bind(event.slug)
      .first<{ count: number }>(),
    env.DB.prepare("SELECT mode, last_success_at FROM helloasso_sync_state WHERE id = 1").first<{
      mode: string;
      last_success_at: string | null;
    }>(),
  ]);
  const rates = rateRows.map(toRateView);
  const ledger = ledgerRows.map(toLedgerView);
  const eventOver = isEventOver(event.starts_at);
  return jsonResponse({
    event: toEventView(event),
    eventOver,
    rates,
    reservations,
    ledger,
    walkIns: Number(walkIns?.count ?? 0),
    dashboard: computeDashboard({
      capacity: event.capacity,
      reservations,
      rates,
      ledger,
      eventOver,
    }),
    helloasso: {
      linked: event.helloasso_form_slug !== null,
      syncOn: sync?.mode === "on",
      lastSuccessAt: sync?.last_success_at ?? null,
    },
  });
}

async function getDetail(event: ReservationEventRow, url: URL): Promise<Response> {
  const id = parseId(url.searchParams.get("id"));
  if (id === null) return jsonResponse({ error: "Identifiant invalide." }, 400);
  const row = await env.DB.prepare(
    `SELECT ${RESERVATION_COLUMNS} FROM reservations WHERE id = ? AND event_slug = ?`
  )
    .bind(id, event.slug)
    .first<GenericReservationRow>();
  if (!row) return jsonResponse({ error: "Réservation introuvable." }, 404);
  if (row.helloasso_order_id === null) return jsonResponse({ order: null });
  const [order, payments, refunds, items] = await Promise.all([
    env.DB.prepare(
      `SELECT id, order_date, total_cents, discount_cents, payer_first_name, payer_last_name,
         payer_email FROM helloasso_orders WHERE id = ?`
    )
      .bind(row.helloasso_order_id)
      .first<Record<string, string | number | null>>(),
    env.DB.prepare(
      `SELECT id, amount_cents, payment_date, state, payment_means, cash_out_state,
         cash_out_date, receipt_url FROM helloasso_payments WHERE order_id = ? ORDER BY id`
    )
      .bind(row.helloasso_order_id)
      .all<Record<string, string | number | null>>(),
    env.DB.prepare(
      `SELECT r.id, r.payment_id, r.amount_cents, r.status, r.ha_created_at
       FROM helloasso_refunds r JOIN helloasso_payments p ON p.id = r.payment_id
       WHERE p.order_id = ? ORDER BY r.id`
    )
      .bind(row.helloasso_order_id)
      .all<Record<string, string | number | null>>(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM helloasso_items WHERE order_id = ?")
      .bind(row.helloasso_order_id)
      .first<{ count: number }>(),
  ]);
  return jsonResponse({
    order: order
      ? {
          ...order,
          items: Number(items?.count ?? 0),
          payments: payments.results,
          refunds: refunds.results,
        }
      : null,
  });
}

async function rateOf(event: ReservationEventRow, rateId: number) {
  return env.DB.prepare(
    "SELECT id, label, price_cents FROM reservation_rates WHERE id = ? AND event_slug = ?"
  )
    .bind(rateId, event.slug)
    .first<{ id: number; label: string; price_cents: number }>();
}

async function createReservation(event: ReservationEventRow, body: unknown): Promise<Response> {
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error);
  const data = parsed.data;
  const rate = await rateOf(event, data.rateId);
  if (!rate) {
    return jsonResponse(
      { error: "Vérifiez les informations indiquées.", fields: { rateId: "Tarif introuvable." } },
      400
    );
  }
  const unitPrice = event.kind === "free" ? 0 : (data.unitPriceCents ?? rate.price_cents);
  const payment = settlePayment(event.kind, unitPrice, data.paymentStatus, data.paymentMeans);
  if ("error" in payment) {
    return jsonResponse(
      { error: "Vérifiez les informations indiquées.", fields: { [payment.field]: payment.error } },
      400
    );
  }
  const email = data.email ?? null;
  const result = await env.DB.prepare(
    `INSERT INTO reservations (
      event_slug, last_name, first_name, email, email_normalized, party_size, status, origin,
      payment_status, payment_means, rate_id, rate_label, unit_price_cents, requester_name,
      phone, partner_association, dance_club, group_label, comment, reserved_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'admin', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
      strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))`
  )
    .bind(
      event.slug,
      data.lastName,
      data.firstName ?? null,
      email,
      email?.toLowerCase() ?? null,
      data.partySize,
      data.status,
      payment.paymentStatus,
      payment.paymentMeans,
      rate.id,
      rate.label,
      unitPrice,
      data.requesterName ?? null,
      data.phone ?? null,
      data.partnerAssociation ?? null,
      data.danceClub ?? null,
      data.groupLabel ?? null,
      data.comment ?? null
    )
    .run();
  return jsonResponse({ success: true, id: Number(result.meta.last_row_id) }, 201);
}

async function updateReservation(
  event: ReservationEventRow,
  url: URL,
  body: unknown
): Promise<Response> {
  const id = parseId(url.searchParams.get("id"));
  if (id === null) return jsonResponse({ error: "Identifiant invalide." }, 400);
  const current = await env.DB.prepare(
    `SELECT ${RESERVATION_COLUMNS} FROM reservations WHERE id = ? AND event_slug = ?`
  )
    .bind(id, event.slug)
    .first<GenericReservationRow>();
  if (!current) return jsonResponse({ error: "Réservation introuvable." }, 404);
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error);
  const data = parsed.data;
  const fromHelloAsso = current.origin === "helloasso";

  const updates: string[] = [];
  const values: Array<string | number | null> = [];
  const set = (column: string, value: string | number | null) => {
    updates.push(`${column} = ?`);
    values.push(value);
  };

  if (data.groupLabel !== undefined) set("group_label", data.groupLabel);
  if (data.comment !== undefined) set("comment", data.comment);

  if (fromHelloAsso) {
    // Participant, tarif et prix viennent de HelloAsso : seuls la table, le commentaire et le
    // statut (alors verrouillé face à la synchronisation) se modifient ici.
    const locked = [
      "lastName",
      "firstName",
      "requesterName",
      "email",
      "phone",
      "rateId",
      "unitPriceCents",
      "partySize",
      "partnerAssociation",
      "danceClub",
      "paymentMeans",
    ] as const;
    if (locked.some((key) => data[key] !== undefined)) {
      return jsonResponse(
        {
          error:
            "Cette réservation vient de HelloAsso : seuls la table, le commentaire et le statut se modifient ici.",
        },
        400
      );
    }
    if (data.followHelloAsso) set("status_locked", 0);
    else if (data.status !== undefined || data.paymentStatus !== undefined) {
      if (data.status !== undefined) set("status", data.status);
      if (data.paymentStatus !== undefined) {
        if (data.paymentStatus === "none" || data.paymentStatus === "unpaid") {
          return jsonResponse(
            {
              error: "Vérifiez les informations indiquées.",
              fields: { paymentStatus: "État impossible pour un paiement HelloAsso." },
            },
            400
          );
        }
        set("payment_status", data.paymentStatus);
      }
      set("status_locked", 1);
    }
  } else {
    if (data.lastName !== undefined) set("last_name", data.lastName);
    if (data.firstName !== undefined) set("first_name", data.firstName);
    if (data.requesterName !== undefined) set("requester_name", data.requesterName);
    if (data.email !== undefined) {
      set("email", data.email);
      set("email_normalized", data.email?.toLowerCase() ?? null);
    }
    if (data.phone !== undefined) set("phone", data.phone);
    if (data.partnerAssociation !== undefined) set("partner_association", data.partnerAssociation);
    if (data.danceClub !== undefined) set("dance_club", data.danceClub);
    if (data.partySize !== undefined) set("party_size", data.partySize);
    if (data.status !== undefined) set("status", data.status);

    let unitPrice = current.unit_price_cents;
    if (data.rateId !== undefined && data.rateId !== current.rate_id) {
      const rate = await rateOf(event, data.rateId);
      if (!rate) {
        return jsonResponse(
          {
            error: "Vérifiez les informations indiquées.",
            fields: { rateId: "Tarif introuvable." },
          },
          400
        );
      }
      set("rate_id", rate.id);
      set("rate_label", rate.label);
      unitPrice = data.unitPriceCents ?? rate.price_cents;
    } else if (data.unitPriceCents !== undefined) {
      unitPrice = data.unitPriceCents;
    }
    if (event.kind === "free") unitPrice = 0;
    if (unitPrice !== current.unit_price_cents) set("unit_price_cents", unitPrice);

    if (
      data.paymentStatus !== undefined ||
      data.paymentMeans !== undefined ||
      unitPrice !== current.unit_price_cents
    ) {
      const payment = settlePayment(
        event.kind,
        unitPrice,
        data.paymentStatus ?? current.payment_status,
        data.paymentMeans === undefined ? current.payment_means : data.paymentMeans
      );
      if ("error" in payment) {
        return jsonResponse(
          {
            error: "Vérifiez les informations indiquées.",
            fields: { [payment.field]: payment.error },
          },
          400
        );
      }
      set("payment_status", payment.paymentStatus);
      set("payment_means", payment.paymentMeans);
    }
  }

  if (updates.length === 0) return jsonResponse({ success: true });
  await env.DB.prepare(
    `UPDATE reservations SET ${updates.join(", ")}, updated_at = datetime('now') WHERE id = ?`
  )
    .bind(...values, id)
    .run();
  if (fromHelloAsso && data.followHelloAsso && current.helloasso_order_id !== null) {
    await deriveReservationsForOrders(env.DB, [current.helloasso_order_id]);
  }
  return jsonResponse({ success: true });
}

async function deleteReservation(event: ReservationEventRow, url: URL): Promise<Response> {
  const id = parseId(url.searchParams.get("id"));
  if (id === null) return jsonResponse({ error: "Identifiant invalide." }, 400);
  const row = await env.DB.prepare(
    "SELECT origin FROM reservations WHERE id = ? AND event_slug = ?"
  )
    .bind(id, event.slug)
    .first<{ origin: string }>();
  if (!row) return jsonResponse({ error: "Réservation introuvable." }, 404);
  if (row.origin === "helloasso") {
    return jsonResponse(
      { error: "Une réservation HelloAsso ne se supprime pas : annulez-la." },
      409
    );
  }
  const result = await env.DB.prepare(
    `DELETE FROM reservations WHERE id = ? AND event_slug = ? AND origin <> 'helloasso'
     AND NOT EXISTS (
       SELECT 1 FROM reservation_checkins c WHERE c.reservation_id = reservations.id
     )`
  )
    .bind(id, event.slug)
    .run();
  if (!result.meta.changes) {
    return jsonResponse(
      {
        error:
          "Cette réservation a déjà été pointée à l'entrée : annulez-la plutôt que de la supprimer.",
      },
      409
    );
  }
  return jsonResponse({ success: true });
}

function frenchDate(value: string | null): string {
  if (!value) return "";
  const time = Date.parse(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
  if (Number.isNaN(time)) return "";
  return new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    dateStyle: "short",
    timeStyle: "short",
  }).format(time);
}

async function exportCsv(event: ReservationEventRow, url: URL): Promise<Response> {
  const type = url.searchParams.get("type");
  const reservations = await loadReservations(event);
  if (type === "reservations") {
    const context = {
      eventOver: isEventOver(event.starts_at),
      checkinUsed: reservations.some((reservation) => reservation.checkedIn > 0),
    };
    const ordered = [...reservations].reverse();
    return csvResponse(
      [
        [
          "Date",
          "Statut",
          "Type",
          "Demandeur",
          "Nom",
          "Prénom",
          "Email",
          "Téléphone",
          "Association partenaire",
          "Club de danse",
          "Tarif (€)",
          "Prix initial (€)",
          "Réduction (€)",
          "Code promo",
          "Places",
          "Total (€)",
          "Moyen de paiement",
          "Origine",
          "Table",
          "Commentaire",
          "Pointés",
        ],
        ...ordered.map((reservation) => [
          frenchDate(reservation.reservedAt ?? reservation.createdAt),
          statusLabel(reservation, context),
          reservation.rateLabel,
          reservation.requesterName,
          reservation.lastName,
          reservation.firstName,
          reservation.email,
          reservation.phone,
          reservation.partnerAssociation,
          reservation.danceClub,
          csvEuros(reservation.unitPriceCents),
          csvEuros(reservation.initialPriceCents ?? reservation.unitPriceCents),
          csvEuros(unitDiscountCents(reservation)),
          reservation.discountCode,
          reservation.partySize,
          csvEuros(reservation.unitPriceCents * reservation.partySize),
          reservation.paymentMeans ? PAYMENT_MEANS_LABELS[reservation.paymentMeans] : "",
          ORIGIN_LABELS[reservation.origin],
          reservation.groupLabel,
          reservation.comment,
          reservation.checkedIn > 0 ? reservation.checkedIn : "",
        ]),
      ],
      `reservations-${event.slug}.csv`
    );
  }
  if (type === "bilan") {
    const [rates, ledger] = await Promise.all([
      listRates(env.DB, event.slug),
      listLedger(env.DB, event.slug),
    ]);
    const ledgerViews = ledger.map(toLedgerView);
    const dashboard = computeDashboard({
      capacity: event.capacity,
      reservations,
      rates: rates.map(toRateView),
      ledger: ledgerViews,
      eventOver: isEventOver(event.starts_at),
    });
    return csvResponse(
      [
        ["Type", "Catégorie", "Libellé", "Montant (€)", "Date", "Note"],
        [
          "Recette",
          "Entrées",
          "En ligne (HelloAsso)",
          csvEuros(dashboard.paidByMeans.helloasso),
          "",
          "",
        ],
        ["Recette", "Entrées", "CB sur place", csvEuros(dashboard.paidByMeans.card), "", ""],
        ["Recette", "Entrées", "Espèces", csvEuros(dashboard.paidByMeans.cash), "", ""],
        ["Recette", "Entrées", "Chèques", csvEuros(dashboard.paidByMeans.check), "", ""],
        ...ledgerViews.map((entry) => [
          entry.kind === "income" ? "Recette" : "Dépense",
          entry.category,
          entry.label,
          csvEuros(entry.amountCents),
          entry.entryDate,
          entry.note,
        ]),
        ["Résultat", "", "", csvEuros(dashboard.resultCents), "", ""],
        [
          "Réductions accordées",
          "Codes promo",
          `${dashboard.discountedPlaces} place${dashboard.discountedPlaces > 1 ? "s" : ""} à prix réduit (déjà déduit des entrées)`,
          csvEuros(dashboard.discountCents),
          "",
          "",
        ],
        ["Reste à encaisser", "", "", csvEuros(dashboard.dueCents), "", ""],
      ],
      `bilan-${event.slug}.csv`
    );
  }
  return jsonResponse({ error: "Type d'export invalide." }, 400);
}

export async function handleEventReservations(
  request: Request,
  url: URL,
  event: ReservationEventRow
): Promise<Response> {
  const action = url.searchParams.get("action");
  if (request.method === "GET") {
    if (action === "export") return exportCsv(event, url);
    if (action === "detail") return getDetail(event, url);
    if (action === null) return getOverview(event);
    return jsonResponse({ error: "Action inconnue." }, 400);
  }
  if (action !== null) {
    return jsonResponse({ error: "Cette action n'existe pas pour cet événement." }, 400);
  }
  if (request.method === "DELETE") return deleteReservation(event, url);
  const body = await readJson(request);
  if (!isObject(body)) return jsonResponse({ error: "Contenu de la requête invalide." }, 400);
  if (request.method === "POST") return createReservation(event, body);
  if (request.method === "PATCH") return updateReservation(event, url, body);
  return jsonResponse({ error: "Méthode non autorisée." }, 405);
}
