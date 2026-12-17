import type { D1Database } from "@cloudflare/workers-types";
import { grantConsentStatement, withdrawConsentStatements } from "./consent";
import { parisTime } from "./time";
import { isPublicToken } from "./tokens";
import { unsubscribeStatements } from "./unsubscribe";

/** Au-delà, une ouverture supplémentaire du même message n'est plus comptée. */
const MAX_OPENS_PER_SEND = 50;

export interface PreferenceChoices {
  newsletter: boolean;
  tracking: boolean;
}

export async function readPreferences(
  db: D1Database,
  token: string
): Promise<(PreferenceChoices & { id: number }) | null> {
  if (!isPublicToken(token)) return null;
  const row = await db
    .prepare(
      `SELECT c.id,
    EXISTS (SELECT 1 FROM comm_consents WHERE contact_id=c.id AND purpose='newsletter' AND withdrawn_at IS NULL) AS newsletter,
    EXISTS (SELECT 1 FROM comm_consents WHERE contact_id=c.id AND purpose='tracking' AND withdrawn_at IS NULL) AS tracking
    FROM comm_contacts c WHERE c.pref_token=?`
    )
    .bind(token)
    .first<{ id: number; newsletter: number; tracking: number }>();
  return row && { id: row.id, newsletter: row.newsletter === 1, tracking: row.tracking === 1 };
}

export async function savePreferences(
  db: D1Database,
  token: string,
  choices: PreferenceChoices,
  now = new Date()
): Promise<void> {
  const contact = await readPreferences(db, token);
  if (!contact) return;
  const at = now.toISOString();
  const grant = (purpose: "newsletter" | "tracking") =>
    grantConsentStatement(db, {
      contactId: contact.id,
      prefToken: token,
      purpose,
      grantedAt: at,
      source: "preferences",
      proof: "Choix explicite",
      at,
    });
  await db.batch([
    ...(choices.newsletter
      ? [
          db
            .prepare(
              `DELETE FROM comm_suppressions WHERE reason='unsubscribe' AND email_normalized IN
        (SELECT email_normalized FROM comm_contacts WHERE pref_token=?)`
            )
            .bind(token),
          grant("newsletter"),
        ]
      : unsubscribeStatements(db, { kind: "preferences", token }, at)),
    ...(choices.tracking
      ? [grant("tracking")]
      : withdrawConsentStatements(db, contact.id, "tracking", at, token)),
    db
      .prepare(
        "UPDATE comm_contacts SET last_interaction_at=?,updated_at=? WHERE id=? AND pref_token=?"
      )
      .bind(at, at, contact.id, token),
  ]);
}

export async function recordOpen(db: D1Database, token: string, now = new Date()): Promise<void> {
  if (!isPublicToken(token)) return;
  const eligible = `FROM comm_sends s JOIN comm_wave_versions v ON v.id=s.wave_version_id
    WHERE s.open_token=?1 AND s.status IN ('accepted','claimed','uncertain') AND v.open_pixel=1
      AND EXISTS (SELECT 1 FROM comm_settings WHERE id=1 AND open_tracking_enabled=1)
      AND EXISTS (SELECT 1 FROM comm_consents WHERE contact_id=s.contact_id AND purpose='tracking' AND withdrawn_at IS NULL)`;
  await db.batch([
    db
      .prepare(
        `INSERT INTO comm_opens (send_id,first_at,last_at,count) SELECT s.id,?2,?2,1 ${eligible}
      ON CONFLICT(send_id) DO UPDATE SET last_at=excluded.last_at,count=count+1
      WHERE comm_opens.count < ${MAX_OPENS_PER_SEND}`
      )
      .bind(token, now.toISOString()),
    db
      .prepare(
        `INSERT INTO comm_opens_daily (wave_version_id,day,count) SELECT s.wave_version_id,?2,1 ${eligible}
      AND changes() > 0
      ON CONFLICT(wave_version_id,day) DO UPDATE SET count=count+1`
      )
      .bind(token, parisTime(now).day),
  ]);
}
