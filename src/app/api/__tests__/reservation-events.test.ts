// @vitest-environment node
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { handleReservationEventsApi } from "../admin/reservation-events";
import { verifySession } from "../auth";
import { createD1Database } from "./d1-adapter";
import { applyReservationMigrations } from "@/__tests__/reservation-db";

vi.mock("../auth", () => ({ verifySession: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
  getRequestLogContext: vi.fn(() => ({})),
}));

const originalDb = env.DB;
const envRecord = env as unknown as Record<string, unknown>;
const originalKeys = {
  HELLOASSO_CLIENT_ID: envRecord.HELLOASSO_CLIENT_ID,
  HELLOASSO_CLIENT_SECRET: envRecord.HELLOASSO_CLIENT_SECRET,
  HELLOASSO_TOKEN_KEY: envRecord.HELLOASSO_TOKEN_KEY,
};

function createDatabase(): DatabaseSync {
  const database = new DatabaseSync(":memory:");
  applyReservationMigrations(database);
  return database;
}

function request(path: string, method = "GET", body?: unknown): Request {
  return new Request(`https://test.local/api/admin/reservations/events${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe("handleReservationEventsApi", () => {
  let database: DatabaseSync;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    database = createDatabase();
    Object.assign(env, {
      DB: createD1Database(database),
      HELLOASSO_CLIENT_ID: undefined,
      HELLOASSO_CLIENT_SECRET: undefined,
      HELLOASSO_TOKEN_KEY: undefined,
    });
    vi.mocked(verifySession).mockResolvedValue({
      id: 1,
      email: "super@example.test",
      role: "SUPER_ADMIN",
      kind: "member",
      is_active: 1,
      last_login: null,
      created_at: "2026-01-01",
      sessionId: "session-test",
    });
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    database.close();
    Object.assign(env, { DB: originalDb, ...originalKeys });
    vi.unstubAllGlobals();
  });

  it("refuse l'accès sans authentification", async () => {
    vi.mocked(verifySession).mockResolvedValueOnce(null);
    const response = await handleReservationEventsApi(request(""));
    expect(response.status).toBe(401);
  });

  it("crée un événement avec un slug dérivé du titre et un tarif par défaut", async () => {
    const response = await handleReservationEventsApi(
      request("", "POST", { title: "Gala d'Été 2028", kind: "paid", capacity: 200 })
    );
    expect(response.status).toBe(201);
    const { slug } = (await response.json()) as { slug: string };
    expect(slug).toBe("gala-d-ete-2028");
    const rate = database
      .prepare("SELECT label, price_cents FROM reservation_rates WHERE event_slug = ?")
      .get(slug);
    expect(rate).toEqual({ label: "Offert", price_cents: 0 });
  });

  it("dérive un suffixe quand le nom existe déjà", async () => {
    await handleReservationEventsApi(request("", "POST", { title: "Gala", kind: "paid" }));
    const response = await handleReservationEventsApi(
      request("", "POST", { title: "Gala", kind: "paid" })
    );
    const { slug } = (await response.json()) as { slug: string };
    expect(slug).toBe("gala-2");
  });

  it("met à jour la capacité et la date de l'événement", async () => {
    await handleReservationEventsApi(request("", "POST", { title: "Soirée", kind: "paid" }));
    const response = await handleReservationEventsApi(
      request("?slug=soiree", "PATCH", { capacity: 300, startsAt: "2028-05-01T19:00:00.000Z" })
    );
    expect(response.status).toBe(200);
    const row = database
      .prepare("SELECT capacity, starts_at FROM reservation_events WHERE slug = 'soiree'")
      .get();
    expect(row).toEqual({ capacity: 300, starts_at: "2028-05-01T19:00:00.000Z" });
  });

  it("refuse de lier deux événements au même formulaire HelloAsso (lien unique)", async () => {
    await handleReservationEventsApi(
      request("", "POST", {
        title: "Premier",
        kind: "paid",
        helloassoFormType: "Event",
        helloassoFormSlug: "the-dansant-2027-sucy-en-brie",
      })
    );
    const response = await handleReservationEventsApi(
      request("", "POST", {
        title: "Second",
        kind: "paid",
        helloassoFormType: "Event",
        helloassoFormSlug: "the-dansant-2027-sucy-en-brie",
      })
    );
    expect(response.status).toBe(409);
  });

  it("gère les tarifs : ajout, modification, suppression refusée si utilisé ou HelloAsso", async () => {
    await handleReservationEventsApi(request("", "POST", { title: "Festival", kind: "paid" }));
    const created = await handleReservationEventsApi(
      request("?slug=festival&action=rate", "POST", { label: "Adulte", priceCents: 1000 })
    );
    expect(created.status).toBe(201);
    const { id: rateId } = (await created.json()) as { id: number };

    const updated = await handleReservationEventsApi(
      updateRequest(`?action=rate&id=${rateId}`, { priceCents: 1200 })
    );
    expect(updated.status).toBe(200);
    expect(
      database.prepare("SELECT price_cents FROM reservation_rates WHERE id = ?").get(rateId)
    ).toEqual({ price_cents: 1200 });

    // Utilisé par une réservation : la suppression est refusée.
    database
      .prepare(
        `INSERT INTO reservations (event_slug, last_name, party_size, rate_id, rate_label, unit_price_cents)
         VALUES ('festival', 'Martin', 1, ?, 'Adulte', 1200)`
      )
      .run(rateId);
    const usedDeletion = await handleReservationEventsApi(
      deleteRequest(`?action=rate&id=${rateId}`)
    );
    expect(usedDeletion.status).toBe(409);

    // Un tarif venu de HelloAsso ne se supprime pas non plus.
    const haRate = await handleReservationEventsApi(
      request("?slug=festival&action=rate", "POST", { label: "Enfant", priceCents: 0 })
    );
    const { id: haRateId } = (await haRate.json()) as { id: number };
    database
      .prepare("UPDATE reservation_rates SET helloasso_tier_id = 99 WHERE id = ?")
      .run(haRateId);
    const haDeletion = await handleReservationEventsApi(
      deleteRequest(`?action=rate&id=${haRateId}`)
    );
    expect(haDeletion.status).toBe(409);
  });

  it("gère le bilan : ajout, modification, suppression", async () => {
    await handleReservationEventsApi(request("", "POST", { title: "Kermesse", kind: "paid" }));
    const created = await handleReservationEventsApi(
      ledgerRequest("?slug=kermesse", "POST", {
        kind: "income",
        label: "Bar",
        amountCents: 5000,
      })
    );
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: number };

    const updated = await handleReservationEventsApi(
      ledgerRequest(`?id=${id}`, "PATCH", { amountCents: 5500 })
    );
    expect(updated.status).toBe(200);
    expect(
      database.prepare("SELECT amount_cents FROM reservation_ledger WHERE id = ?").get(id)
    ).toEqual({ amount_cents: 5500 });

    const deleted = await handleReservationEventsApi(deleteRequest(`?action=ledger&id=${id}`));
    expect(deleted.status).toBe(200);
    expect(
      database.prepare("SELECT id FROM reservation_ledger WHERE id = ?").get(id)
    ).toBeUndefined();
  });

  it("importe les tarifs d'un formulaire HelloAsso via un fetch simulé", async () => {
    Object.assign(env, {
      HELLOASSO_CLIENT_ID: "client-123",
      HELLOASSO_CLIENT_SECRET: "secret-abc",
      HELLOASSO_TOKEN_KEY: "V4K2WRxu2MESBB9I3lNAVspo2Pog7u09FAjVRfrBjds=",
    });
    await handleReservationEventsApi(
      request("", "POST", {
        title: "Thé Dansant Test",
        kind: "paid",
        helloassoFormType: "Event",
        helloassoFormSlug: "the-dansant-test",
      })
    );
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ access_token: "at-1", refresh_token: "rt-1", expires_in: 1800 }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            tiers: [
              { id: 51, label: "Adulte", price: 1500, tierType: "Registration" },
              { id: 52, label: "Don libre", price: 0, tierType: "Donation" },
            ],
          }),
          { status: 200 }
        )
      );
    const response = await handleReservationEventsApi(
      request("?slug=the-dansant-test&action=import-rates", "POST")
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, imported: 2 });
    const rates = database
      .prepare(
        "SELECT label, price_cents, seats, helloasso_tier_id FROM reservation_rates WHERE event_slug = 'the-dansant-test' AND helloasso_tier_id IS NOT NULL ORDER BY helloasso_tier_id"
      )
      .all();
    expect(rates).toEqual([
      { label: "Adulte", price_cents: 1500, seats: 1, helloasso_tier_id: 51 },
      { label: "Don libre", price_cents: 0, seats: 0, helloasso_tier_id: 52 },
    ]);
  });
});

function updateRequest(path: string, body: unknown): Request {
  return new Request(`https://test.local/api/admin/reservations/events${path}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function deleteRequest(path: string): Request {
  return new Request(`https://test.local/api/admin/reservations/events${path}`, {
    method: "DELETE",
  });
}

function ledgerRequest(path: string, method: string, body?: unknown): Request {
  const action = path.includes("action=")
    ? path
    : `${path}${path.includes("?") ? "&" : "?"}action=ledger`;
  return new Request(`https://test.local/api/admin/reservations/events${action}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
