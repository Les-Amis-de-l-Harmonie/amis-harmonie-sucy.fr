import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import { isPublicToken, newToken } from "./tokens";

type UnsubscribeProof = { kind: "send" | "preferences"; token: string };

/** Ne remplace pas une opposition plus forte (plainte, rebond, opposition manuelle…). */
export function unsubscribeStatements(
  db: D1Database,
  proof: UnsubscribeProof,
  at: string
): D1PreparedStatement[] {
  const address =
    proof.kind === "send"
      ? "SELECT email_normalized FROM comm_sends WHERE unsub_token = ?1"
      : "SELECT email_normalized FROM comm_contacts WHERE pref_token = ?1";
  const source =
    proof.kind === "send"
      ? "(SELECT 'send:' || id FROM comm_sends WHERE unsub_token=?1)"
      : "'preferences'";
  return [
    db
      .prepare(
        `UPDATE comm_contacts SET last_interaction_at=?2, updated_at=?2
      WHERE email_normalized IN (${address}) AND (NOT EXISTS (SELECT 1 FROM comm_suppressions s
        WHERE s.email_normalized=comm_contacts.email_normalized) OR EXISTS (SELECT 1 FROM comm_consents n
        WHERE n.contact_id=comm_contacts.id AND n.purpose='newsletter' AND n.withdrawn_at IS NULL))`
      )
      .bind(proof.token, at),
    db
      .prepare(
        `INSERT INTO comm_suppressions (email_normalized,reason,created_at,source)
      SELECT target.email_normalized,'unsubscribe',?2,${source} FROM (${address}) target
      WHERE target.email_normalized IS NOT NULL ON CONFLICT(email_normalized) DO NOTHING`
      )
      .bind(proof.token, at),
    db
      .prepare(
        `UPDATE comm_consents SET withdrawn_at=?2 WHERE purpose='newsletter' AND withdrawn_at IS NULL
      AND contact_id IN (SELECT id FROM comm_contacts WHERE email_normalized IN (${address}))`
      )
      .bind(proof.token, at),
    db
      .prepare(
        `UPDATE free_reservations SET newsletter_opt_in=0, unsubscribed_at=?2, updated_at=datetime('now')
      WHERE email_normalized IN (${address}) AND newsletter_opt_in=1`
      )
      .bind(proof.token, at),
    // Le lien de préférences déjà diffusé (courriels transférés, archivés) cesse de fonctionner.
    // Pas pour « newsletter non » depuis la page de préférences : la personne s'y trouve.
    ...(proof.kind === "send"
      ? [
          db
            .prepare(
              `UPDATE comm_contacts SET pref_token=?2
      WHERE email_normalized IN (${address})`
            )
            .bind(proof.token, newToken()),
        ]
      : []),
  ];
}

export async function unsubscribe(db: D1Database, token: string, now = new Date()): Promise<void> {
  if (!isPublicToken(token)) return;
  const known = await db
    .prepare(
      "SELECT 1 AS known FROM comm_sends WHERE unsub_token=? AND email_normalized IS NOT NULL"
    )
    .bind(token)
    .first();
  if (!known) return;
  await db.batch(unsubscribeStatements(db, { kind: "send", token }, now.toISOString()));
}
