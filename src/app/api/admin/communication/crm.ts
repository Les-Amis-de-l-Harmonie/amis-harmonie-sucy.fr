import { z } from "zod";
import type { CommStructureRow } from "@/db/types";
import type {
  StructureDetail,
  StructureSearchInput,
  StructureSummary,
} from "@/lib/communication/api-types";
import { relayDestination } from "@/lib/communication/links";
import {
  ApiError,
  body,
  create,
  decodeJson,
  email,
  httpsUrl,
  name,
  note,
  pagination,
  PIPELINE_STATES,
  PRIORITIES,
  queryOption,
  required,
  safeId,
  shortText,
  STRUCTURE_KINDS,
  timestamp,
  update,
} from "./common";
import type { CommRequest } from "./common";

const participants = z.record(z.string().regex(/^\d{4}$/), z.number().int().min(0).max(1_000_000));
const actionKind = z.enum(["note", "email", "appel", "visite", "reponse"]);
const nullText = (max: number) =>
  shortText(max)
    .transform((s) => s || null)
    .nullable();
export const structureInput = z.strictObject({
  name: name(),
  shortName: nullText(160).optional(),
  kind: z.enum(STRUCTURE_KINDS),
  city: nullText(160).optional(),
  distanceKm: z.number().min(0).max(30_000).nullable().optional(),
  priority: z.enum(PRIORITIES).nullable().optional(),
  styles: nullText(1000).optional(),
  website: httpsUrl.nullable().optional(),
  phone: nullText(60).optional(),
  email: email.nullable().optional(),
  ownerUserId: safeId.nullable().optional(),
  pipelineStatus: z.enum(PIPELINE_STATES).optional(),
  nextAction: nullText(300).optional(),
  nextActionAt: timestamp.nullable().optional(),
  relaySlug: z
    .string()
    .regex(/^[a-z0-9-]{3,40}$/)
    .nullable()
    .optional(),
  relayTargetUrl: z
    .string()
    .max(2048)
    .refine((value) => relayDestination(value) !== null, {
      message: "La cible d’un relais doit être une page du site ou de la billetterie.",
    })
    .transform((value) => relayDestination(value) as string)
    .nullable()
    .optional(),
  participants: participants.optional(),
  notes: note(4000).nullable().optional(),
});
export const structureExportFields = {
  id: safeId.optional(),
  relayVisits: z.number().int().nonnegative().optional(),
  ownerName: z.string().nullable().optional(),
  actions: z.array(z.unknown()).max(50).optional(),
};
const structurePatch = structureInput.partial().extend(structureExportFields);
export type StructureInput = z.infer<typeof structureInput>;
export type StructurePatch = z.infer<typeof structurePatch>;

export const structureColumns = [
  "name",
  "short_name",
  "kind",
  "city",
  "distance_km",
  "priority",
  "styles",
  "website",
  "phone",
  "email",
  "owner_user_id",
  "pipeline_status",
  "next_action",
  "next_action_at",
  "relay_slug",
  "relay_target_url",
  "history_json",
  "notes",
] as const;

export function structureRecord(data: StructurePatch, old?: CommStructureRow) {
  return {
    name: data.name ?? old?.name,
    short_name: data.shortName,
    kind: data.kind ?? old?.kind,
    city: data.city,
    distance_km: data.distanceKm,
    priority: data.priority,
    styles: data.styles,
    website: data.website,
    phone: data.phone,
    email: data.email,
    owner_user_id: data.ownerUserId,
    pipeline_status: data.pipelineStatus,
    next_action: data.nextAction,
    next_action_at: data.nextActionAt,
    relay_slug: data.relaySlug,
    relay_target_url: data.relayTargetUrl,
    history_json: data.participants === undefined ? undefined : JSON.stringify(data.participants),
    notes: data.notes,
  };
}

export function structureValues(
  data: StructurePatch,
  old?: CommStructureRow
): Array<string | number | null> {
  const record = structureRecord(data, old);
  return structureColumns.map((key) =>
    record[key] === undefined
      ? (old?.[key] ??
        (key === "pipeline_status" ? "a_qualifier" : key === "history_json" ? "{}" : null))
      : (record[key] ?? null)
  );
}

type StructureRead = CommStructureRow & {
  ownerName: string | null;
  visits: number;
  kind: StructureSummary["kind"];
  priority: StructureSummary["priority"];
  pipeline_status: StructureSummary["pipelineStatus"];
};
const userName = (user: string, profile: string) =>
  `coalesce(nullif(trim(coalesce(${profile}.first_name,'')||' '||coalesce(${profile}.last_name,'')),''),${user}.email)`;
const select = `SELECT s.*,${userName("u", "p")} AS ownerName,
  (SELECT coalesce(sum(count),0) FROM comm_relay_visits_daily WHERE structure_id=s.id) AS visits
  FROM comm_structures s LEFT JOIN users u ON u.id=s.owner_user_id LEFT JOIN musician_profiles p ON p.user_id=u.id`;

function summarize(s: StructureRead): StructureSummary {
  return {
    id: s.id,
    name: s.name,
    shortName: s.short_name,
    kind: s.kind,
    city: s.city,
    distanceKm: s.distance_km,
    priority: s.priority,
    pipelineStatus: s.pipeline_status,
    nextAction: s.next_action,
    nextActionAt: s.next_action_at,
    ownerName: s.ownerName,
    email: s.email,
    phone: s.phone,
    relaySlug: s.relay_slug,
    relayVisits: s.visits,
    participants: decodeJson(participants, s.history_json, {}),
  };
}

const structureSearch = z.strictObject({
  q: z
    .string()
    .max(200)
    .transform((q) => q.trim())
    .optional(),
  kind: z.enum(STRUCTURE_KINDS).optional(),
  priority: z.enum(PRIORITIES).optional(),
  status: z.enum(PIPELINE_STATES).optional(),
});

export async function searchStructures(ctx: CommRequest): Promise<StructureSummary[]> {
  return listStructures(ctx, await body(ctx, structureSearch));
}

export async function listStructures(
  ctx: CommRequest,
  input?: StructureSearchInput
): Promise<StructureSummary[]> {
  const { query } = ctx;
  if (query.has("q"))
    throw new ApiError(400, "La recherche doit être envoyée dans le corps de la requête POST.");
  const { pageSize, offset } = pagination(query);
  const rows = await ctx.db
    .prepare(
      `${select} WHERE (?1 IS NULL OR s.kind=?1) AND (?2 IS NULL OR s.priority=?2)
    AND (?3 IS NULL OR s.pipeline_status=?3) AND (?4='' OR instr(lower(s.name||' '||coalesce(s.city,'')||' '||coalesce(s.email,'')),lower(?4))>0)
    ORDER BY CASE WHEN s.priority IS NULL THEN 1 ELSE 0 END,s.priority,s.name COLLATE NOCASE,s.id LIMIT ?5 OFFSET ?6`
    )
    .bind(
      input ? (input.kind ?? null) : queryOption(query, "kind", STRUCTURE_KINDS),
      input ? (input.priority ?? null) : queryOption(query, "priority", PRIORITIES),
      input ? (input.status ?? null) : queryOption(query, "status", PIPELINE_STATES),
      input?.q ?? "",
      pageSize,
      offset
    )
    .all<StructureRead>();
  return rows.results.map(summarize);
}

export async function dueStructures(ctx: CommRequest): Promise<StructureSummary[]> {
  const until = new Date(ctx.now.getTime() + 7 * 86_400_000).toISOString();
  const rows = await ctx.db
    .prepare(
      `${select} WHERE s.next_action_at<=? AND s.next_action IS NOT NULL
    AND s.pipeline_status<>'sans_suite' ORDER BY s.next_action_at,s.id LIMIT 50`
    )
    .bind(until)
    .all<StructureRead>();
  return rows.results.map(summarize);
}

export async function getStructure(ctx: CommRequest, id: number): Promise<StructureDetail> {
  const [structure, actions] = await Promise.all([
    ctx.db.prepare(`${select} WHERE s.id=?`).bind(id).first<StructureRead>(),
    ctx.db
      .prepare(
        `SELECT a.id,a.kind,a.summary,a.done_at AS doneAt,${userName("u", "p")} AS userName
      FROM comm_structure_actions a LEFT JOIN users u ON u.id=a.user_id LEFT JOIN musician_profiles p ON p.user_id=u.id
      WHERE a.structure_id=? ORDER BY a.done_at DESC,a.id DESC LIMIT 50`
      )
      .bind(id)
      .all<StructureDetail["actions"][number]>(),
  ]);
  const s = required(structure, "Structure");
  return {
    ...summarize(s),
    styles: s.styles,
    website: s.website,
    relayTargetUrl: s.relay_target_url,
    notes: s.notes,
    ownerUserId: s.owner_user_id,
    actions: actions.results,
  };
}

export async function saveStructure(ctx: CommRequest, id?: number): Promise<StructureDetail> {
  const data = id === undefined ? await body(ctx, structureInput) : await body(ctx, structurePatch);
  if (!Object.keys(data).length)
    throw new ApiError(400, "Aucune modification de structure indiquée.");
  if (
    data.ownerUserId &&
    !(await ctx.db
      .prepare("SELECT id FROM users WHERE id=? AND is_active=1")
      .bind(data.ownerUserId)
      .first())
  ) {
    throw new ApiError(400, "Responsable introuvable.");
  }
  const current =
    id === undefined
      ? undefined
      : required(
          await ctx.db
            .prepare("SELECT * FROM comm_structures WHERE id=?")
            .bind(id)
            .first<CommStructureRow>(),
          "Structure"
        );
  const values = structureValues(data, current);
  if (id === undefined) {
    id = await create(
      ctx,
      ctx.db
        .prepare(
          `INSERT INTO comm_structures (${structureColumns.join(",")},created_at,updated_at)
      VALUES (${structureColumns.map(() => "?").join(",")},?,?)`
        )
        .bind(...values, ctx.at, ctx.at),
      "structure"
    );
  } else {
    await update(
      ctx,
      [
        ctx.db
          .prepare(
            `UPDATE comm_structures SET ${structureColumns.map((col) => `${col}=?`).join(",")},updated_at=?
      WHERE id=? AND updated_at=?`
          )
          .bind(...values, ctx.at, id, current?.updated_at ?? null),
      ],
      "update",
      "structure",
      id
    );
  }
  return getStructure(ctx, id);
}

export async function addStructureAction(ctx: CommRequest, id: number): Promise<StructureDetail> {
  const data = await body(
    ctx,
    z.strictObject({ kind: actionKind, summary: note(3000).refine(Boolean), doneAt: timestamp })
  );
  required(
    await ctx.db.prepare("SELECT id FROM comm_structures WHERE id=?").bind(id).first(),
    "Structure"
  );
  await create(
    ctx,
    ctx.db
      .prepare(
        `INSERT INTO comm_structure_actions (structure_id,kind,summary,done_at,user_id,created_at)
    VALUES (?,?,?,?,?,?)`
      )
      .bind(id, data.kind, data.summary, data.doneAt, ctx.userId, ctx.at),
    "structure_action"
  );
  return getStructure(ctx, id);
}
