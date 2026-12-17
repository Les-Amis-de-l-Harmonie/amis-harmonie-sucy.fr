import type { D1Database } from "@cloudflare/workers-types";
import type { CommSendRow } from "@/db/types";
import { GMAIL_SEND_SCOPE } from "./settings";
import { testedRealSql } from "./real-trial";
import { parisTime } from "./time";
import { newToken } from "./tokens";

const expiry = "status IN ('approved','running','paused') AND deadline_at<=?1";
const staleSend =
  "(s.status='uncertain' OR (s.status='claimed' AND (s.claimed_at IS NULL OR s.claimed_at<?1)))";
const issue = `EXISTS (SELECT 1 FROM comm_sends s WHERE s.wave_id=comm_waves.id AND ${staleSend})`;
function waveDue(
  alias: "w" | "comm_waves",
  states: "'approved'" | "'approved','running'" | "'running'"
) {
  return `${alias}.status IN (${states}) AND ${alias}.scheduled_at<=?1 AND ${alias}.deadline_at>?1
    AND ${alias}.frozen_hash IS NOT NULL AND ${alias}.approved_hash=${alias}.frozen_hash
    AND EXISTS (SELECT 1 FROM comm_campaigns c WHERE c.id=${alias}.campaign_id AND c.status='active')
    AND ${testedRealSql(alias)}`;
}
const start = waveDue("comm_waves", "'approved'");

export async function hasDueWave(db: D1Database, at: string): Promise<boolean> {
  return (
    (await db
      .prepare(
        `SELECT EXISTS (SELECT 1 FROM comm_waves w WHERE ${waveDue("w", "'approved','running'")}) AS due`
      )
      .bind(at)
      .first<number>("due")) === 1
  );
}
const noWork =
  "NOT EXISTS (SELECT 1 FROM comm_sends WHERE wave_id=comm_waves.id AND status IN ('pending','claimed','uncertain'))";

async function ids(db: D1Database, predicate: string, ...params: string[]): Promise<number[]> {
  return (
    await db
      .prepare(`SELECT id FROM comm_waves WHERE ${predicate}`)
      .bind(...params)
      .all<{ id: number }>()
  ).results.map((row) => row.id);
}

export async function expireWaves(db: D1Database, at: string): Promise<void> {
  const waves = await ids(db, expiry, at);
  if (!waves.length) return;
  await db.batch(
    waves.flatMap((id) => [
      db
        .prepare(
          `UPDATE comm_waves SET status='expired',updated_at=?1,block_reason=NULL
      WHERE id=?2 AND ${expiry}`
        )
        .bind(at, id),
      db
        .prepare(
          `UPDATE comm_sends SET status='expired',updated_at=?1 WHERE wave_id=?2
      AND status='pending' AND EXISTS (SELECT 1 FROM comm_waves WHERE id=?2 AND status='expired')`
        )
        .bind(at, id),
    ])
  );
}

export async function blockUnresolvedWaves(db: D1Database, now: Date): Promise<void> {
  const stale = new Date(now.getTime() - 600_000).toISOString();
  const waves = await ids(db, `status IN ('running','paused') AND ${issue}`, stale);
  if (!waves.length) return;
  await db.batch(
    waves.map((id) =>
      db
        .prepare(
          `UPDATE comm_waves SET status='blocked',updated_at=?2,
    block_reason=CASE WHEN EXISTS (SELECT 1 FROM comm_sends WHERE wave_id=?3 AND status='uncertain')
      THEN 'uncertain' ELSE 'stale_claim' END
    WHERE id=?3 AND status IN ('running','paused') AND ${issue}`
        )
        .bind(stale, now.toISOString(), id)
    )
  );
}

export async function startDueWaves(db: D1Database, at: string): Promise<void> {
  const waves = await ids(db, start, at);
  if (!waves.length) return;
  await db.batch(
    waves.map((id) =>
      db
        .prepare(
          `UPDATE comm_waves SET status='running',updated_at=?1
    WHERE id=?2 AND ${start} AND EXISTS (SELECT 1 FROM comm_settings WHERE id=1 AND mode='on')`
        )
        .bind(at, id)
    )
  );
}

export async function pauseAfterAuthFailure(
  db: D1Database,
  at: string,
  connectedAt: string | null
): Promise<void> {
  const waves = await ids(
    db,
    "status IN ('approved','running') AND scheduled_at<=?1 AND deadline_at>?1",
    at
  );
  await db.batch([
    db
      .prepare("UPDATE comm_gmail_credentials SET auth_failed_at=? WHERE id=1 AND connected_at=?")
      .bind(at, connectedAt),
    ...waves.map((id) =>
      db
        .prepare(
          `UPDATE comm_waves SET status='paused',block_reason='gmail_auth',updated_at=?1
      WHERE id=?2 AND status IN ('approved','running') AND scheduled_at<=?1 AND deadline_at>?1
      AND EXISTS (SELECT 1 FROM comm_gmail_credentials WHERE id=1 AND connected_at=?3 AND auth_failed_at IS NOT NULL)`
        )
        .bind(at, id, connectedAt)
    ),
  ]);
}

const eligible = `s.email_normalized IS NOT NULL AND NOT EXISTS (SELECT 1 FROM comm_suppressions x WHERE x.email_normalized=s.email_normalized)
  AND NOT EXISTS (SELECT 1 FROM comm_campaign_exclusions x WHERE x.campaign_id=w.campaign_id AND x.email_normalized=s.email_normalized)
  AND EXISTS (SELECT 1 FROM comm_consents n WHERE n.contact_id=s.contact_id AND n.purpose='newsletter' AND n.withdrawn_at IS NULL)`;
const ready = waveDue("w", "'running'");
const available = `EXISTS (SELECT 1 FROM comm_settings cfg JOIN comm_gmail_credentials g ON g.id=1
  WHERE cfg.id=1 AND cfg.mode='on' AND ?3>=cfg.window_start AND ?3<cfg.window_end
  AND cfg.window_start GLOB '[0-2][0-9]:[0-5][0-9]' AND cfg.window_end GLOB '[0-2][0-9]:[0-5][0-9]'
  AND cfg.window_start<='23:59' AND cfg.window_end<='23:59' AND typeof(cfg.daily_cap)='integer'
  AND cfg.daily_cap BETWEEN 1 AND 500 AND typeof(cfg.batch_size)='integer' AND cfg.batch_size BETWEEN 1 AND 20
  AND g.auth_failed_at IS NULL AND g.connected_at=?4 AND g.account_email=cfg.sender_email
  AND length(g.refresh_token_enc)>0 AND instr(' '||g.scope||' ', ' ${GMAIL_SEND_SCOPE} ')>0
  AND (SELECT count(*) FROM comm_sends WHERE status IN ('accepted','claimed','uncertain') AND claimed_at>?2)<cfg.daily_cap)`;

function tickArgs(now: Date, connectedAt: string | null) {
  return [
    now.toISOString(),
    new Date(now.getTime() - 86_400_000).toISOString(),
    parisTime(now).time,
    connectedAt,
  ] as const;
}

export interface ClaimedSend extends CommSendRow {
  payload: string;
  pref_token: string | null;
  pixel_allowed: number;
}

export async function claimNextSend(
  db: D1Database,
  now: Date,
  connectedAt: string | null
): Promise<ClaimedSend | null> {
  return db
    .prepare(
      `UPDATE comm_sends SET status='claimed',claim_token=?5,claimed_at=?1,attempted_at=?1,updated_at=?1,
    error_code=NULL WHERE id=(SELECT s.id FROM comm_sends s JOIN comm_waves w ON w.id=s.wave_id
      WHERE s.status='pending' AND ${ready} AND ${eligible} AND ${available}
      ORDER BY w.scheduled_at,w.id,s.id LIMIT 1) AND status='pending'
    RETURNING *, (SELECT json_object('subject',v.subject,'senderName',v.sender_name,'senderEmail',v.sender_email,
      'replyTo',v.reply_to,'html',v.html,'text',v.text) FROM comm_wave_versions v WHERE v.id=comm_sends.wave_version_id) AS payload,
    (SELECT pref_token FROM comm_contacts c WHERE c.id=comm_sends.contact_id) AS pref_token,
    EXISTS (SELECT 1 FROM comm_consents n JOIN comm_settings cfg ON cfg.id=1
      WHERE n.contact_id=comm_sends.contact_id AND n.purpose='tracking' AND n.withdrawn_at IS NULL
      AND cfg.open_tracking_enabled=1) AS pixel_allowed`
    )
    .bind(...tickArgs(now, connectedAt), newToken())
    .first<ClaimedSend>();
}

export async function finishQueues(
  db: D1Database,
  now: Date,
  connectedAt: string | null
): Promise<void> {
  const args = tickArgs(now, connectedAt);
  await db
    .prepare(
      `UPDATE comm_sends SET status='excluded',updated_at=?1,excluded_reason=CASE
    WHEN EXISTS (SELECT 1 FROM comm_suppressions x WHERE x.email_normalized=comm_sends.email_normalized) THEN 'suppressed'
    WHEN EXISTS (SELECT 1 FROM comm_campaign_exclusions x JOIN comm_waves wave ON wave.campaign_id=x.campaign_id
      WHERE wave.id=comm_sends.wave_id AND x.email_normalized=comm_sends.email_normalized) THEN 'campaign_exclusion'
    ELSE 'no_newsletter_consent' END
    WHERE status='pending' AND id IN (SELECT s.id FROM comm_sends s JOIN comm_waves w ON w.id=s.wave_id
      WHERE s.status='pending' AND ${ready} AND NOT (${eligible})) AND ${available}`
    )
    .bind(...args)
    .run();
  const { results } = await db
    .prepare(
      `SELECT w.id FROM comm_waves w WHERE ${ready} AND ${available}
    AND NOT EXISTS (SELECT 1 FROM comm_sends WHERE wave_id=w.id AND status IN ('pending','claimed','uncertain'))`
    )
    .bind(...args)
    .all<{ id: number }>();
  if (!results.length) return;
  await db.batch(
    results.map(({ id }) =>
      db
        .prepare(
          `UPDATE comm_waves SET status='done',updated_at=?1
    WHERE id=?2 AND status IN ('running') AND ${noWork}`
        )
        .bind(args[0], id)
    )
  );
}
