// @vitest-environment node
import { DatabaseSync } from "node:sqlite";
import type { D1Database } from "@cloudflare/workers-types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createD1Database } from "@/app/api/__tests__/d1-adapter";
import { applyReservationMigrations } from "@/__tests__/reservation-db";
import { ingestOrders, ingestPayments, normalizeOrder, toIsoUtc } from "../ingest";
import type { HaOrder, HaPayment } from "../types";

function createDatabase(): DatabaseSync {
  const database = new DatabaseSync(":memory:");
  applyReservationMigrations(database);
  return database;
}

function makeOrder(overrides: Partial<HaOrder> = {}): HaOrder {
  return {
    id: 1001,
    date: "2027-01-10T18:00:00.000+01:00",
    formSlug: "the-dansant-2027-sucy-en-brie",
    formType: "Event",
    amount: { total: 1700, discount: 0 },
    payer: { firstName: "Camille", lastName: "Martin", email: "camille.martin@example.test" },
    items: [
      {
        id: 5001,
        name: "Adulte",
        tierId: 11,
        type: "Registration",
        state: "Processed",
        amount: 1500,
        user: { firstName: "Camille", lastName: "Martin" },
        customFields: [{ name: "Email", answer: "camille.martin@example.test" }],
      },
      {
        id: 5002,
        name: "Enfant",
        tierId: 12,
        type: "Registration",
        state: "Processed",
        amount: 200,
        user: { firstName: "Léo", lastName: "Martin" },
      },
    ],
    payments: [
      {
        id: 9001,
        amount: 1700,
        amountTip: 150,
        date: "2027-01-10T18:00:05.000+01:00",
        state: "Authorized",
        paymentMeans: "Card",
        refundOperations: [],
        meta: { updatedAt: "2027-01-10T18:00:05.000+01:00" },
      },
    ],
    meta: {
      createdAt: "2027-01-10T18:00:00.000+01:00",
      updatedAt: "2027-01-10T18:00:00.000+01:00",
    },
    ...overrides,
  };
}

function tableColumns(database: DatabaseSync, table: string): string[] {
  return (database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>)
    .map((row) => row.name)
    .sort();
}

describe("toIsoUtc", () => {
  it("convertit une date HelloAsso avec décalage en ISO UTC", () => {
    expect(toIsoUtc("2027-01-10T18:00:00.000+01:00")).toBe("2027-01-10T17:00:00.000Z");
  });

  it("renvoie null pour une valeur illisible ou absente", () => {
    expect(toIsoUtc("pas une date")).toBeNull();
    expect(toIsoUtc(null)).toBeNull();
    expect(toIsoUtc(undefined)).toBeNull();
    expect(toIsoUtc(42)).toBeNull();
  });
});

describe("normalizeOrder", () => {
  it("rejette une commande sans identifiant, sans formulaire ou de type inconnu", () => {
    expect(normalizeOrder(makeOrder({ id: undefined }))).toBeNull();
    expect(normalizeOrder(makeOrder({ formSlug: null }))).toBeNull();
    expect(normalizeOrder(makeOrder({ formType: "NotAType" }))).toBeNull();
  });

  it("normalise une commande valide avec ses articles et paiements triés par identifiant", () => {
    const order = makeOrder();
    const normalized = normalizeOrder(order);
    expect(normalized?.id).toBe(1001);
    expect(normalized?.items.map((item) => item.id)).toEqual([5001, 5002]);
    expect(normalized?.payments[0]?.tip).toBe(150);
    expect(normalized?.payments[0]?.amount).toBe(1700);
  });
});

describe("ingestOrders", () => {
  let database: DatabaseSync;
  let db: D1Database;

  beforeEach(() => {
    database = createDatabase();
    db = createD1Database(database) as unknown as D1Database;
  });

  afterEach(() => {
    database.close();
  });

  it("insère une commande, ses articles, ses paiements et son pourboire séparément", async () => {
    const result = await ingestOrders(db, [makeOrder()], "2027-01-10T19:00:00.000Z");
    expect(result).toEqual({ read: 1, changed: 1, orderIds: [1001], missingOrderIds: [] });

    const order = database.prepare("SELECT * FROM helloasso_orders WHERE id = 1001").get() as {
      total_cents: number;
      payer_email: string;
    };
    expect(order.total_cents).toBe(1700);
    expect(order.payer_email).toBe("camille.martin@example.test");

    const items = database
      .prepare(
        "SELECT id, name, amount_cents FROM helloasso_items WHERE order_id = 1001 ORDER BY id"
      )
      .all();
    expect(items).toEqual([
      { id: 5001, name: "Adulte", amount_cents: 1500 },
      { id: 5002, name: "Enfant", amount_cents: 200 },
    ]);

    const payment = database
      .prepare("SELECT amount_cents, tip_cents FROM helloasso_payments WHERE id = 9001")
      .get();
    expect(payment).toEqual({ amount_cents: 1700, tip_cents: 150 });
  });

  it("ne change rien à rejouer la même page deux fois (idempotence)", async () => {
    await ingestOrders(db, [makeOrder()], "2027-01-10T19:00:00.000Z");
    const before = database.prepare("SELECT * FROM helloasso_orders WHERE id = 1001").get();
    const result = await ingestOrders(db, [makeOrder()], "2027-01-10T19:30:00.000Z");
    expect(result).toEqual({ read: 1, changed: 0, orderIds: [], missingOrderIds: [] });
    const after = database.prepare("SELECT * FROM helloasso_orders WHERE id = 1001").get();
    expect(after).toEqual(before);
  });

  it("met à jour une commande dont le contenu a changé et retire un article disparu", async () => {
    await ingestOrders(db, [makeOrder()], "2027-01-10T19:00:00.000Z");
    const changedOrder = makeOrder({
      amount: { total: 1500, discount: 0 },
      items: [
        {
          id: 5001,
          name: "Adulte",
          tierId: 11,
          type: "Registration",
          state: "Processed",
          amount: 1500,
          user: { firstName: "Camille", lastName: "Martin" },
        },
      ],
    });
    const result = await ingestOrders(db, [changedOrder], "2027-01-10T20:00:00.000Z");
    expect(result).toEqual({ read: 1, changed: 1, orderIds: [1001], missingOrderIds: [] });
    const order = database
      .prepare("SELECT total_cents FROM helloasso_orders WHERE id = 1001")
      .get() as { total_cents: number };
    expect(order.total_cents).toBe(1500);
    const remainingItemIds = (
      database.prepare("SELECT id FROM helloasso_items WHERE order_id = 1001").all() as Array<{
        id: number;
      }>
    ).map((row) => row.id);
    expect(remainingItemIds).toEqual([5001]);
  });

  it("ingère une commande de plus de 90 articles sans erreur, et rejouer ne change rien", async () => {
    const items = Array.from({ length: 120 }, (_, index) => ({
      id: 6000 + index,
      name: "Adulte",
      tierId: 11,
      type: "Registration",
      state: "Processed",
      amount: 1500,
      user: { firstName: `Prénom${index}`, lastName: `Nom${index}` },
    }));
    const order = makeOrder({ items });
    const result = await ingestOrders(db, [order], "2027-01-10T19:00:00.000Z");
    expect(result).toEqual({ read: 1, changed: 1, orderIds: [1001], missingOrderIds: [] });
    const count = database
      .prepare("SELECT COUNT(*) AS n FROM helloasso_items WHERE order_id = 1001")
      .get() as { n: number };
    expect(count.n).toBe(120);

    const replay = await ingestOrders(db, [order], "2027-01-10T19:30:00.000Z");
    expect(replay).toEqual({ read: 1, changed: 0, orderIds: [], missingOrderIds: [] });
    const countAfter = database
      .prepare("SELECT COUNT(*) AS n FROM helloasso_items WHERE order_id = 1001")
      .get() as { n: number };
    expect(countAfter.n).toBe(120);
  });

  it("enregistre le code promo et le montant de la réduction d'un article", async () => {
    const order = makeOrder({
      items: [
        {
          id: 5001,
          name: "Adulte",
          tierId: 11,
          type: "Registration",
          state: "Processed",
          amount: 1200,
          user: { firstName: "Camille", lastName: "Martin" },
          discount: { code: "PROMO10", amount: 300 },
        },
      ],
    });
    await ingestOrders(db, [order], "2027-01-10T19:00:00.000Z");
    const item = database
      .prepare("SELECT discount_code, discount_cents FROM helloasso_items WHERE id = 5001")
      .get();
    expect(item).toEqual({ discount_code: "PROMO10", discount_cents: 300 });
  });

  it("sans réduction, le code promo est nul et le montant de réduction vaut 0", async () => {
    await ingestOrders(db, [makeOrder()], "2027-01-10T19:00:00.000Z");
    const item = database
      .prepare("SELECT discount_code, discount_cents FROM helloasso_items WHERE id = 5001")
      .get();
    expect(item).toEqual({ discount_code: null, discount_cents: 0 });
  });

  it("un montant de réduction négatif ou non entier devient 0", async () => {
    const order = makeOrder({
      items: [
        {
          id: 5001,
          name: "Adulte",
          tierId: 11,
          type: "Registration",
          state: "Processed",
          amount: 1500,
          user: { firstName: "Camille", lastName: "Martin" },
          discount: { code: "NEGATIF", amount: -500 },
        },
        {
          id: 5002,
          name: "Enfant",
          tierId: 12,
          type: "Registration",
          state: "Processed",
          amount: 200,
          user: { firstName: "Léo", lastName: "Martin" },
          discount: { code: "DECIMAL", amount: 10.5 },
        },
      ],
    });
    await ingestOrders(db, [order], "2027-01-10T19:00:00.000Z");
    const items = database
      .prepare("SELECT id, discount_cents FROM helloasso_items WHERE order_id = 1001 ORDER BY id")
      .all();
    expect(items).toEqual([
      { id: 5001, discount_cents: 0 },
      { id: 5002, discount_cents: 0 },
    ]);
  });

  it("réécrit une commande déjà lue sans code quand l'API renvoie le code (relecture complète)", async () => {
    const withoutDiscount = makeOrder();
    await ingestOrders(db, [withoutDiscount], "2027-01-10T19:00:00.000Z");
    const before = database
      .prepare("SELECT discount_code, discount_cents FROM helloasso_items WHERE id = 5001")
      .get();
    expect(before).toEqual({ discount_code: null, discount_cents: 0 });

    const withDiscount = makeOrder({
      items: [
        {
          id: 5001,
          name: "Adulte",
          tierId: 11,
          type: "Registration",
          state: "Processed",
          amount: 1500,
          user: { firstName: "Camille", lastName: "Martin" },
          customFields: [{ name: "Email", answer: "camille.martin@example.test" }],
          discount: { code: "PROMO10", amount: 300 },
        },
        {
          id: 5002,
          name: "Enfant",
          tierId: 12,
          type: "Registration",
          state: "Processed",
          amount: 200,
          user: { firstName: "Léo", lastName: "Martin" },
        },
      ],
    });
    const result = await ingestOrders(db, [withDiscount], "2027-01-10T20:00:00.000Z");
    expect(result.changed).toBe(1);
    const after = database
      .prepare("SELECT discount_code, discount_cents FROM helloasso_items WHERE id = 5001")
      .get();
    expect(after).toEqual({ discount_code: "PROMO10", discount_cents: 300 });
  });

  it("ne stocke ni adresse postale ni date de naissance du payeur", () => {
    const orderColumns = tableColumns(database, "helloasso_orders");
    expect(orderColumns).toEqual(
      [
        "id",
        "form_slug",
        "form_type",
        "order_date",
        "total_cents",
        "discount_cents",
        "payer_first_name",
        "payer_last_name",
        "payer_email",
        "ha_created_at",
        "ha_updated_at",
        "content_hash",
        "synced_at",
      ].sort()
    );
    for (const forbidden of ["address", "postal", "birth", "naissance", "adresse"]) {
      expect(orderColumns.some((column) => column.includes(forbidden))).toBe(false);
    }
    const itemColumns = tableColumns(database, "helloasso_items");
    for (const forbidden of ["address", "postal", "birth", "naissance", "adresse"]) {
      expect(itemColumns.some((column) => column.includes(forbidden))).toBe(false);
    }
  });
});

describe("ingestPayments", () => {
  let database: DatabaseSync;
  let db: D1Database;

  beforeEach(() => {
    database = createDatabase();
    db = createD1Database(database) as unknown as D1Database;
  });

  afterEach(() => {
    database.close();
  });

  function makePayment(overrides: Partial<HaPayment> = {}): HaPayment {
    return {
      id: 9001,
      amount: 1700,
      amountTip: 150,
      date: "2027-01-10T18:00:05.000+01:00",
      state: "Authorized",
      paymentMeans: "Card",
      meta: { updatedAt: "2027-01-10T18:00:05.000+01:00" },
      order: { id: 1001, formSlug: "the-dansant-2027-sucy-en-brie", formType: "Event" },
      ...overrides,
    };
  }

  it("signale la commande inconnue sans écrire le paiement, puis l'écrit une fois la commande connue", async () => {
    const firstPass = await ingestPayments(db, [makePayment()], "2027-01-10T19:00:00.000Z");
    expect(firstPass.changed).toBe(0);
    expect(firstPass.missingOrderIds).toEqual([1001]);
    expect(
      database.prepare("SELECT id FROM helloasso_payments WHERE id = 9001").get()
    ).toBeUndefined();

    await ingestOrders(db, [makeOrder({ payments: [] })], "2027-01-10T19:05:00.000Z");
    const secondPass = await ingestPayments(db, [makePayment()], "2027-01-10T19:10:00.000Z");
    expect(secondPass.changed).toBe(1);
    expect(secondPass.orderIds).toEqual([1001]);
    expect(
      database.prepare("SELECT id FROM helloasso_payments WHERE id = 9001").get()
    ).toBeTruthy();
  });

  it("est idempotent : rejouer le même paiement ne change rien", async () => {
    await ingestOrders(db, [makeOrder({ payments: [] })], "2027-01-10T19:00:00.000Z");
    await ingestPayments(db, [makePayment()], "2027-01-10T19:10:00.000Z");
    const result = await ingestPayments(db, [makePayment()], "2027-01-10T19:20:00.000Z");
    expect(result.changed).toBe(0);
  });

  it("produit la même empreinte qu'il vienne d'une commande ou de la liste des paiements", async () => {
    await ingestOrders(db, [makeOrder()], "2027-01-10T19:00:00.000Z");
    const result = await ingestPayments(db, [makePayment()], "2027-01-10T19:10:00.000Z");
    expect(result.changed).toBe(0);
  });
});
