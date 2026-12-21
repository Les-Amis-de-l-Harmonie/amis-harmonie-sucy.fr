import { getFreeEvent } from "@/lib/free-events";
import { toEventKind, toPaymentMeans, toPaymentStatus, toReservationStatus } from "./model";
import type {
  EventView,
  LedgerEntryView,
  RateView,
  ReservationOrigin,
  ReservationView,
} from "./model";

/** Accès en base aux événements de réservation, à leurs tarifs et à leur bilan. */

export interface ReservationEventRow {
  id: number;
  slug: string;
  title: string;
  starts_at: string | null;
  place: string | null;
  capacity: number | null;
  kind: string;
  helloasso_form_type: string | null;
  helloasso_form_slug: string | null;
  archived_at: string | null;
}

export interface ReservationRateRow {
  id: number;
  event_slug: string;
  label: string;
  price_cents: number;
  helloasso_tier_id: number | null;
  seats: number;
  needs_review: number;
  sort_order: number;
  active: number;
}

export interface GenericReservationRow {
  id: number;
  event_slug: string;
  origin: string;
  status: string;
  payment_status: string;
  payment_means: string | null;
  rate_id: number | null;
  rate_label: string | null;
  unit_price_cents: number;
  initial_price_cents: number | null;
  discount_code: string | null;
  party_size: number;
  requester_name: string | null;
  last_name: string | null;
  first_name: string | null;
  email: string | null;
  phone: string | null;
  partner_association: string | null;
  dance_club: string | null;
  group_label: string | null;
  comment: string | null;
  helloasso_order_id: number | null;
  helloasso_item_id: number | null;
  booking_id: string | null;
  status_locked: number;
  reserved_at: string | null;
  created_at: string;
  updated_at: string;
  anonymized_at: string | null;
}

export interface LedgerRow {
  id: number;
  event_slug: string;
  kind: string;
  category: string;
  label: string;
  amount_cents: number;
  payment_means: string | null;
  entry_date: string | null;
  note: string | null;
}

const EVENT_COLUMNS = `id, slug, title, starts_at, place, capacity, kind, helloasso_form_type,
  helloasso_form_slug, archived_at`;

export function isEventSlug(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9][a-z0-9-]{1,79}$/.test(value);
}

export function toEventView(row: ReservationEventRow): EventView {
  return {
    slug: row.slug,
    title: row.title,
    startsAt: row.starts_at,
    place: row.place,
    capacity: row.capacity,
    kind: toEventKind(row.kind),
    helloassoFormType: row.helloasso_form_type,
    helloassoFormSlug: row.helloasso_form_slug,
    archived: row.archived_at !== null,
    hasSiteForm: getFreeEvent(row.slug) !== undefined,
  };
}

export function toRateView(row: ReservationRateRow): RateView {
  return {
    id: row.id,
    label: row.label,
    priceCents: row.price_cents,
    helloassoTierId: row.helloasso_tier_id,
    seats: row.seats,
    needsReview: row.needs_review === 1,
    sortOrder: row.sort_order,
    active: row.active === 1,
  };
}

export function toReservationView(row: GenericReservationRow, checkedIn = 0): ReservationView {
  const origin: ReservationOrigin =
    row.origin === "helloasso" ? "helloasso" : row.origin === "web" ? "web" : "admin";
  return {
    id: row.id,
    origin,
    status: toReservationStatus(row.status),
    paymentStatus: toPaymentStatus(row.payment_status),
    paymentMeans: toPaymentMeans(row.payment_means),
    rateId: row.rate_id,
    rateLabel: row.rate_label,
    unitPriceCents: row.unit_price_cents,
    bookingId: row.booking_id,
    initialPriceCents: row.initial_price_cents,
    discountCode: row.discount_code,
    partySize: row.party_size,
    requesterName: row.requester_name,
    lastName: row.last_name,
    firstName: row.first_name,
    email: row.email,
    phone: row.phone,
    partnerAssociation: row.partner_association,
    danceClub: row.dance_club,
    groupLabel: row.group_label,
    comment: row.comment,
    helloassoOrderId: row.helloasso_order_id,
    helloassoItemId: row.helloasso_item_id,
    statusLocked: row.status_locked === 1,
    reservedAt: row.reserved_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    checkedIn,
  };
}

export function toLedgerView(row: LedgerRow): LedgerEntryView {
  return {
    id: row.id,
    kind: row.kind === "income" ? "income" : "expense",
    category: row.category,
    label: row.label,
    amountCents: row.amount_cents,
    paymentMeans: row.payment_means,
    entryDate: row.entry_date,
    note: row.note,
  };
}

/** L'événement en base fait foi (capacité, dates, lien HelloAsso). */
export async function getReservationEvent(
  db: D1Database,
  slug: string | null | undefined
): Promise<ReservationEventRow | null> {
  if (!isEventSlug(slug)) return null;
  return db
    .prepare(`SELECT ${EVENT_COLUMNS} FROM reservation_events WHERE slug = ?`)
    .bind(slug)
    .first<ReservationEventRow>();
}

export async function listReservationEvents(db: D1Database): Promise<ReservationEventRow[]> {
  const rows = await db
    .prepare(
      `SELECT ${EVENT_COLUMNS} FROM reservation_events
       ORDER BY archived_at IS NOT NULL, starts_at DESC, id DESC`
    )
    .all<ReservationEventRow>();
  return rows.results;
}

export async function listRates(db: D1Database, slug: string): Promise<ReservationRateRow[]> {
  const rows = await db
    .prepare(
      `SELECT id, event_slug, label, price_cents, helloasso_tier_id, seats, needs_review,
         sort_order, active
       FROM reservation_rates WHERE event_slug = ? ORDER BY sort_order, price_cents DESC, id`
    )
    .bind(slug)
    .all<ReservationRateRow>();
  return rows.results;
}

export async function listLedger(db: D1Database, slug: string): Promise<LedgerRow[]> {
  const rows = await db
    .prepare(
      `SELECT id, event_slug, kind, category, label, amount_cents, payment_means, entry_date, note
       FROM reservation_ledger WHERE event_slug = ? ORDER BY kind, entry_date, id`
    )
    .bind(slug)
    .all<LedgerRow>();
  return rows.results;
}
