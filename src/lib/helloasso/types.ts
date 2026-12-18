/**
 * Formes de l'API HelloAsso v5 réellement lues par le site (docs/reservations-helloasso.md §1).
 * Tout est facultatif : on ne fait confiance à aucun champ sans le vérifier.
 */

export interface HaMeta {
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface HaCustomField {
  name?: string | null;
  answer?: string | null;
}

export interface HaRefundOperation {
  id?: number;
  amount?: number | null;
  amountTip?: number | null;
  status?: string | null;
  meta?: HaMeta | null;
}

export interface HaOrderItem {
  id?: number;
  name?: string | null;
  tierId?: number | null;
  type?: string | null;
  state?: string | null;
  amount?: number | null;
  initialAmount?: number | null;
  priceCategory?: string | null;
  user?: { firstName?: string | null; lastName?: string | null } | null;
  customFields?: HaCustomField[] | null;
  qrCode?: string | null;
  tierDescription?: string | null;
  /** Code promo appliqué à l'article et montant de la réduction, en centimes. */
  discount?: { code?: string | null; amount?: number | null } | null;
}

export interface HaPaymentCore {
  id?: number;
  amount?: number | null;
  amountTip?: number | null;
  date?: string | null;
  state?: string | null;
  paymentMeans?: string | null;
  installmentNumber?: number | null;
  cashOutState?: string | null;
  idCashOut?: number | null;
  cashOutDate?: string | null;
  paymentReceiptUrl?: string | null;
  meta?: HaMeta | null;
  refundOperations?: HaRefundOperation[] | null;
}

export interface HaOrder {
  id?: number;
  date?: string | null;
  formSlug?: string | null;
  formType?: string | null;
  amount?: { total?: number | null; discount?: number | null } | null;
  payer?: { firstName?: string | null; lastName?: string | null; email?: string | null } | null;
  items?: HaOrderItem[] | null;
  payments?: HaPaymentCore[] | null;
  meta?: HaMeta | null;
}

/** Paiement de la liste `/payments` : porte sa commande allégée. */
export interface HaPayment extends HaPaymentCore {
  order?: { id?: number; formSlug?: string | null; formType?: string | null } | null;
}

export interface HaTier {
  id?: number;
  label?: string | null;
  price?: number | null;
  tierType?: string | null;
}

export interface HaForm {
  formSlug?: string | null;
  formType?: string | null;
  title?: string | null;
  state?: string | null;
  url?: string | null;
  tiers?: HaTier[] | null;
}

export interface HaPage<T> {
  data?: T[] | null;
  pagination?: { continuationToken?: string | null } | null;
}

export type HelloAssoSyncMode = "off" | "on";

export function toHelloAssoSyncMode(value: unknown): HelloAssoSyncMode {
  return value === "on" ? "on" : "off";
}

/** Types de formulaires acceptés dans une URL d'API (jamais une valeur libre). */
export const HELLOASSO_FORM_TYPES = [
  "CrowdFunding",
  "Membership",
  "Event",
  "Donation",
  "PaymentForm",
  "Checkout",
  "Shop",
] as const;

export function isHelloAssoFormType(
  value: unknown
): value is (typeof HELLOASSO_FORM_TYPES)[number] {
  return typeof value === "string" && (HELLOASSO_FORM_TYPES as readonly string[]).includes(value);
}

export function isHelloAssoSlug(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,199}$/.test(value);
}
