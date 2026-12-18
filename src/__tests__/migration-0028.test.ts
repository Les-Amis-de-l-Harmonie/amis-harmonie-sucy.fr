// @vitest-environment node
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SLUG = "sucy-dansant-2027";

function apply(database: DatabaseSync, file: string): void {
  database.exec(readFileSync(`migrations/${file}`, "utf8"));
}

/** Commande, articles et réservations HelloAsso fictifs, antérieurs à 0028. */
function seedBeforeDiscountCodes(database: DatabaseSync): void {
  database
    .prepare(
      `INSERT INTO helloasso_orders (
        id, form_slug, form_type, order_date, total_cents, discount_cents, payer_first_name,
        payer_last_name, payer_email, content_hash, synced_at
      ) VALUES (3001, ?, 'Event', '2027-01-10T18:00:00.000Z', 1200, 0, 'Camille', 'Martin',
        'camille.martin@example.test', 'hash', '2027-01-10T19:00:00.000Z')`
    )
    .run("the-dansant-2027-sucy-en-brie");
  database
    .prepare(
      `INSERT INTO helloasso_items (
        id, order_id, name, tier_id, type, state, amount_cents, initial_amount_cents, synced_at
      ) VALUES
        (7001, 3001, 'Adulte', 21, 'Registration', 'Processed', 1200, 1500, '2027-01-10T19:00:00.000Z'),
        (7002, 3001, 'Enfant', 22, 'Registration', 'Processed', 500, NULL, '2027-01-10T19:00:00.000Z')`
    )
    .run();
  database
    .prepare(
      `INSERT INTO reservations (
        event_slug, last_name, first_name, party_size, status, origin, payment_status,
        rate_label, unit_price_cents, helloasso_item_id, helloasso_order_id, reserved_at
      ) VALUES
        (?, 'Martin', 'Camille', 1, 'active', 'helloasso', 'paid', 'Adulte', 1200, 7001, 3001,
         '2027-01-10T18:00:00.000Z'),
        (?, 'Martin', 'Léo', 1, 'active', 'helloasso', 'paid', 'Enfant', 500, 7002, 3001,
         '2027-01-10T18:00:00.000Z'),
        (?, 'Dupont', NULL, 1, 'active', 'admin', 'paid', 'Adulte', 1500, NULL, NULL,
         '2027-01-10T18:00:00.000Z')`
    )
    .run(SLUG, SLUG, SLUG);
}

describe("migration 0028 : remplissage du prix initial depuis helloasso_items", () => {
  let database: DatabaseSync;

  beforeEach(() => {
    database = new DatabaseSync(":memory:");
    apply(database, "0015_create_free_reservations.sql");
    apply(database, "0016_create_free_reservation_checkins.sql");
    apply(database, "0027_generic_reservations_helloasso.sql");
    seedBeforeDiscountCodes(database);
  });

  afterEach(() => {
    database.close();
  });

  it("remplit initial_price_cents depuis helloasso_items.initial_amount_cents pour une réservation HelloAsso", () => {
    apply(database, "0028_reservation_discount_codes.sql");
    const row = database
      .prepare("SELECT initial_price_cents FROM reservations WHERE helloasso_item_id = 7001")
      .get();
    expect(row).toEqual({ initial_price_cents: 1500 });
  });

  it("laisse initial_price_cents nul quand l'article HelloAsso n'a pas de prix initial", () => {
    apply(database, "0028_reservation_discount_codes.sql");
    const row = database
      .prepare("SELECT initial_price_cents FROM reservations WHERE helloasso_item_id = 7002")
      .get();
    expect(row).toEqual({ initial_price_cents: null });
  });

  it("laisse initial_price_cents nul pour une saisie manuelle", () => {
    apply(database, "0028_reservation_discount_codes.sql");
    const row = database
      .prepare("SELECT initial_price_cents FROM reservations WHERE helloasso_item_id IS NULL")
      .get();
    expect(row).toEqual({ initial_price_cents: null });
  });

  it("ne change aucun autre champ ni aucun compte", () => {
    const before = database
      .prepare(
        `SELECT id, event_slug, last_name, first_name, party_size, status, origin, payment_status,
           rate_label, unit_price_cents, helloasso_item_id, helloasso_order_id, reserved_at
         FROM reservations ORDER BY id`
      )
      .all();
    const countBefore = database.prepare("SELECT COUNT(*) AS n FROM reservations").get() as {
      n: number;
    };
    apply(database, "0028_reservation_discount_codes.sql");
    const after = database
      .prepare(
        `SELECT id, event_slug, last_name, first_name, party_size, status, origin, payment_status,
           rate_label, unit_price_cents, helloasso_item_id, helloasso_order_id, reserved_at
         FROM reservations ORDER BY id`
      )
      .all();
    expect(after).toEqual(before);
    const countAfter = database.prepare("SELECT COUNT(*) AS n FROM reservations").get() as {
      n: number;
    };
    expect(countAfter).toEqual(countBefore);
  });
});
