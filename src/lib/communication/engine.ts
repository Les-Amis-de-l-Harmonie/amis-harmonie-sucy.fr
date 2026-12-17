import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import { logger } from "@/lib/logger";
import { personalize } from "./links";
import { GmailRefreshAuthError } from "./gmail";
import { buildRawMime } from "./mime";
import type { MimeInput } from "./mime";
import { purgeCommunication } from "./purge";
import {
  blockUnresolvedWaves,
  claimNextSend,
  expireWaves,
  finishQueues,
  hasDueWave,
  pauseAfterAuthFailure,
  startDueWaves,
} from "./queue";
import type { ClaimedSend } from "./queue";
import { readCommSettings } from "./settings";
import { inWindow } from "./time";
import { sendWithTimeout } from "./transport";
import type { MailResult, MailTransport } from "./transport";

export interface CampaignEngineOptions {
  transport: MailTransport;
  getAccessToken: (connectedAt: string | null) => Promise<string | null>;
  gmailConfigured?: boolean;
  clock?: () => Date;
}

function writeResult(
  db: D1Database,
  send: ClaimedSend,
  result: MailResult,
  at: string
): D1PreparedStatement {
  const status =
    result.kind === "accepted" || result.kind === "refused" || result.kind === "uncertain"
      ? result.kind
      : "pending";
  return db
    .prepare(
      `UPDATE comm_sends SET status=?1,updated_at=?2,provider_message_id=?3,error_code=?4,
    claim_token=NULL,claimed_at=CASE WHEN ?1='pending' THEN NULL ELSE claimed_at END
    WHERE id=?5 AND claim_token=?6 AND status='claimed'`
    )
    .bind(
      status,
      at,
      result.kind === "accepted" ? result.messageId : null,
      result.kind === "accepted" ? null : result.code,
      send.id,
      send.claim_token
    );
}

async function accepted(
  db: D1Database,
  send: ClaimedSend,
  result: Extract<MailResult, { kind: "accepted" }>,
  at: string
): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const written = await writeResult(db, send, result, at).run();
      if (written.meta.changes === 1) return true;
      // Une réponse D1 perdue peut masquer une écriture réussie ; ne pas renvoyer l'e-mail.
      const row = await db
        .prepare("SELECT status,provider_message_id FROM comm_sends WHERE id=?")
        .bind(send.id)
        .first<{ status: string; provider_message_id: string | null }>();
      if (row?.status === "accepted" && row.provider_message_id === result.messageId) return true;
    } catch {
      /* Nouvelle tentative d'écriture uniquement. */
    }
  }
  logger.error("Envoi accepté, résultat D1 non confirmé.", {
    sendId: send.id,
    gmailId: result.messageId,
  });
  return false;
}

async function dispatch(
  transport: MailTransport,
  accessToken: string,
  send: ClaimedSend
): Promise<MailResult> {
  let raw: string;
  try {
    if (!send.email_normalized || !send.pref_token || !send.unsub_token)
      throw new Error("Destinataire incomplet.");
    const content = JSON.parse(send.payload) as Omit<MimeInput, "recipient" | "unsubscribeUrl">;
    const bodies = personalize(
      content,
      send.unsub_token,
      send.pref_token,
      send.pixel_allowed ? send.open_token : null
    );
    raw = buildRawMime({ ...content, ...bodies, recipient: send.email_normalized });
  } catch {
    return { kind: "content", code: "invalid_mime" };
  }
  return sendWithTimeout(transport, raw, accessToken);
}

export async function runCampaignTick(
  db: D1Database,
  options: CampaignEngineOptions
): Promise<void> {
  const clock = options.clock ?? (() => new Date());
  const started = globalThis.performance.now();
  const now = clock();
  await purgeCommunication(db, now);
  await expireWaves(db, now.toISOString());
  await blockUnresolvedWaves(db, now);
  const settings = await readCommSettings(db, options.gmailConfigured === true);
  if (settings.effectiveMode !== "on" || !inWindow(now, settings.windowStart, settings.windowEnd))
    return;
  if (!(await hasDueWave(db, now.toISOString()))) return;

  const connectedAt = settings.gmail.connectedAt;
  let accessToken: string | null;
  try {
    accessToken = await options.getAccessToken(connectedAt);
  } catch (error) {
    if (error instanceof GmailRefreshAuthError) {
      await pauseAfterAuthFailure(db, clock().toISOString(), connectedAt);
    }
    // Panne transitoire : ne réserver aucune ligne et ne pas bloquer la connexion.
    return;
  }
  if (!accessToken) return;
  await startDueWaves(db, clock().toISOString());

  let refused = 0;
  for (let i = 0; i < settings.batchSize && globalThis.performance.now() - started < 70_000; i++) {
    const claim = await claimNextSend(db, clock(), connectedAt);
    if (!claim) {
      await finishQueues(db, clock(), connectedAt);
      return;
    }
    const result = await dispatch(options.transport, accessToken, claim);
    const at = clock().toISOString();
    if (result.kind === "accepted") {
      if (!(await accepted(db, claim, result, at))) return;
      continue;
    }

    if (result.kind === "refused") refused++;
    const next =
      result.kind === "quota" || result.kind === "auth" || refused === 2
        ? "paused"
        : result.kind === "uncertain" || result.kind === "content"
          ? "blocked"
          : null;
    const reason =
      refused === 2
        ? "recipient_circuit_breaker"
        : result.kind === "uncertain"
          ? "uncertain"
          : result.code;
    const write = writeResult(db, claim, result, at);
    if (next) {
      await db.batch([
        write,
        ...(result.kind === "auth"
          ? [
              db
                .prepare(
                  `UPDATE comm_gmail_credentials SET auth_failed_at=?
          WHERE id=1 AND connected_at=? AND changes()=1`
                )
                .bind(at, connectedAt),
            ]
          : []),
        db
          .prepare(
            `UPDATE comm_waves SET status=?1,block_reason=?2,updated_at=?3
          WHERE changes()=1 AND id=?4 AND status IN ('running','paused')`
          )
          .bind(next, reason, at, claim.wave_id),
      ]);
      if (result.kind === "auth") await pauseAfterAuthFailure(db, at, connectedAt);
      // L'arrêt sur quota/erreur structurelle évite de propager un incident à une autre vague.
      return;
    }
    const written = await write.run();
    if (written.meta.changes !== 1) return;
  }
}
