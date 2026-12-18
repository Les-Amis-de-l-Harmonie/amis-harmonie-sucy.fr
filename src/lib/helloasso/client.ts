import type { HelloAssoConfig } from "./config";
import type { HaPage } from "./types";

/**
 * Client de l'API HelloAsso v5, en lecture seule.
 *
 * Jetons (https://dev.helloasso.com/docs/getting-started) : le jeton d'accès vit 30 min, le
 * jeton de rafraîchissement 30 jours et change à chaque usage. Il est interdit de redemander un
 * jeton avec l'identifiant et le secret à chaque appel : les jetons sont donc conservés chiffrés
 * dans `helloasso_sync_state.token_ciphertext` et rafraîchis.
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class HelloAssoError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null
  ) {
    super(message);
    this.name = "HelloAssoError";
  }
}

interface StoredTokens {
  accessToken: string;
  refreshToken: string | null;
  /** Millisecondes depuis l'époque. */
  accessExpiresAt: number;
}

interface TokenRow {
  token_ciphertext: string | null;
  token_version: number;
}

const encoder = new globalThis.TextEncoder();
const decoder = new globalThis.TextDecoder("utf-8", { fatal: true });
/** Marge avant l'expiration du jeton d'accès. */
const ACCESS_MARGIN_MS = 2 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 20_000;

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return globalThis.btoa(binary);
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(globalThis.atob(value), (char) => char.charCodeAt(0));
}

async function aesKey(key: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const root = await crypto.subtle.importKey("raw", key, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: encoder.encode("helloasso-v1"),
      info: encoder.encode("tokens"),
    },
    root,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function encryptTokens(
  key: Uint8Array<ArrayBuffer>,
  tokens: StoredTokens
): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await aesKey(key),
    encoder.encode(JSON.stringify(tokens))
  );
  return `${toBase64(iv)}.${toBase64(new Uint8Array(cipher))}`;
}

export async function decryptTokens(
  key: Uint8Array<ArrayBuffer>,
  value: string | null
): Promise<StoredTokens | null> {
  if (!value) return null;
  try {
    const [iv, cipher] = value.split(".");
    if (!iv || !cipher) return null;
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64(iv) },
      await aesKey(key),
      fromBase64(cipher)
    );
    const parsed: unknown = JSON.parse(decoder.decode(plain));
    if (typeof parsed !== "object" || parsed === null) return null;
    const tokens = parsed as Partial<StoredTokens>;
    if (typeof tokens.accessToken !== "string" || typeof tokens.accessExpiresAt !== "number") {
      return null;
    }
    return {
      accessToken: tokens.accessToken,
      refreshToken: typeof tokens.refreshToken === "string" ? tokens.refreshToken : null,
      accessExpiresAt: tokens.accessExpiresAt,
    };
  } catch {
    // Clé changée ou valeur altérée : on repart d'une authentification complète.
    return null;
  }
}

export interface HelloAssoClientOptions {
  fetch?: FetchLike;
  now?: () => number;
}

export class HelloAssoClient {
  private readonly fetchImpl: FetchLike;
  private readonly now: () => number;
  private cached: StoredTokens | null = null;

  constructor(
    private readonly db: D1Database,
    private readonly config: HelloAssoConfig,
    options: HelloAssoClientOptions = {}
  ) {
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? (() => Date.now());
  }

  get organizationSlug(): string {
    return this.config.organizationSlug;
  }

  private async request(url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetchImpl(url, {
        ...init,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new HelloAssoError("HelloAsso ne répond pas.");
    }
  }

  private async tokenCall(body: Record<string, string>): Promise<StoredTokens | null> {
    const response = await this.request(`${this.config.apiBase}/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(body).toString(),
    });
    if (response.status === 429) {
      throw new HelloAssoError("Trop d'appels d'authentification HelloAsso (429).", 429);
    }
    if (!response.ok) return null;
    const json: unknown = await response.json().catch(() => null);
    if (typeof json !== "object" || json === null) return null;
    const data = json as Record<string, unknown>;
    if (typeof data.access_token !== "string" || !data.access_token) return null;
    const expiresIn = typeof data.expires_in === "number" ? data.expires_in : 1799;
    return {
      accessToken: data.access_token,
      refreshToken: typeof data.refresh_token === "string" ? data.refresh_token : null,
      accessExpiresAt: this.now() + expiresIn * 1000,
    };
  }

  private async readRow(): Promise<TokenRow> {
    const row = await this.db
      .prepare("SELECT token_ciphertext, token_version FROM helloasso_sync_state WHERE id = 1")
      .first<TokenRow>();
    return row ?? { token_ciphertext: null, token_version: 0 };
  }

  /**
   * Jeton d'accès valide. Rafraîchit avec le jeton de rafraîchissement ; ne repasse par
   * l'identifiant et le secret que s'il n'y a pas de jeton utilisable. L'écriture est
   * conditionnée à `token_version` : si un autre appel a renouvelé entre-temps, on relit le sien.
   */
  async accessToken(forceRenew = false): Promise<string> {
    if (!forceRenew && this.cached && this.cached.accessExpiresAt - ACCESS_MARGIN_MS > this.now()) {
      return this.cached.accessToken;
    }
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const row = await this.readRow();
      const stored = await decryptTokens(this.config.key, row.token_ciphertext);
      if (stored && !forceRenew && stored.accessExpiresAt - ACCESS_MARGIN_MS > this.now()) {
        this.cached = stored;
        return stored.accessToken;
      }
      let fresh = stored?.refreshToken
        ? await this.tokenCall({ grant_type: "refresh_token", refresh_token: stored.refreshToken })
        : null;
      fresh ??= await this.tokenCall({
        grant_type: "client_credentials",
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
      });
      if (!fresh) {
        throw new HelloAssoError("Authentification HelloAsso refusée : vérifiez la clé API.", 401);
      }
      const saved = await this.db
        .prepare(
          `UPDATE helloasso_sync_state SET token_ciphertext = ?, token_version = token_version + 1
           WHERE id = 1 AND token_version = ?`
        )
        .bind(await encryptTokens(this.config.key, fresh), row.token_version)
        .run();
      if (saved.meta.changes === 1) {
        this.cached = fresh;
        return fresh.accessToken;
      }
      // Un autre appel a écrit ses jetons : on relit plutôt que d'invalider sa chaîne.
      forceRenew = false;
    }
    throw new HelloAssoError("Jetons HelloAsso indisponibles (accès concurrent).");
  }

  /** `GET {apiBase}/v5{path}`. Un 401 renouvelle le jeton une seule fois. */
  async get<T>(path: string, params: Record<string, string> = {}): Promise<T> {
    const query = new URLSearchParams(params).toString();
    const url = `${this.config.apiBase}/v5${path}${query ? `?${query}` : ""}`;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const token = await this.accessToken(attempt === 1);
      const response = await this.request(url, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      });
      if (response.status === 401 && attempt === 0) continue;
      if (!response.ok) {
        throw new HelloAssoError(`HelloAsso a répondu ${response.status}.`, response.status);
      }
      const json: unknown = await response.json().catch(() => null);
      if (json === null) throw new HelloAssoError("Réponse HelloAsso illisible.", response.status);
      return json as T;
    }
    throw new HelloAssoError("HelloAsso a répondu 401.", 401);
  }

  /**
   * Parcourt une liste paginée. La fin est une page vide, pas l'absence de jeton
   * (https://dev.helloasso.com/docs/pagination). `onPage` renvoie `false` pour s'arrêter.
   * Renvoie `true` si la liste a été lue jusqu'au bout (ou arrêtée par `onPage`),
   * `false` si la limite de pages a été atteinte.
   */
  async paginate<T>(
    path: string,
    params: Record<string, string>,
    onPage: (items: T[]) => Promise<boolean | void>,
    maxPages = 50
  ): Promise<boolean> {
    let token: string | null = null;
    const seen = new Set<string>();
    for (let page = 0; page < maxPages; page += 1) {
      const query: Record<string, string> = token
        ? { ...params, continuationToken: token }
        : params;
      const body: HaPage<T> = await this.get<HaPage<T>>(path, query);
      const items = Array.isArray(body.data) ? body.data : [];
      if (items.length === 0) return true;
      if ((await onPage(items)) === false) return true;
      token = body.pagination?.continuationToken ?? null;
      if (!token || seen.has(token)) return true;
      seen.add(token);
    }
    return false;
  }
}
