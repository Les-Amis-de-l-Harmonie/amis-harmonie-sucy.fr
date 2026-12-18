// @vitest-environment node
import { Buffer } from "node:buffer";
import { DatabaseSync } from "node:sqlite";
import type { D1Database } from "@cloudflare/workers-types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createD1Database } from "@/app/api/__tests__/d1-adapter";
import { applyReservationMigrations } from "@/__tests__/reservation-db";
import { HelloAssoClient, decryptTokens, encryptTokens } from "../client";
import { readHelloAssoConfig } from "../config";
import type { HelloAssoConfig } from "../config";

const KEY_BASE64 = "V4K2WRxu2MESBB9I3lNAVspo2Pog7u09FAjVRfrBjds=";
const OTHER_KEY_BASE64 = "JQRT7MXWERZorHIrPkM2VfMn8wa+fy86OdrlS9TwTGE=";

function decodeKey(base64: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(Buffer.from(base64, "base64")) as Uint8Array<ArrayBuffer>;
}

function makeConfig(overrides: Partial<HelloAssoConfig> = {}): HelloAssoConfig {
  return {
    clientId: "client-123",
    clientSecret: "secret-abc",
    key: decodeKey(KEY_BASE64),
    apiBase: "https://api.helloasso.com",
    organizationSlug: "les-amis-de-l-harmonie",
    ...overrides,
  };
}

function createDatabase(): DatabaseSync {
  const database = new DatabaseSync(":memory:");
  applyReservationMigrations(database);
  return database;
}

function tokenCiphertext(database: DatabaseSync): string | null {
  const row = database
    .prepare("SELECT token_ciphertext FROM helloasso_sync_state WHERE id = 1")
    .get() as { token_ciphertext: string | null };
  return row.token_ciphertext;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

describe("HelloAssoClient", () => {
  let database: DatabaseSync;
  let db: D1Database;

  beforeEach(() => {
    database = createDatabase();
    db = createD1Database(database) as unknown as D1Database;
  });

  afterEach(() => {
    database.close();
  });

  it("obtient un jeton par client_credentials quand rien n'est en base", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ access_token: "at-1", refresh_token: "rt-1", expires_in: 1800 })
      );
    const client = new HelloAssoClient(db, makeConfig(), {
      fetch: fetchMock,
      now: () => 1_000_000,
    });
    const token = await client.accessToken();
    expect(token).toBe("at-1");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.helloasso.com/oauth2/token");
    const params = new URLSearchParams(init.body as string);
    expect(params.get("grant_type")).toBe("client_credentials");
    expect(params.get("client_id")).toBe("client-123");
    expect(params.get("client_secret")).toBe("secret-abc");
  });

  it("stocke les jetons chiffrés en base, jamais en clair", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        access_token: "secret-access-token",
        refresh_token: "rt-1",
        expires_in: 1800,
      })
    );
    const client = new HelloAssoClient(db, makeConfig(), {
      fetch: fetchMock,
      now: () => 1_000_000,
    });
    await client.accessToken();
    const ciphertext = tokenCiphertext(database);
    expect(ciphertext).not.toBeNull();
    expect(ciphertext).not.toContain("secret-access-token");
    expect(ciphertext).toMatch(/^[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+$/);
    const decrypted = await decryptTokens(decodeKey(KEY_BASE64), ciphertext);
    expect(decrypted).toEqual({
      accessToken: "secret-access-token",
      refreshToken: "rt-1",
      accessExpiresAt: 1_000_000 + 1800 * 1000,
    });
  });

  it("réutilise un jeton valide sans rappeler /oauth2/token, même depuis un nouveau client lisant la base", async () => {
    const fetchMock = vi.fn();
    const config = makeConfig();
    const now = () => 1_000_000;
    const stored = await encryptTokens(config.key, {
      accessToken: "cached-token",
      refreshToken: "rt-cached",
      accessExpiresAt: now() + 20 * 60 * 1000,
    });
    database
      .prepare(
        "UPDATE helloasso_sync_state SET token_ciphertext = ?, token_version = 1 WHERE id = 1"
      )
      .run(stored);

    const client = new HelloAssoClient(db, config, { fetch: fetchMock, now });
    const token = await client.accessToken();
    expect(token).toBe("cached-token");
    expect(fetchMock).not.toHaveBeenCalled();

    // Un deuxième client, sans cache mémoire, lit le même jeton stocké.
    const secondClient = new HelloAssoClient(db, config, { fetch: fetchMock, now });
    const secondToken = await secondClient.accessToken();
    expect(secondToken).toBe("cached-token");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rafraîchit avec le jeton de rafraîchissement et le remplace (rotation)", async () => {
    const config = makeConfig();
    const now = () => 1_000_000;
    const stored = await encryptTokens(config.key, {
      accessToken: "expired-access",
      refreshToken: "rt-old",
      accessExpiresAt: now() - 1000,
    });
    database
      .prepare(
        "UPDATE helloasso_sync_state SET token_ciphertext = ?, token_version = 1 WHERE id = 1"
      )
      .run(stored);

    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ access_token: "at-new", refresh_token: "rt-new", expires_in: 1800 })
      );
    const client = new HelloAssoClient(db, config, { fetch: fetchMock, now });
    const token = await client.accessToken();
    expect(token).toBe("at-new");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const params = new URLSearchParams(fetchMock.mock.calls[0][1].body as string);
    expect(params.get("grant_type")).toBe("refresh_token");
    expect(params.get("refresh_token")).toBe("rt-old");

    const row = tokenCiphertext(database);
    const decrypted = await decryptTokens(config.key, row);
    expect(decrypted?.refreshToken).toBe("rt-new");
    expect(decrypted?.refreshToken).not.toBe("rt-old");
  });

  it("se replie sur client_credentials si le rafraîchissement échoue", async () => {
    const config = makeConfig();
    const now = () => 1_000_000;
    const stored = await encryptTokens(config.key, {
      accessToken: "expired-access",
      refreshToken: "rt-dead",
      accessExpiresAt: now() - 1000,
    });
    database
      .prepare(
        "UPDATE helloasso_sync_state SET token_ciphertext = ?, token_version = 1 WHERE id = 1"
      )
      .run(stored);

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: "invalid_grant" }, 400))
      .mockResolvedValueOnce(jsonResponse({ access_token: "at-fallback", expires_in: 1800 }));
    const client = new HelloAssoClient(db, config, { fetch: fetchMock, now });
    const token = await client.accessToken();
    expect(token).toBe("at-fallback");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstParams = new URLSearchParams(fetchMock.mock.calls[0][1].body as string);
    const secondParams = new URLSearchParams(fetchMock.mock.calls[1][1].body as string);
    expect(firstParams.get("grant_type")).toBe("refresh_token");
    expect(secondParams.get("grant_type")).toBe("client_credentials");
  });

  it("un 401 sur un appel d'API ne provoque qu'un seul nouvel essai", async () => {
    const config = makeConfig();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: "at-1", expires_in: 1800 }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(jsonResponse({ access_token: "at-2", expires_in: 1800 }))
      .mockResolvedValueOnce(jsonResponse({ data: [{ id: 1 }] }));
    const client = new HelloAssoClient(db, config, { fetch: fetchMock, now: () => 1_000_000 });
    const result = await client.get<{ data: Array<{ id: number }> }>("/organizations/x/orders");
    expect(result).toEqual({ data: [{ id: 1 }] });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe("Bearer at-1");
    expect(fetchMock.mock.calls[3][1].headers.Authorization).toBe("Bearer at-2");
  });

  it("échoue après un deuxième 401 consécutif, sans troisième essai", async () => {
    const config = makeConfig();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: "at-1", expires_in: 1800 }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(jsonResponse({ access_token: "at-2", expires_in: 1800 }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    const client = new HelloAssoClient(db, config, { fetch: fetchMock, now: () => 1_000_000 });
    await expect(client.get("/organizations/x/orders")).rejects.toMatchObject({
      name: "HelloAssoError",
      status: 401,
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("remonte une HelloAssoError avec le statut pour 429 et pour une erreur serveur", async () => {
    const config = makeConfig();
    const tooMany = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: "at-1", expires_in: 1800 }))
      .mockResolvedValueOnce(new Response(null, { status: 429 }));
    const client429 = new HelloAssoClient(db, config, { fetch: tooMany, now: () => 1_000_000 });
    await expect(client429.get("/organizations/x/orders")).rejects.toMatchObject({
      status: 429,
    });

    const serverError = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: "at-1", expires_in: 1800 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    const freshDb = createD1Database(createDatabase()) as unknown as D1Database;
    const client503 = new HelloAssoClient(freshDb, config, {
      fetch: serverError,
      now: () => 1_000_000,
    });
    await expect(client503.get("/organizations/x/orders")).rejects.toMatchObject({
      status: 503,
    });
    expect(serverError).toHaveBeenCalledTimes(2);
  });

  it("paginate s'arrête sur une page vide", async () => {
    const config = makeConfig();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: "at-1", expires_in: 1800 }))
      .mockResolvedValueOnce(
        jsonResponse({ data: [{ id: 1 }], pagination: { continuationToken: "tok-2" } })
      )
      .mockResolvedValueOnce(jsonResponse({ data: [] }));
    const client = new HelloAssoClient(db, config, { fetch: fetchMock, now: () => 1_000_000 });
    const onPage = vi.fn();
    const complete = await client.paginate("/organizations/x/orders", {}, onPage);
    expect(complete).toBe(true);
    expect(onPage).toHaveBeenCalledTimes(1);
    expect(onPage).toHaveBeenCalledWith([{ id: 1 }]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("paginate s'arrête sans jeton de continuation, sans relire une page vide", async () => {
    const config = makeConfig();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: "at-1", expires_in: 1800 }))
      .mockResolvedValueOnce(jsonResponse({ data: [{ id: 1 }], pagination: {} }));
    const client = new HelloAssoClient(db, config, { fetch: fetchMock, now: () => 1_000_000 });
    const onPage = vi.fn();
    const complete = await client.paginate("/organizations/x/orders", {}, onPage);
    expect(complete).toBe(true);
    expect(onPage).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("paginate respecte la limite de pages et signale une lecture incomplète", async () => {
    const config = makeConfig();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: "at-1", expires_in: 1800 }));
    let page = 0;
    fetchMock.mockImplementation(() => {
      page += 1;
      return Promise.resolve(
        jsonResponse({ data: [{ id: page }], pagination: { continuationToken: `tok-${page + 1}` } })
      );
    });
    const client = new HelloAssoClient(db, config, { fetch: fetchMock, now: () => 1_000_000 });
    const onPage = vi.fn();
    const complete = await client.paginate("/organizations/x/orders", {}, onPage, 3);
    expect(complete).toBe(false);
    expect(onPage).toHaveBeenCalledTimes(3);
  });
});

describe("encryptTokens / decryptTokens", () => {
  it("fait l'aller-retour avec la bonne clé", async () => {
    const key = decodeKey(KEY_BASE64);
    const tokens = { accessToken: "a", refreshToken: "b", accessExpiresAt: 123456 };
    const encrypted = await encryptTokens(key, tokens);
    expect(await decryptTokens(key, encrypted)).toEqual(tokens);
  });

  it("rejette une mauvaise clé sans lever d'exception", async () => {
    const tokens = { accessToken: "a", refreshToken: "b", accessExpiresAt: 123456 };
    const encrypted = await encryptTokens(decodeKey(KEY_BASE64), tokens);
    expect(await decryptTokens(decodeKey(OTHER_KEY_BASE64), encrypted)).toBeNull();
  });

  it("renvoie null pour une valeur vide ou altérée", async () => {
    expect(await decryptTokens(decodeKey(KEY_BASE64), null)).toBeNull();
    expect(await decryptTokens(decodeKey(KEY_BASE64), "pas-du-tout-chiffre")).toBeNull();
  });
});

describe("readHelloAssoConfig", () => {
  const validEnv = () => ({
    HELLOASSO_CLIENT_ID: "client-123",
    HELLOASSO_CLIENT_SECRET: "secret-abc",
    HELLOASSO_TOKEN_KEY: KEY_BASE64,
  });

  it("renvoie null si un secret manque", () => {
    expect(readHelloAssoConfig({ ...validEnv(), HELLOASSO_CLIENT_ID: "" })).toBeNull();
    expect(readHelloAssoConfig({ ...validEnv(), HELLOASSO_CLIENT_SECRET: "" })).toBeNull();
    const { HELLOASSO_TOKEN_KEY: _omit, ...withoutKey } = validEnv();
    expect(readHelloAssoConfig(withoutKey)).toBeNull();
  });

  it("renvoie null si la clé ne fait pas 32 octets", () => {
    const shortKey = "5LPJpDMkDFr/1B2/mIlWow==";
    expect(readHelloAssoConfig({ ...validEnv(), HELLOASSO_TOKEN_KEY: shortKey })).toBeNull();
  });

  it("refuse http:// sauf en localhost", () => {
    expect(
      readHelloAssoConfig({ ...validEnv(), HELLOASSO_API_BASE: "http://api.helloasso.com" })
    ).toBeNull();
    expect(
      readHelloAssoConfig({ ...validEnv(), HELLOASSO_API_BASE: "http://localhost:8787" })
    ).not.toBeNull();
  });

  it("accepte une configuration valide et applique les valeurs par défaut", () => {
    const config = readHelloAssoConfig(validEnv());
    expect(config).not.toBeNull();
    expect(config?.apiBase).toBe("https://api.helloasso.com");
    expect(config?.organizationSlug).toBe("les-amis-de-l-harmonie");
  });
});
