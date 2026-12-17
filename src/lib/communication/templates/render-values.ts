export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Le moteur remplace aussi les jetons dans la version texte, où l’échappement HTML ne suffit pas. */
export function checkMarkers(value: string, label: string): void {
  if (/\{\{(?:link:[^{}]*|unsubscribe_url|preferences_url|open_pixel)\}\}/.test(value)) {
    throw new Error(`« ${label} » contient un marqueur réservé aux modèles d’e-mail.`);
  }
}
