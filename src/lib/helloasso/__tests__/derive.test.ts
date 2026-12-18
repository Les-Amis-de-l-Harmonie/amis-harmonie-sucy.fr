// @vitest-environment node
import { DatabaseSync } from "node:sqlite";
import type { D1Database } from "@cloudflare/workers-types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createD1Database } from "@/app/api/__tests__/d1-adapter";
import { applyReservationMigrations } from "@/__tests__/reservation-db";
import { deriveReservationsForOrders, deriveStatus, readCustomFields } from "../derive";
import { ingestOrders } from "../ingest";
import type { HaOrder } from "../types";

const EVENT_SLUG = "sucy-dansant-2027";

function createDatabase(): DatabaseSync {
  const database = new DatabaseSync(":memory:");
  applyReservationMigrations(database);
  return database;
}

function makeOrder(overrides: Partial<HaOrder> = {}): HaOrder {
  return {
    id: 2001,
    date: "2027-01-10T18:00:00.000+01:00",
    formSlug: "the-dansant-2027-sucy-en-brie",
    formType: "Event",
    amount: { total: 1500, discount: 0 },
    payer: { firstName: "Camille", lastName: "Martin", email: "camille.martin@example.test" },
    items: [
      {
        id: 6001,
        name: "Adulte",
        tierId: 21,
        type: "Registration",
        state: "Processed",
        amount: 1500,
        user: { firstName: "Camille", lastName: "Martin" },
        customFields: [
          { name: "Email", answer: "camille.martin@example.test" },
          { name: "Téléphone", answer: "0601020304" },
          { name: "Nom de l'association partenaire", answer: "Les Amis du Jazz" },
          { name: "Nom de votre club de danse", answer: "Danse Sucy" },
        ],
      },
    ],
    payments: [
      {
        id: 8001,
        amount: 1500,
        amountTip: 0,
        date: "2027-01-10T18:00:05.000+01:00",
        state: "Authorized",
        paymentMeans: "Card",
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

async function ingestAndDerive(db: D1Database, order: HaOrder) {
  const ingested = await ingestOrders(db, [order], "2027-01-10T19:00:00.000Z");
  return deriveReservationsForOrders(
    db,
    ingested.orderIds.length > 0 ? ingested.orderIds : [order.id as number]
  );
}

describe("readCustomFields", () => {
  it("lit l'e-mail, le téléphone, l'association partenaire et le club de danse", () => {
    const fields = readCustomFields(
      JSON.stringify([
        { name: "Email", answer: "a@example.test" },
        { name: "Téléphone portable", answer: "0601020304" },
        { name: "Nom de l'association partenaire", answer: "Les Amis du Jazz" },
        { name: "Club de danse", answer: "Danse Sucy" },
      ])
    );
    expect(fields).toEqual({
      email: "a@example.test",
      phone: "0601020304",
      partnerAssociation: "Les Amis du Jazz",
      danceClub: "Danse Sucy",
    });
  });

  it("renvoie des champs nuls pour un JSON invalide ou vide", () => {
    expect(readCustomFields("pas du json")).toEqual({
      email: null,
      phone: null,
      partnerAssociation: null,
      danceClub: null,
    });
    expect(readCustomFields("[]")).toEqual({
      email: null,
      phone: null,
      partnerAssociation: null,
      danceClub: null,
    });
  });
});

describe("deriveStatus", () => {
  it("renvoie payé pour un article traité et réglé", () => {
    expect(deriveStatus("Processed", 1500, ["Authorized"])).toEqual({
      status: "active",
      paymentStatus: "paid",
    });
  });

  it("renvoie offert pour un article traité à prix nul", () => {
    expect(deriveStatus("Processed", 0, ["Authorized"])).toEqual({
      status: "active",
      paymentStatus: "offered",
    });
  });

  it("renvoie annulé si le paiement est remboursé, même si l'article reste traité", () => {
    expect(deriveStatus("Processed", 1500, ["Refunded"])).toEqual({
      status: "cancelled",
      paymentStatus: "refunded",
    });
    expect(deriveStatus("Processed", 1500, ["Refunding"])).toEqual({
      status: "cancelled",
      paymentStatus: "refunded",
    });
  });

  it("renvoie annulé si l'article est annulé chez HelloAsso", () => {
    expect(deriveStatus("Canceled", 1500, [])).toEqual({
      status: "cancelled",
      paymentStatus: "paid",
    });
    expect(deriveStatus("Deleted", 0, [])).toEqual({
      status: "cancelled",
      paymentStatus: "offered",
    });
  });

  it("renvoie null (pas de réservation) pour un paiement jamais abouti", () => {
    expect(deriveStatus("Refused", 1500, [])).toBeNull();
    expect(deriveStatus("Abandoned", 1500, [])).toBeNull();
    expect(deriveStatus("Unknown", 1500, [])).toBeNull();
  });

  it("renvoie « à confirmer » et jamais « payé » pour un état inconnu", () => {
    expect(deriveStatus("SomethingNew", 1500, [])).toEqual({
      status: "pending",
      paymentStatus: "unpaid",
    });
    expect(deriveStatus(null, 1500, [])).toEqual({ status: "pending", paymentStatus: "unpaid" });
    expect(deriveStatus("SomethingNew", 0, [])).toEqual({
      status: "pending",
      paymentStatus: "offered",
    });
  });
});

describe("deriveReservationsForOrders", () => {
  let database: DatabaseSync;
  let db: D1Database;

  beforeEach(() => {
    database = createDatabase();
    db = createD1Database(database) as unknown as D1Database;
  });

  afterEach(() => {
    database.close();
  });

  it("crée une réservation d'une place par article d'inscription, avec le payeur comme demandeur", async () => {
    const result = await ingestAndDerive(db, makeOrder());
    expect(result.created).toBe(1);
    const reservation = database
      .prepare(
        `SELECT event_slug, origin, status, payment_status, party_size, first_name, last_name,
           email, phone, partner_association, dance_club, requester_name, rate_label,
           unit_price_cents
         FROM reservations WHERE helloasso_item_id = 6001`
      )
      .get();
    expect(reservation).toEqual({
      event_slug: EVENT_SLUG,
      origin: "helloasso",
      status: "active",
      payment_status: "paid",
      party_size: 1,
      first_name: "Camille",
      last_name: "Martin",
      email: "camille.martin@example.test",
      phone: "0601020304",
      partner_association: "Les Amis du Jazz",
      dance_club: "Danse Sucy",
      requester_name: "Camille Martin",
      rate_label: "Adulte",
      unit_price_cents: 1500,
    });
  });

  it("crée automatiquement un tarif inconnu, signalé « à vérifier »", async () => {
    await ingestAndDerive(db, makeOrder());
    const rate = database
      .prepare(
        "SELECT label, price_cents, helloasso_tier_id, needs_review FROM reservation_rates WHERE event_slug = ? AND helloasso_tier_id = 21"
      )
      .get(EVENT_SLUG);
    expect(rate).toEqual({
      label: "Adulte",
      price_cents: 1500,
      helloasso_tier_id: 21,
      needs_review: 1,
    });
  });

  it("ne duplique rien à rejouer la dérivation", async () => {
    await ingestAndDerive(db, makeOrder());
    const second = await ingestAndDerive(db, makeOrder());
    expect(second.created).toBe(0);
    expect(second.updated).toBe(0);
    const count = database
      .prepare("SELECT COUNT(*) AS n FROM reservations WHERE helloasso_item_id = 6001")
      .get() as { n: number };
    expect(count.n).toBe(1);
  });

  it("conserve la table et le commentaire saisis par un admin après une nouvelle synchronisation", async () => {
    await ingestAndDerive(db, makeOrder());
    database
      .prepare(
        "UPDATE reservations SET group_label = 'Table 3', comment = 'Allergie noix' WHERE helloasso_item_id = 6001"
      )
      .run();
    await ingestAndDerive(db, makeOrder({ amount: { total: 1500, discount: 0 } }));
    const row = database
      .prepare("SELECT group_label, comment FROM reservations WHERE helloasso_item_id = 6001")
      .get();
    expect(row).toEqual({ group_label: "Table 3", comment: "Allergie noix" });
  });

  it("empêche la synchronisation de changer un statut verrouillé par un admin", async () => {
    await ingestAndDerive(db, makeOrder());
    database
      .prepare(
        "UPDATE reservations SET status = 'cancelled', payment_status = 'refunded', status_locked = 1 WHERE helloasso_item_id = 6001"
      )
      .run();
    // Le paiement redevient « Authorized » côté HelloAsso : sans le verrou, le statut repasserait à payé.
    await ingestAndDerive(
      db,
      makeOrder({
        items: [
          {
            id: 6001,
            name: "Adulte (modifié)",
            tierId: 21,
            type: "Registration",
            state: "Processed",
            amount: 1500,
            user: { firstName: "Camille", lastName: "Martin" },
          },
        ],
      })
    );
    const row = database
      .prepare(
        "SELECT status, payment_status, rate_label FROM reservations WHERE helloasso_item_id = 6001"
      )
      .get();
    expect(row).toMatchObject({ status: "cancelled", payment_status: "refunded" });
    // Les autres champs (venus de HelloAsso) continuent, eux, d'être mis à jour.
    expect(row).toMatchObject({ rate_label: "Adulte (modifié)" });
  });

  it("reçoit le prix initial fourni par HelloAsso, le code promo et le prix payé", async () => {
    await ingestAndDerive(
      db,
      makeOrder({
        items: [
          {
            id: 6001,
            name: "Adulte",
            tierId: 21,
            type: "Registration",
            state: "Processed",
            amount: 1200,
            initialAmount: 1500,
            user: { firstName: "Camille", lastName: "Martin" },
            discount: { code: "PROMO10", amount: 300 },
          },
        ],
      })
    );
    const row = database
      .prepare(
        "SELECT unit_price_cents, initial_price_cents, discount_code FROM reservations WHERE helloasso_item_id = 6001"
      )
      .get();
    expect(row).toEqual({
      unit_price_cents: 1200,
      initial_price_cents: 1500,
      discount_code: "PROMO10",
    });
  });

  it("sans prix initial fourni par HelloAsso, le prix initial se déduit du prix payé et de la réduction", async () => {
    await ingestAndDerive(
      db,
      makeOrder({
        items: [
          {
            id: 6001,
            name: "Adulte",
            tierId: 21,
            type: "Registration",
            state: "Processed",
            amount: 1200,
            initialAmount: null,
            user: { firstName: "Camille", lastName: "Martin" },
            discount: { code: "PROMO10", amount: 300 },
          },
        ],
      })
    );
    const row = database
      .prepare("SELECT initial_price_cents FROM reservations WHERE helloasso_item_id = 6001")
      .get();
    expect(row).toEqual({ initial_price_cents: 1500 });
  });

  it("met à jour une réservation existante sans code quand le code arrive, sans toucher la table, le commentaire ni un statut verrouillé", async () => {
    await ingestAndDerive(db, makeOrder());
    database
      .prepare(
        `UPDATE reservations SET group_label = 'Table 5', comment = 'VIP',
           status = 'cancelled', payment_status = 'refunded', status_locked = 1
         WHERE helloasso_item_id = 6001`
      )
      .run();
    await ingestAndDerive(
      db,
      makeOrder({
        items: [
          {
            id: 6001,
            name: "Adulte",
            tierId: 21,
            type: "Registration",
            state: "Processed",
            amount: 1500,
            user: { firstName: "Camille", lastName: "Martin" },
            discount: { code: "PROMO10", amount: 300 },
          },
        ],
      })
    );
    const row = database
      .prepare(
        `SELECT group_label, comment, status, payment_status, discount_code, initial_price_cents
         FROM reservations WHERE helloasso_item_id = 6001`
      )
      .get();
    expect(row).toEqual({
      group_label: "Table 5",
      comment: "VIP",
      status: "cancelled",
      payment_status: "refunded",
      discount_code: "PROMO10",
      initial_price_cents: 1800,
    });
  });

  it("rejouer la dérivation avec un code promo déjà connu ne change rien", async () => {
    const orderWithDiscount = makeOrder({
      items: [
        {
          id: 6001,
          name: "Adulte",
          tierId: 21,
          type: "Registration",
          state: "Processed",
          amount: 1200,
          initialAmount: 1500,
          user: { firstName: "Camille", lastName: "Martin" },
          discount: { code: "PROMO10", amount: 300 },
        },
      ],
    });
    await ingestAndDerive(db, orderWithDiscount);
    const second = await ingestAndDerive(db, orderWithDiscount);
    expect(second).toEqual({ created: 0, updated: 0, removed: 0 });
  });

  it("annule la réservation sur remboursement sans la supprimer", async () => {
    await ingestAndDerive(db, makeOrder());
    await ingestAndDerive(
      db,
      makeOrder({
        payments: [
          {
            id: 8001,
            amount: 1500,
            amountTip: 0,
            date: "2027-01-10T18:00:05.000+01:00",
            state: "Refunded",
            paymentMeans: "Card",
            meta: { updatedAt: "2027-01-11T09:00:00.000Z" },
          },
        ],
      })
    );
    const row = database
      .prepare("SELECT status, payment_status FROM reservations WHERE helloasso_item_id = 6001")
      .get();
    expect(row).toEqual({ status: "cancelled", payment_status: "refunded" });
    expect(
      database
        .prepare("SELECT COUNT(*) AS n FROM reservations WHERE helloasso_item_id = 6001")
        .get()
    ).toEqual({ n: 1 });
  });

  it("un remboursement partiel ne bascule pas la commande en bloc : l'état de l'article décide", async () => {
    await ingestOrders(
      db,
      [
        makeOrder({
          payments: [
            {
              id: 8001,
              amount: 1500,
              amountTip: 0,
              date: "2027-01-10T18:00:05.000+01:00",
              state: "Refunded",
              paymentMeans: "Card",
              meta: { updatedAt: "2027-01-10T18:00:05.000+01:00" },
              refundOperations: [
                {
                  id: 1,
                  amount: 500,
                  status: "Processed",
                  meta: { createdAt: "2027-01-11T09:00:00.000Z" },
                },
              ],
            },
          ],
        }),
      ],
      "2027-01-10T19:00:00.000Z"
    );
    await deriveReservationsForOrders(db, [2001]);
    const row = database
      .prepare("SELECT status, payment_status FROM reservations WHERE helloasso_item_id = 6001")
      .get();
    // L'article reste « Processed » : la réservation est toujours payée, pas annulée.
    expect(row).toEqual({ status: "active", payment_status: "paid" });
  });

  it("un remboursement total (lignes de remboursement couvrant tout le montant) annule la réservation", async () => {
    await ingestOrders(
      db,
      [
        makeOrder({
          payments: [
            {
              id: 8001,
              amount: 1500,
              amountTip: 0,
              date: "2027-01-10T18:00:05.000+01:00",
              state: "Refunded",
              paymentMeans: "Card",
              meta: { updatedAt: "2027-01-10T18:00:05.000+01:00" },
              refundOperations: [
                {
                  id: 1,
                  amount: 1500,
                  status: "Processed",
                  meta: { createdAt: "2027-01-11T09:00:00.000Z" },
                },
              ],
            },
          ],
        }),
      ],
      "2027-01-10T19:00:00.000Z"
    );
    await deriveReservationsForOrders(db, [2001]);
    const row = database
      .prepare("SELECT status, payment_status FROM reservations WHERE helloasso_item_id = 6001")
      .get();
    expect(row).toEqual({ status: "cancelled", payment_status: "refunded" });
  });

  it("n'achoppe pas sur l'index d'unicité par e-mail pour plusieurs places du même payeur", async () => {
    const order = makeOrder({
      items: [
        {
          id: 6001,
          name: "Adulte",
          tierId: 21,
          type: "Registration",
          state: "Processed",
          amount: 1500,
          user: { firstName: "Camille", lastName: "Martin" },
          customFields: [{ name: "Email", answer: "camille.martin@example.test" }],
        },
        {
          id: 6002,
          name: "Adulte",
          tierId: 21,
          type: "Registration",
          state: "Processed",
          amount: 1500,
          user: { firstName: "Paul", lastName: "Martin" },
          customFields: [{ name: "Email", answer: "camille.martin@example.test" }],
        },
      ],
    });
    const result = await ingestAndDerive(db, order);
    expect(result.created).toBe(2);
    const rows = database
      .prepare("SELECT email_normalized FROM reservations WHERE event_slug = ?")
      .all(EVENT_SLUG);
    expect(rows).toHaveLength(2);
  });
});
