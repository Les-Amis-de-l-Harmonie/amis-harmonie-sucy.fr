/**
 * Les réponses de présence en ligne ont été en bêta du 21/11 au 16/12/2026 : seuls les
 * testeurs ci-dessous pouvaient répondre sur le site, les autres étaient renvoyés vers le
 * fichier des présences. Depuis le 16/12/2026 (décision de Maxime), tout le monde répond
 * dans l'espace musicien et le fichier ne sert plus.
 *
 * Remettre PRESENCE_BETA_ENABLED à true réactiverait la restriction (serveur et espace musicien).
 */
export const PRESENCE_BETA_ENABLED = false;

/** Adresses de connexion (compte musicien) autorisées à répondre sur le site. */
export const PRESENCE_BETA_TESTERS: readonly string[] = ["leducmaxime@gmail.com"];

/** Fichier Google Sheets « Planning/Présence », où les musiciens répondent pour l'instant. */
export const PRESENCE_SHEET_URL =
  "https://docs.google.com/spreadsheets/d/17UAV3DKOReGBluVfPCSybkAj1OxObkC9fUiSsljZOac/edit#gid=1506151961";

/** Fonction pure permettant de vérifier la règle avec une configuration explicite. */
export function canAnswerPresenceOnlineWithConfig(
  actorEmail: string | null | undefined,
  enabled: boolean,
  testers: readonly string[]
): boolean {
  if (!enabled) return true;
  const email = (actorEmail ?? "").trim().toLowerCase();
  return testers.some((tester) => tester.trim().toLowerCase() === email);
}

/** Le compte connecté (l'acteur, pas l'enfant pour lequel il agit) peut-il répondre sur le site ? */
export function canAnswerPresenceOnline(actorEmail: string | null | undefined): boolean {
  return canAnswerPresenceOnlineWithConfig(
    actorEmail,
    PRESENCE_BETA_ENABLED,
    PRESENCE_BETA_TESTERS
  );
}
