import type { D1Database } from "@cloudflare/workers-types";
import type { CommGmailCredentialsRow } from "@/db/types";
import { decryptRefreshToken } from "./gmail-secrets";
import type { GmailConfig } from "./gmail-secrets";
import { classifyGmail } from "./transport";
import type { MailResult, MailTransport } from "./transport";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
export type GmailFetch = typeof globalThis.fetch;
// Dans workerd, fetch doit être appelé dans son contexte global, pas comme une méthode de la classe.
const workerRequest: GmailFetch = (input, init) => globalThis.fetch(input, init);

export class GmailRefreshAuthError extends Error {
  constructor() {
    super("La connexion Gmail doit être rétablie.");
  }
}

function redirected(response: Response): boolean {
  return response.status >= 300 && response.status < 400;
}

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

async function readObject(response: Response) {
  return object(await response.json().catch(() => null));
}

export async function googleToken(
  config: GmailConfig,
  params: Record<string, string>,
  request: GmailFetch = workerRequest
) {
  const response = await request(TOKEN_URL, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      ...params,
      client_id: config.clientId,
      client_secret: config.clientSecret,
    }),
    signal: globalThis.AbortSignal.timeout(20_000),
  });
  const payload = redirected(response) ? {} : await readObject(response);
  return { ok: response.ok, status: response.status, payload };
}

export async function getGmailAccessToken(
  db: D1Database,
  config: GmailConfig | null,
  connectedAt: string | null,
  request: GmailFetch = workerRequest
): Promise<string | null> {
  if (!config || !connectedAt) return null;
  const row = await db
    .prepare(
      `SELECT g.account_email,g.refresh_token_enc FROM comm_gmail_credentials g JOIN comm_settings s
    ON s.id=1 AND s.sender_email=g.account_email WHERE g.id=1 AND g.auth_failed_at IS NULL AND g.connected_at=?`
    )
    .bind(connectedAt)
    .first<Pick<CommGmailCredentialsRow, "account_email" | "refresh_token_enc">>();
  if (!row) return null;
  const refreshToken = await decryptRefreshToken(config, row.account_email, row.refresh_token_enc);
  const outcome = await googleToken(
    config,
    { grant_type: "refresh_token", refresh_token: refreshToken },
    request
  );
  if (
    outcome.status === 401 ||
    (outcome.status >= 400 && outcome.status < 500 && outcome.payload.error === "invalid_grant")
  ) {
    throw new GmailRefreshAuthError();
  }
  return outcome.ok &&
    typeof outcome.payload.access_token === "string" &&
    outcome.payload.access_token
    ? outcome.payload.access_token
    : null;
}

export async function revokeGmailToken(
  token: string,
  request: GmailFetch = workerRequest
): Promise<boolean> {
  const response = await request(REVOKE_URL, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }),
    signal: globalThis.AbortSignal.timeout(20_000),
  });
  if (redirected(response)) return false;
  return (
    response.ok ||
    (response.status === 400 && (await readObject(response)).error === "invalid_token")
  );
}

/** Dans les 400, ne pas prendre `invalidArgument` seul pour une adresse refusée. */
function targetsRecipient(message: unknown): boolean {
  return (
    typeof message === "string" &&
    /^(?:Invalid (?:To|Cc|Bcc) header|Recipient address required)\.?$/i.test(message.trim())
  );
}

export class GmailTransport implements MailTransport {
  constructor(private readonly request: GmailFetch = workerRequest) {}

  async send({
    raw,
    accessToken,
    signal,
  }: Parameters<MailTransport["send"]>[0]): Promise<MailResult> {
    if (!accessToken) return { kind: "auth", code: "gmail_auth" };
    const request = this.request;
    const response = await request(SEND_URL, {
      method: "POST",
      redirect: "manual",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ raw }),
      signal,
    });
    if (redirected(response)) return classifyGmail({ status: response.status });
    const payload = await readObject(response);
    const error = object(payload.error);
    const details = Array.isArray(error.errors) ? error.errors.map(object) : [];
    const reasons = details.flatMap((entry) =>
      typeof entry.reason === "string" ? [entry.reason] : []
    );
    return classifyGmail({
      status: response.status,
      reasons,
      invalidGrant: payload.error === "invalid_grant",
      invalidRecipient:
        targetsRecipient(error.message) || details.some(({ message }) => targetsRecipient(message)),
      messageId:
        typeof payload.id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(payload.id)
          ? payload.id
          : null,
    });
  }
}
