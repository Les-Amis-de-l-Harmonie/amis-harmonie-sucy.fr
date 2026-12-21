// @vitest-environment node
import { Buffer } from "node:buffer";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { handleReservationsAdminApi } from "../admin/reservations";
import { handleReservationCheckinsApi } from "../admin/reservation-checkins";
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

/** Événement générique gratuit (pas de formulaire public, donc servi par le module générique). */
function addFreeGenericEvent(database: DatabaseSync, slug: string): void {
  database
    .prepare(
      `INSERT INTO reservation_events (slug, title, starts_at, place, capacity, kind)
       VALUES (?, 'Concert gratuit', '2027-03-01T18:00:00+01:00', 'Salle test', 50, 'free')`
    )
    .run(slug);
  database
    .prepare(
      `INSERT INTO reservation_rates (event_slug, label, price_cents, sort_order)
       VALUES (?, 'Entrée', 0, 0)`
    )
    .run(slug);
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

  it("la Rencontre d'Harmonies garde une saisie manuelle à l'ancienne (un demandeur, un nombre de personnes)", async () => {
    const response = await handleReservationsAdminApi(
      adminRequest("?eventSlug=rencontre-harmonies-2026", "POST", {
        eventSlug: "rencontre-harmonies-2026",
        lastName: "Lefèvre",
        firstName: "Julie",
        partySize: 3,
      })
    );
    expect(response.status).toBe(201);
    const { id } = (await response.json()) as { id: number };
    const row = database
      .prepare(
        "SELECT origin, party_size, booking_id FROM reservations WHERE id = ? AND event_slug = 'rencontre-harmonies-2026'"
      )
      .get(id);
    expect(row).toEqual({ origin: "admin", party_size: 3, booking_id: null });
  });

  describe("réservation manuelle à plusieurs personnes (migration 0029)", () => {
    function groupRows(bookingId: string) {
      return database
        .prepare(
          `SELECT last_name, first_name, requester_name, email, phone, partner_association,
             dance_club, group_label, comment, payment_status, party_size, unit_price_cents,
             rate_label
           FROM reservations WHERE booking_id = ? ORDER BY id`
        )
        .all(bookingId) as Array<{
        last_name: string;
        first_name: string | null;
        requester_name: string | null;
        email: string | null;
        phone: string | null;
        partner_association: string | null;
        dance_club: string | null;
        group_label: string | null;
        comment: string | null;
        payment_status: string;
        party_size: number;
        unit_price_cents: number;
        rate_label: string;
      }>;
    }

    it("crée une personne par place, avec un groupe commun et les coordonnées sur le principal seulement", async () => {
      const adulte = addRate(database, { label: "Adulte", priceCents: 1500 });
      const enfant = addRate(database, { label: "Enfant", priceCents: 500 });
      const invite = addRate(database, { label: "Invité", priceCents: 0 });

      const response = await handleReservationsAdminApi(
        adminRequest(`?eventSlug=${SLUG}`, "POST", {
          lastName: "Martin",
          firstName: "Camille",
          rateId: adulte,
          email: "camille.martin@example.test",
          phone: "0601020304",
          partnerAssociation: "Club Partenaire",
          danceClub: "Club Danse",
          groupLabel: "Table 5",
          comment: "Allergie noix",
          paymentStatus: "unpaid",
          people: [
            { lastName: "Martin", firstName: "Léo", rateId: enfant },
            { lastName: "Martin", firstName: "Bébé", rateId: invite },
          ],
        })
      );
      expect(response.status).toBe(201);
      const body = (await response.json()) as {
        success: boolean;
        id: number;
        ids: number[];
        bookingId: string;
      };
      expect(body.success).toBe(true);
      expect(body.ids).toHaveLength(3);
      expect(body.id).toBe(body.ids[0]);
      expect(body.bookingId).toEqual(expect.any(String));

      const rows = groupRows(body.bookingId);
      expect(rows).toHaveLength(3);
      // Même groupe, même demandeur, mêmes informations communes.
      for (const row of rows) {
        expect(row.requester_name).toBe("Camille Martin");
        expect(row.group_label).toBe("Table 5");
        expect(row.partner_association).toBe("Club Partenaire");
        expect(row.dance_club).toBe("Club Danse");
        expect(row.party_size).toBe(1);
      }
      // E-mail, téléphone, commentaire : seulement sur la personne principale.
      expect(rows[0]).toMatchObject({
        first_name: "Camille",
        email: "camille.martin@example.test",
        phone: "0601020304",
        comment: "Allergie noix",
        payment_status: "unpaid",
        unit_price_cents: 1500,
      });
      expect(rows[1]).toMatchObject({
        first_name: "Léo",
        email: null,
        phone: null,
        comment: null,
        payment_status: "unpaid",
        unit_price_cents: 500,
      });
      // Place à 0 € : « Offert » même si le reste du groupe est « Non payé ».
      expect(rows[2]).toMatchObject({
        first_name: "Bébé",
        email: null,
        payment_status: "offered",
        unit_price_cents: 0,
      });
    });

    it("sans « people » ni « joinReservationId », garde le comportement d'avant (une ligne, pas de groupe)", async () => {
      const rateId = addRate(database, { label: "Adulte", priceCents: 1500 });
      const response = await handleReservationsAdminApi(
        adminRequest(`?eventSlug=${SLUG}`, "POST", {
          lastName: "Dupont",
          requesterName: "M. Dupont",
          rateId,
          partySize: 4,
          paymentStatus: "unpaid",
        })
      );
      expect(response.status).toBe(201);
      const body = (await response.json()) as {
        id: number;
        ids: number[];
        bookingId: string | null;
      };
      expect(body.ids).toEqual([body.id]);
      expect(body.bookingId).toBeNull();
      const row = database
        .prepare("SELECT booking_id, party_size, requester_name FROM reservations WHERE id = ?")
        .get(body.id);
      expect(row).toEqual({ booking_id: null, party_size: 4, requester_name: "M. Dupont" });
    });

    it("refuse un nombre de personnes différent de 1 pour un groupe (« people » ou rattachement)", async () => {
      const rateId = addRate(database, { label: "Adulte", priceCents: 1500 });
      const withPeople = await handleReservationsAdminApi(
        adminRequest(`?eventSlug=${SLUG}`, "POST", {
          lastName: "Martin",
          rateId,
          partySize: 2,
          people: [{ lastName: "Martin", rateId }],
        })
      );
      expect(withPeople.status).toBe(400);
      expect(
        ((await withPeople.json()) as { fields: Record<string, string> }).fields
      ).toHaveProperty("partySize");

      const targetId = addReservation(database, { rateId, origin: "admin", lastName: "Cible" });
      const withJoin = await handleReservationsAdminApi(
        adminRequest(`?eventSlug=${SLUG}`, "POST", {
          lastName: "Martin",
          rateId,
          partySize: 2,
          joinReservationId: targetId,
        })
      );
      expect(withJoin.status).toBe(400);
      expect(((await withJoin.json()) as { fields: Record<string, string> }).fields).toHaveProperty(
        "partySize"
      );
    });

    it("ne compte aucune place ni montant en double pour un groupe", async () => {
      const adulte = addRate(database, { label: "Adulte", priceCents: 1500 });
      const enfant = addRate(database, { label: "Enfant", priceCents: 500 });
      const created = await handleReservationsAdminApi(
        adminRequest(`?eventSlug=${SLUG}`, "POST", {
          lastName: "Martin",
          firstName: "Camille",
          rateId: adulte,
          paymentStatus: "paid",
          paymentMeans: "cash",
          people: [{ lastName: "Martin", firstName: "Léo", rateId: enfant, unitPriceCents: 300 }],
        })
      );
      expect(created.status).toBe(201);

      const overview = await handleReservationsAdminApi(adminRequest(`?eventSlug=${SLUG}`));
      const body = (await overview.json()) as {
        dashboard: {
          reservedPlaces: number;
          byRequester: Array<{ name: string; places: number; paidCents: number }>;
          byRate: Array<{ label: string; places: number; amountCents: number }>;
        };
      };
      expect(body.dashboard.reservedPlaces).toBe(2);
      expect(body.dashboard.byRequester).toHaveLength(1);
      expect(body.dashboard.byRequester[0]).toMatchObject({
        name: "Camille Martin",
        places: 2,
        paidCents: 1800,
      });
      const byRateMap = Object.fromEntries(body.dashboard.byRate.map((line) => [line.label, line]));
      expect(byRateMap.Adulte).toMatchObject({ places: 1, amountCents: 1500 });
      expect(byRateMap.Enfant).toMatchObject({ places: 1, amountCents: 300 });
    });

    it("n'insère aucune ligne si le tarif d'une personne est introuvable", async () => {
      const adulte = addRate(database, { label: "Adulte", priceCents: 1500 });
      const before = database.prepare("SELECT COUNT(*) AS n FROM reservations").get() as {
        n: number;
      };
      const response = await handleReservationsAdminApi(
        adminRequest(`?eventSlug=${SLUG}`, "POST", {
          lastName: "Martin",
          rateId: adulte,
          people: [{ lastName: "Léo", rateId: 999999 }],
        })
      );
      expect(response.status).toBe(400);
      const fields = ((await response.json()) as { fields: Record<string, string> }).fields;
      expect(fields.people).toBeDefined();
      const after = database.prepare("SELECT COUNT(*) AS n FROM reservations").get() as {
        n: number;
      };
      expect(after).toEqual(before);
    });

    it("refuse plus de 30 personnes supplémentaires et un nom vide", async () => {
      const rateId = addRate(database, { label: "Adulte", priceCents: 1500 });
      const tooMany = await handleReservationsAdminApi(
        adminRequest(`?eventSlug=${SLUG}`, "POST", {
          lastName: "Martin",
          rateId,
          people: Array.from({ length: 31 }, (_, index) => ({
            lastName: `Personne${index}`,
            rateId,
          })),
        })
      );
      expect(tooMany.status).toBe(400);

      const emptyName = await handleReservationsAdminApi(
        adminRequest(`?eventSlug=${SLUG}`, "POST", {
          lastName: "Martin",
          rateId,
          people: [{ lastName: "", rateId }],
        })
      );
      expect(emptyName.status).toBe(400);
    });

    it("rattache une personne à une réservation manuelle sans groupe : elle reçoit un booking_id et son nom comme demandeur", async () => {
      const rateId = addRate(database, { label: "Adulte", priceCents: 1500 });
      const targetResult = database
        .prepare(
          `INSERT INTO reservations (
            event_slug, last_name, first_name, party_size, status, origin, payment_status,
            rate_id, rate_label, unit_price_cents, reserved_at
          ) VALUES (?, 'Dupont', 'Alex', 1, 'active', 'admin', 'paid', ?, 'Adulte', 1500,
            strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))`
        )
        .run(SLUG, rateId);
      const targetId = Number(targetResult.lastInsertRowid);

      const response = await handleReservationsAdminApi(
        adminRequest(`?eventSlug=${SLUG}`, "POST", {
          lastName: "Voisin",
          rateId,
          paymentStatus: "paid",
          paymentMeans: "cash",
          joinReservationId: targetId,
        })
      );
      expect(response.status).toBe(201);
      const body = (await response.json()) as { bookingId: string };

      const target = database
        .prepare("SELECT booking_id, requester_name FROM reservations WHERE id = ?")
        .get(targetId);
      expect(target).toEqual({ booking_id: body.bookingId, requester_name: "Alex Dupont" });

      const joined = database
        .prepare(
          "SELECT booking_id, requester_name, last_name FROM reservations WHERE last_name = 'Voisin'"
        )
        .get();
      expect(joined).toEqual({
        booking_id: body.bookingId,
        requester_name: "Alex Dupont",
        last_name: "Voisin",
      });
    });

    it("refuse de rattacher à une commande HelloAsso, à un autre événement, à une réservation anonymisée ou inconnue", async () => {
      const rateId = addRate(database, { label: "Adulte", priceCents: 1500 });
      const helloassoId = addReservation(database, {
        rateId,
        origin: "helloasso",
        helloassoOrderId: 1,
        helloassoItemId: 1,
      });
      const helloassoJoin = await handleReservationsAdminApi(
        adminRequest(`?eventSlug=${SLUG}`, "POST", {
          lastName: "Voisin",
          rateId,
          joinReservationId: helloassoId,
        })
      );
      expect(helloassoJoin.status).toBe(409);

      const otherEventResult = database
        .prepare(
          `INSERT INTO reservations (
            event_slug, last_name, party_size, status, origin, payment_status,
            rate_label, unit_price_cents, reserved_at
          ) VALUES ('rencontre-harmonies-2026', 'Ailleurs', 1, 'active', 'admin', 'paid',
            'Entrée gratuite', 0, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))`
        )
        .run();
      const otherEventId = Number(otherEventResult.lastInsertRowid);
      const otherEventJoin = await handleReservationsAdminApi(
        adminRequest(`?eventSlug=${SLUG}`, "POST", {
          lastName: "Voisin",
          rateId,
          joinReservationId: otherEventId,
        })
      );
      expect(otherEventJoin.status).toBe(404);

      const anonymizedId = addReservation(database, { rateId, origin: "admin" });
      database
        .prepare("UPDATE reservations SET anonymized_at = datetime('now') WHERE id = ?")
        .run(anonymizedId);
      const anonymizedJoin = await handleReservationsAdminApi(
        adminRequest(`?eventSlug=${SLUG}`, "POST", {
          lastName: "Voisin",
          rateId,
          joinReservationId: anonymizedId,
        })
      );
      expect(anonymizedJoin.status).toBe(404);

      const unknownJoin = await handleReservationsAdminApi(
        adminRequest(`?eventSlug=${SLUG}`, "POST", {
          lastName: "Voisin",
          rateId,
          joinReservationId: 999999,
        })
      );
      expect(unknownJoin.status).toBe(404);
    });

    it("ne modifie pas la réservation cible d'un rattachement si une autre personne échoue", async () => {
      const rateId = addRate(database, { label: "Adulte", priceCents: 1500 });
      const targetId = addReservation(database, { rateId, origin: "admin", lastName: "Cible" });
      const response = await handleReservationsAdminApi(
        adminRequest(`?eventSlug=${SLUG}`, "POST", {
          lastName: "Voisin",
          rateId: 999999,
          joinReservationId: targetId,
        })
      );
      expect(response.status).toBe(400);
      const target = database
        .prepare("SELECT booking_id, requester_name FROM reservations WHERE id = ?")
        .get(targetId);
      expect(target).toEqual({ booking_id: null, requester_name: null });
      const extraRows = database
        .prepare("SELECT COUNT(*) AS n FROM reservations WHERE last_name = 'Voisin'")
        .get();
      expect(extraRows).toEqual({ n: 0 });
    });

    it("l'aperçu d'une réservation d'un groupe liste les autres personnes, jamais celles d'un autre événement", async () => {
      const rateId = addRate(database, { label: "Adulte", priceCents: 1500 });
      const created = await handleReservationsAdminApi(
        adminRequest(`?eventSlug=${SLUG}`, "POST", {
          lastName: "Martin",
          firstName: "Camille",
          rateId,
          people: [{ lastName: "Martin", firstName: "Léo", rateId }],
        })
      );
      const { ids, bookingId } = (await created.json()) as { ids: number[]; bookingId: string };

      // Même booking_id dans un autre événement : ne doit jamais apparaître.
      database
        .prepare(
          `INSERT INTO reservations (
            event_slug, last_name, party_size, status, origin, payment_status,
            rate_label, unit_price_cents, booking_id, reserved_at
          ) VALUES ('rencontre-harmonies-2026', 'Intrus', 1, 'active', 'admin', 'paid',
            'Entrée gratuite', 0, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))`
        )
        .run(bookingId);

      const detail = await handleReservationsAdminApi(
        adminRequest(`?eventSlug=${SLUG}&action=detail&id=${ids[0]}`)
      );
      expect(detail.status).toBe(200);
      const body = (await detail.json()) as {
        companions: Array<{ id: number; lastName: string | null }>;
      };
      expect(body.companions).toHaveLength(1);
      expect(body.companions[0]).toMatchObject({ id: ids[1], lastName: "Martin" });
      expect(body.companions.some((companion) => companion.lastName === "Intrus")).toBe(false);
    });

    it("renomme la personne principale d'un groupe : le demandeur des autres personnes suit", async () => {
      const rateId = addRate(database, { label: "Adulte", priceCents: 1500 });
      const created = await handleReservationsAdminApi(
        adminRequest(`?eventSlug=${SLUG}`, "POST", {
          lastName: "Martin",
          firstName: "Camille",
          rateId,
          people: [{ lastName: "Martin", firstName: "Léo", rateId }],
        })
      );
      const { ids, bookingId } = (await created.json()) as { ids: number[]; bookingId: string };

      const renamed = await handleReservationsAdminApi(
        adminRequest(`?eventSlug=${SLUG}&id=${ids[0]}`, "PATCH", { lastName: "Lemoine" })
      );
      expect(renamed.status).toBe(200);
      const rows = groupRows(bookingId);
      expect(rows.map((row) => row.requester_name)).toEqual(["Camille Lemoine", "Camille Lemoine"]);
    });

    it("force le prix à 0 et le paiement à « aucun » pour un événement gratuit", async () => {
      const freeSlug = "concert-gratuit-2027-test";
      addFreeGenericEvent(database, freeSlug);
      const rateId = database
        .prepare("SELECT id FROM reservation_rates WHERE event_slug = ?")
        .get(freeSlug) as { id: number };
      const response = await handleReservationsAdminApi(
        adminRequest(`?eventSlug=${freeSlug}`, "POST", {
          lastName: "Martin",
          rateId: rateId.id,
          unitPriceCents: 1000,
          paymentStatus: "paid",
          people: [
            { lastName: "Martin", firstName: "Léo", rateId: rateId.id, unitPriceCents: 500 },
          ],
        })
      );
      expect(response.status).toBe(201);
      const { bookingId } = (await response.json()) as { bookingId: string };
      const rows = groupRows(bookingId);
      for (const row of rows) {
        expect(row.unit_price_cents).toBe(0);
        expect(row.payment_status).toBe("none");
      }
    });

    it("l'annulation ou la suppression d'une personne du groupe ne touche pas les autres", async () => {
      const rateId = addRate(database, { label: "Adulte", priceCents: 1500 });
      const created = await handleReservationsAdminApi(
        adminRequest(`?eventSlug=${SLUG}`, "POST", {
          lastName: "Martin",
          firstName: "Camille",
          rateId,
          paymentStatus: "paid",
          paymentMeans: "cash",
          people: [
            { lastName: "Martin", firstName: "Léo", rateId },
            { lastName: "Martin", firstName: "Zoé", rateId },
          ],
        })
      );
      const { ids } = (await created.json()) as { ids: number[] };

      const cancelled = await handleReservationsAdminApi(
        adminRequest(`?eventSlug=${SLUG}&id=${ids[1]}`, "PATCH", { status: "cancelled" })
      );
      expect(cancelled.status).toBe(200);

      const deleted = await handleReservationsAdminApi(
        adminRequest(`?eventSlug=${SLUG}&id=${ids[2]}`, "DELETE")
      );
      expect(deleted.status).toBe(200);

      const remaining = database
        .prepare("SELECT id, status, payment_status FROM reservations WHERE id = ?")
        .get(ids[0]);
      expect(remaining).toEqual({ id: ids[0], status: "active", payment_status: "paid" });
      expect(
        database.prepare("SELECT id FROM reservations WHERE id = ?").get(ids[2])
      ).toBeUndefined();
    });

    it("l'export CSV des réservations porte le groupe en colonne « Groupe »", async () => {
      const rateId = addRate(database, { label: "Adulte", priceCents: 1500 });
      const created = await handleReservationsAdminApi(
        adminRequest(`?eventSlug=${SLUG}`, "POST", {
          lastName: "Martin",
          firstName: "Camille",
          rateId,
          people: [{ lastName: "Martin", firstName: "Léo", rateId }],
        })
      );
      const { bookingId } = (await created.json()) as { bookingId: string };
      const response = await handleReservationsAdminApi(
        adminRequest(`?eventSlug=${SLUG}&action=export&type=reservations`)
      );
      const bytes = new Uint8Array(await response.arrayBuffer());
      const text = Buffer.from(bytes.slice(3)).toString("utf8");
      expect(text).toContain("Groupe");
      expect(text).toContain(`Groupe ${bookingId.slice(0, 8)}`);
    });

    it("le pointage liste chaque personne du groupe avec le demandeur principal et une place", async () => {
      const rateId = addRate(database, { label: "Adulte", priceCents: 1500 });
      await handleReservationsAdminApi(
        adminRequest(`?eventSlug=${SLUG}`, "POST", {
          lastName: "Martin",
          firstName: "Camille",
          rateId,
          people: [{ lastName: "Martin", firstName: "Léo", rateId }],
        })
      );
      const response = await handleReservationCheckinsApi(
        new Request(`https://test.local/api/admin/reservation-checkins?eventSlug=${SLUG}`)
      );
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        reservations: Array<{
          lastName: string | null;
          requesterName: string | null;
          partySize: number;
        }>;
      };
      const group = body.reservations.filter((reservation) => reservation.lastName === "Martin");
      expect(group).toHaveLength(2);
      for (const reservation of group) {
        expect(reservation.requesterName).toBe("Camille Martin");
        expect(reservation.partySize).toBe(1);
      }
    });
  });
});
