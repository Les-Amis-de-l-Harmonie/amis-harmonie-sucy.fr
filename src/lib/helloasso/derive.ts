/**
 * Réservations dérivées des articles HelloAsso, pour les événements liés à un formulaire
 * (`reservation_events.helloasso_form_type` / `helloasso_form_slug`).
 *
 * Un article qui occupe une place devient une réservation (`origin = 'helloasso'`, 1 place),
 * retrouvée par `helloasso_item_id` : rejouer la dérivation ne crée jamais de doublon.
 * Les champs venus de HelloAsso sont mis à jour ; ceux de l'admin (table, commentaire, statut
 * forcé par `status_locked`) sont conservés.
 */

const CHUNK = 40;

/** États d'article HelloAsso pour lesquels la place n'est pas (ou plus) tenue. */
const CANCELLED_ITEM_STATES = new Set(["Canceled", "Deleted"]);
/** Paiement jamais abouti : pas de réservation. */
const FAILED_ITEM_STATES = new Set(["Refused", "Abandoned", "Unknown"]);
/** Article réglé (en ligne, ou hors ligne enregistré dans HelloAsso). */
const PAID_ITEM_STATES = new Set(["Processed", "Registered"]);
const REFUNDED_PAYMENT_STATES = new Set(["Refunded", "Refunding"]);
/** Types d'article qui sont une place quand aucun tarif ne dit le contraire. */
const SEAT_ITEM_TYPES = new Set(["Registration"]);

interface EventLink {
  slug: string;
  helloasso_form_type: string;
  helloasso_form_slug: string;
}

interface OrderRow {
  id: number;
  form_type: string;
  form_slug: string;
  order_date: string | null;
  payer_first_name: string | null;
  payer_last_name: string | null;
  payer_email: string | null;
}

interface ItemRow {
  id: number;
  order_id: number;
  name: string | null;
  tier_id: number | null;
  type: string | null;
  state: string | null;
  amount_cents: number;
  initial_amount_cents: number | null;
  first_name: string | null;
  last_name: string | null;
  custom_fields: string;
  discount_code: string | null;
  discount_cents: number;
}

interface RateRow {
  id: number;
  event_slug: string;
  label: string;
  helloasso_tier_id: number | null;
  seats: number;
}

interface ExistingReservation {
  id: number;
  helloasso_item_id: number;
  event_slug: string;
  last_name: string | null;
  first_name: string | null;
  email: string | null;
  phone: string | null;
  partner_association: string | null;
  dance_club: string | null;
  requester_name: string | null;
  rate_id: number | null;
  rate_label: string | null;
  unit_price_cents: number;
  initial_price_cents: number | null;
  discount_code: string | null;
  status: string;
  payment_status: string;
  status_locked: number;
  reserved_at: string | null;
  helloasso_order_id: number | null;
  anonymized_at: string | null;
}

export interface DeriveResult {
  created: number;
  updated: number;
  removed: number;
}

function chunks<T>(values: T[]): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += CHUNK) {
    result.push(values.slice(index, index + CHUNK));
  }
  return result;
}

const placeholders = (values: unknown[]) => values.map(() => "?").join(",");

function normalizeFieldName(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** Champs personnalisés du formulaire (« Email », « Téléphone », association, club de danse). */
export function readCustomFields(json: string): {
  email: string | null;
  phone: string | null;
  partnerAssociation: string | null;
  danceClub: string | null;
} {
  const result = {
    email: null as string | null,
    phone: null as string | null,
    partnerAssociation: null as string | null,
    danceClub: null as string | null,
  };
  let fields: unknown;
  try {
    fields = JSON.parse(json);
  } catch {
    return result;
  }
  if (!Array.isArray(fields)) return result;
  for (const field of fields) {
    if (typeof field !== "object" || field === null) continue;
    const { name, answer } = field as { name?: unknown; answer?: unknown };
    if (typeof name !== "string" || typeof answer !== "string" || !answer.trim()) continue;
    const key = normalizeFieldName(name);
    const value = answer.trim();
    if (key.includes("club")) result.danceClub ??= value;
    else if (key.includes("association") || key.includes("partenaire")) {
      result.partnerAssociation ??= value;
    } else if (key.includes("mail") || key.includes("courriel")) result.email ??= value;
    else if (key.includes("telephone") || key.includes("portable") || key.includes("mobile")) {
      result.phone ??= value;
    }
  }
  return result;
}

/**
 * Statut d'une réservation d'après l'état de l'article et des paiements de la commande.
 * `null` : paiement jamais abouti, pas de réservation. Tout état HelloAsso inconnu donne
 * « à confirmer » plutôt qu'un « payé » supposé.
 */
export function deriveStatus(
  itemState: string | null,
  amountCents: number,
  paymentStates: Array<string | null>
): { status: "active" | "pending" | "cancelled"; paymentStatus: string } | null {
  if (itemState !== null && FAILED_ITEM_STATES.has(itemState)) return null;
  const refunded = paymentStates.some(
    (state) => state !== null && REFUNDED_PAYMENT_STATES.has(state)
  );
  if (refunded) return { status: "cancelled", paymentStatus: "refunded" };
  const paid = amountCents === 0 ? "offered" : "paid";
  if (itemState !== null && CANCELLED_ITEM_STATES.has(itemState)) {
    return { status: "cancelled", paymentStatus: paid };
  }
  if (itemState !== null && PAID_ITEM_STATES.has(itemState)) {
    return { status: "active", paymentStatus: paid };
  }
  return { status: "pending", paymentStatus: amountCents === 0 ? "offered" : "unpaid" };
}

function fullName(first: string | null, last: string | null): string | null {
  const name = [first, last].filter(Boolean).join(" ").trim();
  return name || null;
}

async function linkedEvents(db: D1Database, slug?: string): Promise<EventLink[]> {
  const rows = await db
    .prepare(
      `SELECT slug, helloasso_form_type, helloasso_form_slug FROM reservation_events
       WHERE helloasso_form_slug IS NOT NULL AND helloasso_form_type IS NOT NULL
         AND (?1 IS NULL OR slug = ?1)`
    )
    .bind(slug ?? null)
    .all<EventLink>();
  return rows.results;
}

async function selectIn<T>(
  db: D1Database,
  sql: (marks: string) => string,
  ids: number[]
): Promise<T[]> {
  const rows: T[] = [];
  for (const part of chunks(ids)) {
    const result = await db
      .prepare(sql(placeholders(part)))
      .bind(...part)
      .all<T>();
    rows.push(...result.results);
  }
  return rows;
}

/** Recalcule les réservations des commandes données (celles d'un formulaire lié à un événement). */
export async function deriveReservationsForOrders(
  db: D1Database,
  orderIds: number[]
): Promise<DeriveResult> {
  const result: DeriveResult = { created: 0, updated: 0, removed: 0 };
  const ids = [...new Set(orderIds)];
  if (ids.length === 0) return result;
  const events = await linkedEvents(db);
  if (events.length === 0) return result;
  const eventByForm = new Map(
    events.map((event) => [`${event.helloasso_form_type}/${event.helloasso_form_slug}`, event.slug])
  );

  const orders = (
    await selectIn<OrderRow>(
      db,
      (marks) =>
        `SELECT id, form_type, form_slug, order_date, payer_first_name, payer_last_name, payer_email
         FROM helloasso_orders WHERE id IN (${marks})`,
      ids
    )
  ).filter((order) => eventByForm.has(`${order.form_type}/${order.form_slug}`));
  if (orders.length === 0) return result;
  const linkedIds = orders.map((order) => order.id);
  const orderById = new Map(orders.map((order) => [order.id, order]));

  const [items, payments, existing] = await Promise.all([
    selectIn<ItemRow>(
      db,
      (marks) =>
        `SELECT id, order_id, name, tier_id, type, state, amount_cents, initial_amount_cents,
           first_name, last_name, custom_fields, discount_code, discount_cents
         FROM helloasso_items WHERE order_id IN (${marks}) ORDER BY id`,
      linkedIds
    ),
    // Remboursement partiel (des remboursements connus, pour moins que le paiement) : la
    // commande n'est pas annulée en bloc, c'est l'état de chaque article qui décide.
    selectIn<{ order_id: number; state: string | null }>(
      db,
      (marks) =>
        `SELECT p.order_id,
           CASE WHEN p.state IN ('Refunded', 'Refunding') AND p.amount_cents > 0
             AND EXISTS (SELECT 1 FROM helloasso_refunds r WHERE r.payment_id = p.id)
             AND (SELECT COALESCE(SUM(r.amount_cents), 0) FROM helloasso_refunds r
                  WHERE r.payment_id = p.id) < p.amount_cents
           THEN 'PartiallyRefunded' ELSE p.state END AS state
         FROM helloasso_payments p WHERE p.order_id IN (${marks})`,
      linkedIds
    ),
    selectIn<ExistingReservation>(
      db,
      (marks) =>
        `SELECT id, helloasso_item_id, event_slug, last_name, first_name, email, phone,
           partner_association, dance_club, requester_name, rate_id, rate_label,
           unit_price_cents, initial_price_cents, discount_code, status, payment_status,
           status_locked, reserved_at,
           helloasso_order_id, anonymized_at
         FROM reservations WHERE helloasso_order_id IN (${marks})`,
      linkedIds
    ),
  ]);
  const paymentStates = new Map<number, Array<string | null>>();
  for (const payment of payments) {
    const list = paymentStates.get(payment.order_id) ?? [];
    list.push(payment.state);
    paymentStates.set(payment.order_id, list);
  }
  const existingByItem = new Map(existing.map((row) => [row.helloasso_item_id, row]));
  const seenItems = new Set<number>();

  const rates = new Map<string, RateRow[]>();
  for (const slug of new Set(eventByForm.values())) {
    const rows = await db
      .prepare(
        "SELECT id, event_slug, label, helloasso_tier_id, seats FROM reservation_rates WHERE event_slug = ?"
      )
      .bind(slug)
      .all<RateRow>();
    rates.set(slug, rows.results);
  }

  async function rateFor(slug: string, item: ItemRow): Promise<RateRow> {
    const list = rates.get(slug) ?? [];
    const label = item.name ?? "Tarif HelloAsso";
    const found =
      (item.tier_id !== null
        ? list.find((rate) => rate.helloasso_tier_id === item.tier_id)
        : undefined) ??
      list.find((rate) => rate.helloasso_tier_id === null && rate.label === label);
    if (found) {
      // Un tarif saisi à la main avant la première vente est rattaché à son tarif HelloAsso.
      if (found.helloasso_tier_id === null && item.tier_id !== null) {
        await db
          .prepare(
            `UPDATE reservation_rates SET helloasso_tier_id = ?,
               updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ? AND helloasso_tier_id IS NULL`
          )
          .bind(item.tier_id, found.id)
          .run();
        found.helloasso_tier_id = item.tier_id;
      }
      return found;
    }
    const seats = item.type !== null && SEAT_ITEM_TYPES.has(item.type) ? 1 : 0;
    const inserted = await db
      .prepare(
        `INSERT INTO reservation_rates (
          event_slug, label, price_cents, helloasso_tier_id, seats, needs_review, sort_order
        ) VALUES (?, ?, ?, ?, ?, 1, 50)`
      )
      .bind(slug, label, item.initial_amount_cents ?? item.amount_cents, item.tier_id, seats)
      .run();
    const rate: RateRow = {
      id: Number(inserted.meta.last_row_id),
      event_slug: slug,
      label,
      helloasso_tier_id: item.tier_id,
      seats,
    };
    list.push(rate);
    rates.set(slug, list);
    return rate;
  }

  for (const item of items) {
    const order = orderById.get(item.order_id);
    if (!order) continue;
    const slug = eventByForm.get(`${order.form_type}/${order.form_slug}`);
    if (!slug) continue;
    const rate = await rateFor(slug, item);
    const current = existingByItem.get(item.id);
    const state = deriveStatus(item.state, item.amount_cents, paymentStates.get(order.id) ?? []);
    if (rate.seats === 0 || (state === null && !current)) continue;
    seenItems.add(item.id);
    if (current?.anonymized_at) continue;

    const fields = readCustomFields(item.custom_fields);
    const email = fields.email ?? order.payer_email;
    const desired = {
      event_slug: slug,
      last_name: item.last_name ?? order.payer_last_name,
      first_name: item.first_name ?? order.payer_first_name,
      email,
      phone: fields.phone,
      partner_association: fields.partnerAssociation,
      dance_club: fields.danceClub,
      requester_name: fullName(order.payer_first_name, order.payer_last_name),
      rate_id: rate.id,
      rate_label: item.name ?? rate.label,
      unit_price_cents: item.amount_cents,
      // Prix avant réduction : celui de HelloAsso, sinon prix payé + réduction annoncée.
      initial_price_cents:
        item.initial_amount_cents ??
        (item.discount_cents > 0 ? item.amount_cents + item.discount_cents : null),
      discount_code: item.discount_code,
      // Paiement jamais abouti sur une réservation déjà créée : elle est annulée, non payée.
      status: state?.status ?? "cancelled",
      payment_status: state?.paymentStatus ?? "unpaid",
      reserved_at: order.order_date,
    };

    if (!current) {
      await db
        .prepare(
          `INSERT INTO reservations (
            event_slug, last_name, first_name, email, email_normalized, party_size, status, origin,
            payment_status, payment_means, rate_id, rate_label, unit_price_cents, requester_name,
            phone, partner_association, dance_club, helloasso_item_id, helloasso_order_id,
            reserved_at, initial_price_cents, discount_code
          ) VALUES (?, ?, ?, ?, ?, 1, ?, 'helloasso', ?, 'helloasso', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
            ?, ?)
          ON CONFLICT(helloasso_item_id) WHERE helloasso_item_id IS NOT NULL DO NOTHING`
        )
        .bind(
          desired.event_slug,
          desired.last_name,
          desired.first_name,
          desired.email,
          desired.email?.toLowerCase() ?? null,
          desired.status,
          desired.payment_status,
          desired.rate_id,
          desired.rate_label,
          desired.unit_price_cents,
          desired.requester_name,
          desired.phone,
          desired.partner_association,
          desired.dance_club,
          item.id,
          order.id,
          desired.reserved_at,
          desired.initial_price_cents,
          desired.discount_code
        )
        .run();
      result.created += 1;
      continue;
    }

    if (current.status_locked === 1) {
      desired.status = current.status as typeof desired.status;
      desired.payment_status = current.payment_status;
    }
    const changed = (Object.keys(desired) as Array<keyof typeof desired>).some(
      (key) => desired[key] !== current[key]
    );
    if (!changed) continue;
    await db
      .prepare(
        `UPDATE reservations SET event_slug = ?, last_name = ?, first_name = ?, email = ?,
           email_normalized = ?, phone = ?, partner_association = ?, dance_club = ?,
           requester_name = ?, rate_id = ?, rate_label = ?, unit_price_cents = ?, status = ?,
           payment_status = ?, reserved_at = ?, initial_price_cents = ?, discount_code = ?,
           updated_at = datetime('now')
         WHERE id = ?`
      )
      .bind(
        desired.event_slug,
        desired.last_name,
        desired.first_name,
        desired.email,
        desired.email?.toLowerCase() ?? null,
        desired.phone,
        desired.partner_association,
        desired.dance_club,
        desired.requester_name,
        desired.rate_id,
        desired.rate_label,
        desired.unit_price_cents,
        desired.status,
        desired.payment_status,
        desired.reserved_at,
        desired.initial_price_cents,
        desired.discount_code,
        current.id
      )
      .run();
    result.updated += 1;
  }

  // Article disparu de la commande, ou tarif passé à « pas une place » : la réservation est
  // supprimée si elle n'a jamais été pointée, sinon annulée.
  for (const row of existing) {
    if (seenItems.has(row.helloasso_item_id) || row.anonymized_at) continue;
    const deleted = await db
      .prepare(
        `DELETE FROM reservations WHERE id = ?
         AND NOT EXISTS (SELECT 1 FROM reservation_checkins c WHERE c.reservation_id = reservations.id)`
      )
      .bind(row.id)
      .run();
    if (deleted.meta.changes > 0) {
      result.removed += 1;
    } else if (row.status !== "cancelled" && row.status_locked !== 1) {
      await db
        .prepare(
          "UPDATE reservations SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?"
        )
        .bind(row.id)
        .run();
      result.removed += 1;
    }
  }
  return result;
}

/** Recalcule toutes les réservations d'un événement (après l'avoir lié à un formulaire). */
export async function deriveReservationsForEvent(
  db: D1Database,
  eventSlug: string
): Promise<DeriveResult> {
  const [event] = await linkedEvents(db, eventSlug);
  if (!event) return { created: 0, updated: 0, removed: 0 };
  const orders = await db
    .prepare("SELECT id FROM helloasso_orders WHERE form_type = ? AND form_slug = ?")
    .bind(event.helloasso_form_type, event.helloasso_form_slug)
    .all<{ id: number }>();
  const total: DeriveResult = { created: 0, updated: 0, removed: 0 };
  for (const part of chunks(orders.results.map((order) => order.id))) {
    const partial = await deriveReservationsForOrders(db, part);
    total.created += partial.created;
    total.updated += partial.updated;
    total.removed += partial.removed;
  }
  return total;
}
