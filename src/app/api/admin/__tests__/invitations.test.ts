// @vitest-environment node
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { handleInvitationsApi } from "../invitations";
import { createD1Database } from "../../__tests__/d1-adapter";
import { checkAdminAuth } from "@/app/api/admin-crud";

vi.mock("@/app/api/admin-crud", () => ({ checkAdminAuth: vi.fn() }));

vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
  getRequestLogContext: vi.fn(() => ({})),
}));

const originalDb = env.DB;
const originalApiKey = env.RESEND_API_KEY;

function post(body: unknown): Request {
  return new Request("https://amis.test/api/admin/invitations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

interface LogRow {
  kind: string;
  recipient_user_id: number;
  recipient_email: string;
  subject_user_ids: string;
  status: string;
  sent_at: string | null;
}

describe("handleInvitationsApi", () => {
  let database: DatabaseSync;
  let fetchMock: ReturnType<typeof vi.fn>;

  function sentPayload(index = 0): { to: string; subject: string; html: string; text: string } {
    return JSON.parse(String(fetchMock.mock.calls[index]?.[1]?.body)) as {
      to: string;
      subject: string;
      html: string;
      text: string;
    };
  }

  function logRows(): LogRow[] {
    return database
      .prepare(
        "SELECT kind, recipient_user_id, recipient_email, subject_user_ids, status, sent_at FROM notification_log"
      )
      .all() as unknown as LogRow[];
  }

  function tokens(): Array<{ token: string; email: string; expires_at: string; used: number }> {
    return database
      .prepare("SELECT token, email, expires_at, used FROM auth_tokens")
      .all() as never;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(checkAdminAuth).mockResolvedValue(null);
    database = new DatabaseSync(":memory:");
    database.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, role TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'member', is_active INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE musician_profiles (
        id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL UNIQUE,
        first_name TEXT, last_name TEXT
      );
      CREATE TABLE guardian_links (
        id INTEGER PRIMARY KEY AUTOINCREMENT, guardian_user_id INTEGER NOT NULL,
        child_user_id INTEGER NOT NULL
      );
      CREATE TABLE auth_tokens (
        id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT NOT NULL UNIQUE, email TEXT NOT NULL,
        expires_at TEXT NOT NULL, used INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO users (id, email, role, kind, is_active) VALUES
        (1, 'lea@example.test', 'MUSICIAN', 'member', 1),
        (2, 'marie@example.test', 'MUSICIAN', 'guardian', 1),
        (3, 'sans-email+3@interne.amis-harmonie-sucy.fr', 'MUSICIAN', 'managed', 1),
        (4, 'ancien@example.test', 'MUSICIAN', 'member', 0),
        (5, 'admin@example.test', 'ADMIN', 'member', 1);
      INSERT INTO musician_profiles (user_id, first_name, last_name) VALUES
        (1, 'Léa', 'Dupont'), (2, 'Marie', 'Petit'), (3, 'Tom', 'Petit');
      INSERT INTO guardian_links (guardian_user_id, child_user_id) VALUES (2, 3);
    `);
    database.exec(readFileSync("migrations/0019_add_notification_settings.sql", "utf8"));
    Object.assign(env, { DB: createD1Database(database), RESEND_API_KEY: "test-key" });
    fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ id: "mail-id" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    database.close();
    Object.assign(env, { DB: originalDb, RESEND_API_KEY: originalApiKey });
    vi.unstubAllGlobals();
  });

  it("renvoie l'erreur d'authentification sans rien envoyer", async () => {
    vi.mocked(checkAdminAuth).mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })
    );
    const response = await handleInvitationsApi(post({ userId: 1 }));
    expect(response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuse une autre méthode que POST", async () => {
    const response = await handleInvitationsApi(
      new Request("https://amis.test/api/admin/invitations")
    );
    expect(response.status).toBe(405);
  });

  it("refuse un identifiant invalide ou inconnu", async () => {
    expect((await handleInvitationsApi(post({ userId: "1" }))).status).toBe(400);
    expect((await handleInvitationsApi(post(null))).status).toBe(400);
    expect((await handleInvitationsApi(post({ userId: 99 }))).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [3, "n'a pas d'adresse e-mail"],
    [4, "inactif"],
    [5, "administrateurs"],
  ])("refuse le compte %i (%s)", async (userId, message) => {
    const response = await handleInvitationsApi(post({ userId }));
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toContain(message);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(logRows()).toEqual([]);
    expect(tokens()).toEqual([]);
  });

  it("envoie l'invitation avec un lien de connexion valable 7 jours et la journalise", async () => {
    const before = Date.now();
    const response = await handleInvitationsApi(post({ userId: 1 }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const payload = sentPayload();
    expect(payload.to).toBe("lea@example.test");
    expect(payload.subject).toBe("Votre espace musicien vous attend");

    const [token] = tokens();
    expect(token?.email).toBe("lea@example.test");
    expect(token?.used).toBe(0);
    const validity = new Date(token?.expires_at ?? 0).getTime() - before;
    expect(validity).toBeGreaterThan(7 * 24 * 3600 * 1000 - 60_000);
    expect(validity).toBeLessThanOrEqual(7 * 24 * 3600 * 1000 + 60_000);
    expect(payload.html).toContain(`https://amis.test/musician/verify?token=${token?.token}`);
    expect(payload.text).toContain("https://amis.test/musician/login");

    expect(logRows()).toEqual([
      expect.objectContaining({
        kind: "invitation",
        recipient_user_id: 1,
        recipient_email: "lea@example.test",
        subject_user_ids: "[1]",
        status: "sent",
      }),
    ]);
    expect(logRows()[0]?.sent_at).not.toBeNull();
  });

  it("adapte l'e-mail d'un responsable légal à son enfant", async () => {
    const response = await handleInvitationsApi(post({ userId: 2 }));
    expect(response.status).toBe(200);
    expect(sentPayload().subject).toBe("Votre accès à l'espace musicien de Tom");
  });

  it("n'envoie qu'une invitation pour deux clics rapprochés", async () => {
    expect((await handleInvitationsApi(post({ userId: 1 }))).status).toBe(200);
    const second = await handleInvitationsApi(post({ userId: 1 }));
    expect(second.status).toBe(429);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(logRows()).toHaveLength(1);
  });

  it("annule le lien et le journal quand l'envoi échoue, pour pouvoir réessayer", async () => {
    fetchMock.mockResolvedValueOnce(new Response("refus", { status: 422 }));
    const response = await handleInvitationsApi(post({ userId: 1 }));
    expect(response.status).toBe(502);
    expect(logRows()).toEqual([]);
    expect(tokens().map((t) => t.used)).toEqual([1]);

    expect((await handleInvitationsApi(post({ userId: 1 }))).status).toBe(200);
  });
});
