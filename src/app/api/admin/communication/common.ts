import { z } from "zod";
import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import { auditStatement } from "@/lib/communication/audit";
import { CommUserError } from "@/lib/communication/errors";
import { httpsDestination } from "@/lib/communication/links";
import { normalizeEmail, validHeader } from "@/lib/communication/settings";
import { canonicalTimestamp } from "@/lib/communication/time";
import type { GmailConfig } from "@/lib/communication/gmail-secrets";

export const PAGE_SIZE = 50;
export const WAVE_STATES = [
  "draft",
  "frozen",
  "tested",
  "approved",
  "running",
  "paused",
  "blocked",
  "done",
  "expired",
  "cancelled",
] as const;
export const SEND_STATES = [
  "pending",
  "claimed",
  "accepted",
  "refused",
  "excluded",
  "uncertain",
  "expired",
] as const;
export const SUPPRESSION_REASONS = [
  "unsubscribe",
  "hard_bounce",
  "complaint",
  "manual",
  "imported",
] as const;
export const STRUCTURE_KINDS = [
  "club",
  "partenaire",
  "association",
  "seniors",
  "organisateur",
] as const;
export const PIPELINE_STATES = [
  "a_qualifier",
  "contact_verifie",
  "a_contacter",
  "contacte",
  "relais_accepte",
  "diffusion_confirmee",
  "participation",
  "sans_suite",
] as const;
export const PRIORITIES = ["A", "B", "C"] as const;

export class ApiError extends CommUserError {}

export interface CommRequest {
  db: D1Database;
  request: Request;
  query: URLSearchParams;
  userId: number;
  now: Date;
  at: string;
  sessionId?: string;
  gmail?: GmailConfig | null;
  /** `COMM_TOKEN_KEY` seule : suffit à l'empreinte d'audit, sans les secrets Google. */
  tokenKey?: Uint8Array<ArrayBuffer> | null;
}

export type CommImportRequest = Pick<CommRequest, "db" | "request" | "query" | "now" | "at"> & {
  userId: number | null;
};

export function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export function required<T>(value: T | null | undefined, name: string): T {
  if (value === null || value === undefined) throw new ApiError(404, `${name} introuvable.`);
  return value;
}

export function conflict(message: string): never {
  throw new ApiError(409, message);
}

export function idString(value: string): number {
  const id = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(id) || id <= 0)
    throw new ApiError(400, "Identifiant invalide.");
  return id;
}

export function optionalId(query: URLSearchParams, key: string): number | undefined {
  const value = query.get(key);
  return value === null ? undefined : idString(value);
}

export function pagination(query: URLSearchParams) {
  const page = optionalId(query, "page") ?? 1;
  if (page > 100_000) throw new ApiError(400, "Numéro de page invalide.");
  return { page, pageSize: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE };
}

export function queryOption<T extends string>(
  query: URLSearchParams,
  key: string,
  values: readonly T[]
): T | null {
  const raw = query.get(key);
  if (!raw) return null;
  const option = values.find((value) => value === raw);
  if (!option) throw new ApiError(400, `Filtre « ${key} » invalide.`);
  return option;
}

export function searchText(query: URLSearchParams): string {
  const q = (query.get("q") ?? "").trim();
  if (q.length > 200) throw new ApiError(400, "Recherche trop longue.");
  return q;
}

async function readBodyText(request: Request, limit = 131_072): Promise<string> {
  if (Number(request.headers.get("content-length")) > limit)
    throw new ApiError(413, "Le corps de la requête est trop volumineux.");
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new globalThis.TextDecoder("utf-8", { fatal: true });
  let length = 0;
  let raw = "";
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > limit) {
        await reader.cancel();
        throw new ApiError(413, "Le corps de la requête est trop volumineux.");
      }
      raw += decoder.decode(part.value, { stream: true });
    }
    return raw + decoder.decode();
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, "Le corps JSON est invalide.");
  } finally {
    reader.releaseLock();
  }
}

function parseJsonText(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    throw new ApiError(400, "Le corps JSON est invalide.");
  }
}

/**
 * Vrai si la requête ne porte aucun octet. Sert à accepter une action sans corps envoyée par un
 * onglet chargé avant l'ajout du `Content-Type` (le contrôle d'origine reste exigé avant).
 */
export async function hasEmptyBody(request: Request): Promise<boolean> {
  const length = request.headers.get("Content-Length");
  if (length !== null) return length.trim() === "0";
  if (!request.body) return true;
  const reader = request.clone().body?.getReader();
  if (!reader) return true;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) return true;
      if (part.value.byteLength > 0) return false;
    }
  } finally {
    // Pas d'attente : sur une copie, `cancel()` ne se résout qu'à l'annulation des deux branches.
    void reader.cancel().catch(() => undefined);
  }
}

export async function readJson(request: Request, limit = 131_072): Promise<unknown> {
  const raw = await readBodyText(request, limit);
  if (!raw.trim()) throw new ApiError(400, "Un corps JSON est attendu.");
  return parseJsonText(raw);
}

/** workerd peut fournir un flux non nul même si la requête ne contient aucun octet. */
export async function optionalBody<T>(
  ctx: CommRequest,
  schema: z.ZodType<T>
): Promise<T | undefined> {
  const raw = await readBodyText(ctx.request);
  return raw.trim() ? parse(schema, parseJsonText(raw)) : undefined;
}

export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const path = issue.path.map(String).join(".");
  throw new ApiError(
    400,
    path ? `Champ « ${path} » invalide ou absent.` : "Données de la requête invalides."
  );
}

export async function body<T>(ctx: CommRequest, schema: z.ZodType<T>): Promise<T> {
  return parse(schema, await readJson(ctx.request));
}

export const safeId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const shortText = (max: number) =>
  z
    .string()
    .max(max)
    .refine(validHeader)
    .transform((s) => s.trim());
export const name = (max = 160) => shortText(max).refine(Boolean);
export const note = (max: number) =>
  z
    .string()
    .max(max)
    .refine((s) => !s.includes("\u0000"))
    .transform((s) => s.trim());
export const email = z
  .string()
  .transform((s) => normalizeEmail(s))
  .pipe(z.string());
export const httpsUrl = z
  .string()
  .max(2048)
  .transform((s) => httpsDestination(s))
  .pipe(z.string());
export const timestamp = z
  .string()
  .transform((s) => canonicalTimestamp(s))
  .pipe(z.string());
export const tag = z.string().regex(/^[\p{L}\p{N}][\p{L}\p{N}_-]{0,79}$/u);
export const tags = z
  .array(tag)
  .max(50)
  .transform((items) => [...new Set(items)].sort());
export const segmentDefinition = z.strictObject({
  tagsAll: tags.optional(),
  tagsAny: tags.optional(),
  tagsNone: tags.optional(),
});

export function decodeJson<T>(schema: z.ZodType<T>, value: string, fallback: T): T {
  try {
    const result = schema.safeParse(JSON.parse(value));
    return result.success ? result.data : fallback;
  } catch {
    return fallback;
  }
}

export async function mutate(
  ctx: Pick<CommImportRequest, "db" | "userId" | "at">,
  statements: D1PreparedStatement[],
  action: string,
  entity: string,
  entityId: number | null = null,
  detail?: Record<string, string | number | boolean | null>
) {
  return ctx.db.batch([
    ...statements,
    auditStatement(ctx.db, { userId: ctx.userId, action, entity, entityId, detail, at: ctx.at }),
  ]);
}

export async function create(
  ctx: CommRequest,
  statement: D1PreparedStatement,
  entity: string
): Promise<number> {
  const [result] = await ctx.db.batch([
    statement,
    ctx.db
      .prepare(
        `INSERT INTO comm_audit
    (user_id,action,entity,entity_id,created_at) SELECT ?,'create',?,last_insert_rowid(),? WHERE changes()=1`
      )
      .bind(ctx.userId, entity, ctx.at),
  ]);
  if (result.meta.changes !== 1) conflict("La création n’a pas pu être enregistrée.");
  return result.meta.last_row_id;
}

export async function update(
  ctx: CommRequest,
  statements: D1PreparedStatement[],
  action: string,
  entity: string,
  id: number | null
): Promise<void> {
  const results = await ctx.db.batch([
    ...statements,
    auditStatement(ctx.db, { userId: ctx.userId, action, entity, entityId: id, at: ctx.at }, true),
  ]);
  if (results[statements.length - 1].meta.changes !== 1)
    conflict("L’élément a changé ou ne peut plus être modifié.");
}

export function dryRun(query: URLSearchParams): boolean {
  const value = query.get("dryRun");
  if (value !== null && value !== "0" && value !== "1")
    throw new ApiError(400, "Paramètre dryRun invalide.");
  return value === "1";
}
