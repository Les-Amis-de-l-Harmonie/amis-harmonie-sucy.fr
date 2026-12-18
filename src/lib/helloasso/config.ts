import { isHelloAssoSlug } from "./types";

export const HELLOASSO_DEFAULT_API_BASE = "https://api.helloasso.com";
export const HELLOASSO_DEFAULT_ORGANIZATION = "les-amis-de-l-harmonie";

export interface HelloAssoConfig {
  clientId: string;
  clientSecret: string;
  /** Clé AES-256 (32 octets) qui chiffre les jetons conservés en base. */
  key: Uint8Array<ArrayBuffer>;
  /** Sans barre finale. Production, bac à sable ou API simulée en local. */
  apiBase: string;
  organizationSlug: string;
}

const trimmed = (value: unknown) => (typeof value === "string" ? value.trim() : "");

function decodeKey(encoded: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_+/-]{43}=?$/.test(encoded)) return null;
  try {
    const standard = encoded.replace(/=$/, "").replaceAll("-", "+").replaceAll("_", "/");
    const key = Uint8Array.from(globalThis.atob(standard), (char) => char.charCodeAt(0));
    return key.byteLength === 32 ? key : null;
  } catch {
    return null;
  }
}

function readApiBase(value: string): string | null {
  if (!value) return HELLOASSO_DEFAULT_API_BASE;
  try {
    const url = new URL(value);
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

/**
 * Secrets : `HELLOASSO_CLIENT_ID`, `HELLOASSO_CLIENT_SECRET`, `HELLOASSO_TOKEN_KEY` (32 octets
 * en base64). Variables : `HELLOASSO_API_BASE`, `HELLOASSO_ORGANIZATION_SLUG`.
 * `null` tant que tout n'est pas présent et valide : rien n'est alors appelé.
 */
export function readHelloAssoConfig(bindings: object): HelloAssoConfig | null {
  const vars = bindings as Record<string, unknown>;
  const clientId = trimmed(vars.HELLOASSO_CLIENT_ID);
  const clientSecret = trimmed(vars.HELLOASSO_CLIENT_SECRET);
  const key = decodeKey(trimmed(vars.HELLOASSO_TOKEN_KEY));
  const apiBase = readApiBase(trimmed(vars.HELLOASSO_API_BASE));
  const organizationSlug =
    trimmed(vars.HELLOASSO_ORGANIZATION_SLUG) || HELLOASSO_DEFAULT_ORGANIZATION;
  if (!clientId || !clientSecret || !key || !apiBase || !isHelloAssoSlug(organizationSlug)) {
    return null;
  }
  return { clientId, clientSecret, key, apiBase, organizationSlug };
}
