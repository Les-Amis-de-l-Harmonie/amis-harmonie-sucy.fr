import type { TemplateInfo } from "../api-types";
import { FOOTER_TEXT } from "./footer";
import { ANNONCE_HTML } from "./mjml/annonce-html";
import { checkMarkers, escapeHtml } from "./render-values";
import { linkMarker } from "./types";

export const annonceInfo: TemplateInfo = {
  key: "annonce",
  name: "Annonce des Amis de l’Harmonie",
  description: "Une annonce à personnaliser, avec une illustration et un bouton facultatifs.",
  defaultSubject: "Une annonce des Amis de l’Harmonie",
  defaultPreheader: "Les dernières nouvelles des Amis de l’Harmonie de Sucy-en-Brie.",
  fields: [
    { key: "surtitre", label: "Surtitre", kind: "text", maxLength: 80, defaultValue: "Actualités" },
    { key: "titre", label: "Titre", kind: "text", maxLength: 120, defaultValue: "Notre actualité" },
    { key: "accroche", label: "Accroche", kind: "text", maxLength: 240, defaultValue: "" },
    {
      key: "corps",
      label: "Corps du message",
      kind: "multiline",
      maxLength: 4000,
      defaultValue: "Bonjour,\n\nRetrouvez les prochaines dates et les nouvelles de l’association.",
    },
    { key: "image_url", label: "URL de l’image (HTTPS)", kind: "text", maxLength: 2048, defaultValue: "" },
    { key: "image_alt", label: "Description de l’image", kind: "text", maxLength: 240, defaultValue: "" },
    {
      key: "bouton_libelle",
      label: "Libellé du bouton",
      kind: "text",
      maxLength: 80,
      defaultValue: "En savoir plus",
    },
    { key: "conclusion", label: "Conclusion", kind: "text", maxLength: 240, defaultValue: "À bientôt !" },
    {
      key: "signature",
      label: "Signature",
      kind: "text",
      maxLength: 160,
      defaultValue: "L’équipe des Amis de l’Harmonie",
    },
  ],
  links: [{ key: "bouton", label: "Destination du bouton", defaultUrl: "https://amis-harmonie-sucy.fr" }],
};

function validateImageUrl(value: string): void {
  if (!value) return;
  const error = new Error("L’URL de l’image doit être une adresse HTTPS valide.");
  if (!/^https:\/\//i.test(value) || /\s/u.test(value)) throw error;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw error;
  }
  if (url.protocol !== "https:" || url.username || url.password) throw error;
}

export function prepareAnnonce(inputFields: Record<string, string>) {
  const fields = Object.fromEntries(
    annonceInfo.fields.map(({ key, label, maxLength, defaultValue }) => {
      const raw = Object.hasOwn(inputFields, key) ? inputFields[key] : defaultValue;
      if (typeof raw !== "string") throw new Error(`« ${label} » doit être du texte.`);
      if (raw.length > maxLength) {
        throw new Error(`« ${label} » ne doit pas dépasser ${maxLength} caractères.`);
      }
      checkMarkers(raw, label);
      const value = raw.trim();
      if (!value && (key === "titre" || key === "corps")) {
        throw new Error(`« ${label} » est obligatoire.`);
      }
      return [key, value];
    })
  );
  validateImageUrl(fields.image_url);

  const paragraphs = fields.corps.replace(/\r\n?/g, "\n").split(/\n[^\S\n]*\n(?:[^\S\n]*\n)*/);
  const htmlFields = Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [key, escapeHtml(value)])
  );
  htmlFields.corps = paragraphs
    .map((p) => `<p style="margin:0 0 16px">${escapeHtml(p).replaceAll("\n", "<br />")}</p>`)
    .join("");

  const html = ANNONCE_HTML.replace(
    /<!--\{\{if:([a-z_]+)\}\}-->([\s\S]*?)<!--\{\{end:\1\}\}-->/g,
    (_match, key: string, block: string) => (fields[key] ? block : "")
  );
  const text = [
    "Les Amis de l’Harmonie de Sucy-en-Brie",
    [fields.surtitre, fields.titre, fields.accroche].filter(Boolean).join("\n"),
    fields.image_url && fields.image_alt && `Illustration : ${fields.image_alt}`,
    ...paragraphs,
    fields.bouton_libelle && `${fields.bouton_libelle} : ${linkMarker("bouton")}`,
    fields.conclusion,
    fields.signature,
    FOOTER_TEXT,
  ]
    .filter(Boolean)
    .join("\n\n");
  return { html, text, htmlFields };
}
