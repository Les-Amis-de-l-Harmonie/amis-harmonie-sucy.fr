/**
 * Contrat entre le registre des modèles (`./index.ts`) et le moteur de campagnes.
 * Référence : docs/communication.md §7.
 */
import type { TemplateInfo } from "../api-types";

export interface RenderInput {
  preheader: string;
  /** Valeurs saisies dans l'admin, en texte brut : le registre les échappe. */
  fields: Record<string, string>;
}

/**
 * Résultat d'un rendu. Le HTML et le texte contiennent encore les marqueurs
 * `{{link:clé}}`, `{{unsubscribe_url}}`, `{{preferences_url}}` et `{{open_pixel}}` :
 * le moteur les remplace (au gel pour les liens, à l'envoi pour les jetons).
 */
export interface RenderOutput {
  html: string;
  text: string;
  /** Clés de liens réellement présentes dans le rendu. */
  linkKeys: string[];
}

export interface TemplateRegistry {
  listTemplates(): TemplateInfo[];
  getTemplate(key: string): TemplateInfo | null;
  /** Lève une `Error` (message en français) si le modèle ou un champ obligatoire manque. */
  renderTemplate(key: string, input: RenderInput): RenderOutput;
}

export const MARKER_UNSUBSCRIBE = "{{unsubscribe_url}}";
export const MARKER_PREFERENCES = "{{preferences_url}}";
export const MARKER_OPEN_PIXEL = "{{open_pixel}}";
export const linkMarker = (key: string): string => `{{link:${key}}}`;
