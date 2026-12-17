import { z } from "zod";
import type { CommCampaignRow, CommVariantRow } from "@/db/types";
import type {
  CampaignDetail,
  CampaignSummary,
  TemplatePreview,
  Variant,
} from "@/lib/communication/api-types";
import { rewriteLinks, personalize } from "@/lib/communication/links";
import { totalsForStatuses } from "@/lib/communication/stats";
import { getTemplate, renderTemplate } from "@/lib/communication/templates";
import { newToken } from "@/lib/communication/tokens";
import {
  ApiError,
  body,
  conflict,
  create,
  decodeJson,
  email,
  name,
  note,
  PAGE_SIZE,
  pagination,
  required,
  safeId,
  segmentDefinition,
  shortText,
  update,
  mutate,
} from "./common";
import type { CommRequest } from "./common";
import { listCampaignWaves } from "./waves-read";

const editableWaves = "('frozen','tested','approved')";
export const editableCampaign = async (ctx: CommRequest, id: number) => {
  const row = required(
    await ctx.db
      .prepare("SELECT * FROM comm_campaigns WHERE id=?")
      .bind(id)
      .first<CommCampaignRow>(),
    "Campagne"
  );
  if (row.status !== "active") conflict("La campagne est archivée.");
  return row;
};

function invalidateFrozenCampaign(ctx: CommRequest, campaignId: number, expected?: CommVariantRow) {
  const guard = `AND EXISTS (SELECT 1 FROM comm_campaigns WHERE id=? AND status='active') ${
    expected ? "AND EXISTS (SELECT 1 FROM comm_variants WHERE id=? AND updated_at=?)" : ""
  }`;
  const args = [campaignId, campaignId, ...(expected ? [expected.id, expected.updated_at] : [])];
  const scope = `SELECT id FROM comm_waves WHERE campaign_id=? AND status IN ${editableWaves} ${guard}`;
  return [
    ctx.db.prepare(`DELETE FROM comm_sends WHERE wave_id IN (${scope})`).bind(...args),
    ctx.db.prepare(`DELETE FROM comm_wave_versions WHERE wave_id IN (${scope})`).bind(...args),
    ctx.db
      .prepare(
        `UPDATE comm_waves SET status='draft', frozen_at=NULL,frozen_hash=NULL,tested_at=NULL,tested_hash=NULL,
      approved_at=NULL,approved_hash=NULL,approved_by=NULL,block_reason=NULL,updated_at=?
      WHERE campaign_id=? AND status IN ${editableWaves} ${guard}`
      )
      .bind(ctx.at, ...args),
  ];
}

type CampaignRead = Omit<CampaignSummary, "totals"> & { counts: string };
const select = `SELECT c.id,c.name,c.event_id AS eventId,e.title AS eventTitle,c.goal_text AS goalText,c.status,
  c.updated_at AS updatedAt,(SELECT count(*) FROM comm_variants WHERE campaign_id=c.id) AS variants,
  (SELECT count(*) FROM comm_waves WHERE campaign_id=c.id) AS waves,
  (SELECT json_group_object(status,n) FROM (SELECT s.status,count(*) AS n FROM comm_waves w
    JOIN comm_sends s ON s.wave_id=w.id WHERE w.campaign_id=c.id GROUP BY s.status)) AS counts,
  (SELECT coalesce(sum(d.filtered_count),0) FROM comm_waves w JOIN comm_wave_versions v ON v.wave_id=w.id
    JOIN comm_links l ON l.wave_version_id=v.id JOIN comm_link_clicks_daily d ON d.link_id=l.id WHERE w.campaign_id=c.id) AS clicksFiltered
  FROM comm_campaigns c LEFT JOIN events e ON e.id=c.event_id`;
const countSchema = z.partialRecord(
  z.enum(["pending", "claimed", "accepted", "refused", "excluded", "uncertain", "expired"]),
  z.number().int().min(0)
);
function summarize({ counts, ...row }: CampaignRead): CampaignSummary {
  return {
    ...row,
    status: row.status === "active" ? "active" : "archived",
    totals: totalsForStatuses(decodeJson(countSchema, counts, {})),
  };
}

export async function listCampaigns(ctx: CommRequest): Promise<CampaignSummary[]> {
  const { pageSize, offset } = pagination(ctx.query);
  return (
    await ctx.db
      .prepare(
        `${select} ORDER BY CASE c.status WHEN 'active' THEN 0 ELSE 1 END,c.updated_at DESC,c.id DESC LIMIT ? OFFSET ?`
      )
      .bind(pageSize, offset)
      .all<CampaignRead>()
  ).results.map(summarize);
}

const stringRecord = z.record(z.string().regex(/^[a-z0-9_]{1,60}$/), z.string().max(5000));
function variantDto(row: CommVariantRow): Variant {
  return {
    id: row.id,
    name: row.name,
    templateKey: row.template_key,
    subject: row.subject,
    preheader: row.preheader,
    fields: decodeJson(stringRecord, row.fields_json, {}),
    links: decodeJson(stringRecord, row.links_json, {}),
    senderName: row.sender_name,
    segment: decodeJson(segmentDefinition, row.segment_json, {}),
    priority: row.priority,
  };
}

export async function getCampaign(ctx: CommRequest, id: number): Promise<CampaignDetail> {
  const [row, variants, waves, exclusions] = await Promise.all([
    ctx.db.prepare(`${select} WHERE c.id=?`).bind(id).first<CampaignRead>(),
    ctx.db
      .prepare("SELECT * FROM comm_variants WHERE campaign_id=? ORDER BY priority,id LIMIT ?")
      .bind(id, PAGE_SIZE)
      .all<CommVariantRow>(),
    listCampaignWaves(ctx, id),
    ctx.db
      .prepare("SELECT count(*) AS count FROM comm_campaign_exclusions WHERE campaign_id=?")
      .bind(id)
      .first<number>("count"),
  ]);
  return {
    ...summarize(required(row, "Campagne")),
    variants_: variants.results.map(variantDto),
    waves_: waves,
    exclusions: exclusions ?? 0,
  };
}

const campaignInput = z.strictObject({
  name: name(),
  eventId: safeId.nullable().optional(),
  goalText: note(3000).nullable().optional(),
});
const campaignPatch = campaignInput
  .partial()
  .extend({ status: z.enum(["active", "archived"]).optional() });
export async function saveCampaign(ctx: CommRequest, id?: number): Promise<CampaignDetail> {
  const data = id === undefined ? await body(ctx, campaignInput) : await body(ctx, campaignPatch);
  if (!Object.keys(data).length)
    throw new ApiError(400, "Aucune modification de campagne indiquée.");
  if (
    data.eventId &&
    !(await ctx.db.prepare("SELECT id FROM events WHERE id=?").bind(data.eventId).first())
  ) {
    throw new ApiError(400, "Événement introuvable.");
  }
  if (id === undefined) {
    id = await create(
      ctx,
      ctx.db
        .prepare(
          `INSERT INTO comm_campaigns (name,event_id,goal_text,created_by,created_at,updated_at)
      VALUES (?,?,?,?,?,?)`
        )
        .bind(data.name, data.eventId ?? null, data.goalText ?? null, ctx.userId, ctx.at, ctx.at),
      "campaign"
    );
  } else {
    const old = required(
      await ctx.db
        .prepare("SELECT * FROM comm_campaigns WHERE id=?")
        .bind(id)
        .first<CommCampaignRow>(),
      "Campagne"
    );
    const status = "status" in data ? (data.status ?? old.status) : old.status;
    await update(
      ctx,
      [
        ctx.db
          .prepare(
            `UPDATE comm_campaigns SET name=?,event_id=?,goal_text=?,status=?,updated_at=?
      WHERE id=? AND updated_at=?`
          )
          .bind(
            data.name ?? old.name,
            data.eventId === undefined ? old.event_id : data.eventId,
            data.goalText === undefined ? old.goal_text : data.goalText || null,
            status,
            ctx.at,
            id,
            old.updated_at
          ),
      ],
      "update",
      "campaign",
      id
    );
  }
  return getCampaign(ctx, id);
}

const templateInput = z.strictObject({
  templateKey: name(100),
  preheader: shortText(300),
  fields: stringRecord,
  links: stringRecord,
});
const variantInput = templateInput.extend({
  name: name(),
  subject: name(250),
  senderName: shortText(200),
  segment: segmentDefinition,
  priority: z.number().int().min(0).max(100_000),
});
function previewTemplate(input: z.infer<typeof templateInput>): TemplatePreview {
  const template = getTemplate(input.templateKey);
  if (!template) throw new ApiError(400, "Modèle d’e-mail inconnu.");
  try {
    const keys = new Set(template.fields.map(({ key }) => key));
    if (Object.keys(input.fields).some((key) => !keys.has(key)))
      throw new Error("Un champ ne fait pas partie du modèle.");
    const rendered = renderTemplate(input.templateKey, input);
    const result = rewriteLinks(rendered, template, input.links, false);
    const { html, text } = personalize(result, newToken(), newToken(), null);
    return { html, text };
  } catch (error) {
    throw new ApiError(
      400,
      error instanceof Error ? error.message : "Le modèle ne peut pas être rendu."
    );
  }
}

export async function handleTemplatePreview(ctx: CommRequest): Promise<TemplatePreview> {
  return previewTemplate(await body(ctx, templateInput));
}

export async function saveVariant(
  ctx: CommRequest,
  id: number,
  editing = false
): Promise<CampaignDetail> {
  const data = await body(ctx, variantInput);
  previewTemplate(data);
  const old = editing
    ? required(
        await ctx.db
          .prepare("SELECT * FROM comm_variants WHERE id=?")
          .bind(id)
          .first<CommVariantRow>(),
        "Variante"
      )
    : undefined;
  const campaignId = old?.campaign_id ?? id;
  await editableCampaign(ctx, campaignId);
  const values = [
    data.name,
    data.templateKey,
    data.subject,
    data.preheader,
    JSON.stringify(data.fields),
    JSON.stringify(data.links),
    data.senderName,
    JSON.stringify(data.segment),
    data.priority,
    ctx.at,
  ];
  const invalidate = invalidateFrozenCampaign(ctx, campaignId, old);
  if (old) {
    await update(
      ctx,
      [
        ...invalidate,
        ctx.db
          .prepare(
            `UPDATE comm_variants SET name=?,template_key=?,subject=?,preheader=?,fields_json=?,
      links_json=?,sender_name=?,segment_json=?,priority=?,updated_at=? WHERE id=? AND updated_at=?
      AND EXISTS (SELECT 1 FROM comm_campaigns c WHERE c.id=comm_variants.campaign_id AND c.status='active')`
          )
          .bind(...values, id, old.updated_at),
      ],
      "update",
      "variant",
      id
    );
  } else {
    await update(
      ctx,
      [
        ...invalidate,
        ctx.db
          .prepare(
            `INSERT INTO comm_variants
      (name,template_key,subject,preheader,fields_json,links_json,sender_name,segment_json,priority,updated_at,created_at,campaign_id)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,c.id FROM comm_campaigns c WHERE c.id=? AND c.status='active'`
          )
          .bind(...values, ctx.at, campaignId),
      ],
      "add_variant",
      "campaign",
      campaignId
    );
  }
  return getCampaign(ctx, campaignId);
}

export async function deleteVariant(ctx: CommRequest, id: number): Promise<CampaignDetail> {
  const variant = required(
    await ctx.db.prepare("SELECT * FROM comm_variants WHERE id=?").bind(id).first<CommVariantRow>(),
    "Variante"
  );
  await editableCampaign(ctx, variant.campaign_id);
  await update(
    ctx,
    [
      ...invalidateFrozenCampaign(ctx, variant.campaign_id, variant),
      ctx.db
        .prepare(
          `DELETE FROM comm_variants WHERE id=?
    AND updated_at=? AND EXISTS (SELECT 1 FROM comm_campaigns c WHERE c.id=comm_variants.campaign_id AND c.status='active')`
        )
        .bind(id, variant.updated_at),
    ],
    "delete",
    "variant",
    id
  );
  return getCampaign(ctx, variant.campaign_id);
}

export async function addExclusions(ctx: CommRequest, id: number) {
  const data = await body(
    ctx,
    z.strictObject({ emails: z.array(email).min(1).max(2000), reason: name(250) })
  );
  required(
    await ctx.db.prepare("SELECT id FROM comm_campaigns WHERE id=?").bind(id).first(),
    "Campagne"
  );
  const [result] = await mutate(
    ctx,
    [
      ctx.db
        .prepare(
          `INSERT INTO comm_campaign_exclusions (campaign_id,email_normalized,reason,created_at)
    SELECT ?1,value,?2,?3 FROM json_each(?4) WHERE true ON CONFLICT(campaign_id,email_normalized) DO NOTHING`
        )
        .bind(id, data.reason, ctx.at, JSON.stringify([...new Set(data.emails)])),
    ],
    "exclude",
    "campaign",
    id
  );
  return { added: result.meta.changes };
}
