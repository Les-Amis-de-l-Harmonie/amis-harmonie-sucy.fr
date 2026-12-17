import { z } from "zod";
import type {
  ContactDetail,
  ContactList,
  ContactSearchInput,
  ContactSummary,
  Segment,
  SegmentPreview,
  SuppressionList,
  SuppressionSearchInput,
} from "@/lib/communication/api-types";
import { grantConsentStatement, withdrawConsentStatements } from "@/lib/communication/consent";
import { auditStatement } from "@/lib/communication/audit";
import { addressFingerprint } from "@/lib/communication/gmail-secrets";
import { previewSegment } from "@/lib/communication/segments";
import type { CommConsentRow, CommSegmentRow } from "@/db/types";
import {
  ApiError,
  body,
  create,
  decodeJson,
  email,
  name,
  note,
  pagination,
  parse,
  queryOption,
  required,
  safeId,
  segmentDefinition,
  SUPPRESSION_REASONS,
  SEND_STATES,
  tag,
  tags,
  update,
} from "./common";
import type { CommRequest } from "./common";

const selectContact = `SELECT c.id,c.email_normalized AS email,c.first_name AS firstName,c.last_name AS lastName,
  c.source,c.notes,c.last_interaction_at AS lastInteractionAt,s.reason AS suppressed,
  (SELECT json_group_array(tag) FROM (SELECT tag FROM comm_contact_tags WHERE contact_id=c.id ORDER BY tag)) AS tagsJson,
  CASE WHEN EXISTS (SELECT 1 FROM comm_consents WHERE contact_id=c.id AND purpose='newsletter' AND withdrawn_at IS NULL) THEN 'granted'
    WHEN EXISTS (SELECT 1 FROM comm_consents WHERE contact_id=c.id AND purpose='newsletter') THEN 'withdrawn' ELSE 'none' END AS newsletter,
  CASE WHEN EXISTS (SELECT 1 FROM comm_consents WHERE contact_id=c.id AND purpose='tracking' AND withdrawn_at IS NULL) THEN 'granted'
    WHEN EXISTS (SELECT 1 FROM comm_consents WHERE contact_id=c.id AND purpose='tracking') THEN 'withdrawn' ELSE 'none' END AS tracking
  FROM comm_contacts c LEFT JOIN comm_suppressions s ON s.email_normalized=c.email_normalized`;
type ContactRow = Omit<ContactSummary, "tags"> & { tagsJson: string; notes: string | null };

function contactSummary({ tagsJson, notes: _notes, ...row }: ContactRow): ContactSummary {
  return { ...row, tags: decodeJson(tags, tagsJson, []) };
}

const suppressionSearch = z.strictObject({
  q: z
    .string()
    .max(200)
    .transform((q) => q.trim())
    .optional(),
  page: z.number().int().min(1).max(100_000).optional(),
});
const contactSearch = suppressionSearch.extend({
  tag: tag.optional(),
  consent: z.enum(["granted", "withdrawn", "none"]).optional(),
});

function rejectQuerySearch(ctx: CommRequest) {
  if (ctx.query.has("q"))
    throw new ApiError(400, "La recherche doit être envoyée dans le corps de la requête POST.");
}

export async function listContacts(
  ctx: CommRequest,
  input?: ContactSearchInput
): Promise<ContactList> {
  const { db, query } = ctx;
  rejectQuerySearch(ctx);
  const { page, pageSize, offset } = pagination(
    input ? new URLSearchParams({ page: String(input.page ?? 1) }) : query
  );
  const q = input?.q ?? "";
  const selectedTag = input
    ? (input.tag ?? null)
    : query.get("tag")
      ? parse(tag, query.get("tag"))
      : null;
  const consent = input
    ? (input.consent ?? null)
    : queryOption(query, "consent", ["granted", "withdrawn", "none"] as const);
  const cte = `WITH base AS (${selectContact} WHERE
    (?1='' OR instr(lower(c.email_normalized),lower(?1))>0 OR instr(lower(coalesce(c.first_name,'')||' '||coalesce(c.last_name,'')),lower(?1))>0)
    AND (?2 IS NULL OR EXISTS (SELECT 1 FROM comm_contact_tags WHERE contact_id=c.id AND tag=?2)))`;
  const filter = `FROM base WHERE (?3 IS NULL OR newsletter=?3)`;
  const params = [q, selectedTag, consent];
  const [rows, total, available] = await Promise.all([
    db
      .prepare(`${cte} SELECT * ${filter} ORDER BY email LIMIT ?4 OFFSET ?5`)
      .bind(...params, pageSize, offset)
      .all<ContactRow>(),
    db
      .prepare(`${cte} SELECT count(*) AS count ${filter}`)
      .bind(...params)
      .first<number>("count"),
    db
      .prepare("SELECT tag,count(*) AS count FROM comm_contact_tags GROUP BY tag ORDER BY tag")
      .all<ContactList["tags"][number]>(),
  ]);
  return {
    items: rows.results.map(contactSummary),
    total: total ?? 0,
    page,
    pageSize,
    tags: available.results,
  };
}

export async function searchContacts(ctx: CommRequest): Promise<ContactList> {
  return listContacts(ctx, await body(ctx, contactSearch));
}

export async function getContact(ctx: CommRequest, id: number): Promise<ContactDetail> {
  const { db } = ctx;
  const [row, consents, sends] = await Promise.all([
    db.prepare(`${selectContact} WHERE c.id=?`).bind(id).first<ContactRow>(),
    db
      .prepare(
        "SELECT * FROM comm_consents WHERE contact_id=? AND purpose IN ('newsletter','tracking') ORDER BY granted_at DESC,id DESC LIMIT 50"
      )
      .bind(id)
      .all<CommConsentRow & { purpose: ContactDetail["consents"][number]["purpose"] }>(),
    db
      .prepare(
        `SELECT w.id AS waveId,w.name AS waveName,c.name AS campaignName,s.status,
      coalesce(s.attempted_at,s.created_at) AS at FROM comm_sends s JOIN comm_waves w ON w.id=s.wave_id
      JOIN comm_campaigns c ON c.id=w.campaign_id WHERE s.contact_id=? AND s.status IN (${SEND_STATES.map((s) => `'${s}'`).join(",")})
      ORDER BY s.created_at DESC,s.id DESC LIMIT 50`
      )
      .bind(id)
      .all<ContactDetail["sends"][number]>(),
  ]);
  const found = required(row, "Contact");
  return {
    ...contactSummary(found),
    notes: found.notes,
    sends: sends.results,
    consents: consents.results.map((item) => ({
      purpose: item.purpose,
      grantedAt: item.granted_at,
      withdrawnAt: item.withdrawn_at,
      source: item.source,
      proof: item.proof,
      textVersion: item.text_version,
    })),
  };
}

export async function patchContact(ctx: CommRequest, id: number): Promise<ContactDetail> {
  const input = await body(
    ctx,
    z.strictObject({ notes: note(4000).nullable().optional(), tags: tags.optional() })
  );
  if (input.notes === undefined && input.tags === undefined)
    throw new ApiError(400, "Aucune modification de contact indiquée.");
  await update(
    ctx,
    [
      ...(input.tags === undefined
        ? []
        : [
            ctx.db.prepare("DELETE FROM comm_contact_tags WHERE contact_id=?").bind(id),
            ctx.db
              .prepare(
                `INSERT INTO comm_contact_tags (contact_id,tag) SELECT c.id,j.value FROM json_each(?) j
        JOIN comm_contacts c ON c.id=?`
              )
              .bind(JSON.stringify(input.tags), id),
          ]),
      ctx.db
        .prepare(
          "UPDATE comm_contacts SET notes=CASE WHEN ? THEN ? ELSE notes END,updated_at=? WHERE id=?"
        )
        .bind(Number(input.notes !== undefined), input.notes || null, ctx.at, id),
    ],
    "update",
    "contact",
    id
  );
  return getContact(ctx, id);
}

export async function setContactConsent(ctx: CommRequest, id: number): Promise<ContactDetail> {
  const input = await body(
    ctx,
    z.strictObject({
      purpose: z.enum(["newsletter", "tracking"]),
      action: z.enum(["grant", "withdraw"]),
      proof: note(1000).refine(Boolean),
    })
  );
  const { db, at } = ctx;
  required(await db.prepare("SELECT id FROM comm_contacts WHERE id=?").bind(id).first(), "Contact");
  const statements =
    input.action === "grant"
      ? [
          grantConsentStatement(db, {
            contactId: id,
            purpose: input.purpose,
            grantedAt: at,
            at,
            source: "Opérateur",
            proof: input.proof,
          }),
        ]
      : withdrawConsentStatements(db, id, input.purpose, at, null, input.proof);
  await update(
    ctx,
    [
      ...statements,
      db
        .prepare("UPDATE comm_contacts SET last_interaction_at=?,updated_at=? WHERE id=?")
        .bind(at, at, id),
    ],
    `${input.action}_${input.purpose}`,
    "contact",
    id
  );
  return getContact(ctx, id);
}

export const suppressionInput = z.strictObject({
  email,
  reason: z.enum(SUPPRESSION_REASONS),
  source: name(200),
  note: note(1000).nullable().optional(),
});
export async function listSuppressions(
  ctx: CommRequest,
  input?: SuppressionSearchInput
): Promise<SuppressionList> {
  rejectQuerySearch(ctx);
  const { page, pageSize, offset } = pagination(
    input ? new URLSearchParams({ page: String(input.page ?? 1) }) : ctx.query
  );
  const q = input?.q ?? "";
  const filter = "FROM comm_suppressions WHERE (?1='' OR instr(email_normalized,lower(?1))>0)";
  const [rows, total] = await Promise.all([
    ctx.db
      .prepare(
        `SELECT email_normalized AS email,reason,source,note,created_at AS createdAt ${filter}
      ORDER BY created_at DESC,email_normalized LIMIT ?2 OFFSET ?3`
      )
      .bind(q, pageSize, offset)
      .all<SuppressionList["items"][number]>(),
    ctx.db.prepare(`SELECT count(*) AS total ${filter}`).bind(q).first<number>("total"),
  ]);
  return { items: rows.results, total: total ?? 0, page, pageSize };
}

export async function searchSuppressions(ctx: CommRequest): Promise<SuppressionList> {
  return listSuppressions(ctx, await body(ctx, suppressionSearch));
}

export async function addSuppression(ctx: CommRequest) {
  const input = await body(ctx, suppressionInput);
  await update(
    ctx,
    [
      ctx.db
        .prepare(
          `INSERT INTO comm_suppressions (email_normalized,reason,source,note,created_at)
      VALUES (?,?,?,?,?) ON CONFLICT(email_normalized) DO NOTHING`
        )
        .bind(input.email, input.reason, input.source, input.note ?? null, ctx.at),
    ],
    "create",
    "suppression",
    null
  );
  return { ok: true };
}

export async function removeSuppression(ctx: CommRequest) {
  const input = await body(
    ctx,
    z.strictObject({
      email,
      proof: note(500).refine(Boolean),
      confirmComplaint: z.boolean().optional(),
    })
  );
  if (!ctx.tokenKey)
    throw new ApiError(503, "La clé de chiffrement du module est absente : levée impossible.");
  const current = await ctx.db
    .prepare("SELECT reason FROM comm_suppressions WHERE email_normalized=?")
    .bind(input.email)
    .first<{ reason: string }>();
  if (!current) throw new ApiError(404, "Opposition introuvable.");
  if (current.reason === "complaint" && input.confirmComplaint !== true)
    throw new ApiError(
      409,
      "Cette opposition vient d’une plainte : confirmez explicitement la levée, preuve à l’appui."
    );
  const fingerprint = await addressFingerprint(ctx.tokenKey, input.email);
  // La preuve est conservée dans l'audit, sans aucune adresse éventuellement saisie dedans.
  const proof = input.proof.replace(/[^\s<>"']+@[^\s<>"']+/g, "[adresse]");
  const [result] = await ctx.db.batch([
    ctx.db
      .prepare("DELETE FROM comm_suppressions WHERE email_normalized=? AND reason=?")
      .bind(input.email, current.reason),
    auditStatement(
      ctx.db,
      {
        userId: ctx.userId,
        action: "delete",
        entity: "suppression",
        detail: { previousReason: current.reason, addressHmac: fingerprint, proof },
        at: ctx.at,
      },
      true
    ),
  ]);
  if (result.meta.changes !== 1)
    throw new ApiError(409, "L’opposition a changé entre-temps : relisez la liste.");
  return { ok: true };
}

const segmentInput = z.strictObject({ name: name(), definition: segmentDefinition });
function segmentDto(row: CommSegmentRow): Segment {
  return {
    id: row.id,
    name: row.name,
    definition: decodeJson(segmentDefinition, row.definition_json, {}),
  };
}
export async function listSegments(ctx: CommRequest): Promise<Segment[]> {
  return (
    await ctx.db
      .prepare("SELECT * FROM comm_segments ORDER BY name,id LIMIT ? OFFSET ?")
      .bind(pagination(ctx.query).pageSize, pagination(ctx.query).offset)
      .all<CommSegmentRow>()
  ).results.map(segmentDto);
}

export async function saveSegment(ctx: CommRequest, id?: number): Promise<Segment> {
  const data = await body(ctx, segmentInput);
  const definition = JSON.stringify(data.definition);
  let segmentId: number;
  if (id === undefined) {
    segmentId = await create(
      ctx,
      ctx.db
        .prepare(
          "INSERT INTO comm_segments (name,definition_json,created_at,updated_at) VALUES (?,?,?,?)"
        )
        .bind(data.name, definition, ctx.at, ctx.at),
      "segment"
    );
  } else {
    await update(
      ctx,
      [
        ctx.db
          .prepare("UPDATE comm_segments SET name=?,definition_json=?,updated_at=? WHERE id=?")
          .bind(data.name, definition, ctx.at, id),
      ],
      "update",
      "segment",
      id
    );
    segmentId = id;
  }
  return { id: segmentId, ...data };
}

export async function deleteSegment(ctx: CommRequest, id: number) {
  await update(
    ctx,
    [ctx.db.prepare("DELETE FROM comm_segments WHERE id=?").bind(id)],
    "delete",
    "segment",
    id
  );
  return { ok: true };
}

export async function handleSegmentPreview(ctx: CommRequest): Promise<SegmentPreview> {
  const { campaignId, ...definition } = await body(
    ctx,
    segmentDefinition.extend({ campaignId: safeId.optional() })
  );
  if (campaignId !== undefined)
    required(
      await ctx.db.prepare("SELECT id FROM comm_campaigns WHERE id=?").bind(campaignId).first(),
      "Campagne"
    );
  return previewSegment(ctx.db, definition, campaignId);
}
