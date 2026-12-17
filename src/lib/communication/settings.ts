import type { D1Database } from "@cloudflare/workers-types";
import { logger } from "@/lib/logger";
import type { CommSettingsRow, CommGmailCredentialsRow } from "@/db/types";
import type { CommMode, CommSettings } from "./api-types";
import { validWindow } from "./time";

export const COMM_DEFAULTS = {
  senderNameDefault: "Les Amis de l'Harmonie de Sucy-en-Brie",
  senderEmail: "communication@amis-harmonie-sucy.fr",
  replyTo: "maxime@amis-harmonie-sucy.fr",
  dailyCap: 100,
  batchSize: 10,
  windowStart: "09:00",
  windowEnd: "19:00",
};

export const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";

export function validHeader(value: unknown): value is string {
  return (
    typeof value === "string" &&
    Array.from(value).every((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
  );
}

export function normalizeEmail(value: unknown): string | null {
  if (!validHeader(value)) return null;
  const email = value.trim().toLowerCase();
  const [local, domain, ...rest] = email.split("@");
  const atom = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+$/;
  const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  return email.length <= 254 &&
    local.length <= 64 &&
    local.split(".").every((part) => atom.test(part)) &&
    rest.length === 0 &&
    domain?.includes(".") &&
    domain.split(".").every((part) => label.test(part))
    ? email
    : null;
}

export function toCommMode(value: unknown): CommMode {
  return value === "on" || value === "test" ? value : "off";
}

export function validSettingsBounds(
  batch: unknown,
  cap: unknown,
  start: unknown,
  end: unknown
): boolean {
  return (
    typeof batch === "number" &&
    Number.isInteger(batch) &&
    batch >= 1 &&
    batch <= 20 &&
    typeof cap === "number" &&
    Number.isInteger(cap) &&
    cap >= 1 &&
    cap <= 500 &&
    validWindow(start, end)
  );
}

export async function readCommSettings(db: D1Database, configured = false): Promise<CommSettings> {
  const defaults: CommSettings = {
    ...COMM_DEFAULTS,
    mode: "off",
    effectiveMode: "off",
    testRecipient: null,
    openTrackingEnabled: false,
    updatedAt: null,
    gmail: {
      configured,
      connected: false,
      accountEmail: null,
      connectedAt: null,
      authFailedAt: null,
    },
  };
  try {
    const row = await db
      .prepare("SELECT * FROM comm_settings WHERE id = 1")
      .first<CommSettingsRow>();
    if (!row) return defaults;
    const mode = toCommMode(row.mode);
    const senderEmail = normalizeEmail(row.sender_email);
    const replyTo = normalizeEmail(row.reply_to);
    const testRecipient = normalizeEmail(row.test_recipient);
    const senderName = validHeader(row.sender_name_default) && row.sender_name_default.trim();
    const valid =
      Boolean(senderEmail && replyTo && senderName) &&
      validSettingsBounds(row.batch_size, row.daily_cap, row.window_start, row.window_end);
    const gmail = await db
      .prepare(
        `SELECT account_email, connected_at, auth_failed_at, scope,
        length(refresh_token_enc) AS token_length FROM comm_gmail_credentials WHERE id = 1`
      )
      .first<
        Pick<
          CommGmailCredentialsRow,
          "account_email" | "connected_at" | "auth_failed_at" | "scope"
        > & { token_length: number }
      >();
    const connected = Boolean(
      configured &&
      gmail &&
      senderEmail &&
      gmail.account_email === senderEmail &&
      !gmail.auth_failed_at &&
      gmail.token_length &&
      gmail.scope.split(/\s+/).includes(GMAIL_SEND_SCOPE)
    );
    const effectiveMode =
      valid &&
      !gmail?.auth_failed_at &&
      ((mode === "on" && connected) || (mode === "test" && testRecipient))
        ? mode
        : "off";
    return {
      mode,
      effectiveMode,
      testRecipient,
      senderEmail: senderEmail ?? defaults.senderEmail,
      replyTo: replyTo ?? defaults.replyTo,
      senderNameDefault: senderName || defaults.senderNameDefault,
      dailyCap: valid ? row.daily_cap : defaults.dailyCap,
      batchSize: valid ? row.batch_size : defaults.batchSize,
      windowStart: valid ? row.window_start : defaults.windowStart,
      windowEnd: valid ? row.window_end : defaults.windowEnd,
      openTrackingEnabled: row.open_tracking_enabled === 1,
      updatedAt: row.updated_at,
      gmail: {
        configured,
        connected,
        accountEmail: gmail?.account_email ?? null,
        connectedAt: gmail?.connected_at ?? null,
        authFailedAt: gmail?.auth_failed_at ?? null,
      },
    };
  } catch {
    logger.error("Lecture des réglages Communication impossible.");
    return defaults;
  }
}
