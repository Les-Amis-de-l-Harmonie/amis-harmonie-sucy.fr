import type { D1Database } from "@cloudflare/workers-types";
import type { CommWaveRow, CommWaveVersionRow } from "@/db/types";
import { auditStatement } from "./audit";
import { personalize } from "./links";
import { buildRawMime } from "./mime";
import { pauseAfterAuthFailure } from "./queue";
import { readCommSettings } from "./settings";
import { newToken } from "./tokens";
import { sendWithTimeout, SimulatedTransport } from "./transport";
import type { MailTransport } from "./transport";

export interface WaveTrialOptions {
  transport?: MailTransport;
  getAccessToken?: () => Promise<string | null>;
  gmailConfigured?: boolean;
  clock?: () => Date;
}

export async function testWave(
  db: D1Database,
  waveId: number,
  userId: number,
  options: WaveTrialOptions = {}
): Promise<string> {
  const clock = options.clock ?? (() => new Date());
  const at = clock().toISOString();
  const settings = await readCommSettings(db, options.gmailConfigured === true);
  const recipient = settings.testRecipient;
  if (settings.effectiveMode === "off" || !recipient)
    throw new Error("Les essais sont désactivés ou l’adresse d’essai manque.");
  const wave = await db
    .prepare("SELECT * FROM comm_waves WHERE id=? AND status IN ('frozen','tested')")
    .bind(waveId)
    .first<CommWaveRow>();
  const hash = wave?.frozen_hash;
  if (!hash) throw new Error("Gelez la vague avant de lancer un essai.");
  const { results: versions } = await db
    .prepare("SELECT * FROM comm_wave_versions WHERE wave_id=? ORDER BY id")
    .bind(waveId)
    .all<CommWaveVersionRow>();
  if (!versions.length) throw new Error("Aucune version figée à essayer.");
  const [{ results: launches }] = await db.batch<{ id: number; wave_version_id: number }>([
    db
      .prepare(
        `INSERT INTO comm_test_sends
    (wave_id,wave_version_id,content_hash,frozen_hash,recipient,status,created_at)
    SELECT w.id,v.id,v.content_hash,w.frozen_hash,?3,'started',?4 FROM comm_waves w
    JOIN comm_wave_versions v ON v.wave_id=w.id WHERE w.id=?1 AND w.frozen_hash=?2 AND w.status IN ('frozen','tested')
    RETURNING id,wave_version_id`
      )
      .bind(waveId, hash, recipient, at),
    db
      .prepare(
        `INSERT INTO comm_audit (user_id,action,entity,entity_id,detail_json,created_at)
      SELECT ?,'test_start','wave',?,json_object('versions',changes()),? WHERE changes()>0`
      )
      .bind(userId, waveId, at),
  ]);
  if (launches.length !== versions.length)
    throw new Error("La vague a changé avant le lancement de l’essai.");
  const trialIds = new Map(launches.map((trial) => [trial.wave_version_id, trial.id]));

  const transport = options.transport ?? new SimulatedTransport();
  const accessToken =
    options.getAccessToken && settings.gmail.connected
      ? await options.getAccessToken().catch(() => null)
      : null;
  if (settings.gmail.connected && !accessToken) {
    await pauseAfterAuthFailure(db, clock().toISOString(), settings.gmail.connectedAt);
    await db
      .prepare(
        `UPDATE comm_test_sends SET status='auth', error_code='gmail_auth'
      WHERE id IN (SELECT value FROM json_each(?)) AND status='started'`
      )
      .bind(JSON.stringify(launches.map(({ id }) => id)))
      .run();
    throw new Error("La connexion Gmail doit être rétablie avant de lancer l’essai.");
  }
  let complete = true;
  // Les jetons de clic sont ceux du rendu figé ; les jetons personnels n'existent pas en base.
  for (const version of versions) {
    const current = await readCommSettings(db, options.gmailConfigured === true);
    if (current.effectiveMode === "off" || current.testRecipient !== recipient) {
      complete = false;
      break;
    }
    const personal = personalize(
      version,
      newToken(),
      newToken(),
      current.openTrackingEnabled && version.open_pixel ? newToken() : null
    );
    const mime = buildRawMime({
      ...personal,
      subject: `[ESSAI] ${version.subject}`,
      senderName: version.sender_name,
      senderEmail: version.sender_email,
      recipient,
      replyTo: version.reply_to,
    });
    const outcome = await sendWithTimeout(transport, mime, accessToken);
    const result = await db
      .prepare(
        `UPDATE comm_test_sends SET status=?,provider_message_id=?,error_code=?
      WHERE id=? AND wave_version_id=? AND status='started'`
      )
      .bind(
        outcome.kind,
        outcome.kind === "accepted" ? outcome.messageId : null,
        outcome.kind === "accepted" ? null : outcome.code,
        trialIds.get(version.id) ?? null,
        version.id
      )
      .run();
    if (outcome.kind === "auth" && settings.gmail.connected)
      await pauseAfterAuthFailure(db, clock().toISOString(), settings.gmail.connectedAt);
    if (outcome.kind !== "accepted" || result.meta.changes !== 1) {
      complete = false;
      break;
    }
  }
  if (!complete) {
    await db
      .prepare(
        `UPDATE comm_test_sends SET status='cancelled' WHERE id IN (SELECT value FROM json_each(?)) AND status='started'`
      )
      .bind(JSON.stringify(launches.map(({ id }) => id)))
      .run();
    throw new Error("L’essai n’a pas réussi pour toutes les versions.");
  }
  const finished = clock().toISOString();
  const [updated] = await db.batch([
    db
      .prepare(
        `UPDATE comm_waves SET status='tested',tested_hash=?2,tested_at=?3,updated_at=?3
      WHERE id=?1 AND status IN ('frozen','tested') AND frozen_hash=?2`
      )
      .bind(waveId, hash, finished),
    auditStatement(
      db,
      {
        userId,
        action: "test",
        entity: "wave",
        entityId: waveId,
        detail: { versions: versions.length, simulated: !options.transport },
        at: finished,
      },
      true
    ),
  ]);
  if (updated.meta.changes !== 1)
    throw new Error("La vague a changé pendant l’essai ; le nouveau public doit être essayé.");
  return hash;
}
