import { env } from "cloudflare:workers";
import { verifySession } from "@/app/api/auth";
import { isAdmin } from "@/db/types";
import { canManageHelloAsso } from "@/lib/helloasso/access";
import { readHelloAssoConfig } from "@/lib/helloasso/config";
import { runHelloAssoSync } from "@/lib/helloasso/sync";
import { toHelloAssoSyncMode } from "@/lib/helloasso/types";
import { logger, getRequestLogContext } from "@/lib/logger";
import { csvEuros, csvResponse, isObject, jsonResponse, readJson } from "@/lib/reservations/http";

/**
 * Synchronisation et comptabilité HelloAsso toutes campagnes (`/api/admin/helloasso`).
 * Accès : `canManageHelloAsso` (src/lib/helloasso/access.ts), super-admins par défaut.
 *
 * Comptabilité : « encaissé » = paiements acceptés (y compris ceux remboursés ensuite), à la
 * date du paiement ; « remboursé » = remboursements de ces paiements ; le pourboire laissé à
 * HelloAsso n'entre jamais dans les recettes de l'association.
 */

/** Paiements réellement encaissés à un moment donné. */
const COLLECTED = "('Authorized', 'Registered', 'Refunded', 'Refunding', 'Contested')";
/**
 * Montant remboursé d'un paiement : la somme de ses remboursements traités. Sans aucun
 * remboursement connu, un paiement à l'état « Refunded » compte pour son montant entier ; un
 * remboursement encore en cours ne compte pas.
 */
const REFUNDED = `CASE
  WHEN EXISTS (SELECT 1 FROM helloasso_refunds r WHERE r.payment_id = p.id) THEN
    (SELECT COALESCE(SUM(r.amount_cents), 0) FROM helloasso_refunds r
     WHERE r.payment_id = p.id AND upper(COALESCE(r.status, '')) = 'PROCESSED')
  WHEN p.state = 'Refunded' THEN p.amount_cents
  ELSE 0 END`;

interface Period {
  from: string;
  to: string;
}

function readPeriod(url: URL): Period | null {
  const from = url.searchParams.get("from") ?? "";
  const to = url.searchParams.get("to") ?? "";
  const valid = (value: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
  if (!valid(from) || !valid(to) || from > to) return null;
  // Borne haute exclusive : lendemain de `to`.
  const end = new Date(Date.parse(to) + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return { from, to: end };
}

async function getStatus(): Promise<Response> {
  const config = readHelloAssoConfig(env);
  const [state, runs, counts] = await Promise.all([
    env.DB.prepare(
      `SELECT mode, last_success_at, last_full_sync_at, full_cursor, locked_until, updated_by
       FROM helloasso_sync_state WHERE id = 1`
    ).first<{
      mode: string;
      last_success_at: string | null;
      last_full_sync_at: string | null;
      full_cursor: string | null;
      locked_until: string | null;
      updated_by: string | null;
    }>(),
    env.DB.prepare(
      `SELECT id, kind, started_at, finished_at, ok, orders_read, orders_changed, payments_read,
         payments_changed, reservations_changed, error
       FROM helloasso_sync_runs ORDER BY id DESC LIMIT 20`
    ).all<Record<string, string | number | null>>(),
    env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM helloasso_orders) AS orders,
        (SELECT COUNT(*) FROM helloasso_items) AS items,
        (SELECT COUNT(*) FROM helloasso_payments) AS payments,
        (SELECT COUNT(*) FROM helloasso_refunds) AS refunds,
        (SELECT COUNT(*) FROM helloasso_forms) AS forms`
    ).first<Record<string, number>>(),
  ]);
  return jsonResponse({
    configured: config !== null,
    organizationSlug: config?.organizationSlug ?? null,
    apiHost: config ? new URL(config.apiBase).host : null,
    mode: toHelloAssoSyncMode(state?.mode),
    lastSuccessAt: state?.last_success_at ?? null,
    lastFullSyncAt: state?.last_full_sync_at ?? null,
    fullSyncInProgress: state?.full_cursor != null,
    running: state?.locked_until != null && state.locked_until > new Date().toISOString(),
    runs: runs.results,
    counts: counts ?? { orders: 0, items: 0, payments: 0, refunds: 0, forms: 0 },
  });
}

async function getAccounting(url: URL): Promise<Response> {
  const period = readPeriod(url);
  if (!period) return jsonResponse({ error: "Période invalide." }, 400);
  const [byForm, cashOuts, byState, payments] = await Promise.all([
    env.DB.prepare(
      `SELECT p.form_type AS formType, p.form_slug AS formSlug,
         (SELECT f.title FROM helloasso_forms f
          WHERE f.form_type = p.form_type AND f.form_slug = p.form_slug) AS title,
         COUNT(DISTINCT p.order_id) AS orders, COUNT(*) AS payments,
         SUM(p.amount_cents) AS collectedCents, SUM(${REFUNDED}) AS refundedCents,
         SUM(p.tip_cents) AS tipCents
       FROM helloasso_payments p
       WHERE p.state IN ${COLLECTED} AND p.payment_date >= ? AND p.payment_date < ?
       GROUP BY p.form_type, p.form_slug ORDER BY p.form_type, p.form_slug`
    )
      .bind(period.from, period.to)
      .all<Record<string, string | number | null>>(),
    env.DB.prepare(
      `SELECT p.cash_out_id AS cashOutId, MAX(p.cash_out_date) AS cashOutDate,
         COUNT(*) AS payments, SUM(p.amount_cents) - SUM(${REFUNDED}) AS amountCents
       FROM helloasso_payments p
       WHERE p.cash_out_id IS NOT NULL AND p.state IN ${COLLECTED}
         AND p.cash_out_date >= ? AND p.cash_out_date < ?
       GROUP BY p.cash_out_id ORDER BY cashOutDate DESC`
    )
      .bind(period.from, period.to)
      .all<Record<string, string | number | null>>(),
    env.DB.prepare(
      `SELECT COALESCE(p.cash_out_state, 'Inconnu') AS cashOutState, COUNT(*) AS payments,
         SUM(p.amount_cents) - SUM(${REFUNDED}) AS amountCents
       FROM helloasso_payments p
       WHERE p.state IN ${COLLECTED} AND p.payment_date >= ? AND p.payment_date < ?
       GROUP BY COALESCE(p.cash_out_state, 'Inconnu') ORDER BY cashOutState`
    )
      .bind(period.from, period.to)
      .all<Record<string, string | number | null>>(),
    env.DB.prepare(
      `SELECT p.id, p.order_id AS orderId, p.payment_date AS paymentDate, p.form_type AS formType,
         p.form_slug AS formSlug, p.amount_cents AS amountCents, p.state, p.payment_means AS means,
         p.cash_out_state AS cashOutState, p.cash_out_date AS cashOutDate,
         ${REFUNDED} AS refundedCents,
         trim(COALESCE(o.payer_first_name, '') || ' ' || COALESCE(o.payer_last_name, '')) AS payer
       FROM helloasso_payments p LEFT JOIN helloasso_orders o ON o.id = p.order_id
       WHERE p.payment_date >= ? AND p.payment_date < ?
       ORDER BY p.payment_date DESC, p.id DESC LIMIT 500`
    )
      .bind(period.from, period.to)
      .all<Record<string, string | number | null>>(),
  ]);
  let collectedCents = 0;
  let refundedCents = 0;
  for (const row of byForm.results) {
    collectedCents += Number(row.collectedCents ?? 0);
    refundedCents += Number(row.refundedCents ?? 0);
  }
  return jsonResponse({
    totals: { collectedCents, refundedCents, netCents: collectedCents - refundedCents },
    byForm: byForm.results,
    cashOuts: cashOuts.results,
    byCashOutState: byState.results,
    payments: payments.results,
    truncated: payments.results.length === 500,
  });
}

async function exportPayments(url: URL): Promise<Response> {
  const period = readPeriod(url);
  if (!period) return jsonResponse({ error: "Période invalide." }, 400);
  const rows = await env.DB.prepare(
    `SELECT p.id, p.order_id, p.payment_date, p.form_type, p.form_slug, p.amount_cents, p.state,
       p.payment_means, p.cash_out_state, p.cash_out_id, p.cash_out_date,
       ${REFUNDED} AS refunded_cents, o.payer_last_name, o.payer_first_name
     FROM helloasso_payments p LEFT JOIN helloasso_orders o ON o.id = p.order_id
     WHERE p.payment_date >= ? AND p.payment_date < ?
     ORDER BY p.payment_date, p.id LIMIT 20000`
  )
    .bind(period.from, period.to)
    .all<{
      id: number;
      order_id: number;
      payment_date: string | null;
      form_type: string | null;
      form_slug: string | null;
      amount_cents: number;
      state: string | null;
      payment_means: string | null;
      cash_out_state: string | null;
      cash_out_id: number | null;
      cash_out_date: string | null;
      refunded_cents: number;
      payer_last_name: string | null;
      payer_first_name: string | null;
    }>();
  return csvResponse(
    [
      [
        "Paiement",
        "Commande",
        "Date",
        "Type",
        "Formulaire",
        "Payeur (nom)",
        "Payeur (prénom)",
        "Montant (€)",
        "Remboursé (€)",
        "État",
        "Moyen",
        "État du versement",
        "Versement",
        "Date du versement",
      ],
      ...rows.results.map((row) => [
        row.id,
        row.order_id,
        row.payment_date?.slice(0, 10) ?? "",
        row.form_type,
        row.form_slug,
        row.payer_last_name,
        row.payer_first_name,
        csvEuros(row.amount_cents),
        csvEuros(row.refunded_cents),
        row.state,
        row.payment_means,
        row.cash_out_state,
        row.cash_out_id,
        row.cash_out_date?.slice(0, 10) ?? "",
      ]),
    ],
    `helloasso-paiements-${url.searchParams.get("from")}-${url.searchParams.get("to")}.csv`
  );
}

export async function handleHelloAssoAdminApi(request: Request): Promise<Response> {
  try {
    const user = await verifySession(request, "admin");
    if (!user || !isAdmin(user.role)) return jsonResponse({ error: "Unauthorized" }, 401);
    if (!canManageHelloAsso(user.role)) {
      return jsonResponse({ error: "Accès réservé aux super-administrateurs." }, 403);
    }
    const url = new URL(request.url);
    const action = url.searchParams.get("action");

    if (request.method === "GET") {
      if (action === null) return await getStatus();
      if (action === "accounting") return await getAccounting(url);
      if (action === "export") return await exportPayments(url);
      return jsonResponse({ error: "Action inconnue." }, 400);
    }
    if (request.method !== "POST") return jsonResponse({ error: "Méthode non autorisée." }, 405);

    const body = await readJson(request);
    if (action === "mode") {
      const mode = isObject(body) ? body.mode : null;
      if (mode !== "on" && mode !== "off") return jsonResponse({ error: "Mode invalide." }, 400);
      if (mode === "on" && !readHelloAssoConfig(env)) {
        return jsonResponse({ error: "La clé API HelloAsso n'est pas configurée." }, 400);
      }
      await env.DB.prepare(
        `UPDATE helloasso_sync_state SET mode = ?, updated_by = ?,
           updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = 1`
      )
        .bind(mode, user.email)
        .run();
      return jsonResponse({ success: true, mode });
    }
    if (action === "sync") {
      const config = readHelloAssoConfig(env);
      if (!config)
        return jsonResponse({ error: "La clé API HelloAsso n'est pas configurée." }, 400);
      const outcome = await runHelloAssoSync(env.DB, config, {
        manual: true,
        full: isObject(body) && body.full === true,
      });
      if (outcome.status === "skipped") {
        return jsonResponse({ error: "Une synchronisation est déjà en cours." }, 409);
      }
      return jsonResponse(
        { success: outcome.status === "done", outcome },
        outcome.status === "done" ? 200 : 502
      );
    }
    return jsonResponse({ error: "Action inconnue." }, 400);
  } catch (error) {
    logger.error(
      "Erreur API HelloAsso",
      new Error(error instanceof Error ? error.message : "Erreur inconnue"),
      getRequestLogContext(request)
    );
    return jsonResponse({ error: "Une erreur est survenue." }, 500);
  }
}
