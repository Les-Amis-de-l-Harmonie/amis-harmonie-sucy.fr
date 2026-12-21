/**
 * Réservations génériques par événement : types, libellés et calculs du tableau de bord.
 * Données pures : importable côté client et côté serveur, aucun import de `cloudflare:workers`.
 * Montants en centimes.
 */

export const RESERVATION_STATUSES = ["active", "pending", "cancelled"] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];

export const PAYMENT_STATUSES = ["none", "paid", "unpaid", "offered", "refunded"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_MEANS = ["helloasso", "card", "cash", "check"] as const;
export type PaymentMeans = (typeof PAYMENT_MEANS)[number];

export const RESERVATION_ORIGINS = ["web", "admin", "helloasso"] as const;
export type ReservationOrigin = (typeof RESERVATION_ORIGINS)[number];

export const EVENT_KINDS = ["free", "paid"] as const;
export type ReservationEventKind = (typeof EVENT_KINDS)[number];

export const LEDGER_KINDS = ["income", "expense"] as const;
export type LedgerKind = (typeof LEDGER_KINDS)[number];

function oneOf<T extends string>(values: readonly T[], value: unknown, fallback: T): T {
  return typeof value === "string" && (values as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

/** Colonnes sans CHECK : toute valeur inconnue est lue comme la plus prudente. */
export const toReservationStatus = (value: unknown) =>
  oneOf(RESERVATION_STATUSES, value, "pending");
export const toPaymentStatus = (value: unknown) => oneOf(PAYMENT_STATUSES, value, "unpaid");
export const toEventKind = (value: unknown) => oneOf(EVENT_KINDS, value, "paid");
export function toPaymentMeans(value: unknown): PaymentMeans | null {
  return typeof value === "string" && (PAYMENT_MEANS as readonly string[]).includes(value)
    ? (value as PaymentMeans)
    : null;
}

export const PAYMENT_MEANS_LABELS: Record<PaymentMeans, string> = {
  helloasso: "En ligne (HelloAsso)",
  card: "CB sur place",
  cash: "Espèces",
  check: "Chèque",
};

export const ORIGIN_LABELS: Record<ReservationOrigin, string> = {
  web: "Formulaire du site",
  admin: "Saisie manuelle",
  helloasso: "HelloAsso",
};

export const LEDGER_CATEGORIES: Record<LedgerKind, string[]> = {
  income: ["Bar", "Tombola", "Subvention", "Don", "Autre recette"],
  expense: [
    "Salle",
    "Orchestre",
    "Boissons et restauration",
    "Communication",
    "Sacem",
    "Autre dépense",
  ],
};

/** Les libellés de la feuille « Réservations Thé Dansant », calculés. */
export type StatusLabel =
  | "Payé"
  | "Non payé"
  | "À confirmer"
  | "Offert"
  | "Annulé"
  | "Annulé (payé)"
  | "Absent"
  | "Réservé";

export const STATUS_LABELS: StatusLabel[] = [
  "Payé",
  "Non payé",
  "À confirmer",
  "Offert",
  "Réservé",
  "Absent",
  "Annulé",
  "Annulé (payé)",
];

export interface ReservationView {
  id: number;
  origin: ReservationOrigin;
  status: ReservationStatus;
  paymentStatus: PaymentStatus;
  paymentMeans: PaymentMeans | null;
  rateId: number | null;
  rateLabel: string | null;
  /** Prix payé par personne (après réduction). */
  unitPriceCents: number;
  /** Prix avant réduction ; null pour une saisie manuelle. */
  initialPriceCents: number | null;
  /** Code promo HelloAsso utilisé, s'il y en a un. */
  discountCode: string | null;
  partySize: number;
  requesterName: string | null;
  lastName: string | null;
  firstName: string | null;
  email: string | null;
  phone: string | null;
  partnerAssociation: string | null;
  danceClub: string | null;
  groupLabel: string | null;
  comment: string | null;
  helloassoOrderId: number | null;
  helloassoItemId: number | null;
  /** Groupe d'une réservation manuelle à plusieurs personnes ; null pour une personne seule. */
  bookingId: string | null;
  statusLocked: boolean;
  reservedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Personnes pointées à l'entrée. */
  checkedIn: number;
}

export interface RateView {
  id: number;
  label: string;
  priceCents: number;
  helloassoTierId: number | null;
  seats: number;
  needsReview: boolean;
  sortOrder: number;
  active: boolean;
}

export interface LedgerEntryView {
  id: number;
  kind: LedgerKind;
  category: string;
  label: string;
  amountCents: number;
  paymentMeans: string | null;
  entryDate: string | null;
  note: string | null;
}

export interface EventView {
  slug: string;
  title: string;
  startsAt: string | null;
  place: string | null;
  capacity: number | null;
  kind: ReservationEventKind;
  helloassoFormType: string | null;
  helloassoFormSlug: string | null;
  archived: boolean;
  /** `true` : l'événement a un formulaire public gratuit sur le site (écran dédié). */
  hasSiteForm: boolean;
}

/** « Absent » n'a de sens qu'une fois l'événement passé (24 h après le début) et pointé. */
export function isEventOver(startsAt: string | null, now: Date = new Date()): boolean {
  if (!startsAt) return false;
  const start = Date.parse(startsAt);
  return !Number.isNaN(start) && now.getTime() >= start + 24 * 60 * 60 * 1000;
}

export function statusLabel(
  reservation: Pick<ReservationView, "status" | "paymentStatus" | "checkedIn">,
  context: { eventOver: boolean; checkinUsed: boolean }
): StatusLabel {
  if (reservation.status === "cancelled") {
    return reservation.paymentStatus === "paid" ? "Annulé (payé)" : "Annulé";
  }
  if (reservation.status === "pending") return "À confirmer";
  if (context.eventOver && context.checkinUsed && reservation.checkedIn <= 0) return "Absent";
  switch (reservation.paymentStatus) {
    case "paid":
      return "Payé";
    case "offered":
      return "Offert";
    case "none":
      return "Réservé";
    default:
      return "Non payé";
  }
}

export function formatEuros(cents: number): string {
  return new Intl.NumberFormat("fr-FR", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}

export function personName(reservation: Pick<ReservationView, "lastName" | "firstName">): string {
  return [reservation.lastName, reservation.firstName].filter(Boolean).join(" ") || "Sans nom";
}

export interface DashboardLine {
  label: string;
  places: number;
  amountCents: number;
  /** Places payées moins que le prix initial, et total de ces réductions. */
  discountedPlaces: number;
  discountCents: number;
}

export interface DiscountLine {
  /** Code promo ; null quand la réduction ne porte pas de code. */
  code: string | null;
  places: number;
  discountCents: number;
}

/** Réduction par personne : prix initial − prix payé, jamais négative. */
export function unitDiscountCents(
  reservation: Pick<ReservationView, "initialPriceCents" | "unitPriceCents">
): number {
  if (reservation.initialPriceCents === null) return 0;
  return Math.max(0, reservation.initialPriceCents - reservation.unitPriceCents);
}

export interface RequesterLine {
  name: string;
  places: number;
  paidCents: number;
  dueCents: number;
  byMeans: Record<PaymentMeans, number>;
}

export interface GroupLine {
  label: string;
  places: number;
  people: string[];
}

export interface Dashboard {
  capacity: number | null;
  /** Places tenues : réservations confirmées et à confirmer. */
  reservedPlaces: number;
  pendingPlaces: number;
  remainingPlaces: number | null;
  fillRate: number | null;
  byRate: DashboardLine[];
  /** Réductions des réservations non annulées, par code promo. */
  byDiscountCode: DiscountLine[];
  discountedPlaces: number;
  discountCents: number;
  byStatus: Array<{ label: StatusLabel; reservations: number; places: number }>;
  /** Entrées encaissées (y compris annulées non remboursées), par moyen. */
  paidByMeans: Record<PaymentMeans, number>;
  paidCents: number;
  onlineCents: number;
  onSiteCents: number;
  /** Reste à encaisser sur les réservations non annulées. */
  dueCents: number;
  offeredPlaces: number;
  /** Prix moyen par personne (entrées attendues / places tenues). */
  averagePriceCents: number;
  otherIncomeCents: number;
  expenseCents: number;
  /** Encaissé + autres recettes − dépenses. */
  resultCents: number;
  /** Entrées payantes nécessaires au prix moyen pour couvrir les dépenses ; null si inconnu. */
  breakEvenPlaces: number | null;
  checkedIn: number;
  byRequester: RequesterLine[];
  byGroup: GroupLine[];
}

const emptyMeans = (): Record<PaymentMeans, number> => ({
  helloasso: 0,
  card: 0,
  cash: 0,
  check: 0,
});

export function computeDashboard(input: {
  capacity: number | null;
  reservations: ReservationView[];
  rates: RateView[];
  ledger: LedgerEntryView[];
  eventOver: boolean;
}): Dashboard {
  const seatsByRate = new Map(input.rates.map((rate) => [rate.id, rate.seats]));
  const rateOrder = new Map(input.rates.map((rate, index) => [rate.label, index]));
  const checkinUsed = input.reservations.some((reservation) => reservation.checkedIn > 0);
  const byRate = new Map<string, DashboardLine>();
  const byStatus = new Map<StatusLabel, { reservations: number; places: number }>();
  const byRequester = new Map<string, RequesterLine>();
  const byGroup = new Map<string, GroupLine>();
  const byDiscountCode = new Map<string, DiscountLine>();
  const paidByMeans = emptyMeans();
  let reservedPlaces = 0;
  let pendingPlaces = 0;
  let offeredPlaces = 0;
  let dueCents = 0;
  let expectedCents = 0;
  let checkedIn = 0;

  for (const reservation of input.reservations) {
    const seats =
      reservation.partySize *
      (reservation.rateId === null ? 1 : (seatsByRate.get(reservation.rateId) ?? 1));
    const amount = reservation.unitPriceCents * reservation.partySize;
    const label = statusLabel(reservation, { eventOver: input.eventOver, checkinUsed });
    const status = byStatus.get(label) ?? { reservations: 0, places: 0 };
    status.reservations += 1;
    status.places += seats;
    byStatus.set(label, status);
    checkedIn += Math.max(0, reservation.checkedIn);

    const held = reservation.status !== "cancelled";
    const paid = reservation.paymentStatus === "paid";
    const means = reservation.paymentMeans;
    if (paid && means) paidByMeans[means] += amount;

    const requesterName = reservation.requesterName?.trim() || personName(reservation);
    const requester = byRequester.get(requesterName) ?? {
      name: requesterName,
      places: 0,
      paidCents: 0,
      dueCents: 0,
      byMeans: emptyMeans(),
    };
    if (paid) {
      requester.paidCents += amount;
      if (means) requester.byMeans[means] += amount;
    }

    if (held) {
      reservedPlaces += seats;
      if (reservation.status === "pending") pendingPlaces += seats;
      if (reservation.paymentStatus === "offered") offeredPlaces += seats;
      const rateLabel = reservation.rateLabel ?? "Sans tarif";
      const line = byRate.get(rateLabel) ?? {
        label: rateLabel,
        places: 0,
        amountCents: 0,
        discountedPlaces: 0,
        discountCents: 0,
      };
      line.places += seats;
      const unitDiscount = unitDiscountCents(reservation);
      // Seule une réduction réelle compte : un code sans effet sur le prix n'est pas un prix réduit.
      if (unitDiscount > 0) {
        const discount = unitDiscount * reservation.partySize;
        line.discountedPlaces += seats;
        line.discountCents += discount;
        const code = reservation.discountCode?.trim() || null;
        const key = code?.toLowerCase() ?? "";
        const codeLine = byDiscountCode.get(key) ?? { code, places: 0, discountCents: 0 };
        // Même code saisi avec des casses différentes : libellé stable, en majuscules.
        if (code !== null && codeLine.code !== null && codeLine.code !== code) {
          codeLine.code = code.toUpperCase();
        }
        codeLine.places += seats;
        codeLine.discountCents += discount;
        byDiscountCode.set(key, codeLine);
      }
      requester.places += seats;
      if (reservation.paymentStatus === "paid" || reservation.paymentStatus === "unpaid") {
        line.amountCents += amount;
        expectedCents += amount;
      }
      if (reservation.paymentStatus === "unpaid") {
        dueCents += amount;
        requester.dueCents += amount;
      }
      byRate.set(rateLabel, line);
      const groupLabel = reservation.groupLabel?.trim();
      if (groupLabel) {
        const group = byGroup.get(groupLabel) ?? { label: groupLabel, places: 0, people: [] };
        group.places += seats;
        group.people.push(
          reservation.partySize > 1
            ? `${personName(reservation)} (${reservation.partySize})`
            : personName(reservation)
        );
        byGroup.set(groupLabel, group);
      }
    }
    if (requester.places > 0 || requester.paidCents > 0) byRequester.set(requesterName, requester);
  }

  let otherIncomeCents = 0;
  let expenseCents = 0;
  for (const entry of input.ledger) {
    if (entry.kind === "income") otherIncomeCents += entry.amountCents;
    else expenseCents += entry.amountCents;
  }
  const paidCents = paidByMeans.helloasso + paidByMeans.card + paidByMeans.cash + paidByMeans.check;
  const averagePriceCents = reservedPlaces > 0 ? Math.round(expectedCents / reservedPlaces) : 0;
  const toCover = Math.max(0, expenseCents - otherIncomeCents);
  const collator = new Intl.Collator("fr", { numeric: true, sensitivity: "base" });

  return {
    capacity: input.capacity,
    reservedPlaces,
    pendingPlaces,
    remainingPlaces: input.capacity === null ? null : input.capacity - reservedPlaces,
    fillRate:
      input.capacity && input.capacity > 0
        ? Math.round((reservedPlaces / input.capacity) * 1000) / 10
        : null,
    byRate: [...byRate.values()].sort(
      (a, b) =>
        (rateOrder.get(a.label) ?? 999) - (rateOrder.get(b.label) ?? 999) ||
        collator.compare(a.label, b.label)
    ),
    byStatus: STATUS_LABELS.filter((label) => byStatus.has(label)).map((label) => ({
      label,
      ...(byStatus.get(label) ?? { reservations: 0, places: 0 }),
    })),
    byDiscountCode: [...byDiscountCode.values()].sort(
      (a, b) =>
        Number(a.code === null) - Number(b.code === null) ||
        collator.compare(a.code ?? "", b.code ?? "")
    ),
    discountedPlaces: [...byDiscountCode.values()].reduce((sum, line) => sum + line.places, 0),
    discountCents: [...byDiscountCode.values()].reduce((sum, line) => sum + line.discountCents, 0),
    paidByMeans,
    paidCents,
    onlineCents: paidByMeans.helloasso,
    onSiteCents: paidCents - paidByMeans.helloasso,
    dueCents,
    offeredPlaces,
    averagePriceCents,
    otherIncomeCents,
    expenseCents,
    resultCents: paidCents + otherIncomeCents - expenseCents,
    breakEvenPlaces:
      expenseCents === 0
        ? 0
        : averagePriceCents > 0
          ? Math.ceil(toCover / averagePriceCents)
          : null,
    checkedIn,
    byRequester: [...byRequester.values()].sort((a, b) => collator.compare(a.name, b.name)),
    byGroup: [...byGroup.values()].sort((a, b) => collator.compare(a.label, b.label)),
  };
}
