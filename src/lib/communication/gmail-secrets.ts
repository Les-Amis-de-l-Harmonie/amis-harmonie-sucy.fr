import { base64url, newToken } from "./tokens";

const bytes = new globalThis.TextEncoder();
const decoder = new globalThis.TextDecoder("utf-8", { fatal: true });

export interface GmailConfig {
  clientId: string;
  clientSecret: string;
  key: Uint8Array<ArrayBuffer>;
}

export function fromBase64url(value: string): Uint8Array<ArrayBuffer> {
  if (!/^[\w-]+$/.test(value) || value.length % 4 === 1) throw new Error("Encodage invalide.");
  return Uint8Array.from(globalThis.atob(value.replaceAll("-", "+").replaceAll("_", "/")), (c) =>
    c.charCodeAt(0)
  );
}

const trimmed = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** Clé racine du module (`COMM_TOKEN_KEY` seule, sans les identifiants Google). */
export function readTokenKey(bindings: object): Uint8Array<ArrayBuffer> | null {
  const encoded = trimmed((bindings as Record<string, unknown>).COMM_TOKEN_KEY);
  if (!/^[A-Za-z0-9_+/-]{43}=?$/.test(encoded)) return null;
  const key = fromBase64url(encoded.replace(/=$/, "").replaceAll("+", "-").replaceAll("/", "_"));
  return key.byteLength === 32 ? key : null;
}

export function readGmailConfig(bindings: object): GmailConfig | null {
  const vars = bindings as Record<string, unknown>;
  const clientId = trimmed(vars.GOOGLE_OAUTH_CLIENT_ID);
  const clientSecret = trimmed(vars.GOOGLE_OAUTH_CLIENT_SECRET);
  const key = readTokenKey(bindings);
  return clientId && clientSecret && key ? { clientId, clientSecret, key } : null;
}

async function keyFor(
  config: { key: Uint8Array<ArrayBuffer> },
  usage: "state" | "refresh" | "audit"
) {
  const key = await crypto.subtle.importKey("raw", config.key, "HKDF", false, ["deriveKey"]);
  const params = {
    name: "HKDF",
    hash: "SHA-256",
    salt: bytes.encode("communication-gmail-v1"),
    info: bytes.encode(usage),
  };
  return usage === "state" || usage === "audit"
    ? crypto.subtle.deriveKey(params, key, { name: "HMAC", hash: "SHA-256", length: 256 }, false, [
        "sign",
        "verify",
      ])
    : crypto.subtle.deriveKey(params, key, { name: "AES-GCM", length: 256 }, false, [
        "encrypt",
        "decrypt",
      ]);
}

/** Empreinte HMAC d'une adresse pour l'audit : prouve l'identité sans jamais la stocker. */
export async function addressFingerprint(
  key: Uint8Array<ArrayBuffer>,
  address: string
): Promise<string> {
  const mac = await crypto.subtle.sign(
    "HMAC",
    await keyFor({ key }, "audit"),
    bytes.encode(address)
  );
  return Array.from(new Uint8Array(mac), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export interface GmailOAuthState {
  userId: number;
  issuedAt: number;
  nonce: string;
  redirectUri: string;
}
export const STATE_MAX_AGE = 600;

export async function makeGmailState(
  config: GmailConfig,
  userId: number,
  sessionId: string,
  redirectUri: string,
  now: Date
) {
  const payload: GmailOAuthState = {
    userId,
    issuedAt: now.getTime(),
    nonce: newToken(),
    redirectUri,
  };
  const encoded = base64url(bytes.encode(JSON.stringify(payload)));
  const mac = await crypto.subtle.sign(
    "HMAC",
    await keyFor(config, "state"),
    bytes.encode(`${encoded}.${sessionId}`)
  );
  return { state: `${encoded}.${base64url(new Uint8Array(mac))}`, nonce: payload.nonce };
}

export async function checkGmailState(
  config: GmailConfig,
  state: string | null,
  cookie: string | null,
  userId: number,
  sessionId: string,
  redirectUri: string,
  now: Date
): Promise<GmailOAuthState | null> {
  if (!state || state.length > 2048 || state !== cookie) return null;
  const [encoded, mac, ...extra] = state.split(".");
  if (!encoded || !mac || extra.length) return null;
  try {
    if (
      !(await crypto.subtle.verify(
        "HMAC",
        await keyFor(config, "state"),
        fromBase64url(mac),
        bytes.encode(`${encoded}.${sessionId}`)
      ))
    )
      return null;
    const value = JSON.parse(decoder.decode(fromBase64url(encoded))) as Partial<GmailOAuthState>;
    if (
      value.userId !== userId ||
      value.redirectUri !== redirectUri ||
      typeof value.nonce !== "string" ||
      typeof value.issuedAt !== "number" ||
      !Number.isSafeInteger(value.issuedAt) ||
      value.issuedAt > now.getTime() ||
      now.getTime() - value.issuedAt >= STATE_MAX_AGE * 1000
    )
      return null;
    return { userId, redirectUri, nonce: value.nonce, issuedAt: value.issuedAt };
  } catch {
    return null;
  }
}

export async function encryptRefreshToken(
  config: GmailConfig,
  accountEmail: string,
  token: string
): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: bytes.encode(accountEmail) },
    await keyFor(config, "refresh"),
    bytes.encode(token)
  );
  return `v1.${base64url(iv)}.${base64url(new Uint8Array(cipher))}`;
}

export async function decryptRefreshToken(
  config: GmailConfig,
  accountEmail: string,
  stored: string
): Promise<string> {
  const [version, encodedIv, encodedCipher, ...extra] = stored.split(".");
  if (version !== "v1" || !encodedIv || !encodedCipher || extra.length)
    throw new Error("Jeton Gmail illisible.");
  const iv = fromBase64url(encodedIv);
  if (iv.byteLength !== 12) throw new Error("Jeton Gmail illisible.");
  return decoder.decode(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: bytes.encode(accountEmail) },
      await keyFor(config, "refresh"),
      fromBase64url(encodedCipher)
    )
  );
}

export function googleIdentity(
  idToken: string,
  config: GmailConfig,
  state: GmailOAuthState,
  now: Date
): string | null {
  // Usage OpenID Code Flow : ce JWT vient exclusivement de l'échange direct au point TLS Google.
  try {
    const parts = idToken.split(".");
    if (parts.length !== 3 || parts.some((part) => !part)) return null;
    const claims = JSON.parse(decoder.decode(fromBase64url(parts[1]))) as Record<string, unknown>;
    if (
      !(claims.iss === "https://accounts.google.com" || claims.iss === "accounts.google.com") ||
      claims.aud !== config.clientId ||
      claims.nonce !== state.nonce ||
      typeof claims.exp !== "number" ||
      claims.exp <= now.getTime() / 1000 ||
      claims.email_verified !== true ||
      typeof claims.email !== "string"
    )
      return null;
    return claims.email;
  } catch {
    return null;
  }
}
