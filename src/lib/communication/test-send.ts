import type { D1Database } from "@cloudflare/workers-types";
import type { CommWaveRow, CommWaveVersionRow } from "@/db/types";
import { auditStatement } from "./audit";
import { CommUserError } from "./errors";
import { GmailRefreshAuthError } from "./gmail";
import type { GmailTransport } from "./gmail";
import { personalize, restoreDestinations } from "./links";
import { buildRawMime } from "./mime";
import { pauseAfterAuthFailure } from "./queue";
import { readCommSettings } from "./settings";
import { newToken } from "./tokens";
import { sendWithTimeout, SimulatedTransport } from "./transport";

export interface WaveTrialOptions {
  transport?: GmailTransport;
  getAccessToken?: (connectedAt: string | null) => Promise<string | null>;
  gmailConfigured?: boolean;
  clock?: () => Date;
}

export async function testWave(
  db: D1Database,
  waveId: number,
  userId: number,
  options: WaveTrialOptions = {}
): Promise<{ hash: string; transport: "gmail" | "simulated" }> {
  const clock = options.clock ?? (() => new Date());
  const at = clock().toISOString();
  const settings = await readCommSettings(db, options.gmailConfigured === true);
  const recipient = settings.testRecipient;
  if (settings.effectiveMode === "off" || !recipient)
    throw new CommUserError(409, "Les essais sont désactivés ou l’adresse d’essai manque.");
  const wave = await db
    .prepare("SELECT * FROM comm_waves WHERE id=? AND status IN ('frozen','tested')")
    .bind(waveId)
    .first<CommWaveRow>();
  const hash = wave?.frozen_hash;
  if (!hash) throw new CommUserError(409, "Gelez la vague avant de lancer un essai.");
  const { results: versions } = await db
    .prepare("SELECT * FROM comm_wave_versions WHERE wave_id=? ORDER BY id")
    .bind(waveId)
    .all<CommWaveVersionRow>();
  if (!versions.length) throw new CommUserError(409, "Aucune version figée à essayer.");
  const real = settings.gmail.connected;
  if (real && (!options.transport || !options.getAccessToken))
    throw new CommUserError(503, "La connexion Gmail n’est pas utilisable pour cet essai.");
  if (real && versions.some((version) => version.sender_email !== settings.senderEmail))
    throw new CommUserError(409, "L’expéditeur figé ne correspond plus à la boîte Gmail.");
  let accessToken: string | null = null;
  if (real && options.getAccessToken) {
    try {
      accessToken = await options.getAccessToken(settings.gmail.connectedAt);
    } catch (error) {
      if (error instanceof GmailRefreshAuthError) {
        await pauseAfterAuthFailure(db, clock().toISOString(), settings.gmail.connectedAt);
        throw new CommUserError(
          409,
          "La connexion Gmail doit être rétablie avant de lancer l’essai."
        );
      }
      throw new CommUserError(
        503,
        "Le serveur de jetons Gmail est indisponible. Réessayez dans quelques instants."
      );
    }
    if (!accessToken) {
      throw new CommUserError(
        503,
        "Le serveur de jetons Gmail est indisponible. Réessayez dans quelques instants."
      );
    }
  }
  const transportName = real ? "gmail" : "simulated";
  const trialId = newToken();
  const { results: links } = await db
    .prepare(
      `SELECT l.token,l.destination_url,l.wave_version_id FROM comm_links l
    JOIN comm_wave_versions v ON v.id=l.wave_version_id WHERE v.wave_id=?`
    )
    .bind(waveId)
    .all<{ token: string; destination_url: string; wave_version_id: number }>();
  const [{ results: launches }] = await db.batch<{ id: number; wave_version_id: number }>([
    db
      .prepare(
        `INSERT INTO comm_test_sends
    (wave_id,wave_version_id,content_hash,frozen_hash,recipient,status,created_at,transport,trial_id)
    SELECT w.id,v.id,v.content_hash,w.frozen_hash,?3,'started',?4,?5,?6 FROM comm_waves w
    JOIN comm_wave_versions v ON v.wave_id=w.id WHERE w.id=?1 AND w.frozen_hash=?2 AND w.status IN ('frozen','tested')
    AND EXISTS (SELECT 1 FROM comm_settings WHERE id=1 AND mode IN ('test','on') AND lower(trim(test_recipient))=?3)
    RETURNING id,wave_version_id`
      )
      .bind(waveId, hash, recipient, at, transportName, trialId),
    db
      .prepare(
        `INSERT INTO comm_audit (user_id,action,entity,entity_id,detail_json,created_at)
      SELECT ?,'test_start','wave',?,json_object('versions',changes()),? WHERE changes()>0`
      )
      .bind(userId, waveId, at),
  ]);
  if (launches.length !== versions.length)
    throw new CommUserError(409, "La vague a changé avant le lancement de l’essai.");
  const trialIds = new Map(launches.map((trial) => [trial.wave_version_id, trial.id]));

  const transport = real && options.transport ? options.transport : new SimulatedTransport();
  let complete = true;
  let authFailed = false;
  // Liens directs ; les jetons personnels et de pixel n'existent pas en base.
  for (const version of versions) {
    const current = await readCommSettings(db, options.gmailConfigured === true);
    if (
      current.effectiveMode === "off" ||
      current.testRecipient !== recipient ||
      (real &&
        (!current.gmail.connected ||
          current.gmail.connectedAt !== settings.gmail.connectedAt ||
          current.senderEmail !== version.sender_email))
    ) {
      complete = false;
      break;
    }
    const personal = personalize(
      restoreDestinations(
        version,
        links.filter((link) => link.wave_version_id === version.id)
      ),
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
    if (outcome.kind === "auth" && real) {
      await pauseAfterAuthFailure(db, clock().toISOString(), settings.gmail.connectedAt);
      authFailed = true;
    }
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
    throw new CommUserError(
      409,
      authFailed
        ? "La connexion Gmail doit être rétablie avant de relancer l’essai."
        : "L’essai n’a pas réussi pour toutes les versions."
    );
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
        detail: { versions: versions.length, simulated: !real },
        at: finished,
      },
      true
    ),
  ]);
  if (updated.meta.changes !== 1)
    throw new CommUserError(
      409,
      "La vague a changé pendant l’essai ; le nouveau public doit être essayé."
    );
  return { hash, transport: transportName };
}
