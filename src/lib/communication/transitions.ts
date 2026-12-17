import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import { auditStatement } from "./audit";
import { CommUserError } from "./errors";
import type { ResolveSendInput } from "./api-types";
import { testedRealSql } from "./real-trial";
import { GMAIL_SEND_SCOPE } from "./settings";

const NON_TERMINAL = "('draft','frozen','tested','approved','running','paused','blocked')";

async function auditedTransition(
  db: D1Database,
  update: D1PreparedStatement,
  waveId: number,
  userId: number,
  action: string,
  at: string
): Promise<void> {
  const [result] = await db.batch([
    update,
    auditStatement(db, { userId, action, entity: "wave", entityId: waveId, at }, true),
  ]);
  if (result.meta.changes !== 1)
    throw new CommUserError(
      409,
      "L’état de la vague a changé ou la transition n’est pas autorisée."
    );
}

export function approveWave(
  db: D1Database,
  waveId: number,
  userId: number,
  frozenHash: string,
  now = new Date()
): Promise<void> {
  if (!/^[0-9a-f]{64}$/.test(frozenHash))
    throw new CommUserError(400, "L’empreinte de la vague est invalide.");
  const at = now.toISOString();
  return auditedTransition(
    db,
    db
      .prepare(
        `UPDATE comm_waves SET status='approved',approved_hash=frozen_hash,
    approved_at=?1,approved_by=?2,updated_at=?1 WHERE id=?3 AND status IN ('tested')
    AND frozen_hash=?4 AND tested_hash=?4 AND tested_at IS NOT NULL AND ${testedRealSql("comm_waves")}
    AND EXISTS (SELECT 1 FROM comm_gmail_credentials g JOIN comm_settings s ON s.id=1 AND s.sender_email=g.account_email
      WHERE g.id=1 AND g.auth_failed_at IS NULL AND length(g.refresh_token_enc)>0
        AND instr(' '||g.scope||' ', ' ${GMAIL_SEND_SCOPE} ')>0)`
      )
      .bind(at, userId, waveId, frozenHash),
    waveId,
    userId,
    "approve",
    at
  );
}

export function pauseWave(
  db: D1Database,
  waveId: number,
  userId: number,
  now = new Date()
): Promise<void> {
  const at = now.toISOString();
  return auditedTransition(
    db,
    db
      .prepare(
        `UPDATE comm_waves SET status='paused',block_reason='manual',updated_at=?
    WHERE id=? AND status IN ('running')`
      )
      .bind(at, waveId),
    waveId,
    userId,
    "pause",
    at
  );
}

export function resumeWave(
  db: D1Database,
  waveId: number,
  userId: number,
  now = new Date()
): Promise<void> {
  const at = now.toISOString();
  const stale = new Date(now.getTime() - 600_000).toISOString();
  return auditedTransition(
    db,
    db
      .prepare(
        `UPDATE comm_waves SET status='running',block_reason=NULL,updated_at=?1
    WHERE id=?2 AND status IN ('paused','blocked') AND (status='paused' OR block_reason='gmail_bad_request')
      AND deadline_at>?1 AND frozen_hash IS NOT NULL AND approved_hash=frozen_hash
      AND NOT EXISTS (SELECT 1 FROM comm_sends WHERE wave_id=?2 AND
        (status='uncertain' OR (status='claimed' AND (claimed_at IS NULL OR claimed_at < ?3))))`
      )
      .bind(at, waveId, stale),
    waveId,
    userId,
    "resume",
    at
  );
}

export async function cancelWave(
  db: D1Database,
  waveId: number,
  userId: number,
  now = new Date()
): Promise<void> {
  const at = now.toISOString();
  const [result] = await db.batch([
    db
      .prepare(
        `UPDATE comm_waves SET status='cancelled',block_reason=NULL,updated_at=?
      WHERE id=? AND status IN ${NON_TERMINAL}`
      )
      .bind(at, waveId),
    auditStatement(db, { userId, action: "cancel", entity: "wave", entityId: waveId, at }, true),
    db
      .prepare(
        `UPDATE comm_sends SET status='excluded',excluded_reason='wave_cancelled',updated_at=?
      WHERE wave_id=? AND status='pending' AND EXISTS (SELECT 1 FROM comm_waves WHERE id=? AND status='cancelled')`
      )
      .bind(at, waveId, waveId),
  ]);
  if (result.meta.changes !== 1)
    throw new CommUserError(409, "Cette vague ne peut plus être annulée.");
}

export async function resolveSend(
  db: D1Database,
  waveId: number,
  userId: number,
  input: ResolveSendInput,
  now = new Date()
): Promise<void> {
  if (input.outcome !== "pending" && input.outcome !== "accepted")
    throw new CommUserError(400, "Issue de résolution inconnue.");
  const at = now.toISOString();
  const stale = new Date(now.getTime() - 600_000).toISOString();
  const delay = new Date(now.getTime() - 900_000).toISOString();
  const [result] = await db.batch([
    db
      .prepare(
        `UPDATE comm_sends SET status=CASE WHEN ?3='pending' AND EXISTS (SELECT 1 FROM comm_waves
        WHERE id=?2 AND status IN ('expired','done','cancelled')) THEN 'expired' ELSE ?3 END,
      updated_at=?4,claim_token=NULL,
      claimed_at=CASE WHEN ?3='pending' THEN NULL ELSE claimed_at END,error_code=NULL
      WHERE id=?1 AND wave_id=?2 AND (status='uncertain' OR
        (status='claimed' AND (claimed_at IS NULL OR claimed_at<?5)))
      AND (?3='accepted' OR attempted_at<=?6)`
      )
      .bind(input.sendId, waveId, input.outcome, at, stale, delay),
    auditStatement(
      db,
      {
        userId,
        action: "resolve",
        entity: "send",
        entityId: input.sendId,
        detail: { waveId, outcome: input.outcome },
        at,
      },
      true
    ),
    db
      .prepare(
        `UPDATE comm_waves SET status='running',block_reason=NULL,updated_at=?1
      WHERE changes()=1 AND id=?2 AND status IN ('blocked') AND block_reason IN ('uncertain','stale_claim')
      AND NOT EXISTS (SELECT 1 FROM comm_sends WHERE wave_id=?2 AND
        (status='uncertain' OR (status='claimed' AND (claimed_at IS NULL OR claimed_at<?3))))`
      )
      .bind(at, waveId, stale),
  ]);
  if (result.meta.changes !== 1)
    throw new CommUserError(
      409,
      "Cette ligne ne peut pas être résolue ainsi. Confirmer l’absence exige un délai de quinze minutes."
    );
}
