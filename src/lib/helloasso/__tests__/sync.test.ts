// @vitest-environment node
import { Buffer } from "node:buffer";
import { DatabaseSync } from "node:sqlite";
import type { D1Database } from "@cloudflare/workers-types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createD1Database } from "@/app/api/__tests__/d1-adapter";
import { applyReservationMigrations } from "@/__tests__/reservation-db";
import { runHelloAssoSync } from "../sync";
import type { HelloAssoConfig } from "../config";
import type { HaOrder, HaPayment } from "../types";

vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
  getRequestLogContext: vi.fn(() => ({})),
}));

const KEY_BASE64 = "V4K2WRxu2MESBB9I3lNAVspo2Pog7u09FAjVRfrBjds=";

function decodeKey(base64: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(Buffer.from(base64, "base64")) as Uint8Array<ArrayBuffer>;
}

function makeConfig(): HelloAssoConfig {
  return {
    clientId: "client-123",
    clientSecret: "very-secret-value",
    key: decodeKey(KEY_BASE64),
    apiBase: "https://api.helloasso.com",
    organizationSlug: "les-amis-de-l-harmonie",
  };
}

function createDatabase(): DatabaseSync {
  const database = new DatabaseSync(":memory:");
  applyReservationMigrations(database);
  return database;
}

function setMode(database: DatabaseSync, mode: "on" | "off"): void {
  database.prepare("UPDATE helloasso_sync_state SET mode = ? WHERE id = 1").run(mode);
}

function makeOrder(overrides: Partial<HaOrder> = {}): HaOrder {
  return {
    id: 3001,
    date: "2027-01-05T10:00:00.000+01:00",
    formSlug: "the-dansant-2027-sucy-en-brie",
    formType: "Event",
    amount: { total: 1500, discount: 0 },
    payer: { firstName: "Camille", lastName: "Martin", email: "camille.martin@example.test" },
    items: [
      {
        id: 7001,
        name: "Adulte",
        tierId: 31,
        type: "Registration",
        state: "Processed",
        amount: 1500,
        user: { firstName: "Camille", lastName: "Martin" },
      },
    ],
    payments: [
      {
        id: 7501,
        amount: 1500,
        amountTip: 0,
        date: "2027-01-05T10:00:05.000+01:00",
        state: "Authorized",
        paymentMeans: "Card",
        meta: { updatedAt: "2027-01-05T10:00:05.000+01:00" },
      },
    ],
    meta: {
      createdAt: "2027-01-05T10:00:00.000+01:00",
      updatedAt: "2027-01-05T10:00:00.000+01:00",
    },
    ...overrides,
  };
}

interface MockResponses {
  orders?: HaOrder[];
  payments?: HaPayment[];
}

/** Un `fetch` simulé : une seule page par liste (la pagination est testée ailleurs). */
function makeFetchMock(responses: MockResponses = {}) {
  return vi.fn((url: string) => {
    if (url.includes("/oauth2/token")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({ access_token: "at-1", refresh_token: "rt-1", expires_in: 1800 }),
          { status: 200 }
        )
      );
    }
    if (url.includes("/payments")) {
      return Promise.resolve(
        new Response(JSON.stringify({ data: responses.payments ?? [], pagination: {} }), {
          status: 200,
        })
      );
    }
    if (url.includes("/forms")) {
      return Promise.resolve(
        new Response(JSON.stringify({ data: [], pagination: {} }), { status: 200 })
      );
    }
    if (url.includes("/orders")) {
      return Promise.resolve(
        new Response(JSON.stringify({ data: responses.orders ?? [], pagination: {} }), {
          status: 200,
        })
      );
    }
    return Promise.resolve(
      new Response(JSON.stringify({ data: [], pagination: {} }), { status: 200 })
    );
  });
}

describe("runHelloAssoSync", () => {
  let database: DatabaseSync;
  let db: D1Database;

  beforeEach(() => {
    database = createDatabase();
    db = createD1Database(database) as unknown as D1Database;
  });

  afterEach(() => {
    database.close();
  });

  it("ne fait rien tant que le mode n'est pas « on », sans appel réseau", async () => {
    setMode(database, "off");
    const fetchMock = makeFetchMock();
    const outcome = await runHelloAssoSync(db, makeConfig(), { fetch: fetchMock });
    expect(outcome).toEqual({ status: "skipped", reason: "off" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("s'exécute malgré le mode « off » quand un admin le demande explicitement (manual)", async () => {
    setMode(database, "off");
    const fetchMock = makeFetchMock({ orders: [makeOrder()] });
    const outcome = await runHelloAssoSync(db, makeConfig(), { fetch: fetchMock, manual: true });
    expect(outcome.status).toBe("done");
    expect(fetchMock).toHaveBeenCalled();
  });

  it("ne fait rien sans configuration, même en mode manuel", async () => {
    setMode(database, "off");
    const fetchMock = makeFetchMock();
    const outcome = await runHelloAssoSync(db, null, { fetch: fetchMock, manual: true });
    expect(outcome).toEqual({ status: "skipped", reason: "not-configured" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuse un second passage pendant qu'un verrou est posé", async () => {
    setMode(database, "on");
    database
      .prepare(
        "UPDATE helloasso_sync_state SET locked_until = ?, lock_owner = 'autre-passage' WHERE id = 1"
      )
      .run(new Date(Date.now() + 5 * 60 * 1000).toISOString());
    const fetchMock = makeFetchMock();
    const outcome = await runHelloAssoSync(db, makeConfig(), { fetch: fetchMock });
    expect(outcome).toEqual({ status: "skipped", reason: "locked" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(database.prepare("SELECT COUNT(*) AS n FROM helloasso_sync_runs").get()).toEqual({
      n: 0,
    });
  });

  it("un second passage concurrent est ignoré (un seul verrou posé à la fois)", async () => {
    setMode(database, "on");
    const fetchMock = makeFetchMock({ orders: [makeOrder()] });
    const [first, second] = await Promise.all([
      runHelloAssoSync(db, makeConfig(), { fetch: fetchMock }),
      runHelloAssoSync(db, makeConfig(), { fetch: fetchMock }),
    ]);
    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual(["done", "skipped"]);
  });

  it("pose un verrou de 20 minutes pendant le passage", async () => {
    setMode(database, "on");
    const startMs = Date.parse("2027-01-06T08:00:00.000Z");
    const now = () => startMs;
    let lockedUntilDuringRun: string | null | undefined;
    const fetchMock = vi.fn((url: string) => {
      if (url.includes("/oauth2/token")) {
        const state = database
          .prepare("SELECT locked_until FROM helloasso_sync_state WHERE id = 1")
          .get() as { locked_until: string | null };
        lockedUntilDuringRun ??= state.locked_until;
        return Promise.resolve(
          new Response(
            JSON.stringify({ access_token: "at-1", refresh_token: "rt-1", expires_in: 1800 }),
            { status: 200 }
          )
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ data: [], pagination: {} }), { status: 200 })
      );
    });
    await runHelloAssoSync(db, makeConfig(), { fetch: fetchMock, now });
    expect(lockedUntilDuringRun).toBe(new Date(startMs + 20 * 60 * 1000).toISOString());
  });

  it("journalise le passage et met à jour la date de dernier succès", async () => {
    setMode(database, "on");
    const fetchMock = makeFetchMock({ orders: [makeOrder()] });
    const now = () => Date.parse("2027-01-06T08:00:00.000Z");
    const outcome = await runHelloAssoSync(db, makeConfig(), { fetch: fetchMock, now });
    expect(outcome.status).toBe("done");
    const run = database
      .prepare(
        "SELECT kind, started_at, finished_at, ok, orders_read, orders_changed FROM helloasso_sync_runs"
      )
      .get();
    expect(run).toMatchObject({
      kind: "full",
      ok: 1,
      orders_read: 1,
      orders_changed: 1,
    });
    expect((run as { started_at: string }).started_at).toBe("2027-01-06T08:00:00.000Z");
    expect((run as { finished_at: string | null }).finished_at).not.toBeNull();
    const state = database
      .prepare(
        "SELECT last_success_at, locked_until, lock_owner FROM helloasso_sync_state WHERE id = 1"
      )
      .get();
    expect(state).toMatchObject({
      last_success_at: "2027-01-06T08:00:00.000Z",
      locked_until: null,
      lock_owner: null,
    });
  });

  it("laisse ok = 0 et un message sans jeton ni secret quand l'API échoue", async () => {
    setMode(database, "on");
    const fetchMock = vi.fn((url: string) => {
      if (url.includes("/oauth2/token")) {
        return Promise.resolve(
          new Response(JSON.stringify({ access_token: "at-1", expires_in: 1800 }), { status: 200 })
        );
      }
      return Promise.resolve(new Response(null, { status: 500 }));
    });
    const outcome = await runHelloAssoSync(db, makeConfig(), { fetch: fetchMock });
    expect(outcome.status).toBe("failed");
    expect(outcome.error).toBeDefined();
    expect(outcome.error).not.toContain("very-secret-value");
    expect(outcome.error).not.toContain("at-1");
    const run = database.prepare("SELECT ok, error FROM helloasso_sync_runs").get() as {
      ok: number;
      error: string;
    };
    expect(run.ok).toBe(0);
    expect(run.error).not.toContain("very-secret-value");
    expect(run.error).not.toContain("at-1");
    // Le verrou est levé malgré l'échec : le passage suivant n'est pas bloqué.
    const state = database
      .prepare("SELECT locked_until, lock_owner FROM helloasso_sync_state WHERE id = 1")
      .get();
    expect(state).toEqual({ locked_until: null, lock_owner: null });
  });

  it("enchaîne une relecture complète puis une synchronisation incrémentale", async () => {
    setMode(database, "on");
    const firstOrder = makeOrder();
    const fetchMockFull = makeFetchMock({ orders: [firstOrder] });
    const firstNow = () => Date.parse("2027-01-06T08:00:00.000Z");
    const first = await runHelloAssoSync(db, makeConfig(), { fetch: fetchMockFull, now: firstNow });
    expect(first.status).toBe("done");
    expect(first.kind).toBe("full");

    const secondOrder = makeOrder({
      id: 3002,
      date: "2027-01-06T08:10:00.000+01:00",
      items: [
        {
          id: 7002,
          name: "Adulte",
          tierId: 31,
          type: "Registration",
          state: "Processed",
          amount: 1500,
          user: { firstName: "Paul", lastName: "Durand" },
        },
      ],
      payments: [
        {
          id: 7502,
          amount: 1500,
          amountTip: 0,
          date: "2027-01-06T08:10:05.000+01:00",
          state: "Authorized",
          paymentMeans: "Card",
          meta: { updatedAt: "2027-01-06T08:10:05.000+01:00" },
        },
      ],
    });
    const fetchMockIncremental = makeFetchMock({ orders: [secondOrder], payments: [] });
    const secondNow = () => Date.parse("2027-01-06T08:15:00.000Z");
    const second = await runHelloAssoSync(db, makeConfig(), {
      fetch: fetchMockIncremental,
      now: secondNow,
    });
    expect(second.status).toBe("done");
    expect(second.kind).toBe("incremental");

    const orderIds = (
      database.prepare("SELECT id FROM helloasso_orders ORDER BY id").all() as Array<{
        id: number;
      }>
    ).map((row) => row.id);
    expect(orderIds).toEqual([3001, 3002]);
    const reservations = database
      .prepare("SELECT COUNT(*) AS n FROM reservations WHERE event_slug = 'sucy-dansant-2027'")
      .get();
    expect(reservations).toEqual({ n: 2 });
  });
});
