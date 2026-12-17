import type { D1Database } from "@cloudflare/workers-types";
import type { CommStats, SendStatus, SendTotals } from "./api-types";
import { readCommSettings } from "./settings";
import { parisTime } from "./time";

export interface StatsFilter {
  waveId?: number;
  campaignId?: number;
}
export function emptySendTotals(): SendTotals {
  return { planned: 0, pending: 0, accepted: 0, refused: 0, excluded: 0, uncertain: 0, expired: 0 };
}

export function totalsForStatuses(counts: Partial<Record<SendStatus, number>>): SendTotals {
  const totals = emptySendTotals();
  for (const status of [
    "pending",
    "accepted",
    "refused",
    "excluded",
    "uncertain",
    "expired",
  ] as const) {
    totals[status] = counts[status] ?? 0;
  }
  totals.pending += counts.claimed ?? 0;
  totals.planned = Object.values(counts).reduce((sum, count) => sum + count, 0);
  return totals;
}

export async function communicationStats(
  db: D1Database,
  filter: StatsFilter = {},
  now = new Date()
): Promise<CommStats> {
  const where = "(?1 IS NULL OR w.campaign_id=?1) AND (?2 IS NULL OR w.id=?2)";
  const args = [filter.campaignId ?? null, filter.waveId ?? null] as const;
  const fromVersion = "FROM comm_wave_versions v JOIN comm_waves w ON w.id=v.wave_id";
  const query = <T>(sql: string) =>
    db
      .prepare(sql)
      .bind(...args)
      .all<T>()
      .then(({ results }) => results);
  const [settings, sends, clicks, opens, accepted, relays, unsubscribes] = await Promise.all([
    readCommSettings(db),
    query<{
      name: string;
      campaignName: string;
      variant: number;
      status: string | null;
      count: number;
      measurable: number;
    }>(`SELECT
      va.name,c.name AS campaignName,v.variant_id AS variant,s.status,count(s.id) AS count,
      count(CASE WHEN s.status='accepted' AND s.open_token IS NOT NULL THEN 1 END) AS measurable
      ${fromVersion} JOIN comm_campaigns c ON c.id=w.campaign_id JOIN comm_variants va ON va.id=v.variant_id LEFT JOIN comm_sends s ON s.wave_version_id=v.id
      WHERE ${where} GROUP BY v.variant_id,s.status ORDER BY va.priority,va.name`),
    query<{
      variant: number;
      id: number;
      label: string;
      linkKey: string;
      day: string | null;
      raw: number;
      filtered: number;
    }>(`SELECT
      v.variant_id AS variant,l.id,l.label,l.link_key AS linkKey,d.day,coalesce(d.raw_count,0) AS raw,
      coalesce(d.filtered_count,0) AS filtered ${fromVersion} JOIN comm_links l ON l.wave_version_id=v.id
      LEFT JOIN comm_link_clicks_daily d ON d.link_id=l.id WHERE ${where} ORDER BY l.id`),
    query<{
      variant: number;
      day: string;
      count: number;
    }>(`SELECT v.variant_id AS variant,d.day,sum(d.count) AS count
      ${fromVersion} JOIN comm_opens_daily d ON d.wave_version_id=v.id WHERE ${where} GROUP BY v.variant_id,d.day`),
    query<{
      hour: string;
      count: number;
    }>(`SELECT substr(s.claimed_at,1,13) AS hour,count(*) AS count
      FROM comm_sends s JOIN comm_waves w ON w.id=s.wave_id WHERE ${where} AND s.status='accepted' AND s.claimed_at IS NOT NULL
      GROUP BY hour`),
    db
      .prepare(
        `SELECT r.id AS structureId,r.name, sum(d.count) AS visits FROM comm_structures r
      JOIN comm_relay_visits_daily d ON d.structure_id=r.id GROUP BY r.id ORDER BY visits DESC,r.name`
      )
      .all<CommStats["relays"][number]>()
      .then(({ results }) => results),
    db
      .prepare(
        `SELECT count(*) AS count FROM comm_suppressions x WHERE x.reason='unsubscribe' AND
      ((?1 IS NULL AND ?2 IS NULL) OR EXISTS (SELECT 1 FROM comm_waves w JOIN comm_sends s ON s.wave_id=w.id
        WHERE ${where} AND x.source='send:'||s.id))`
      )
      .bind(...args)
      .first<number>("count"),
  ]);
  const totals = emptySendTotals();
  const byVariant = new Map<number, CommStats["byVariant"][number]>();
  const byLink = new Map<string, CommStats["byLink"][number]>();
  const daily = new Map<string, CommStats["daily"][number]>();
  const tracking = settings.openTrackingEnabled;
  let measurable = 0;
  function dayRow(day: string) {
    const row = daily.get(day) ?? {
      day,
      accepted: 0,
      clicksFiltered: 0,
      opensDetected: tracking ? 0 : null,
    };
    daily.set(day, row);
    return row;
  }
  for (const row of sends) {
    const variant = byVariant.get(row.variant) ?? {
      variantName: row.name,
      campaignName: row.campaignName,
      totals: emptySendTotals(),
      clicksFiltered: 0,
      opensDetected: tracking ? 0 : null,
    };
    byVariant.set(row.variant, variant);
    for (const target of [totals, variant.totals]) {
      target.planned += row.count;
      switch (row.status) {
        case "claimed":
          target.pending += row.count;
          break;
        case "pending":
        case "accepted":
        case "refused":
        case "excluded":
        case "uncertain":
        case "expired":
          target[row.status] += row.count;
      }
    }
    measurable += row.measurable;
  }
  for (const row of clicks) {
    const link = byLink.get(row.linkKey) ?? {
      label: row.label,
      linkKey: row.linkKey,
      raw: 0,
      filtered: 0,
    };
    link.raw += row.raw;
    link.filtered += row.filtered;
    byLink.set(row.linkKey, link);
    const variant = byVariant.get(row.variant);
    if (variant) variant.clicksFiltered += row.filtered;
    if (row.day) dayRow(row.day).clicksFiltered += row.filtered;
  }
  if (tracking)
    for (const row of opens) {
      const variant = byVariant.get(row.variant);
      if (variant) variant.opensDetected = (variant.opensDetected ?? 0) + row.count;
      const day = dayRow(row.day);
      day.opensDetected = (day.opensDetected ?? 0) + row.count;
    }
  for (const row of accepted)
    dayRow(parisTime(new Date(`${row.hour}:00:00Z`)).day).accepted += row.count;
  return {
    totals,
    byVariant: [...byVariant.values()],
    byLink: [...byLink.values()],
    daily: [...daily.values()].sort((a, b) => a.day.localeCompare(b.day)),
    relays,
    opensMeasurable: tracking ? measurable : null,
    unsubscribes: unsubscribes ?? 0,
    generatedAt: now.toISOString(),
  };
}
