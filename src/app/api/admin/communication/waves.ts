import { z } from "zod";
import type { CommWaveRow } from "@/db/types";
import type { WaveActionResult, WaveDetail } from "@/lib/communication/api-types";
import { freezeWave, unfreezeStatements, unfreezeWave } from "@/lib/communication/freeze";
import { testWave } from "@/lib/communication/test-send";
import { GmailTransport, getGmailAccessToken } from "@/lib/communication/gmail";
import {
  approveWave,
  cancelWave,
  pauseWave,
  resolveSend,
  resumeWave,
} from "@/lib/communication/transitions";
import { editableCampaign } from "./campaigns";
import {
  ApiError,
  body,
  conflict,
  create,
  name,
  optionalBody,
  required,
  safeId,
  timestamp,
  update,
} from "./common";
import type { CommRequest } from "./common";
import { getWave } from "./waves-read";

export const waveActions = [
  "freeze",
  "unfreeze",
  "test",
  "approve",
  "pause",
  "resume",
  "cancel",
  "resolve",
] as const;
type WaveAction = (typeof waveActions)[number];

const waveInput = z.strictObject({
  name: name(),
  kind: z.enum(["principale", "relance"]),
  parentWaveId: safeId.nullable().optional(),
  scheduledAt: timestamp,
  deadlineAt: timestamp,
});

export async function saveWave(ctx: CommRequest, id: number, editing = false): Promise<WaveDetail> {
  const data = await body(ctx, waveInput);
  if (data.deadlineAt <= data.scheduledAt)
    throw new ApiError(400, "L’échéance doit être postérieure à l’horaire d’envoi.");
  const { db } = ctx;
  const old = editing
    ? required(
        await db.prepare("SELECT * FROM comm_waves WHERE id=?").bind(id).first<CommWaveRow>(),
        "Vague"
      )
    : null;
  const campaignId = old?.campaign_id ?? id;
  await editableCampaign(ctx, campaignId);
  const parent =
    data.parentWaveId === undefined ? (old?.parent_wave_id ?? null) : data.parentWaveId;
  if (data.kind === "principale" && parent !== null)
    throw new ApiError(400, "Une vague principale ne peut pas avoir de vague de départ.");
  if (data.kind === "relance") {
    if (parent === null || parent === old?.id)
      throw new ApiError(400, "Sélectionnez une vague de départ distincte.");
    const valid = await db
      .prepare(
        `WITH RECURSIVE parents(id,parent_wave_id) AS (
      SELECT id,parent_wave_id FROM comm_waves WHERE id=? AND campaign_id=?
      UNION SELECT w.id,w.parent_wave_id FROM comm_waves w JOIN parents p ON w.id=p.parent_wave_id)
      SELECT count(*) AS n FROM parents WHERE NOT EXISTS (SELECT 1 FROM parents WHERE id=?)`
      )
      .bind(parent, campaignId, old?.id ?? null)
      .first<number>("n");
    if (!valid) throw new ApiError(400, "La vague de départ est invalide pour cette campagne.");
  }
  if (!old) {
    const waveId = await create(
      ctx,
      db
        .prepare(
          `INSERT INTO comm_waves
      (name,kind,parent_wave_id,scheduled_at,deadline_at,created_at,updated_at,campaign_id) VALUES (?,?,?,?,?,?,?,?)`
        )
        .bind(
          data.name,
          data.kind,
          parent,
          data.scheduledAt,
          data.deadlineAt,
          ctx.at,
          ctx.at,
          campaignId
        ),
      "wave"
    );
    return getWave(ctx, waveId);
  }
  if (!["draft", "frozen", "tested", "approved"].includes(old.status))
    conflict("L’horaire d’une vague lancée ne peut plus être modifié.");
  await update(
    ctx,
    [
      ...unfreezeStatements(db, id, ctx.at, old.updated_at),
      db
        .prepare(
          `UPDATE comm_waves SET name=?,kind=?,parent_wave_id=?,
    scheduled_at=?,deadline_at=?,updated_at=? WHERE id=? AND status IN ('draft') AND updated_at=?`
        )
        .bind(
          data.name,
          data.kind,
          parent,
          data.scheduledAt,
          data.deadlineAt,
          ctx.at,
          id,
          old.status === "draft" ? old.updated_at : ctx.at
        ),
    ],
    "update",
    "wave",
    id
  );
  return getWave(ctx, id);
}

export async function deleteWave(ctx: CommRequest, id: number) {
  required(await ctx.db.prepare("SELECT id FROM comm_waves WHERE id=?").bind(id).first(), "Vague");
  await update(
    ctx,
    [
      ...unfreezeStatements(ctx.db, id, ctx.at),
      ctx.db.prepare("DELETE FROM comm_waves WHERE id=? AND status IN ('draft')").bind(id),
    ],
    "delete",
    "wave",
    id
  );
  return { ok: true };
}

const messages: Record<WaveAction, string> = {
  freeze: "Vague figée.",
  unfreeze: "Vague remise en brouillon.",
  test: "Essai simulé terminé. Aucun e-mail n’a été envoyé.",
  approve: "Vague approuvée.",
  pause: "Vague mise en pause.",
  resume: "Vague reprise.",
  cancel: "Vague annulée.",
  resolve: "Résolution enregistrée.",
};

export async function actOnWave(
  ctx: CommRequest,
  id: number,
  action: WaveAction
): Promise<WaveActionResult> {
  const { db, userId, now } = ctx;
  let message = messages[action];
  required(await db.prepare("SELECT id FROM comm_waves WHERE id=?").bind(id).first(), "Vague");
  switch (action) {
    case "freeze":
      await freezeWave(db, id, userId, now);
      break;
    case "unfreeze":
      await unfreezeWave(db, id, userId, now);
      break;
    case "test": {
      await optionalBody(ctx, z.strictObject({}));
      const trial = await testWave(db, id, userId, {
        gmailConfigured: Boolean(ctx.gmail),
        transport: new GmailTransport(),
        getAccessToken: (connectedAt) => getGmailAccessToken(db, ctx.gmail ?? null, connectedAt),
      });
      if (trial.transport === "gmail")
        message = "Essai accepté par Gmail pour toutes les versions.";
      break;
    }
    case "approve": {
      const data = await body(
        ctx,
        z.strictObject({ frozenHash: z.string().regex(/^[a-f0-9]{64}$/) })
      );
      if (!ctx.gmail)
        conflict(
          "L’approbation exige une connexion Gmail et un essai réel de toutes les versions."
        );
      await approveWave(db, id, userId, data.frozenHash, now);
      break;
    }
    case "pause":
      await pauseWave(db, id, userId, now);
      break;
    case "resume":
      await resumeWave(db, id, userId, now);
      break;
    case "cancel":
      await cancelWave(db, id, userId, now);
      break;
    case "resolve": {
      const data = await body(
        ctx,
        z.strictObject({ sendId: safeId, outcome: z.enum(["accepted", "pending"]) })
      );
      await resolveSend(db, id, userId, data, now);
      break;
    }
  }
  return { wave: await getWave(ctx, id), message };
}
