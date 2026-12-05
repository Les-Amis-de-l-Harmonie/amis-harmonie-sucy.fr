/**
 * Règles du formulaire de contact partagées par la page (navigateur) et l'API :
 * au moins un e-mail ou un téléphone, et un téléphone plausible s'il est donné.
 */

export const CONTACT_MESSAGES = {
  missingMeans:
    "Indiquez au moins un e-mail ou un numéro de téléphone pour que nous puissions vous répondre.",
  invalidPhone: "Le numéro de téléphone ne semble pas valide.",
  invalidEmail: "L'adresse e-mail ne semble pas valide.",
} as const;

/** 06 12 34 56 78, +33 6 12 34 56 78, 01.45.90.00.00… : de 8 à 15 chiffres. */
export function isValidPhone(value: string): boolean {
  const phone = value.trim();
  if (!/^\+?[\d\s().-]+$/.test(phone)) return false;
  const digits = phone.replace(/\D/g, "").length;
  return digits >= 8 && digits <= 15;
}

/** Cible d'un lien tel: : seulement les chiffres et le + initial. */
export function phoneHref(value: string): string {
  const phone = value.trim();
  return `tel:${phone.startsWith("+") ? "+" : ""}${phone.replace(/\D/g, "")}`;
}
