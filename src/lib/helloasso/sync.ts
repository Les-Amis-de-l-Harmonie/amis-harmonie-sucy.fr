import { logger } from "@/lib/logger";
import { HelloAssoClient, HelloAssoError } from "./client";
import type { FetchLike } from "./client";
import type { HelloAssoConfig } from "./config";
import { deriveReservationsForOrders } from "./derive";
import { ingestOrders, ingestPayments, toIsoUtc } from "./ingest";
import { isHelloAssoSlug, toHelloAssoSyncMode } from "./types";
import type { HaForm, HaOrder, HaPayment } from "./types";

/**
 * Synchronisation HelloAsso → base du site, en lecture seule (docs/reservations-helloasso.md §2).
 *
 * - `incremental` : commandes depuis le repère moins 48 h, puis paiements par date de mise à
 *   jour décroissante (remboursements et versements des commandes anciennes) ;
 * - `full` : relecture complète, lancée d'elle-même une fois par 24 h (et au premier passage :
 *   c'est la reprise de l'historique) ou à la demande d'un admin.
 *
 * Rien ne tourne tant que `helloasso_sync_state.mode` ne vaut pas `on`, sauf demande explicite
 * d'un admin (`manual`). Un verrou en base empêche deux passages simultanés.
 */

const OVERLAP_MS = 48 * 60 * 60 * 1000;
const FULL_EVERY_MS = 24 * 60 * 60 * 1000;
/** Plus long que la durée maximale d'un passage : un passage sauté est sans conséquence. */
const LOCK_MS = 20 * 60 * 1000;
const PAGE_SIZE = "100";
const MAX_FULL_PAGES = 60;
const MAX_INCREMENTAL_PAGES = 10;
const MAX_MISSING_ORDERS = 25;

export type SyncKind = "incremental" | "full";

export interface SyncOptions {
  /** `true` : demandé par un admin, s'exécute même si le mode est `off`. */
  manual?: boolean;
  /** Force une relecture complète. */
  full?: boolean;
  fetch?: FetchLike;
  now?: () => number;
}

export interface SyncOutcome {
  status: "done" | "skipped" | "failed";
  reason?: "off" | "not-configured" | "locked";
  kind?: SyncKind;
  ordersRead?: number;
  ordersChanged?: number;
  paymentsRead?: number;
  paymentsChanged?: number;
  reservationsChanged?: number;
  /** `false` si une relecture complète s'est arrêtée à la limite de pages (reprise au passage suivant). */
  complete?: boolean;
  error?: string;
}

interface StateRow {
  mode: string;
  orders_watermark: string | null;
  payments_watermark: string | null;
  last_full_sync_at: string | null;
  full_cursor: string | null;
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

/** Message d'erreur sans donnée personnelle ni secret, pour le journal. */
function safeError(error: unknown): string {
  if (error instanceof HelloAssoError) return error.message;
  if (error instanceof Error && /^D1_|SQLITE|no such/i.test(error.message)) {
    return "Erreur de base de données.";
  }
  return "Erreur inattendue pendant la synchronisation.";
}

function maxDate(current: string | null, candidate: string | null): string | null {
  if (!candidate) return current;
  return !current || candidate > current ? candidate : current;
}

export async function refreshForms(db: D1Database, client: HelloAssoClient, now: string) {
  await client.paginate<HaForm>(
    `/organizations/${client.organizationSlug}/forms`,
    { pageSize: PAGE_SIZE },
    async (forms) => {
      const statements: D1PreparedStatement[] = [];
      for (const form of forms) {
        if (!isHelloAssoSlug(form.formSlug) || typeof form.formType !== "string") continue;
        statements.push(
          db
            .prepare(
              `INSERT INTO helloasso_forms (form_type, form_slug, title, state, url, synced_at)
               VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT(form_type, form_slug) DO UPDATE SET
                 title = excluded.title, state = excluded.state, url = excluded.url,
                 synced_at = excluded.synced_at`
            )
            .bind(
              form.formType,
              form.formSlug,
              typeof form.title === "string" ? form.title.slice(0, 300) : null,
              typeof form.state === "string" ? form.state.slice(0, 40) : null,
              typeof form.url === "string" ? form.url.slice(0, 500) : null,
              now
            )
        );
      }
      if (statements.length > 0) await db.batch(statements);
    },
    20
  );
}

export async function runHelloAssoSync(
  db: D1Database,
  config: HelloAssoConfig | null,
  options: SyncOptions = {}
): Promise<SyncOutcome> {
  const nowMs = (options.now ?? (() => Date.now()))();
  const now = iso(nowMs);
  const state = await db
    .prepare(
      `SELECT mode, orders_watermark, payments_watermark, last_full_sync_at, full_cursor
       FROM helloasso_sync_state WHERE id = 1`
    )
    .first<StateRow>();
  if (!options.manual && toHelloAssoSyncMode(state?.mode) !== "on") {
    return { status: "skipped", reason: "off" };
  }
  if (!config || !state) return { status: "skipped", reason: "not-configured" };

  const owner = crypto.randomUUID();
  const lock = await db
    .prepare(
      `UPDATE helloasso_sync_state SET locked_until = ?, lock_owner = ?
       WHERE id = 1 AND (locked_until IS NULL OR locked_until < ?)`
    )
    .bind(iso(nowMs + LOCK_MS), owner, now)
    .run();
  if (lock.meta.changes !== 1) return { status: "skipped", reason: "locked" };

  const lastFull = state.last_full_sync_at ? Date.parse(state.last_full_sync_at) : Number.NaN;
  const kind: SyncKind =
    options.full ||
    state.full_cursor !== null ||
    Number.isNaN(lastFull) ||
    nowMs - lastFull >= FULL_EVERY_MS
      ? "full"
      : "incremental";
  const run = await db
    .prepare("INSERT INTO helloasso_sync_runs (kind, started_at) VALUES (?, ?)")
    .bind(options.manual ? `manual-${kind}` : kind, now)
    .run();
  const runId = Number(run.meta.last_row_id);

  const outcome: SyncOutcome = {
    status: "done",
    kind,
    ordersRead: 0,
    ordersChanged: 0,
    paymentsRead: 0,
    paymentsChanged: 0,
    reservationsChanged: 0,
    complete: true,
  };
  const client = new HelloAssoClient(db, config, { fetch: options.fetch, now: options.now });
  const organization = `/organizations/${client.organizationSlug}`;
  let ordersWatermark = state.orders_watermark;
  let paymentsWatermark = state.payments_watermark;
  let fullCursor: string | null = null;

  async function applyOrders(orders: HaOrder[]): Promise<void> {
    const ingested = await ingestOrders(db, orders, now);
    outcome.ordersRead = (outcome.ordersRead ?? 0) + ingested.read;
    outcome.ordersChanged = (outcome.ordersChanged ?? 0) + ingested.changed;
    const derived = await deriveReservationsForOrders(db, ingested.orderIds);
    outcome.reservationsChanged =
      (outcome.reservationsChanged ?? 0) + derived.created + derived.updated + derived.removed;
    for (const order of orders) {
      const date = toIsoUtc(order.date);
      ordersWatermark = maxDate(ordersWatermark, date);
      fullCursor = maxDate(fullCursor, date);
      for (const payment of order.payments ?? []) {
        paymentsWatermark = maxDate(paymentsWatermark, toIsoUtc(payment.meta?.updatedAt));
      }
    }
  }

  try {
    if (kind === "full") {
      const params: Record<string, string> = {
        withDetails: "true",
        sortOrder: "Asc",
        pageSize: PAGE_SIZE,
      };
      // Reprise d'une relecture interrompue : on repart de la dernière commande traitée.
      if (state.full_cursor) params.from = state.full_cursor;
      fullCursor = state.full_cursor;
      outcome.complete = await client.paginate<HaOrder>(
        `${organization}/orders`,
        params,
        applyOrders,
        MAX_FULL_PAGES
      );
      if (outcome.complete) await refreshForms(db, client, now);
    } else {
      const from = ordersWatermark
        ? iso(Date.parse(ordersWatermark) - OVERLAP_MS)
        : iso(nowMs - OVERLAP_MS);
      await client.paginate<HaOrder>(
        `${organization}/orders`,
        { withDetails: "true", sortOrder: "Asc", pageSize: PAGE_SIZE, from },
        applyOrders,
        MAX_INCREMENTAL_PAGES
      );

      const cutoff = paymentsWatermark
        ? Date.parse(paymentsWatermark) - OVERLAP_MS
        : nowMs - OVERLAP_MS;
      const missing = new Set<number>();
      let newest = paymentsWatermark;
      await client.paginate<HaPayment>(
        `${organization}/payments`,
        { sortField: "UpdateDate", sortOrder: "Desc", pageSize: PAGE_SIZE },
        async (payments) => {
          const ingested = await ingestPayments(db, payments, now);
          outcome.paymentsRead = (outcome.paymentsRead ?? 0) + ingested.read;
          outcome.paymentsChanged = (outcome.paymentsChanged ?? 0) + ingested.changed;
          for (const id of ingested.missingOrderIds) missing.add(id);
          const derived = await deriveReservationsForOrders(db, ingested.orderIds);
          outcome.reservationsChanged =
            (outcome.reservationsChanged ?? 0) +
            derived.created +
            derived.updated +
            derived.removed;
          let oldest = Number.POSITIVE_INFINITY;
          for (const payment of payments) {
            const updated = toIsoUtc(payment.meta?.updatedAt);
            newest = maxDate(newest, updated);
            // Sans date de mise à jour, on ne sait pas où l'on en est : on continue.
            oldest = Math.min(oldest, updated ? Date.parse(updated) : Number.POSITIVE_INFINITY);
          }
          return oldest >= cutoff;
        },
        MAX_INCREMENTAL_PAGES
      );
      paymentsWatermark = newest;

      // Paiement d'une commande inconnue : la commande entière est relue.
      const orders: HaOrder[] = [];
      for (const id of [...missing].slice(0, MAX_MISSING_ORDERS)) {
        orders.push(await client.get<HaOrder>(`/orders/${id}`, { withDetails: "true" }));
      }
      if (orders.length > 0) await applyOrders(orders);
    }

    await db
      .prepare(
        `UPDATE helloasso_sync_state SET orders_watermark = ?, payments_watermark = ?,
           last_full_sync_at = CASE WHEN ?3 = 1 THEN ?4 ELSE last_full_sync_at END,
           full_cursor = ?5, last_success_at = ?4, locked_until = NULL, lock_owner = NULL,
           updated_at = ?4
         WHERE id = 1 AND lock_owner = ?6`
      )
      .bind(
        ordersWatermark,
        paymentsWatermark,
        kind === "full" && outcome.complete ? 1 : 0,
        now,
        kind === "full" && !outcome.complete ? fullCursor : null,
        owner
      )
      .run();
  } catch (error) {
    outcome.status = "failed";
    outcome.error = safeError(error);
    logger.error("Échec de la synchronisation HelloAsso.", undefined, { reason: outcome.error });
    await db
      .prepare(
        "UPDATE helloasso_sync_state SET locked_until = NULL, lock_owner = NULL WHERE id = 1 AND lock_owner = ?"
      )
      .bind(owner)
      .run();
  }

  await db
    .prepare(
      `UPDATE helloasso_sync_runs SET finished_at = ?, ok = ?, orders_read = ?, orders_changed = ?,
         payments_read = ?, payments_changed = ?, reservations_changed = ?, error = ?
       WHERE id = ?`
    )
    .bind(
      iso((options.now ?? (() => Date.now()))()),
      outcome.status === "done" ? 1 : 0,
      outcome.ordersRead ?? 0,
      outcome.ordersChanged ?? 0,
      outcome.paymentsRead ?? 0,
      outcome.paymentsChanged ?? 0,
      outcome.reservationsChanged ?? 0,
      outcome.error ?? null,
      runId
    )
    .run();
  // Le journal ne garde que les 500 derniers passages.
  await db.prepare("DELETE FROM helloasso_sync_runs WHERE id <= ? - 500").bind(runId).run();
  return outcome;
}
