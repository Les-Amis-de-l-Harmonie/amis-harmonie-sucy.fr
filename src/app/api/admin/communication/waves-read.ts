import type { CommWaveVersionRow, CommLinkRow } from "@/db/types";
import type {
  SendStatus,
  TemplatePreview,
  WaveDetail,
  WaveRecipients,
  WaveSummary,
} from "@/lib/communication/api-types";
import {
  COMM_ORIGIN,
  escapeAttribute,
  httpsDestination,
  personalize,
} from "@/lib/communication/links";
import { newToken } from "@/lib/communication/tokens";
import { PAGE_SIZE, pagination, required, WAVE_STATES } from "./common";
import type { CommRequest } from "./common";
import { totalsForStatuses } from "@/lib/communication/stats";

const waveColumns = `w.id,w.campaign_id AS campaignId,c.name AS campaignName,w.name,w.kind,w.status,
  w.scheduled_at AS scheduledAt,w.deadline_at AS deadlineAt,w.block_reason AS blockReason,
  (SELECT count(*) FROM comm_sends WHERE wave_id=w.id) AS recipients`;
const wavesFrom = "FROM comm_waves w JOIN comm_campaigns c ON c.id=w.campaign_id";
type WaveRead = WaveSummary & {
  frozenAt: string | null;
  frozenHash: string | null;
  testedHash: string | null;
  testedAt: string | null;
  approvedAt: string | null;
  approvedByName: string | null;
};
function safeWave<T extends WaveSummary>(row: T): T {
  return { ...row, status: WAVE_STATES.includes(row.status) ? row.status : "cancelled" };
}

export async function listCampaignWaves(
  ctx: CommRequest,
  campaignId: number
): Promise<WaveSummary[]> {
  return (
    await ctx.db
      .prepare(
        `SELECT ${waveColumns} ${wavesFrom} WHERE w.campaign_id=?
    ORDER BY w.scheduled_at IS NULL,w.scheduled_at,w.id LIMIT ?`
      )
      .bind(campaignId, PAGE_SIZE)
      .all<WaveSummary>()
  ).results.map(safeWave);
}

export async function nextWaves(
  ctx: CommRequest,
  campaignId: number | undefined
): Promise<WaveSummary[]> {
  return (
    await ctx.db
      .prepare(
        `SELECT ${waveColumns} ${wavesFrom} WHERE (?1 IS NULL OR c.id=?1) AND c.status='active'
    AND w.status IN ('draft','frozen','tested','approved') ORDER BY w.scheduled_at IS NULL,w.scheduled_at,w.id LIMIT 5`
      )
      .bind(campaignId ?? null)
      .all<WaveSummary>()
  ).results.map(safeWave);
}

export async function getWave(ctx: CommRequest, id: number): Promise<WaveDetail> {
  const { db } = ctx;
  const stale = new Date(ctx.now.getTime() - 600_000).toISOString();
  const [base, counts, versions, toResolve] = await Promise.all([
    db
      .prepare(
        `SELECT ${waveColumns},w.frozen_at AS frozenAt,w.frozen_hash AS frozenHash,w.tested_hash AS testedHash,
      w.tested_at AS testedAt,w.approved_at AS approvedAt,
      coalesce(nullif(trim(coalesce(p.first_name,'')||' '||coalesce(p.last_name,'')),''),u.email) AS approvedByName
      ${wavesFrom} LEFT JOIN users u ON u.id=w.approved_by LEFT JOIN musician_profiles p ON p.user_id=u.id WHERE w.id=?`
      )
      .bind(id)
      .first<WaveRead>(),
    db
      .prepare("SELECT status,count(*) AS n FROM comm_sends WHERE wave_id=? GROUP BY status")
      .bind(id)
      .all<{ status: SendStatus; n: number }>(),
    db
      .prepare(
        `SELECT v.id,v.variant_id AS variantId,a.name AS variantName,v.subject,v.sender_name AS senderName,
      (SELECT count(*) FROM comm_sends s WHERE s.wave_version_id=v.id) AS recipients
      FROM comm_wave_versions v JOIN comm_variants a ON a.id=v.variant_id WHERE v.wave_id=? ORDER BY a.priority,v.id`
      )
      .bind(id)
      .all<WaveDetail["versions"][number]>(),
    db
      .prepare(
        `SELECT id AS sendId,coalesce(email_normalized,'') AS email,status,attempted_at AS attemptedAt
      FROM comm_sends WHERE wave_id=? AND (status='uncertain' OR (status='claimed' AND (claimed_at IS NULL OR claimed_at<?)))
      ORDER BY id LIMIT 50`
      )
      .bind(id, stale)
      .all<WaveDetail["toResolve"][number]>(),
  ]);
  const { testedHash, ...wave } = safeWave(required(base, "Vague"));
  return {
    ...wave,
    testedMatches: wave.frozenHash !== null && testedHash === wave.frozenHash,
    totals: totalsForStatuses(
      Object.fromEntries(counts.results.map(({ status, n }) => [status, n]))
    ),
    versions: versions.results,
    toResolve: toResolve.results,
  };
}

export async function waveRecipients(ctx: CommRequest, id: number): Promise<WaveRecipients> {
  const { page, pageSize, offset } = pagination(ctx.query);
  const [wave, total, rows] = await Promise.all([
    ctx.db.prepare("SELECT id FROM comm_waves WHERE id=?").bind(id).first(),
    ctx.db
      .prepare(
        "SELECT count(*) AS count FROM comm_sends WHERE wave_id=? AND email_normalized IS NOT NULL"
      )
      .bind(id)
      .first<number>("count"),
    ctx.db
      .prepare(
        `SELECT s.email_normalized AS email,a.name AS variantName,s.status,s.excluded_reason AS excludedReason
      FROM comm_sends s JOIN comm_wave_versions v ON v.id=s.wave_version_id JOIN comm_variants a ON a.id=v.variant_id
      WHERE s.wave_id=? AND s.email_normalized IS NOT NULL ORDER BY s.email_normalized LIMIT ? OFFSET ?`
      )
      .bind(id, pageSize, offset)
      .all<WaveRecipients["items"][number]>(),
  ]);
  required(wave, "Vague");
  return { items: rows.results, total: total ?? 0, page, pageSize };
}

export async function wavePreview(
  ctx: CommRequest,
  id: number,
  versionId: number
): Promise<TemplatePreview> {
  const [row, links] = await Promise.all([
    ctx.db
      .prepare("SELECT * FROM comm_wave_versions WHERE wave_id=? AND id=?")
      .bind(id, versionId)
      .first<CommWaveVersionRow>(),
    ctx.db
      .prepare("SELECT * FROM comm_links WHERE wave_version_id=?")
      .bind(versionId)
      .all<CommLinkRow>(),
  ]);
  let { html, text } = required(row, "Version figée");
  for (const link of links.results) {
    const source = `${COMM_ORIGIN}/m/c/${link.token}`;
    const destination = httpsDestination(link.destination_url) ?? COMM_ORIGIN;
    html = html.replaceAll(source, () => escapeAttribute(destination));
    text = text.replaceAll(source, () => destination);
  }
  const preview = personalize({ html, text }, newToken(), newToken(), null);
  return { html: preview.html, text: preview.text };
}
