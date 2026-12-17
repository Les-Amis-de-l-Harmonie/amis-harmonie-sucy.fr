import type { CommStructureRow } from "@/db/types";
import type { ImportReport } from "@/lib/communication/api-types";
import { structureColumns, structureExportFields, structureInput, structureValues } from "./crm";
import { decodeJson } from "./common";
import type { CommImportRequest } from "./common";
import { z } from "zod";

const normalized = (text: string | null) =>
  (text ?? "")
    .normalize("NFD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
const keyFor = (name: string, city: string | null) => `${normalized(name)}|${normalized(city)}`;
const rowSchema = structureInput.partial({ name: true, kind: true }).extend(structureExportFields);

export async function planStructureImport(
  ctx: CommImportRequest,
  raw: unknown[],
  start: number,
  report: ImportReport
) {
  if (!raw.length) return [];
  const [structures, owners] = await Promise.all([
    ctx.db.prepare("SELECT * FROM comm_structures ORDER BY id").all<CommStructureRow>(),
    ctx.db.prepare("SELECT id FROM users WHERE is_active=1").all<{ id: number }>(),
  ]);
  const active = new Set(owners.results.map((row) => row.id));
  const current = new Map(structures.results.map((row) => [row.id, row]));
  const keys = new Map<string, number>();
  const emails = new Map<string, number>();
  const slugs = new Map<string, number>();
  const changed = new Set<number>();
  for (const row of current.values()) {
    const key = keyFor(row.name, row.city);
    if (!keys.has(key)) keys.set(key, row.id);
    if (row.email && !emails.has(row.email)) emails.set(row.email, row.id);
    if (row.relay_slug) slugs.set(row.relay_slug, row.id);
  }
  let temporary = 0;
  for (const [i, value] of raw.entries()) {
    // Les champs calculés provenant d'un export StructureDetail ne sont jamais réimportés.
    const parsed = rowSchema.safeParse(value);
    const line = start + i;
    if (!parsed.success) {
      report.skipped.push({
        line,
        reason: "Structure invalide : nom, type ou champ non conforme.",
      });
      continue;
    }
    const data = parsed.data;
    const key = keyFor(data.name ?? "", data.city ?? null);
    const emailId = data.email ? emails.get(data.email) : undefined;
    const emailMatch = emailId === undefined ? undefined : current.get(emailId);
    const id =
      keys.get(key) ??
      (emailMatch && normalized(emailMatch.name) !== normalized(data.name ?? null)
        ? emailMatch.id
        : temporary - 1);
    const old = current.get(id);
    if (
      !normalized(data.name ?? old?.name ?? null) ||
      (data.ownerUserId && !active.has(data.ownerUserId))
    ) {
      report.skipped.push({ line, reason: "Nom ou responsable de structure invalide." });
      continue;
    }
    if (data.relaySlug && slugs.has(data.relaySlug) && slugs.get(data.relaySlug) !== id) {
      report.skipped.push({
        line,
        reason: "Ce lien de relais est déjà attribué à une autre structure.",
      });
      continue;
    }
    if (data.participants && old)
      data.participants = {
        ...decodeJson(z.record(z.string(), z.number()), old.history_json, {}),
        ...data.participants,
      };
    const values = structureValues(
      { ...data, kind: data.kind ?? (old ? undefined : "association") },
      old
    );
    if (old && structureColumns.every((col, index) => old[col] === values[index])) continue;
    if (!old) temporary--;
    if (old?.email && emails.get(old.email) === id) emails.delete(old.email);
    if (old?.relay_slug && slugs.get(old.relay_slug) === id) slugs.delete(old.relay_slug);
    if (old && keys.get(keyFor(old.name, old.city)) === id) keys.delete(keyFor(old.name, old.city));
    const replacement = {
      id,
      created_at: old?.created_at ?? ctx.at,
      updated_at: ctx.at,
      ...Object.fromEntries(structureColumns.map((col, index) => [col, values[index]])),
    } as CommStructureRow;
    current.set(id, replacement);
    keys.set(keyFor(replacement.name, replacement.city), id);
    if (replacement.email) emails.set(replacement.email, id);
    if (replacement.relay_slug) slugs.set(replacement.relay_slug, id);
    changed.add(id);
  }
  const updates = [...changed].filter((id) => id > 0).map((id) => current.get(id));
  const inserts = [...changed].filter((id) => id < 0).map((id) => current.get(id));
  report.structuresCreated = inserts.length;
  report.structuresUpdated = updates.length;
  const values = structureColumns.map((column) => `j.value->>'${column}'`);
  return [
    ...(updates.length
      ? [
          ctx.db
            .prepare(
              `UPDATE comm_structures SET
      (${structureColumns.join(",")},updated_at)=(${values.join(",")},?2) FROM json_each(?1) j
      WHERE comm_structures.id=j.value->>'id'`
            )
            .bind(JSON.stringify(updates), ctx.at),
        ]
      : []),
    ...(inserts.length
      ? [
          ctx.db
            .prepare(
              `INSERT INTO comm_structures (${structureColumns.join(",")},created_at,updated_at)
      SELECT ${values.join(",")},?2,?2 FROM json_each(?1) j`
            )
            .bind(JSON.stringify(inserts), ctx.at),
        ]
      : []),
  ];
}
