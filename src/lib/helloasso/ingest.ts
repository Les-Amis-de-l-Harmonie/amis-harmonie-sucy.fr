import type { HaCustomField, HaOrder, HaPayment, HaPaymentCore } from "./types";
import { isHelloAssoFormType } from "./types";

/**
 * Enregistrement idempotent des données HelloAsso : chaque objet est stocké sous son
 * identifiant HelloAsso, et une ligne n'est réécrite que si son contenu a changé
 * (`content_hash`). Relire dix fois les mêmes commandes ne change rien.
 *
 * Le hachage porte sur tout le contenu normalisé : ajouter un champ lu (ex. le code promo)
 * change le hachage de chaque commande, que la relecture complète suivante réécrit donc une fois.
 *
 * Données personnelles : ni adresse postale, ni date de naissance, ni charge brute.
 */

const CHUNK = 40;

export interface IngestResult {
  read: number;
  changed: number;
  /** Commandes dont les réservations doivent être recalculées. */
  orderIds: number[];
  /** Paiements dont la commande n'est pas encore en base (à relire par l'API). */
  missingOrderIds: number[];
}

interface NormalizedRefund {
  id: number;
  amount: number;
  tip: number;
  status: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

interface NormalizedPayment {
  id: number;
  orderId: number;
  formSlug: string | null;
  formType: string | null;
  amount: number;
  tip: number;
  date: string | null;
  state: string | null;
  means: string | null;
  installment: number | null;
  cashOutState: string | null;
  cashOutId: number | null;
  cashOutDate: string | null;
  receiptUrl: string | null;
  updatedAt: string | null;
  refunds: NormalizedRefund[];
}

interface NormalizedItem {
  id: number;
  name: string | null;
  tierId: number | null;
  type: string | null;
  state: string | null;
  amount: number;
  initialAmount: number | null;
  priceCategory: string | null;
  firstName: string | null;
  lastName: string | null;
  customFields: Array<{ name: string; answer: string }>;
  qrCode: string | null;
  tierDescription: string | null;
  discountCode: string | null;
  discountCents: number;
}

interface NormalizedOrder {
  id: number;
  formSlug: string;
  formType: string;
  date: string | null;
  total: number;
  discount: number;
  payerFirstName: string | null;
  payerLastName: string | null;
  payerEmail: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  items: NormalizedItem[];
  payments: NormalizedPayment[];
}

function text(value: unknown, max = 500): string | null {
  if (typeof value !== "string") return null;
  const clean = value.trim();
  return clean ? clean.slice(0, max) : null;
}

function int(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) ? value : null;
}

function cents(value: unknown): number {
  return int(value) ?? 0;
}

/** Date HelloAsso (ISO avec décalage, 7 décimales) → ISO UTC, ou null. */
export function toIsoUtc(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

function customFields(fields: HaCustomField[] | null | undefined) {
  if (!Array.isArray(fields)) return [];
  const result: Array<{ name: string; answer: string }> = [];
  for (const field of fields.slice(0, 30)) {
    const name = text(field?.name, 200);
    const answer = text(field?.answer, 500);
    if (name && answer) result.push({ name, answer });
  }
  return result;
}

function normalizePayment(
  payment: HaPaymentCore,
  order: { id: number; formSlug: string | null; formType: string | null }
): NormalizedPayment | null {
  const id = int(payment.id);
  if (id === null) return null;
  const refunds: NormalizedRefund[] = [];
  for (const refund of Array.isArray(payment.refundOperations) ? payment.refundOperations : []) {
    const refundId = int(refund?.id);
    if (refundId === null) continue;
    refunds.push({
      id: refundId,
      amount: cents(refund.amount),
      tip: cents(refund.amountTip),
      status: text(refund.status, 40),
      createdAt: toIsoUtc(refund.meta?.createdAt),
      updatedAt: toIsoUtc(refund.meta?.updatedAt),
    });
  }
  refunds.sort((a, b) => a.id - b.id);
  return {
    id,
    orderId: order.id,
    formSlug: order.formSlug,
    formType: order.formType,
    amount: cents(payment.amount),
    tip: cents(payment.amountTip),
    date: toIsoUtc(payment.date),
    state: text(payment.state, 40),
    means: text(payment.paymentMeans, 40),
    installment: int(payment.installmentNumber),
    cashOutState: text(payment.cashOutState, 40),
    cashOutId: int(payment.idCashOut),
    cashOutDate: toIsoUtc(payment.cashOutDate),
    receiptUrl: text(payment.paymentReceiptUrl, 500),
    updatedAt: toIsoUtc(payment.meta?.updatedAt),
    refunds,
  };
}

export function normalizeOrder(order: HaOrder): NormalizedOrder | null {
  const id = int(order?.id);
  const formSlug = text(order?.formSlug, 200);
  if (id === null || !formSlug || !isHelloAssoFormType(order.formType)) return null;
  const items: NormalizedItem[] = [];
  for (const item of Array.isArray(order.items) ? order.items : []) {
    const itemId = int(item?.id);
    if (itemId === null) continue;
    items.push({
      id: itemId,
      name: text(item.name, 300),
      tierId: int(item.tierId),
      type: text(item.type, 40),
      state: text(item.state, 40),
      amount: cents(item.amount),
      initialAmount: int(item.initialAmount),
      priceCategory: text(item.priceCategory, 40),
      firstName: text(item.user?.firstName, 100),
      lastName: text(item.user?.lastName, 100),
      customFields: customFields(item.customFields),
      qrCode: text(item.qrCode, 300),
      tierDescription: text(item.tierDescription, 500),
      discountCode: text(item.discount?.code, 100),
      discountCents: Math.max(0, cents(item.discount?.amount)),
    });
  }
  items.sort((a, b) => a.id - b.id);
  const payments: NormalizedPayment[] = [];
  for (const payment of Array.isArray(order.payments) ? order.payments : []) {
    const normalized = normalizePayment(payment, { id, formSlug, formType: order.formType });
    if (normalized) payments.push(normalized);
  }
  payments.sort((a, b) => a.id - b.id);
  return {
    id,
    formSlug,
    formType: order.formType,
    date: toIsoUtc(order.date),
    total: cents(order.amount?.total),
    discount: cents(order.amount?.discount),
    payerFirstName: text(order.payer?.firstName, 100),
    payerLastName: text(order.payer?.lastName, 100),
    payerEmail: text(order.payer?.email, 254),
    createdAt: toIsoUtc(order.meta?.createdAt),
    updatedAt: toIsoUtc(order.meta?.updatedAt),
    items,
    payments,
  };
}

async function sha256(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new globalThis.TextEncoder().encode(JSON.stringify(value))
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function chunks<T>(values: T[], size = CHUNK): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }
  return result;
}

async function existingHashes(
  db: D1Database,
  table: "helloasso_orders" | "helloasso_payments",
  ids: number[]
): Promise<Map<number, string>> {
  const hashes = new Map<number, string>();
  for (const part of chunks(ids)) {
    const rows = await db
      .prepare(
        `SELECT id, content_hash FROM ${table} WHERE id IN (${part.map(() => "?").join(",")})`
      )
      .bind(...part)
      .all<{ id: number; content_hash: string }>();
    for (const row of rows.results) hashes.set(row.id, row.content_hash);
  }
  return hashes;
}

function paymentStatements(
  db: D1Database,
  payment: NormalizedPayment,
  hash: string,
  now: string
): D1PreparedStatement[] {
  const statements = [
    db
      .prepare(
        `INSERT INTO helloasso_payments (
          id, order_id, form_slug, form_type, amount_cents, tip_cents, payment_date, state,
          payment_means, installment_number, cash_out_state, cash_out_id, cash_out_date,
          receipt_url, ha_updated_at, content_hash, synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          order_id = excluded.order_id,
          form_slug = COALESCE(excluded.form_slug, helloasso_payments.form_slug),
          form_type = COALESCE(excluded.form_type, helloasso_payments.form_type),
          amount_cents = excluded.amount_cents, tip_cents = excluded.tip_cents,
          payment_date = excluded.payment_date, state = excluded.state,
          payment_means = excluded.payment_means,
          installment_number = excluded.installment_number,
          cash_out_state = excluded.cash_out_state, cash_out_id = excluded.cash_out_id,
          cash_out_date = excluded.cash_out_date, receipt_url = excluded.receipt_url,
          ha_updated_at = excluded.ha_updated_at, content_hash = excluded.content_hash,
          synced_at = excluded.synced_at`
      )
      .bind(
        payment.id,
        payment.orderId,
        payment.formSlug,
        payment.formType,
        payment.amount,
        payment.tip,
        payment.date,
        payment.state,
        payment.means,
        payment.installment,
        payment.cashOutState,
        payment.cashOutId,
        payment.cashOutDate,
        payment.receiptUrl,
        payment.updatedAt,
        hash,
        now
      ),
  ];
  for (const refund of payment.refunds) {
    statements.push(
      db
        .prepare(
          `INSERT INTO helloasso_refunds (
            id, payment_id, amount_cents, tip_cents, status, ha_created_at, ha_updated_at, synced_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            payment_id = excluded.payment_id, amount_cents = excluded.amount_cents,
            tip_cents = excluded.tip_cents, status = excluded.status,
            ha_created_at = excluded.ha_created_at, ha_updated_at = excluded.ha_updated_at,
            synced_at = excluded.synced_at`
        )
        .bind(
          refund.id,
          payment.id,
          refund.amount,
          refund.tip,
          refund.status,
          refund.createdAt,
          refund.updatedAt,
          now
        )
    );
  }
  return statements;
}

/** Empreinte d'un paiement, identique qu'il vienne d'une commande ou de la liste des paiements. */
function paymentHash(payment: NormalizedPayment): Promise<string> {
  const { formSlug: _slug, formType: _type, ...stable } = payment;
  return sha256(stable);
}

export async function ingestOrders(
  db: D1Database,
  orders: HaOrder[],
  now: string
): Promise<IngestResult> {
  const normalized = orders
    .map(normalizeOrder)
    .filter((order): order is NormalizedOrder => order !== null);
  const result: IngestResult = {
    read: orders.length,
    changed: 0,
    orderIds: [],
    missingOrderIds: [],
  };
  if (normalized.length === 0) return result;
  const hashes = await existingHashes(
    db,
    "helloasso_orders",
    normalized.map((order) => order.id)
  );

  for (const order of normalized) {
    const hash = await sha256(order);
    if (hashes.get(order.id) === hash) continue;
    const statements: D1PreparedStatement[] = [
      db
        .prepare(
          `INSERT INTO helloasso_orders (
            id, form_slug, form_type, order_date, total_cents, discount_cents, payer_first_name,
            payer_last_name, payer_email, ha_created_at, ha_updated_at, content_hash, synced_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            form_slug = excluded.form_slug, form_type = excluded.form_type,
            order_date = excluded.order_date, total_cents = excluded.total_cents,
            discount_cents = excluded.discount_cents,
            payer_first_name = excluded.payer_first_name,
            payer_last_name = excluded.payer_last_name, payer_email = excluded.payer_email,
            ha_created_at = excluded.ha_created_at, ha_updated_at = excluded.ha_updated_at,
            content_hash = excluded.content_hash, synced_at = excluded.synced_at`
        )
        .bind(
          order.id,
          order.formSlug,
          order.formType,
          order.date,
          order.total,
          order.discount,
          order.payerFirstName,
          order.payerLastName,
          order.payerEmail,
          order.createdAt,
          order.updatedAt,
          hash,
          now
        ),
    ];
    // Liste passée en JSON : une commande de groupe peut dépasser la limite de paramètres liés.
    statements.push(
      db
        .prepare(
          `DELETE FROM helloasso_items WHERE order_id = ?1
           AND id NOT IN (SELECT value FROM json_each(?2))`
        )
        .bind(order.id, JSON.stringify(order.items.map((item) => item.id)))
    );
    for (const item of order.items) {
      statements.push(
        db
          .prepare(
            `INSERT INTO helloasso_items (
              id, order_id, name, tier_id, type, state, amount_cents, initial_amount_cents,
              price_category, first_name, last_name, custom_fields, qr_code, tier_description,
              discount_code, discount_cents, synced_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              order_id = excluded.order_id, name = excluded.name, tier_id = excluded.tier_id,
              type = excluded.type, state = excluded.state, amount_cents = excluded.amount_cents,
              initial_amount_cents = excluded.initial_amount_cents,
              price_category = excluded.price_category, first_name = excluded.first_name,
              last_name = excluded.last_name, custom_fields = excluded.custom_fields,
              qr_code = excluded.qr_code, tier_description = excluded.tier_description,
              discount_code = excluded.discount_code, discount_cents = excluded.discount_cents,
              synced_at = excluded.synced_at`
          )
          .bind(
            item.id,
            order.id,
            item.name,
            item.tierId,
            item.type,
            item.state,
            item.amount,
            item.initialAmount,
            item.priceCategory,
            item.firstName,
            item.lastName,
            JSON.stringify(item.customFields),
            item.qrCode,
            item.tierDescription,
            item.discountCode,
            item.discountCents,
            now
          )
      );
    }
    for (const payment of order.payments) {
      statements.push(...paymentStatements(db, payment, await paymentHash(payment), now));
    }
    await db.batch(statements);
    result.changed += 1;
    result.orderIds.push(order.id);
  }
  return result;
}

/** Paiements de la liste `/payments` : capte remboursements et versements des commandes anciennes. */
export async function ingestPayments(
  db: D1Database,
  payments: HaPayment[],
  now: string
): Promise<IngestResult> {
  const result: IngestResult = {
    read: payments.length,
    changed: 0,
    orderIds: [],
    missingOrderIds: [],
  };
  const normalized: NormalizedPayment[] = [];
  for (const payment of payments) {
    const orderId = int(payment?.order?.id);
    if (orderId === null) continue;
    const item = normalizePayment(payment, {
      id: orderId,
      formSlug: text(payment.order?.formSlug, 200),
      formType: isHelloAssoFormType(payment.order?.formType) ? payment.order.formType : null,
    });
    if (item) normalized.push(item);
  }
  if (normalized.length === 0) return result;
  const hashes = await existingHashes(
    db,
    "helloasso_payments",
    normalized.map((payment) => payment.id)
  );
  const knownOrders = await existingHashes(db, "helloasso_orders", [
    ...new Set(normalized.map((payment) => payment.orderId)),
  ]);
  const touched = new Set<number>();
  const missing = new Set<number>();
  for (const payment of normalized) {
    if (!knownOrders.has(payment.orderId)) {
      // La commande sera relue entière par l'API : elle apportera ce paiement.
      missing.add(payment.orderId);
      continue;
    }
    const hash = await paymentHash(payment);
    if (hashes.get(payment.id) === hash) continue;
    await db.batch(paymentStatements(db, payment, hash, now));
    result.changed += 1;
    touched.add(payment.orderId);
  }
  result.orderIds = [...touched];
  result.missingOrderIds = [...missing];
  return result;
}
