// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { createD1Database } from "@/app/api/__tests__/d1-adapter";
import { handleCommunicationApi } from "@/app/api/admin/communication";
import { database } from "@/lib/communication/__tests__/db";
import { communicationOperator } from "@/lib/communication/access";
import { verifySession } from "@/app/api/auth";
import { handleGuardiansApi } from "../guardians";
import { handleUsersApi } from "../users";

vi.mock("@/lib/cache", () => ({ invalidateCache: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock("@/app/api/auth", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/app/api/auth")>();
  return { ...original, verifySession: vi.fn(original.verifySession) };
});

const originalDb = env.DB;
afterEach(() => {
  Object.assign(env, { DB: originalDb });
});

const put = (query: string, body: unknown, cookie = "admin_session=root") =>
  handleUsersApi(
    new Request(`https://example.test/api/admin/users${query}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify(body),
    })
  );

describe("É1 — identifiant strict dans /api/admin/users", () => {
  let sqlite: DatabaseSync;
  beforeEach(() => {
    sqlite = new DatabaseSync(":memory:");
    sqlite.exec("PRAGMA foreign_keys = ON");
    for (const file of readdirSync("migrations")
      .filter((name) => /^\d{4}_.+\.sql$/.test(name))
      .sort())
      sqlite.exec(readFileSync(`migrations/${file}`, "utf8"));
    sqlite.exec(
      `INSERT INTO users (id,email,role) VALUES (1,'cible@example.test','MUSICIAN'),(10,'admin@example.test','ADMIN')`
    );
    Object.assign(env, { DB: createD1Database(sqlite) });
    vi.mocked(verifySession).mockResolvedValue({
      id: 10,
      email: "admin@example.test",
      role: "ADMIN",
      kind: "member",
      acting_user_id: null,
      is_active: 1,
      created_at: "2026-01-01",
      last_login: null,
      sessionId: "s10",
    });
  });
  afterEach(() => sqlite.close());

  it.each(["10e-1", "1.0", "0x1", "%201", "-1", "1e0", "0", "abc", ""])(
    "refuse ?id=%s sans toucher à l'utilisateur 1",
    async (rawId) => {
      const response = await put(`?id=${rawId}`, {
        email: "pirate@example.test",
        role: "SUPER_ADMIN",
      });
      expect(response.status).toBe(400);
      expect(sqlite.prepare("SELECT email, role FROM users WHERE id=1").get()).toEqual({
        email: "cible@example.test",
        role: "MUSICIAN",
      });
    }
  );

  it("refuse aussi la suppression et la lecture avec un identifiant ambigu", async () => {
    const del = await handleUsersApi(
      new Request("https://example.test/api/admin/users?id=10e-1", { method: "DELETE" })
    );
    expect(del.status).toBe(400);
    vi.mocked(verifySession).mockResolvedValue(null);
  });

  it("laisse un ADMIN modifier son propre profil avec un identifiant décimal", async () => {
    const response = await put("?id=10", { email: "admin@example.test", first_name: "Alex" });
    expect(response.status).toBe(200);
    // Un autre compte reste refusé : 403 et rien n'est modifié.
    const other = await put("?id=1", { email: "pirate@example.test" });
    expect(other.status).toBe(403);
    expect(sqlite.prepare("SELECT email FROM users WHERE id=1").get()).toEqual({
      email: "cible@example.test",
    });
  });
});

describe("É2 — changer l'adresse retire les droits attachés", () => {
  let f: ReturnType<typeof database>;
  let operator: number;
  beforeEach(() => {
    vi.mocked(verifySession).mockReset();
    f = database();
    Object.assign(env, { DB: f.db });
    f.exec("INSERT INTO users (id,email,role) VALUES (1,'root@example.test','SUPER_ADMIN')");
    operator = Number(
      f.exec("INSERT INTO users (email,role) VALUES ('ancienne@example.test','ADMIN')")
        .lastInsertRowid
    );
    f.exec("INSERT INTO comm_operators (user_id) VALUES (?)", operator);
    f.exec(
      "INSERT INTO sessions (session_id,user_id,expires_at) VALUES ('root',1,'2099-01-01T00:00:00.000Z'),('op-old',?,'2099-01-01T00:00:00.000Z')",
      operator
    );
    f.exec(
      `INSERT INTO auth_tokens (token,email,expires_at) VALUES
       ('t-ancienne','ancienne@example.test','2099-01-01T00:00:00.000Z'),
       ('t-nouvelle','nouvelle@example.test','2099-01-01T00:00:00.000Z'),
       ('t-autre','autre@example.test','2099-01-01T00:00:00.000Z')`
    );
  });
  afterEach(() => f.sqlite.close());

  const sessionAs = async () => {
    const original = await vi.importActual<typeof import("@/app/api/auth")>("@/app/api/auth");
    vi.mocked(verifySession).mockImplementation(original.verifySession);
  };
  const me = async (session: string) => {
    const response = await handleCommunicationApi(
      new Request("https://example.test/api/admin/communication/me", {
        headers: { Cookie: `admin_session=${session}` },
      })
    );
    return { status: response.status, data: await response.json() };
  };

  it("après un PUT d'un tiers, sessions, liens et droit d'opérateur disparaissent", async () => {
    await sessionAs();
    expect(await me("op-old")).toMatchObject({ status: 200, data: { isOperator: true } });
    const response = await put(`?id=${operator}`, {
      email: " Nouvelle@Example.test ",
      role: "ADMIN",
    });
    expect(response.status).toBe(200);
    expect(f.get("SELECT email FROM users WHERE id=?", operator)).toEqual({
      email: "nouvelle@example.test",
    });
    expect(f.count("comm_operators")).toBe(0);
    expect(f.all("SELECT session_id FROM sessions WHERE user_id=?", operator)).toEqual([]);
    expect(f.all("SELECT token FROM auth_tokens")).toEqual([{ token: "t-autre" }]);
    const audit = f.all("SELECT user_id, action, detail_json FROM comm_audit");
    expect(audit).toEqual([
      { user_id: 1, action: "operator_revoked_email_change", detail_json: null },
    ]);
    expect(JSON.stringify(audit)).not.toContain("@");
    // Le compte se reconnecte avec sa nouvelle adresse : plus aucun droit Communication.
    f.exec(
      "INSERT INTO sessions (session_id,user_id,expires_at) VALUES ('op-new',?,'2099-01-01T00:00:00.000Z')",
      operator
    );
    expect(await me("op-new")).toMatchObject({ status: 200, data: { isOperator: false } });
    expect(await me("op-old")).toMatchObject({ status: 403 });
  });

  it("sans changement d'adresse, rien n'est retiré", async () => {
    await sessionAs();
    const response = await put(`?id=${operator}`, {
      email: "ancienne@example.test",
      role: "ADMIN",
    });
    expect(response.status).toBe(200);
    expect(f.count("comm_operators")).toBe(1);
    expect(f.count("sessions")).toBe(2);
    expect(f.count("comm_audit")).toBe(0);
  });

  it("le droit d'opérateur est résolu par l'identifiant du compte, pas par l'adresse", async () => {
    expect(await communicationOperator(f.db, operator)).toBe(operator);
    f.exec("UPDATE users SET email='quelquun-d-autre@example.test' WHERE id=?", operator);
    expect(await communicationOperator(f.db, operator)).toBe(operator);
    expect(await communicationOperator(f.db, 1)).toBeNull();
    expect(await communicationOperator(f.db, Number.NaN)).toBeNull();
    f.exec("UPDATE users SET is_active=0 WHERE id=?", operator);
    expect(await communicationOperator(f.db, operator)).toBeNull();
  });
});

describe("É2 (suite) — rôle, désactivation, adresse : aucune voie ne garde le droit", () => {
  let f: ReturnType<typeof database>;
  let operator: number;
  const farFuture = "2099-01-01T00:00:00.000Z";
  const guardians = (action: string, body: unknown) =>
    handleGuardiansApi(
      new Request(`https://example.test/api/admin/guardians?action=${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: "admin_session=root" },
        body: JSON.stringify(body),
      })
    );
  const audit = () => f.all("SELECT user_id, action, entity_id, detail_json FROM comm_audit");
  const grant = (id: number) => f.exec("INSERT INTO comm_operators (user_id) VALUES (?)", id);

  beforeEach(async () => {
    const original = await vi.importActual<typeof import("@/app/api/auth")>("@/app/api/auth");
    vi.mocked(verifySession).mockReset();
    vi.mocked(verifySession).mockImplementation(original.verifySession);
    f = database();
    Object.assign(env, { DB: f.db });
    f.exec("INSERT INTO users (id,email,role) VALUES (1,'root@example.test','SUPER_ADMIN')");
    operator = Number(
      f.exec("INSERT INTO users (email,role) VALUES ('operateur@example.test','ADMIN')")
        .lastInsertRowid
    );
    grant(operator);
    f.exec(
      "INSERT INTO sessions (session_id,user_id,expires_at) VALUES ('root',1,?),('op',?,?)",
      farFuture,
      operator,
      farFuture
    );
  });
  afterEach(() => f.sqlite.close());

  it("rétrograder l'opérateur en MUSICIAN retire le droit, les sessions, et redonner ADMIN ne le rend pas", async () => {
    const response = await put(`?id=${operator}`, {
      email: "operateur@example.test",
      role: "MUSICIAN",
    });
    expect(response.status).toBe(200);
    expect(f.count("comm_operators")).toBe(0);
    expect(f.count("sessions")).toBe(1);
    expect(audit()).toEqual([
      {
        user_id: 1,
        action: "operator_revoked_role_change",
        entity_id: operator,
        detail_json: null,
      },
    ]);
    expect(
      (await put(`?id=${operator}`, { email: "operateur@example.test", role: "ADMIN" })).status
    ).toBe(200);
    expect(await communicationOperator(f.db, operator)).toBeNull();
  });

  it("désactiver le compte retire le droit et les sessions", async () => {
    const response = await put(`?id=${operator}`, {
      email: "operateur@example.test",
      role: "ADMIN",
      is_active: 0,
    });
    expect(response.status).toBe(200);
    expect(f.count("comm_operators")).toBe(0);
    expect(f.count("sessions")).toBe(1);
    expect(audit()[0]).toMatchObject({ action: "operator_revoked_deactivation" });
  });

  it("enregistrer la fiche d'un MUSICIAN n'écrit rien de plus et ne ferme aucune session", async () => {
    const musician = Number(
      f.exec("INSERT INTO users (email,role) VALUES ('musicien@example.test','MUSICIAN')")
        .lastInsertRowid
    );
    f.exec(
      "INSERT INTO sessions (session_id,user_id,expires_at) VALUES ('mus',?,?)",
      musician,
      farFuture
    );
    expect(
      (
        await put(`?id=${musician}`, {
          email: "musicien@example.test",
          role: "MUSICIAN",
          first_name: "Sam",
        })
      ).status
    ).toBe(200);
    expect(f.get("SELECT count(*) AS n FROM sessions WHERE user_id=?", musician)).toEqual({ n: 1 });
    expect(f.count("comm_audit")).toBe(0);
  });

  it("ADMIN ⇄ SUPER_ADMIN, ou une adresse qui ne diffère que par la casse, ne retire rien", async () => {
    expect(
      (await put(`?id=${operator}`, { email: "operateur@example.test", role: "SUPER_ADMIN" }))
        .status
    ).toBe(200);
    expect(f.count("comm_operators")).toBe(1);
    expect(f.count("sessions")).toBe(2);
    f.exec("UPDATE users SET email='Operateur@Example.test' WHERE id=?", operator);
    f.exec(
      "INSERT INTO auth_tokens (token,email,expires_at) VALUES ('t','Operateur@Example.test',?)",
      farFuture
    );
    expect(
      (await put(`?id=${operator}`, { email: "  OPERATEUR@example.test ", role: "SUPER_ADMIN" }))
        .status
    ).toBe(200);
    expect(f.count("comm_operators")).toBe(1);
    expect(f.count("sessions")).toBe(2);
    expect(f.count("auth_tokens")).toBe(1);
    expect(f.count("comm_audit")).toBe(0);
    expect(f.get("SELECT email FROM users WHERE id=?", operator)).toEqual({
      email: "operateur@example.test",
    });
  });

  it("le transfert « famille » (handover) retire le droit d'un compte rétrogradé avant son changement d'adresse", async () => {
    // Compte déjà MUSICIAN qui a conservé une ligne (état d'avant correctif) : transfert à un responsable.
    f.exec("UPDATE users SET role='MUSICIAN' WHERE id=?", operator);
    const response = await guardians("handover", {
      childUserId: operator,
      firstName: "Parent",
      lastName: "Fictif",
      relation: "parent",
    });
    expect(response.status).toBe(200);
    expect(f.count("comm_operators")).toBe(0);
    expect(f.get("SELECT count(*) AS n FROM sessions WHERE user_id=?", operator)).toEqual({ n: 0 });
    expect(audit()).toEqual([
      {
        user_id: 1,
        action: "operator_revoked_email_change",
        entity_id: operator,
        detail_json: null,
      },
    ]);
  });

  it("l'accès personnel (give-access) retire le droit et les sessions du compte", async () => {
    const managed = Number(
      f.exec(
        "INSERT INTO users (email,role,kind) VALUES ('sans-email+abc@interne.amis-harmonie-sucy.fr','MUSICIAN','managed')"
      ).lastInsertRowid
    );
    grant(managed);
    f.exec(
      "INSERT INTO sessions (session_id,user_id,expires_at) VALUES ('gm',?,?)",
      managed,
      farFuture
    );
    const response = await guardians("give-access", {
      childUserId: managed,
      email: "nouvelle@example.test",
    });
    expect(response.status).toBe(200);
    expect(f.get("SELECT email, kind FROM users WHERE id=?", managed)).toEqual({
      email: "nouvelle@example.test",
      kind: "member",
    });
    expect(f.get("SELECT count(*) AS n FROM comm_operators WHERE user_id=?", managed)).toEqual({
      n: 0,
    });
    expect(f.get("SELECT count(*) AS n FROM sessions WHERE user_id=?", managed)).toEqual({ n: 0 });
    expect(JSON.stringify(audit())).not.toContain("@");
    // Ensuite, même redonner ADMIN ne rend rien.
    expect(
      (await put(`?id=${managed}`, { email: "nouvelle@example.test", role: "ADMIN" })).status
    ).toBe(200);
    expect(await communicationOperator(f.db, managed)).toBeNull();
  });
});
