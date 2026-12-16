import { INVITATION_VALIDITY_DAYS } from "./constants";
import { INVITATION_HTML } from "./emails/invitation-html";
import type { SendEmailInput } from "@/lib/email";

export interface InvitationEmailInput {
  to: string;
  firstName: string | null;
  /** Responsable légal qui ne joue pas : l'e-mail parle de ses enfants. */
  isGuardian: boolean;
  /** « Léa Dupont, Tom Petit » pour un responsable relié, sinon null. */
  childrenNames: string | null;
  /** Lien de connexion à usage unique. */
  loginUrl: string;
  /** Page où l'on redemande un lien de connexion. */
  loginPageUrl: string;
}

const INK = "#1b2340";
const ACCENT = "#40518d";
const FONT = "'Plus Jakarta Sans', 'Segoe UI', Helvetica, Arial, sans-serif";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Une seule ligne, sans caractère de contrôle. */
function singleLine(value: string | null): string {
  return (value ?? "")
    .replace(/\p{Cc}+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
}

/** Une valeur injectée n'est jamais relue : un prénom contenant « {{x}} » reste du texte. */
function fillTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => values[key] ?? match);
}

/** « Léa », « Léa et Tom », « Léa, Tom et Zoé » (prénoms seulement). */
export function formatChildrenFirstNames(childrenNames: string | null): string {
  const firstNames = singleLine(childrenNames)
    .split(",")
    .map((name) => name.trim().split(" ")[0] ?? "")
    .filter(Boolean);
  if (firstNames.length <= 1) return firstNames[0] ?? "";
  return `${firstNames.slice(0, -1).join(", ")} et ${firstNames[firstNames.length - 1]}`;
}

function benefitsFor(isGuardian: boolean, children: string): string[] {
  if (isGuardian) {
    const whose = children ? `la fiche de ${children}` : "la fiche de votre enfant";
    return [
      `Compléter ${whose} : coordonnées, instruments, contact d'urgence`,
      "Donner votre accord pour le droit à l'image",
      "Consulter les prochaines prestations de l'Harmonie",
    ];
  }
  return [
    "Compléter votre profil : coordonnées, instruments, contact d'urgence",
    "Consulter les prochaines prestations de l'Harmonie",
    "Retrouver le trombinoscope et la boîte à idées",
  ];
}

function benefitsHtml(items: string[]): string {
  const rows = items
    .map(
      (item) =>
        `<tr><td valign="top" style="width:24px;padding:0 0 8px;font-family:${FONT};font-size:15px;line-height:22px;font-weight:800;color:${ACCENT};">✓</td><td style="padding:0 0 8px;font-family:${FONT};font-size:15px;line-height:22px;color:${INK};">${escapeHtml(item)}</td></tr>`
    )
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table>`;
}

/** Invitation à se connecter à l'espace musicien, envoyée depuis l'admin « Utilisateurs ». */
export function buildInvitationEmail(input: InvitationEmailInput): SendEmailInput {
  const firstName = singleLine(input.firstName);
  const children = formatChildrenFirstNames(input.childrenNames);
  const greeting = firstName ? `Bonjour ${firstName},` : "Bonjour,";
  const validity = `${INVITATION_VALIDITY_DAYS} jours`;

  const intro = input.isGuardian
    ? `Les Amis de l'Harmonie vous ont ouvert un accès à l'espace musicien du site, pour suivre ${children || "votre enfant"} à l'Harmonie.`
    : "Les Amis de l'Harmonie vous ont ouvert votre espace musicien sur le site de l'association. Il ne vous reste qu'à vous connecter.";

  const subject = truncate(
    input.isGuardian && children
      ? `Votre accès à l'espace musicien de ${children}`
      : input.isGuardian
        ? "Votre accès à l'espace musicien"
        : "Votre espace musicien vous attend",
    120
  );
  const preheader = "Un clic suffit pour vous connecter, sans mot de passe.";
  const benefits = benefitsFor(input.isGuardian, children);

  const text = `${greeting}

${intro}

Dans votre espace, vous pourrez :
${benefits.map((item) => `- ${item}`).join("\n")}

Accéder à mon espace :
${input.loginUrl}

Pas de mot de passe à retenir : ce lien vous connecte directement. Il est valable ${validity} et ne sert qu'une seule fois.

Pour revenir plus tard, rendez-vous sur ${input.loginPageUrl} et saisissez votre adresse ${input.to} : vous recevrez aussitôt un nouveau lien de connexion.

Vous recevez cet e-mail parce que l'association vous a ouvert un compte sur son site. Une question ? Répondez simplement à ce message.

Les Amis de l'Harmonie de Sucy-en-Brie
https://amis-harmonie-sucy.fr`;

  const html = fillTemplate(INVITATION_HTML, {
    preheader: escapeHtml(preheader),
    greeting: escapeHtml(greeting),
    intro: escapeHtml(intro),
    benefits: benefitsHtml(benefits),
    ctaUrl: escapeHtml(input.loginUrl),
    validity: escapeHtml(validity),
    loginPageUrl: escapeHtml(input.loginPageUrl),
    email: escapeHtml(input.to),
  });

  return { to: input.to, subject, html, text };
}
