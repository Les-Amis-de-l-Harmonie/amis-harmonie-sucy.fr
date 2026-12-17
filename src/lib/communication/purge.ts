import type { D1Database } from "@cloudflare/workers-types";
import { monthsAgo, parisTime } from "./time";

/** Verrou journalier via D1 : le jour n'est enregistré que si tout le batch réussit. */
export async function purgeCommunication(db: D1Database, now = new Date()): Promise<boolean> {
  const { day } = parisTime(now);
  const settings = await db
    .prepare("SELECT last_purge_day FROM comm_settings WHERE id=1")
    .first<{ last_purge_day: string | null }>();
  if (!settings || (settings.last_purge_day && settings.last_purge_day >= day)) return false;
  const cutoff = monthsAgo(now, 13);
  const old = monthsAgo(now, 36);
  const unlocked =
    "EXISTS (SELECT 1 FROM comm_settings WHERE id = 1 AND (last_purge_day IS NULL OR last_purge_day < ?1))";
  const sends = `wave_id IN (SELECT id FROM comm_waves WHERE status IN ('done','expired','cancelled')
    AND julianday(updated_at) < julianday(?2)) AND
    (contact_id IS NOT NULL OR email_normalized IS NOT NULL OR unsub_token IS NOT NULL OR open_token IS NOT NULL)`;
  const exclusions = `campaign_id IN (SELECT id FROM comm_campaigns WHERE status='archived' AND julianday(updated_at) < julianday(?2))`;
  const contacts = "julianday(COALESCE(last_interaction_at, created_at)) < julianday(?3)";
  const opens = "julianday(last_at) < julianday(?2)";
  const audit = "julianday(created_at) < julianday(?3)";
  const results = await db.batch([
    db
      .prepare(
        `INSERT INTO comm_audit (action,entity,created_at,detail_json)
      SELECT 'purge','communication',?4,json_object(
        'sends',(SELECT count(*) FROM comm_sends WHERE ${sends}),
        'exclusions',(SELECT count(*) FROM comm_campaign_exclusions WHERE ${exclusions}),
        'opens',(SELECT count(*) FROM comm_opens WHERE ${opens}),
        'contacts',(SELECT count(*) FROM comm_contacts WHERE ${contacts}),
        'audit',(SELECT count(*) FROM comm_audit WHERE ${audit})) WHERE ${unlocked}`
      )
      .bind(day, cutoff, old, now.toISOString()),
    db
      .prepare(
        `UPDATE comm_sends SET email_normalized=NULL,contact_id=NULL,unsub_token=NULL,open_token=NULL
      WHERE ${sends} AND ${unlocked}`
      )
      .bind(day, cutoff),
    db
      .prepare(`DELETE FROM comm_campaign_exclusions WHERE ${exclusions} AND ${unlocked}`)
      .bind(day, cutoff),
    db.prepare(`DELETE FROM comm_opens WHERE ${opens} AND ${unlocked}`).bind(day, cutoff),
    db
      .prepare(`DELETE FROM comm_contacts WHERE ${contacts} AND ${unlocked}`)
      .bind(day, cutoff, old),
    db.prepare(`DELETE FROM comm_audit WHERE ${audit} AND ${unlocked}`).bind(day, cutoff, old),
    db.prepare(`UPDATE comm_settings SET last_purge_day=?1 WHERE id=1 AND ${unlocked}`).bind(day),
  ]);
  return results[6].meta.changes === 1;
}
