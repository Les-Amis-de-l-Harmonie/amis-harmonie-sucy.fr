import { z } from "zod";
import type {
  AuditEntry,
  CalendarItem,
  CommOverview,
  CommSettings,
  CommStats,
  StopResult,
} from "@/lib/communication/api-types";
import { readCommSettings, validSettingsBounds } from "@/lib/communication/settings";
import { communicationStats } from "@/lib/communication/stats";
import {
  ApiError,
  body,
  email,
  mutate,
  name,
  optionalId,
  pagination,
  parse,
  timestamp,
  update,
} from "./common";
import type { CommRequest } from "./common";
import { dueStructures } from "./crm";
import { nextWaves } from "./waves-read";

const prefix = "/admin/communication";
const settingsInput = z
  .strictObject({
    mode: z.enum(["off", "test", "on"]),
    testRecipient: email.nullable(),
    senderNameDefault: name(200),
    replyTo: email,
    dailyCap: z.number().int().min(1).max(500),
    batchSize: z.number().int().min(1).max(20),
    windowStart: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
    windowEnd: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
    openTrackingEnabled: z.boolean(),
  })
  .partial();

export function settings(ctx: CommRequest): Promise<CommSettings> {
  return readCommSettings(ctx.db, Boolean(ctx.gmail));
}

export async function saveSettings(ctx: CommRequest): Promise<CommSettings> {
  const patch = await body(ctx, settingsInput);
  if (!Object.keys(patch).length)
    throw new ApiError(400, "Aucune modification des réglages indiquée.");
  const previous = await settings(ctx);
  const next = { ...previous, ...patch };
  if (!validSettingsBounds(next.batchSize, next.dailyCap, next.windowStart, next.windowEnd)) {
    throw new ApiError(400, "La fin de la fenêtre d’envoi doit être postérieure à son début.");
  }
  const columns = {
    mode: "mode",
    testRecipient: "test_recipient",
    senderNameDefault: "sender_name_default",
    replyTo: "reply_to",
    dailyCap: "daily_cap",
    batchSize: "batch_size",
    windowStart: "window_start",
    windowEnd: "window_end",
    openTrackingEnabled: "open_tracking_enabled",
  } as const;
  const changed = (Object.keys(columns) as Array<keyof typeof columns>)
    .filter((key) => patch[key] !== undefined)
    .map((key) => `${columns[key]}=excluded.${columns[key]}`)
    .join(",");
  await update(
    ctx,
    [
      ctx.db
        .prepare(
          `INSERT INTO comm_settings (id,mode,test_recipient,sender_name_default,reply_to,daily_cap,
    batch_size,window_start,window_end,open_tracking_enabled,updated_at,updated_by) VALUES (1,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET ${changed},updated_at=excluded.updated_at,updated_by=excluded.updated_by
      WHERE comm_settings.updated_at IS ?`
        )
        .bind(
          next.mode,
          next.testRecipient,
          next.senderNameDefault,
          next.replyTo,
          next.dailyCap,
          next.batchSize,
          next.windowStart,
          next.windowEnd,
          Number(next.openTrackingEnabled),
          ctx.at,
          ctx.userId,
          previous.updatedAt
        ),
    ],
    "update",
    "settings",
    1
  );
  return settings(ctx);
}

export async function emergencyStop(ctx: CommRequest): Promise<StopResult> {
  const [, paused] = await mutate(
    ctx,
    [
      ctx.db
        .prepare(
          `INSERT INTO comm_settings (id,mode,updated_at,updated_by) VALUES (1,'off',?1,?2)
    ON CONFLICT(id) DO UPDATE SET mode='off',updated_at=?1,updated_by=?2`
        )
        .bind(ctx.at, ctx.userId),
      ctx.db
        .prepare(
          "UPDATE comm_waves SET status='paused',block_reason='emergency_stop',updated_at=? WHERE status IN ('running')"
        )
        .bind(ctx.at),
    ],
    "stop",
    "communication"
  );
  return { pausedWaves: paused.meta.changes };
}

export function stats(ctx: CommRequest): Promise<CommStats> {
  return communicationStats(
    ctx.db,
    { campaignId: optionalId(ctx.query, "campaignId"), waveId: optionalId(ctx.query, "waveId") },
    ctx.now
  );
}

export async function overview(ctx: CommRequest): Promise<CommOverview> {
  const campaignId = optionalId(ctx.query, "campaignId");
  const stale = new Date(ctx.now.getTime() - 600_000).toISOString();
  const [cfg, result, next, structures, blockers, unresolved] = await Promise.all([
    settings(ctx),
    communicationStats(ctx.db, { campaignId }, ctx.now),
    nextWaves(ctx, campaignId),
    dueStructures(ctx),
    ctx.db
      .prepare(
        `SELECT id,campaign_id AS campaignId,name,status FROM comm_waves WHERE (?1 IS NULL OR campaign_id=?1)
      AND status IN ('blocked','paused','expired') ORDER BY updated_at DESC,id DESC LIMIT 10`
      )
      .bind(campaignId ?? null)
      .all<{ id: number; campaignId: number; name: string; status: string }>(),
    // Lignes à trancher (envoi incertain ou réservation périmée) dans une vague qui n'est plus
    // active : le moteur ne les reprend plus, il faut les signaler à la main.
    ctx.db
      .prepare(
        `SELECT w.campaign_id AS campaignId,w.name,w.status,count(*) AS lines
      FROM comm_sends s JOIN comm_waves w ON w.id=s.wave_id
      WHERE (?1 IS NULL OR w.campaign_id=?1) AND w.status IN ('expired','done','cancelled')
      AND (s.status='uncertain' OR (s.status='claimed' AND (s.claimed_at IS NULL OR s.claimed_at<?2)))
      GROUP BY w.id ORDER BY w.updated_at DESC LIMIT 10`
      )
      .bind(campaignId ?? null, stale)
      .all<{ campaignId: number; name: string; status: string; lines: number }>(),
  ]);
  const alerts: CommOverview["alerts"] = blockers.results.map((wave) => ({
    level: wave.status === "blocked" ? "error" : "warning",
    message: `${wave.name} : ${wave.status === "blocked" ? "vague bloquée" : wave.status === "paused" ? "vague en pause" : "vague expirée"}.`,
    href: `${prefix}/campagnes/${wave.campaignId}#validation`,
  }));
  for (const wave of unresolved.results)
    alerts.unshift({
      level: "error",
      message: `${wave.name} : ${wave.lines} envoi${wave.lines > 1 ? "s" : ""} à vérifier à la main (vague ${wave.status === "expired" ? "expirée" : wave.status === "done" ? "terminée" : "annulée"}).`,
      href: `${prefix}/campagnes/${wave.campaignId}#validation`,
    });
  if (cfg.mode === "on" && cfg.effectiveMode !== "on")
    alerts.unshift({
      level: "warning",
      message: "Aucun envoi : la connexion Gmail n’est pas disponible.",
      href: `${prefix}/reglages`,
    });
  return {
    mode: cfg.mode,
    effectiveMode: cfg.effectiveMode,
    totals: result.totals,
    clicks: result.byLink.reduce(
      (sum, link) => ({ raw: sum.raw + link.raw, filtered: sum.filtered + link.filtered }),
      { raw: 0, filtered: 0 }
    ),
    opens:
      result.opensMeasurable === null
        ? null
        : {
            measurable: result.opensMeasurable,
            detected: result.daily.reduce((sum, day) => sum + (day.opensDetected ?? 0), 0),
          },
    unsubscribes: result.unsubscribes,
    nextWaves: next,
    alerts,
    structuresDue: structures.map((structure) => ({
      ...structure,
      email: null,
      phone: null,
      ownerName: structure.ownerName?.includes("@") ? null : structure.ownerName,
    })),
    updatedAt: ctx.at,
  };
}

function calendarDate(raw: string | null): string {
  return parse(timestamp, raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00.000Z` : raw);
}

export async function calendar(ctx: CommRequest): Promise<CalendarItem[]> {
  const from = calendarDate(ctx.query.get("from"));
  const to = calendarDate(ctx.query.get("to"));
  if (from >= to || Date.parse(to) - Date.parse(from) > 366 * 86_400_000)
    throw new ApiError(400, "Période de calendrier invalide.");
  const { pageSize, offset } = pagination(ctx.query);
  const result = await ctx.db
    .prepare(
      `SELECT * FROM (
      SELECT w.scheduled_at AS date,'vague' AS kind,c.name||' — '||w.name AS title,w.status AS status,
        '${prefix}/campagnes/'||c.id||'#validation' AS href FROM comm_waves w JOIN comm_campaigns c ON c.id=w.campaign_id
        WHERE w.scheduled_at>=?1 AND w.scheduled_at<?2 AND w.status<>'cancelled'
      UNION ALL SELECT s.next_action_at,'action_crm',s.name||' — '||s.next_action,s.pipeline_status,'${prefix}/structures#'||s.id
        FROM comm_structures s WHERE s.next_action_at>=?1 AND s.next_action_at<?2 AND s.next_action IS NOT NULL
    ) ORDER BY date,kind,title,href LIMIT ?3 OFFSET ?4`
    )
    .bind(from, to, pageSize, offset)
    .all<CalendarItem>();
  return result.results;
}

export async function auditLog(ctx: CommRequest): Promise<{ items: AuditEntry[]; total: number }> {
  const { pageSize, offset } = pagination(ctx.query);
  const [entries, total] = await Promise.all([
    ctx.db
      .prepare(
        `SELECT a.id,a.created_at AS at,
      coalesce(nullif(trim(coalesce(p.first_name,'')||' '||coalesce(p.last_name,'')),''),u.email) AS userName,
      a.action,a.entity,a.entity_id AS entityId,a.detail_json AS detail FROM comm_audit a
      LEFT JOIN users u ON u.id=a.user_id LEFT JOIN musician_profiles p ON p.user_id=u.id
      ORDER BY a.created_at DESC,a.id DESC LIMIT ? OFFSET ?`
      )
      .bind(pageSize, offset)
      .all<AuditEntry>(),
    ctx.db.prepare("SELECT count(*) AS count FROM comm_audit").first<number>("count"),
  ]);
  return { items: entries.results, total: total ?? 0 };
}
