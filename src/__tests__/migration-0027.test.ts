// @vitest-environment node
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const RENCONTRE = "rencontre-harmonies-2026";

function apply(database: DatabaseSync, file: string): void {
  database.exec(readFileSync(`migrations/${file}`, "utf8"));
}

function seedFreeReservations(database: DatabaseSync): void {
  database
    .prepare(
      `INSERT INTO free_reservations (
        id, event_slug, last_name, first_name, email, email_normalized, party_size, interests,
        source, newsletter_opt_in, newsletter_consent_at, status
      ) VALUES
        (1, ?, 'Martin', 'Camille', 'camille.martin@example.test', 'camille.martin@example.test', 2,
         '["harmonie-sucy"]', 'affiche', 1, '2026-10-15T10:00:00.000Z', 'active'),
        (2, ?, 'Legrand', 'Paul', 'paul.legrand@example.test', 'paul.legrand@example.test', 3,
         '[]', NULL, 0, NULL, 'cancelled'),
        (3, ?, 'Petit', 'Sophie', 'sophie.petit@example.test', 'sophie.petit@example.test', 1,
         '[]', 'ville', 0, NULL, 'active')`
    )
    .run(RENCONTRE, RENCONTRE, RENCONTRE);
  database
    .prepare(
      `INSERT INTO free_reservation_checkins (id, event_slug, reservation_id, delta, op_id, operator)
       VALUES
         (1, ?, 1, 2, 'op-reservation-1', 'accueil@example.test'),
         (2, ?, 3, 1, 'op-reservation-3', 'accueil@example.test'),
         (3, ?, NULL, 5, 'op-walk-in', 'accueil@example.test')`
    )
    .run(RENCONTRE, RENCONTRE, RENCONTRE);
}

describe("migration 0027 : reprise de la Rencontre d'Harmonies sans perte", () => {
  let database: DatabaseSync;

  beforeEach(() => {
    database = new DatabaseSync(":memory:");
    apply(database, "0015_create_free_reservations.sql");
    apply(database, "0016_create_free_reservation_checkins.sql");
    seedFreeReservations(database);
  });

  afterEach(() => {
    database.close();
  });

  it("copie les réservations avec les mêmes identifiants, comptes et sommes", () => {
    apply(database, "0027_generic_reservations_helloasso.sql");

    const freeCount = database
      .prepare(
        "SELECT COUNT(*) AS n, SUM(party_size) AS seats FROM free_reservations WHERE event_slug = ?"
      )
      .get(RENCONTRE) as { n: number; seats: number };
    const newCount = database
      .prepare(
        "SELECT COUNT(*) AS n, SUM(party_size) AS seats FROM reservations WHERE event_slug = ?"
      )
      .get(RENCONTRE) as { n: number; seats: number };
    expect(newCount).toEqual(freeCount);

    const ids = (
      database
        .prepare("SELECT id FROM reservations WHERE event_slug = ? ORDER BY id")
        .all(RENCONTRE) as Array<{ id: number }>
    ).map((row) => row.id);
    expect(ids).toEqual([1, 2, 3]);

    const row = database.prepare("SELECT * FROM reservations WHERE id = 1").get() as Record<
      string,
      unknown
    >;
    expect(row).toMatchObject({
      last_name: "Martin",
      first_name: "Camille",
      email: "camille.martin@example.test",
      party_size: 2,
      status: "active",
      origin: "web",
      payment_status: "none",
      unit_price_cents: 0,
      email_unique: 1,
    });
    expect(row.rate_label).toBe("Entrée gratuite");
    expect(typeof row.rate_id).toBe("number");

    const cancelled = database.prepare("SELECT status FROM reservations WHERE id = 2").get();
    expect(cancelled).toEqual({ status: "cancelled" });
  });

  it("copie les pointages (y compris les entrées sans réservation) avec les mêmes identifiants et sommes", () => {
    apply(database, "0027_generic_reservations_helloasso.sql");

    const freeSum = database
      .prepare("SELECT SUM(delta) AS total FROM free_reservation_checkins WHERE event_slug = ?")
      .get(RENCONTRE) as { total: number };
    const newSum = database
      .prepare("SELECT SUM(delta) AS total FROM reservation_checkins WHERE event_slug = ?")
      .get(RENCONTRE) as { total: number };
    expect(newSum).toEqual(freeSum);
    expect(newSum.total).toBe(8);

    const ids = database
      .prepare(
        "SELECT id, reservation_id, delta FROM reservation_checkins WHERE event_slug = ? ORDER BY id"
      )
      .all(RENCONTRE) as Array<{ id: number; reservation_id: number | null; delta: number }>;
    expect(ids).toEqual([
      { id: 1, reservation_id: 1, delta: 2 },
      { id: 2, reservation_id: 3, delta: 1 },
      { id: 3, reservation_id: null, delta: 5 },
    ]);
  });

  it("laisse les anciennes tables intactes", () => {
    const before = database.prepare("SELECT * FROM free_reservations ORDER BY id").all();
    apply(database, "0027_generic_reservations_helloasso.sql");
    const after = database.prepare("SELECT * FROM free_reservations ORDER BY id").all();
    expect(after).toEqual(before);
    const checkinsBefore = database
      .prepare("SELECT * FROM free_reservation_checkins ORDER BY id")
      .all();
    expect(checkinsBefore).toHaveLength(3);
  });

  it("sème les deux événements de départ avec leur capacité", () => {
    apply(database, "0027_generic_reservations_helloasso.sql");
    const events = database
      .prepare("SELECT slug, capacity, kind FROM reservation_events ORDER BY slug")
      .all();
    expect(events).toEqual([
      { slug: "rencontre-harmonies-2026", capacity: 513, kind: "free" },
      { slug: "sucy-dansant-2027", capacity: 156, kind: "paid" },
    ]);
  });

  it("démarre avec la synchronisation HelloAsso désactivée", () => {
    apply(database, "0027_generic_reservations_helloasso.sql");
    const state = database.prepare("SELECT mode FROM helloasso_sync_state WHERE id = 1").get();
    expect(state).toEqual({ mode: "off" });
  });

  it("est rejouable sans dupliquer les réservations copiées ni les événements de départ", () => {
    apply(database, "0027_generic_reservations_helloasso.sql");
    apply(database, "0027_generic_reservations_helloasso.sql");
    const count = database
      .prepare("SELECT COUNT(*) AS n FROM reservations WHERE event_slug = ?")
      .get(RENCONTRE) as { n: number };
    expect(count.n).toBe(3);
    const events = database.prepare("SELECT COUNT(*) AS n FROM reservation_events").get() as {
      n: number;
    };
    expect(events.n).toBe(2);
  });
});
