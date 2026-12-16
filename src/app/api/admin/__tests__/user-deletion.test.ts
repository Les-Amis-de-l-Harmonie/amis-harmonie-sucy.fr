// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { avatarKey, handleUserDeletionApi, type UserDeletionImpact } from "../user-deletion";
import { createD1Database } from "../../__tests__/d1-adapter";
import { verifySession } from "@/app/api/auth";
import { invalidateCache } from "@/lib/cache";

vi.mock("@/app/api/auth", () => ({ verifySession: vi.fn() }));
vi.mock("@/lib/cache", () => ({ invalidateCache: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
  getRequestLogContext: vi.fn((_request: Request, context: object = {}) => context),
}));

const originalDb = env.DB;
const originalR2 = env.R2;

const SUPER_ADMIN = 1;
const SECOND_SUPER_ADMIN = 2;
const ADMIN = 3;
const MUSICIAN = 10;
const GUARDIAN = 20;
const CHILD = 21;
const OTHER_GUARDIAN = 30;
const SHARED_CHILD = 31;

function session(id: number, role: "SUPER_ADMIN" | "ADMIN") {
  return {
    id,
    email: `admin${id}@example.test`,
    role,
    kind: "member" as const,
    is_active: 1,
    created_at: "2026-01-01",
    last_login: null,
    sessionId: "s",
    acting_user_id: null,
  };
}

function call(method: "GET" | "DELETE" | "POST", id: number | string): Promise<Response> {
  return handleUserDeletionApi(
    new Request(`https://amis.test/api/admin/user-deletion?id=${id}`, { method })
  );
}

describe("handleUserDeletionApi", () => {
  let database: DatabaseSync;
  let r2Delete: ReturnType<typeof vi.fn>;

  function count(sql: string, ...params: Array<string | number>): number {
    return Number((database.prepare(sql).get(...params) as { n: number }).n);
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(verifySession).mockResolvedValue(session(SUPER_ADMIN, "SUPER_ADMIN"));
    database = new DatabaseSync(":memory:");
    database.exec("PRAGMA foreign_keys = ON;");
    for (const file of readdirSync("migrations")
      .filter((f) => f.endsWith(".sql"))
      .sort()) {
      database.exec(readFileSync(join("migrations", file), "utf8"));
    }
    database.exec(`
      INSERT INTO users (id, email, role, kind) VALUES
        (${SUPER_ADMIN}, 'admin1@example.test', 'SUPER_ADMIN', 'member'),
        (${SECOND_SUPER_ADMIN}, 'admin2@example.test', 'SUPER_ADMIN', 'member'),
        (${ADMIN}, 'admin3@example.test', 'ADMIN', 'member'),
        (${MUSICIAN}, 'lea@example.test', 'MUSICIAN', 'member'),
        (${GUARDIAN}, 'marie@example.test', 'MUSICIAN', 'guardian'),
        (${CHILD}, 'sans-email+21@interne.amis-harmonie-sucy.fr', 'MUSICIAN', 'managed'),
        (${OTHER_GUARDIAN}, 'paul@example.test', 'MUSICIAN', 'guardian'),
        (${SHARED_CHILD}, 'zoe@example.test', 'MUSICIAN', 'member');
      INSERT INTO musician_profiles (user_id, first_name, last_name, avatar) VALUES
        (${MUSICIAN}, 'Léa', 'Dupont', '/images/r2/avatars/10-1.webp'),
        (${GUARDIAN}, 'Marie', 'Petit', NULL),
        (${CHILD}, 'Tom', 'Petit', NULL),
        (${OTHER_GUARDIAN}, 'Paul', 'Martin', NULL),
        (${SHARED_CHILD}, 'Zoé', 'Martin', NULL);
      INSERT INTO guardian_links (guardian_user_id, child_user_id) VALUES
        (${GUARDIAN}, ${CHILD}), (${GUARDIAN}, ${SHARED_CHILD}), (${OTHER_GUARDIAN}, ${SHARED_CHILD});
      INSERT INTO events (id, title, date) VALUES (1, 'Concert', '2099-01-01'), (2, 'Défilé', '2099-02-01');
      INSERT INTO event_presences (event_id, user_id, status) VALUES
        (1, ${MUSICIAN}, 'present'), (2, ${MUSICIAN}, 'absent'), (1, ${CHILD}, 'present');
      INSERT INTO ideas (id, user_id, title, description, category) VALUES
        (1, ${MUSICIAN}, 'Idée', 'Texte', 'harmonie');
      INSERT INTO idea_likes (idea_id, user_id) VALUES (1, ${GUARDIAN});
      INSERT INTO harmonie_instruments (user_id, instrument_name) VALUES (${MUSICIAN}, 'Flûte');
      INSERT INTO sessions (session_id, user_id, expires_at) VALUES ('sess-lea', ${MUSICIAN}, '2099-01-01T00:00:00Z');
      INSERT INTO auth_tokens (token, email, expires_at) VALUES ('tok-lea', 'lea@example.test', '2099-01-01T00:00:00Z');
      INSERT INTO notification_log (dedupe_key, kind, recipient_user_id, recipient_email)
        VALUES ('invitation:10:1', 'invitation', ${MUSICIAN}, 'lea@example.test');
    `);
    r2Delete = vi.fn().mockResolvedValue(undefined);
    Object.assign(env, { DB: createD1Database(database), R2: { delete: r2Delete } });
  });

  afterEach(() => {
    database.close();
    Object.assign(env, { DB: originalDb, R2: originalR2 });
  });

  it("refuse un visiteur non connecté et un administrateur simple", async () => {
    vi.mocked(verifySession).mockResolvedValueOnce(null);
    expect((await call("DELETE", MUSICIAN)).status).toBe(401);

    vi.mocked(verifySession).mockResolvedValueOnce(session(ADMIN, "ADMIN"));
    expect((await call("DELETE", MUSICIAN)).status).toBe(403);
    expect(count("SELECT COUNT(*) AS n FROM users WHERE id = ?", MUSICIAN)).toBe(1);
  });

  it("refuse une autre méthode, un identifiant invalide ou inconnu", async () => {
    expect((await call("POST", MUSICIAN)).status).toBe(405);
    expect((await call("DELETE", "abc")).status).toBe(400);
    expect((await call("DELETE", 999)).status).toBe(404);
  });

  it("refuse de supprimer son propre compte", async () => {
    const response = await call("DELETE", SUPER_ADMIN);
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toContain("propre compte");
    expect(count("SELECT COUNT(*) AS n FROM users WHERE id = ?", SUPER_ADMIN)).toBe(1);
  });

  it("décrit ce qui sera supprimé", async () => {
    const response = await call("GET", MUSICIAN);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      name: "Léa Dupont",
      email: "lea@example.test",
      role: "MUSICIAN",
      kind: "member",
      presences: 2,
      ideas: 1,
      authorizations: 0,
      insuredInstruments: 0,
      guardians: [],
      children: [],
    } satisfies UserDeletionImpact);
  });

  it("signale l'enfant sans e-mail qui n'aurait plus de responsable", async () => {
    const impact = (await (await call("GET", GUARDIAN)).json()) as UserDeletionImpact;
    expect(impact.children).toEqual([
      { name: "Tom Petit", orphaned: true },
      { name: "Zoé Martin", orphaned: false },
    ]);

    const child = (await (await call("GET", CHILD)).json()) as UserDeletionImpact;
    expect(child.email).toBeNull();
    expect(child.guardians).toEqual(["Marie Petit"]);
  });

  it("supprime le compte et toutes ses données liées, garde le journal des e-mails", async () => {
    const response = await call("DELETE", MUSICIAN);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });

    expect(count("SELECT COUNT(*) AS n FROM users WHERE id = ?", MUSICIAN)).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM musician_profiles WHERE user_id = ?", MUSICIAN)).toBe(
      0
    );
    expect(count("SELECT COUNT(*) AS n FROM event_presences WHERE user_id = ?", MUSICIAN)).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM ideas")).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM idea_likes")).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM harmonie_instruments")).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?", MUSICIAN)).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM auth_tokens WHERE email = 'lea@example.test'")).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM notification_log")).toBe(1);
    // Les autres comptes et leurs réponses ne bougent pas.
    expect(count("SELECT COUNT(*) AS n FROM users")).toBe(7);
    expect(count("SELECT COUNT(*) AS n FROM event_presences")).toBe(1);

    expect(r2Delete).toHaveBeenCalledWith("avatars/10-1.webp");
    expect(invalidateCache).toHaveBeenCalledTimes(1);
  });

  it("supprime un responsable : ses liens disparaissent, les enfants restent", async () => {
    expect((await call("DELETE", GUARDIAN)).status).toBe(200);
    expect(
      count("SELECT COUNT(*) AS n FROM guardian_links WHERE guardian_user_id = ?", GUARDIAN)
    ).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM users WHERE id IN (?, ?)", CHILD, SHARED_CHILD)).toBe(
      2
    );
    expect(
      count("SELECT COUNT(*) AS n FROM guardian_links WHERE child_user_id = ?", SHARED_CHILD)
    ).toBe(1);
    expect(r2Delete).not.toHaveBeenCalled();
  });

  it("peut supprimer un autre super-administrateur tant qu'il en reste un", async () => {
    expect((await call("DELETE", SECOND_SUPER_ADMIN)).status).toBe(200);
    expect(count("SELECT COUNT(*) AS n FROM users WHERE role = 'SUPER_ADMIN'")).toBe(1);
  });

  it("une photo absente de R2 n'empêche pas la suppression", async () => {
    r2Delete.mockRejectedValueOnce(new Error("R2 indisponible"));
    expect((await call("DELETE", MUSICIAN)).status).toBe(200);
    expect(count("SELECT COUNT(*) AS n FROM users WHERE id = ?", MUSICIAN)).toBe(0);
  });
});

describe("avatarKey", () => {
  it.each([
    ["/images/r2/avatars/10-1.webp", "avatars/10-1.webp"],
    ["/images/r2/events/1.webp", null],
    ["https://exemple.test/photo.jpg", null],
    ["/images/r2/avatars/../events/1.webp", null],
    [null, null],
  ])("%s → %s", (avatar, expected) => {
    expect(avatarKey(avatar)).toBe(expected);
  });
});
