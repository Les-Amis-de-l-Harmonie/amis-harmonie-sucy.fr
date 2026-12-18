// @vitest-environment node
import { Buffer } from "node:buffer";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { handleReservationsAdminApi } from "../admin/reservations";
import { verifySession } from "../auth";
import { createD1Database } from "./d1-adapter";
import { applyReservationMigrations } from "@/__tests__/reservation-db";

vi.mock("../auth", () => ({ verifySession: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
  getRequestLogContext: vi.fn(() => ({})),
}));

const originalDb = env.DB;
const SLUG = "sucy-dansant-2027";

function createDatabase(): DatabaseSync {
  const database = new DatabaseSync(":memory:");
  applyReservationMigrations(database);
  return database;
}

function adminRequest(path: string, method = "GET", body?: unknown): Request {
  return new Request(`https://test.local/api/admin/reservations${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function addRate(
  database: DatabaseSync,
  input: { label: string; priceCents: number; helloassoTierId?: number | null }
): number {
  const result = database
    .prepare(
      `INSERT INTO reservation_rates (event_slug, label, price_cents, helloasso_tier_id, sort_order)
       VALUES (?, ?, ?, ?, 10)`
    )
    .run(SLUG, input.label, input.priceCents, input.helloassoTierId ?? null);
  return Number(result.lastInsertRowid);
}

function addReservation(
  database: DatabaseSync,
  input: {
    rateId: number;
    rateLabel?: string;
    unitPriceCents?: number;
    partySize?: number;
    lastName?: string | null;
    origin?: "web" | "admin" | "helloasso";
    status?: "active" | "pending" | "cancelled";
    paymentStatus?: string;
    paymentMeans?: string | null;
    helloassoOrderId?: number | null;
    helloassoItemId?: number | null;
    statusLocked?: boolean;
    groupLabel?: string | null;
    comment?: string | null;
    initialPriceCents?: number | null;
    discountCode?: string | null;
  }
): number {
  const result = database
    .prepare(
      `INSERT INTO reservations (
        event_slug, last_name, party_size, status, origin, payment_status, payment_means,
        rate_id, rate_label, unit_price_cents, helloasso_order_id, helloasso_item_id,
        status_locked, group_label, comment, initial_price_cents, discount_code, reserved_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))`
    )
    .run(
      SLUG,
      input.lastName ?? "Dupont",
      input.partySize ?? 1,
      input.status ?? "active",
      input.origin ?? "admin",
      input.paymentStatus ?? "paid",
      input.paymentMeans ?? null,
      input.rateId,
      input.rateLabel ?? "Adulte",
      input.unitPriceCents ?? 1500,
      input.helloassoOrderId ?? null,
      input.helloassoItemId ?? null,
      input.statusLocked ? 1 : 0,
      input.groupLabel ?? null,
      input.comment ?? null,
      input.initialPriceCents ?? null,
      input.discountCode ?? null
    );
  return Number(result.lastInsertRowid);
}

describe("handleReservationsAdminApi — module générique (événement payant / HelloAsso)", () => {
  let database: DatabaseSync;

  beforeEach(() => {
    vi.clearAllMocks();
    database = createDatabase();
    Object.assign(env, { DB: createD1Database(database) });
    vi.mocked(verifySession).mockResolvedValue({
      id: 1,
      email: "admin@example.test",
      role: "ADMIN",
      kind: "member",
      is_active: 1,
      last_login: null,
      created_at: "2026-01-01",
      sessionId: "session-test",
    });
  });

  afterEach(() => {
    database.close();
    Object.assign(env, { DB: originalDb });
    vi.useRealTimers();
  });

  it("refuse l'accès sans authentification", async () => {
    vi.mocked(verifySession).mockResolvedValueOnce(null);
    const response = await handleReservationsAdminApi(adminRequest(`?eventSlug=${SLUG}`));
    expect(response.status).toBe(401);
  });

  it("renvoie un aperçu avec tableau de bord, tarifs et état HelloAsso", async () => {
    const rateId = addRate(database, { label: "Adulte", priceCents: 1500 });
    addReservation(database, { rateId, paymentStatus: "paid", paymentMeans: "card" });
    const response = await handleReservationsAdminApi(adminRequest(`?eventSlug=${SLUG}`));
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      event: { slug: string; kind: string };
      dashboard: { reservedPlaces: number; capacity: number | null };
      helloasso: { linked: boolean; syncOn: boolean };
    };
    expect(body.event).toMatchObject({ slug: SLUG, kind: "paid" });
    expect(body.dashboard.reservedPlaces).toBe(1);
    expect(body.dashboard.capacity).toBe(156);
    expect(body.helloasso.linked).toBe(true);
    expect(body.helloasso.syncOn).toBe(false);
  });

  it("valide la création manuelle : nom obligatoire, tarif existant, moyen de paiement si payé", async () => {
    const missingName = await handleReservationsAdminApi(
      adminRequest(`?eventSlug=${SLUG}`, "POST", { partySize: 1, rateId: 1 })
    );
    expect(missingName.status).toBe(400);
    const missingNameBody = (await missingName.json()) as { fields: Record<string, string> };
    expect(missingNameBody.fields.lastName).toBeDefined();

    const unknownRate = await handleReservationsAdminApi(
      adminRequest(`?eventSlug=${SLUG}`, "POST", { lastName: "Martin", partySize: 1, rateId: 999 })
    );
    expect(unknownRate.status).toBe(400);

    const rateId = addRate(database, { label: "Adulte", priceCents: 1500 });
    const missingMeans = await handleReservationsAdminApi(
      adminRequest(`?eventSlug=${SLUG}`, "POST", {
        lastName: "Martin",
        partySize: 1,
        rateId,
        paymentStatus: "paid",
      })
    );
    expect(missingMeans.status).toBe(400);
    const missingMeansBody = (await missingMeans.json()) as { fields: Record<string, string> };
    expect(missingMeansBody.fields.paymentMeans).toBeDefined();

    const created = await handleReservationsAdminApi(
      adminRequest(`?eventSlug=${SLUG}`, "POST", {
        lastName: "Martin",
        firstName: "Camille",
        partySize: 2,
        rateId,
        paymentStatus: "paid",
        paymentMeans: "cash",
      })
    );
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: number };
    const row = database
      .prepare(
        "SELECT origin, payment_status, payment_means, party_size FROM reservations WHERE id = ?"
      )
      .get(id);
    expect(row).toEqual({
      origin: "admin",
      payment_status: "paid",
      payment_means: "cash",
      party_size: 2,
    });
  });

  it("l'aperçu expose le prix initial et le code promo d'une réservation", async () => {
    const rateId = addRate(database, { label: "Adulte", priceCents: 1500 });
    addReservation(database, {
      rateId,
      unitPriceCents: 1200,
      initialPriceCents: 1500,
      discountCode: "PROMO10",
      origin: "helloasso",
      helloassoOrderId: 1,
      helloassoItemId: 10,
    });
    const response = await handleReservationsAdminApi(adminRequest(`?eventSlug=${SLUG}`));
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      reservations: Array<{ initialPriceCents: number | null; discountCode: string | null }>;
    };
    expect(body.reservations[0]).toMatchObject({
      initialPriceCents: 1500,
      discountCode: "PROMO10",
    });
  });

  it("une saisie manuelle n'a pas de prix initial", async () => {
    const rateId = addRate(database, { label: "Adulte", priceCents: 1500 });
    const created = await handleReservationsAdminApi(
      adminRequest(`?eventSlug=${SLUG}`, "POST", {
        lastName: "Martin",
        partySize: 1,
        rateId,
        paymentStatus: "paid",
        paymentMeans: "cash",
      })
    );
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: number };
    const row = database
      .prepare("SELECT initial_price_cents, discount_code FROM reservations WHERE id = ?")
      .get(id);
    expect(row).toEqual({ initial_price_cents: null, discount_code: null });
  });

  it("modifie une réservation saisie à la main", async () => {
    const rateId = addRate(database, { label: "Adulte", priceCents: 1500 });
    const id = addReservation(database, { rateId, origin: "admin", lastName: "Avant" });
    const response = await handleReservationsAdminApi(
      adminRequest(`?eventSlug=${SLUG}&id=${id}`, "PATCH", { lastName: "Après", comment: "VIP" })
    );
    expect(response.status).toBe(200);
    const row = database
      .prepare("SELECT last_name, comment FROM reservations WHERE id = ?")
      .get(id);
    expect(row).toEqual({ last_name: "Après", comment: "VIP" });
  });

  it("refuse la suppression d'une réservation HelloAsso mais permet son annulation", async () => {
    const rateId = addRate(database, { label: "Adulte", priceCents: 1500 });
    const id = addReservation(database, {
      rateId,
      origin: "helloasso",
      helloassoOrderId: 42,
      helloassoItemId: 420,
    });
    const deleted = await handleReservationsAdminApi(
      adminRequest(`?eventSlug=${SLUG}&id=${id}`, "DELETE")
    );
    expect(deleted.status).toBe(409);
    expect(await deleted.json()).toEqual({
      error: "Une réservation HelloAsso ne se supprime pas : annulez-la.",
    });
    expect(database.prepare("SELECT id FROM reservations WHERE id = ?").get(id)).toBeTruthy();

    const cancelled = await handleReservationsAdminApi(
      adminRequest(`?eventSlug=${SLUG}&id=${id}`, "PATCH", { status: "cancelled" })
    );
    expect(cancelled.status).toBe(200);
    const row = database
      .prepare("SELECT status, status_locked FROM reservations WHERE id = ?")
      .get(id);
    expect(row).toEqual({ status: "cancelled", status_locked: 1 });
  });

  it("verrouille le statut forcé d'une réservation HelloAsso puis le libère avec followHelloAsso", async () => {
    const rateId = addRate(database, { label: "Adulte", priceCents: 1500, helloassoTierId: 11 });
    const id = addReservation(database, {
      rateId,
      origin: "helloasso",
      status: "active",
      paymentStatus: "paid",
      helloassoOrderId: 77,
      helloassoItemId: 770,
    });
    const forced = await handleReservationsAdminApi(
      adminRequest(`?eventSlug=${SLUG}&id=${id}`, "PATCH", { paymentStatus: "offered" })
    );
    expect(forced.status).toBe(200);
    expect(
      database
        .prepare("SELECT payment_status, status_locked FROM reservations WHERE id = ?")
        .get(id)
    ).toEqual({ payment_status: "offered", status_locked: 1 });

    const followed = await handleReservationsAdminApi(
      adminRequest(`?eventSlug=${SLUG}&id=${id}`, "PATCH", { followHelloAsso: true })
    );
    expect(followed.status).toBe(200);
    expect(database.prepare("SELECT status_locked FROM reservations WHERE id = ?").get(id)).toEqual(
      { status_locked: 0 }
    );
  });

  it("refuse un identifiant non strictement numérique comme « 10e-1 »", async () => {
    const response = await handleReservationsAdminApi(
      adminRequest(`?eventSlug=${SLUG}&id=10e-1`, "PATCH", { comment: "x" })
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Identifiant invalide." });
  });

  it("exporte les réservations en CSV avec BOM, séparateur « ; » et formules neutralisées", async () => {
    const rateId = addRate(database, { label: "Adulte", priceCents: 1500 });
    addReservation(database, {
      rateId,
      lastName: "=CMD()",
      origin: "admin",
      paymentStatus: "paid",
      paymentMeans: "card",
    });
    const response = await handleReservationsAdminApi(
      adminRequest(`?eventSlug=${SLUG}&action=export&type=reservations`)
    );
    expect(response.status).toBe(200);
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = Buffer.from(bytes.slice(3)).toString("utf8");
    expect(text).toContain("Date;Statut;Type");
    expect(text).toContain("'=CMD()");
  });

  it("refuse un type d'export inconnu et accepte le bilan", async () => {
    const invalid = await handleReservationsAdminApi(
      adminRequest(`?eventSlug=${SLUG}&action=export&type=autre`)
    );
    expect(invalid.status).toBe(400);
    const bilan = await handleReservationsAdminApi(
      adminRequest(`?eventSlug=${SLUG}&action=export&type=bilan`)
    );
    expect(bilan.status).toBe(200);
    expect(bilan.headers.get("Content-Type")).toContain("text/csv");
  });

  it("l'export CSV des réservations contient le prix initial, la réduction et le code promo", async () => {
    const rateId = addRate(database, { label: "Adulte", priceCents: 1500 });
    addReservation(database, {
      rateId,
      unitPriceCents: 1200,
      initialPriceCents: 1500,
      discountCode: "PROMO10",
      origin: "helloasso",
      helloassoOrderId: 1,
      helloassoItemId: 10,
    });
    const response = await handleReservationsAdminApi(
      adminRequest(`?eventSlug=${SLUG}&action=export&type=reservations`)
    );
    expect(response.status).toBe(200);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const text = Buffer.from(bytes.slice(3)).toString("utf8");
    expect(text).toContain("Prix initial (€);Réduction (€);Code promo");
    expect(text).toContain('"12,00";"15,00";"3,00";PROMO10');
  });

  it("l'export bilan contient la ligne « Réductions accordées »", async () => {
    const rateId = addRate(database, { label: "Adulte", priceCents: 1500 });
    addReservation(database, {
      rateId,
      unitPriceCents: 1200,
      initialPriceCents: 1500,
      discountCode: "PROMO10",
      origin: "helloasso",
      helloassoOrderId: 1,
      helloassoItemId: 10,
    });
    const response = await handleReservationsAdminApi(
      adminRequest(`?eventSlug=${SLUG}&action=export&type=bilan`)
    );
    expect(response.status).toBe(200);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const text = Buffer.from(bytes.slice(3)).toString("utf8");
    expect(text).toContain("Réductions accordées;Codes promo;1 place à prix réduit");
    expect(text).toContain("3,00");
  });

  it("laisse la Rencontre d'Harmonies passer par son propre code, pas le module générique", async () => {
    const response = await handleReservationsAdminApi(
      adminRequest("?eventSlug=rencontre-harmonies-2026")
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    // Forme historique de l'API de la Rencontre : `stats` + `reservations`, pas `dashboard`.
    expect(body).toHaveProperty("stats");
    expect(body).toHaveProperty("reservations");
    expect(body).not.toHaveProperty("dashboard");
  });
});
