import type { D1Database } from "@cloudflare/workers-types";
import type { SegmentDefinition, SegmentPreview } from "./api-types";
import { CommUserError } from "./errors";

const keys = ["tagsAll", "tagsAny", "tagsNone"] as const;

export function parseSegment(value: unknown): SegmentDefinition {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.some((allowed) => key === allowed))
  ) {
    throw new CommUserError(409, "Le segment n’est pas valide.");
  }
  const object = value as Record<string, unknown>;
  const segment: SegmentDefinition = {};
  for (const key of keys) {
    const tags = object[key];
    if (tags === undefined) continue;
    if (!Array.isArray(tags) || tags.some((tag) => typeof tag !== "string" || !tag.trim())) {
      throw new CommUserError(409, "Les étiquettes du segment ne sont pas valides.");
    }
    segment[key] = [...new Set(tags as string[])];
  }
  return segment;
}

export function matchesSegment(tags: ReadonlySet<string>, segment: SegmentDefinition): boolean {
  return (
    (segment.tagsAll ?? []).every((tag) => tags.has(tag)) &&
    (!segment.tagsAny?.length || segment.tagsAny.some((tag) => tags.has(tag))) &&
    !(segment.tagsNone ?? []).some((tag) => tags.has(tag))
  );
}

export async function previewSegment(
  db: D1Database,
  input: unknown,
  campaignId?: number
): Promise<SegmentPreview> {
  const segment = parseSegment(input);
  const { results } = await db
    .prepare(
      `SELECT c.email_display AS email, c.first_name,
      EXISTS (SELECT 1 FROM comm_consents WHERE contact_id = c.id AND purpose = 'newsletter'
        AND withdrawn_at IS NULL) AS consent,
      EXISTS (SELECT 1 FROM comm_suppressions WHERE email_normalized = c.email_normalized) AS suppressed
    FROM comm_contacts c WHERE
    NOT EXISTS (SELECT 1 FROM json_each(?) j WHERE NOT EXISTS
      (SELECT 1 FROM comm_contact_tags WHERE contact_id = c.id AND tag = j.value))
    AND (json_array_length(?2) = 0 OR EXISTS (SELECT 1 FROM json_each(?2) j JOIN comm_contact_tags t
      ON t.tag = j.value WHERE t.contact_id = c.id))
    AND NOT EXISTS (SELECT 1 FROM json_each(?) j JOIN comm_contact_tags t
      ON t.tag = j.value WHERE t.contact_id = c.id)
    AND NOT EXISTS (SELECT 1 FROM comm_campaign_exclusions x WHERE x.campaign_id=?4 AND x.email_normalized=c.email_normalized)
    ORDER BY c.email_normalized`
    )
    .bind(...keys.map((key) => JSON.stringify(segment[key] ?? [])), campaignId ?? null)
    .all<{ email: string; first_name: string | null; consent: number; suppressed: number }>();
  const preview: SegmentPreview = {
    matched: results.length,
    eligible: 0,
    excludedNoConsent: 0,
    excludedSuppressed: 0,
    sample: [],
  };
  for (const row of results) {
    if (row.suppressed) preview.excludedSuppressed++;
    else if (!row.consent) preview.excludedNoConsent++;
    else {
      preview.eligible++;
      if (preview.sample.length < 10)
        preview.sample.push({ email: row.email, firstName: row.first_name });
    }
  }
  return preview;
}
