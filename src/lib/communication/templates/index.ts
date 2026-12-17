import type { TemplateInfo } from "../api-types";
import { annonceInfo, prepareAnnonce } from "./annonce";
import { checkMarkers, escapeHtml } from "./render-values";
import { sucyDansant2027 } from "./sucy-dansant-2027";
import { MARKER_OPEN_PIXEL } from "./types";
import type { RenderInput, RenderOutput, TemplateRegistry } from "./types";

const fixedTemplates = new Map(sucyDansant2027.map((template) => [template.info.key, template]));

function copyInfo(info: TemplateInfo): TemplateInfo {
  return {
    ...info,
    fields: info.fields.map((field) => ({ ...field })),
    links: info.links.map((link) => ({ ...link })),
  };
}

export function listTemplates(): TemplateInfo[] {
  return [...sucyDansant2027.map(({ info }) => info), annonceInfo].map(copyInfo);
}

export function getTemplate(key: string): TemplateInfo | null {
  const info = key === annonceInfo.key ? annonceInfo : fixedTemplates.get(key)?.info;
  return info ? copyInfo(info) : null;
}

export function renderTemplate(key: string, input: RenderInput): RenderOutput {
  const template =
    key === annonceInfo.key
      ? prepareAnnonce(input.fields)
      : fixedTemplates.get(key);
  if (!template) throw new Error("Modèle d’e-mail inconnu.");

  checkMarkers(input.preheader, "Pré-en-tête");
  const htmlFields: Record<string, string> = {
    ...("htmlFields" in template ? template.htmlFields : {}),
    preheader: escapeHtml(input.preheader),
  };
  const html = template.html
    // MJML insère le marqueur dans le conteneur ; le pixel doit être le dernier élément du corps.
    .replace(MARKER_OPEN_PIXEL, "")
    .replace("</body>", `${MARKER_OPEN_PIXEL}</body>`)
    .replace(/\{\{field:([a-z_]+)\}\}/g, (_match, field: string) => htmlFields[field] ?? "");
  const linkKeys = [...new Set(Array.from(html.matchAll(/\{\{link:([a-z0-9_]+)\}\}/g), ([, link]) => link))];
  return { html, text: template.text, linkKeys };
}

export const templateRegistry: TemplateRegistry = { listTemplates, getTemplate, renderTemplate };
export default templateRegistry;
