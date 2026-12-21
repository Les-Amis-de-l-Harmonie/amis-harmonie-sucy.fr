// @vitest-environment node
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SLUG = "sucy-dansant-2027";

function apply(database: DatabaseSync, file: string): void {
  database.exec(readFileSync(`migrations/${file}`, "utf8"));
}

/** Réservations fictives, antérieures à 0029 : une HelloAsso, une saisie manuelle. */
function seedBeforeBookingGroups(database: DatabaseSync): void {
  database
    .prepare(
      `INSERT INTO reservations (
        event_slug, last_name, first_name, party_size, status, origin, payment_status,
        rate_label, unit_price_cents, requester_name, group_label, comment, reserved_at
      ) VALUES
        (?, 'Martin', 'Camille', 1, 'active', 'helloasso', 'paid', 'Adulte', 1200,
         NULL, NULL, NULL, '2027-01-10T18:00:00.000Z'),
        (?, 'Dupont', NULL, 3, 'active', 'admin', 'paid', 'Adulte', 1500,
         'Dupont', 'Table 2', 'VIP', '2027-01-10T18:00:00.000Z')`
    )
    .run(SLUG, SLUG);
}

describe("migration 0029 : colonne booking_id pour les réservations manuelles groupées", () => {
  let database: DatabaseSync;

  beforeEach(() => {
    database = new DatabaseSync(":memory:");
    apply(database, "0015_create_free_reservations.sql");
    apply(database, "0016_create_free_reservation_checkins.sql");
    apply(database, "0027_generic_reservations_helloasso.sql");
    apply(database, "0028_reservation_discount_codes.sql");
    seedBeforeBookingGroups(database);
  });

  afterEach(() => {
    database.close();
  });

  it("ajoute booking_id, nul pour toutes les réservations existantes", () => {
    apply(database, "0029_reservation_booking_groups.sql");
    const rows = database.prepare("SELECT booking_id FROM reservations ORDER BY id").all();
    expect(rows).toEqual([{ booking_id: null }, { booking_id: null }]);
  });

  it("ne change aucun autre champ ni aucun compte", () => {
    const columns = `id, event_slug, last_name, first_name, party_size, status, origin,
      payment_status, rate_label, unit_price_cents, requester_name, group_label, comment,
      reserved_at`;
    const before = database.prepare(`SELECT ${columns} FROM reservations ORDER BY id`).all();
    const countBefore = database.prepare("SELECT COUNT(*) AS n FROM reservations").get() as {
      n: number;
    };
    apply(database, "0029_reservation_booking_groups.sql");
    const after = database.prepare(`SELECT ${columns} FROM reservations ORDER BY id`).all();
    const countAfter = database.prepare("SELECT COUNT(*) AS n FROM reservations").get() as {
      n: number;
    };
    expect(after).toEqual(before);
    expect(countAfter).toEqual(countBefore);
  });
});
