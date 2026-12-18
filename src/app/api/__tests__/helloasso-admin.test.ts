// @vitest-environment node
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { handleHelloAssoAdminApi } from "../admin/helloasso";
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
  return new Request(`https://test.local/api/admin/helloasso${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function mockUser(role: "ADMIN" | "SUPER_ADMIN") {
  vi.mocked(verifySession).mockResolvedValue({
    id: 1,
    email: "user@example.test",
    role,
    kind: "member",
    is_active: 1,
    last_login: null,
    created_at: "2026-01-01",
    sessionId: "session-test",
  });
}

function insertPayment(
  database: DatabaseSync,
  input: {
    id: number;
    orderId: number;
    formType?: string;
    formSlug?: string;
    amountCents?: number;
    paymentDate: string;
    state?: string;
    cashOutId?: number | null;
    cashOutState?: string | null;
  }
): void {
  database
    .prepare(
      `INSERT INTO helloasso_orders (id, form_slug, form_type, order_date, content_hash, synced_at)
       VALUES (?, ?, ?, ?, 'hash', ?)`
    )
    .run(
      input.orderId,
      input.formSlug ?? "the-dansant-2027-sucy-en-brie",
      input.formType ?? "Event",
      input.paymentDate,
      input.paymentDate
    );
  database
    .prepare(
      `INSERT INTO helloasso_payments (
        id, order_id, form_slug, form_type, amount_cents, payment_date, state, cash_out_id,
        cash_out_state, content_hash, synced_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'hash', ?)`
    )
    .run(
      input.id,
      input.orderId,
      input.formSlug ?? "the-dansant-2027-sucy-en-brie",
      input.formType ?? "Event",
      input.amountCents ?? 1500,
      input.paymentDate,
      input.state ?? "Authorized",
      input.cashOutId ?? null,
      input.cashOutState ?? null,
      input.paymentDate
    );
}

describe("handleHelloAssoAdminApi", () => {
  let database: DatabaseSync;

  beforeEach(() => {
    vi.clearAllMocks();
    database = createDatabase();
    Object.assign(env, {
      DB: createD1Database(database),
      HELLOASSO_CLIENT_ID: undefined,
      HELLOASSO_CLIENT_SECRET: undefined,
      HELLOASSO_TOKEN_KEY: undefined,
    });
  });

  afterEach(() => {
    database.close();
    Object.assign(env, { DB: originalDb, ...originalKeys });
  });

  it("refuse l'accès sans authentification", async () => {
    vi.mocked(verifySession).mockResolvedValueOnce(null);
    const response = await handleHelloAssoAdminApi(request(""));
    expect(response.status).toBe(401);
  });

  it("refuse un admin ordinaire (réservé aux super-administrateurs)", async () => {
    mockUser("ADMIN");
    const response = await handleHelloAssoAdminApi(request(""));
    expect(response.status).toBe(403);
  });

  it("autorise un super-administrateur", async () => {
    mockUser("SUPER_ADMIN");
    const response = await handleHelloAssoAdminApi(request(""));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { configured: boolean; mode: string };
    expect(body.configured).toBe(false);
    expect(body.mode).toBe("off");
  });

  it("refuse d'activer le mode sans configuration de la clé API", async () => {
    mockUser("SUPER_ADMIN");
    const response = await handleHelloAssoAdminApi(request("?action=mode", "POST", { mode: "on" }));
    expect(response.status).toBe(400);
    expect(database.prepare("SELECT mode FROM helloasso_sync_state WHERE id = 1").get()).toEqual({
      mode: "off",
    });
  });

  it("accepte le mode « on » quand la clé API est configurée", async () => {
    mockUser("SUPER_ADMIN");
    Object.assign(env, {
      HELLOASSO_CLIENT_ID: "client-123",
      HELLOASSO_CLIENT_SECRET: "secret-abc",
      HELLOASSO_TOKEN_KEY: "V4K2WRxu2MESBB9I3lNAVspo2Pog7u09FAjVRfrBjds=",
    });
    const response = await handleHelloAssoAdminApi(request("?action=mode", "POST", { mode: "on" }));
    expect(response.status).toBe(200);
    expect(database.prepare("SELECT mode FROM helloasso_sync_state WHERE id = 1").get()).toEqual({
      mode: "on",
    });
  });

  it("refuse une période invalide", async () => {
    mockUser("SUPER_ADMIN");
    const response = await handleHelloAssoAdminApi(
      request("?action=accounting&from=2027-13-01&to=2027-01-31")
    );
    expect(response.status).toBe(400);
    const reversed = await handleHelloAssoAdminApi(
      request("?action=accounting&from=2027-01-31&to=2027-01-01")
    );
    expect(reversed.status).toBe(400);
  });

  it("calcule l'encaissé, le remboursé et le net par formulaire sur une période, en excluant le pourboire", async () => {
    mockUser("SUPER_ADMIN");
    insertPayment(database, {
      id: 1,
      orderId: 101,
      amountCents: 1500,
      paymentDate: "2027-01-15T10:00:00.000Z",
    });
    insertPayment(database, {
      id: 2,
      orderId: 102,
      amountCents: 2000,
      paymentDate: "2027-01-16T10:00:00.000Z",
      state: "Refunded",
    });
    database
      .prepare(
        "INSERT INTO helloasso_refunds (id, payment_id, amount_cents, status, synced_at) VALUES (1, 2, 2000, 'Processed', '2027-01-16T10:00:00.000Z')"
      )
      .run();
    database.prepare("UPDATE helloasso_payments SET tip_cents = 300 WHERE id = 1").run();
    // Paiement hors période : ne doit pas compter.
    insertPayment(database, {
      id: 3,
      orderId: 103,
      amountCents: 5000,
      paymentDate: "2027-02-01T10:00:00.000Z",
    });

    const response = await handleHelloAssoAdminApi(
      request("?action=accounting&from=2027-01-01&to=2027-01-31")
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      totals: { collectedCents: number; refundedCents: number; netCents: number };
      byForm: Array<{
        orders: number;
        collectedCents: number;
        refundedCents: number;
        tipCents: number;
      }>;
    };
    expect(body.totals).toEqual({ collectedCents: 3500, refundedCents: 2000, netCents: 1500 });
    expect(body.byForm).toHaveLength(1);
    expect(body.byForm[0]).toMatchObject({ orders: 2, collectedCents: 3500, refundedCents: 2000 });
  });

  it("sans ligne de remboursement, un paiement Refunded compte entier et un Refunding compte zéro", async () => {
    mockUser("SUPER_ADMIN");
    insertPayment(database, {
      id: 1,
      orderId: 101,
      amountCents: 1500,
      paymentDate: "2027-01-15T10:00:00.000Z",
      state: "Refunded",
    });
    insertPayment(database, {
      id: 2,
      orderId: 102,
      amountCents: 2000,
      paymentDate: "2027-01-16T10:00:00.000Z",
      state: "Refunding",
    });
    const response = await handleHelloAssoAdminApi(
      request("?action=accounting&from=2027-01-01&to=2027-01-31")
    );
    const body = (await response.json()) as {
      totals: { collectedCents: number; refundedCents: number };
    };
    // Encaissé : 1500 + 2000. Remboursé : la totalité du Refunded (1500), rien pour le Refunding.
    expect(body.totals).toEqual({ collectedCents: 3500, refundedCents: 1500, netCents: 2000 });
  });

  it("regroupe les versements par numéro de versement", async () => {
    mockUser("SUPER_ADMIN");
    insertPayment(database, {
      id: 1,
      orderId: 101,
      amountCents: 1000,
      paymentDate: "2027-01-15T10:00:00.000Z",
      cashOutId: 55,
      cashOutState: "Done",
    });
    database
      .prepare(
        "UPDATE helloasso_payments SET cash_out_date = '2027-01-20T00:00:00.000Z' WHERE id = 1"
      )
      .run();
    insertPayment(database, {
      id: 2,
      orderId: 102,
      amountCents: 2000,
      paymentDate: "2027-01-16T10:00:00.000Z",
      cashOutId: 55,
      cashOutState: "Done",
    });
    database
      .prepare(
        "UPDATE helloasso_payments SET cash_out_date = '2027-01-20T00:00:00.000Z' WHERE id = 2"
      )
      .run();
    const response = await handleHelloAssoAdminApi(
      request("?action=accounting&from=2027-01-01&to=2027-01-31")
    );
    const body = (await response.json()) as {
      cashOuts: Array<{ cashOutId: number; payments: number; amountCents: number }>;
    };
    expect(body.cashOuts).toEqual([
      { cashOutId: 55, cashOutDate: "2027-01-20T00:00:00.000Z", payments: 2, amountCents: 3000 },
    ]);
  });

  it("exporte les paiements en CSV", async () => {
    mockUser("SUPER_ADMIN");
    insertPayment(database, {
      id: 1,
      orderId: 101,
      amountCents: 1500,
      paymentDate: "2027-01-15T10:00:00.000Z",
    });
    const response = await handleHelloAssoAdminApi(
      request("?action=export&from=2027-01-01&to=2027-01-31")
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("text/csv");
    const text = await response.text();
    expect(text).toContain("Paiement;Commande;Date");
    expect(text).toContain("15,00");
  });
});
