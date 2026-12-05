import { z } from "zod";
import { CONTACT_NOTIFICATION_HTML } from "./emails/contact-notification-html";
import type { SendEmailInput } from "@/lib/email";

/** Adresse qui reçoit la copie de chaque message (décision du 05/12/2026 : toujours active). */
export const CONTACT_NOTIFICATION_RECIPIENT = "contact@amis-harmonie-sucy.fr";

const ADMIN_CONTACT_URL = "https://amis-harmonie-sucy.fr/admin/contact";

export interface ContactMessage {
  nom: string;
  prenom: string;
  email: string;
  message: string;
  receivedAt: Date;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Une seule ligne, sans caractère de contrôle : pour l'objet et les champs courts. */
function singleLine(value: string): string {
  return value
    .replace(/\p{Cc}+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
}

/** Une valeur injectée n'est jamais relue : un message contenant « {{message}} » reste du texte. */
function fillTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => values[key] ?? match);
}

/** « samedi 5 décembre 2026 à 14h32 », heure de Paris. */
export function formatReceivedAt(date: Date): string {
  const parts = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";
  return `${part("weekday")} ${part("day")} ${part("month")} ${part("year")} à ${part("hour")}h${part("minute")}`;
}

export function isValidReplyAddress(email: string): boolean {
  return z.string().email().safeParse(email).success;
}

/**
 * Copie d'un message du formulaire de contact pour l'association. « Répondre » écrit
 * directement à l'expéditeur quand son adresse est valide.
 */
export function buildContactNotificationEmail(contact: ContactMessage): SendEmailInput {
  const senderName = singleLine(`${contact.prenom} ${contact.nom}`) || "Expéditeur inconnu";
  const senderEmail = singleLine(contact.email);
  const message = contact.message.replace(/\r\n?/g, "\n").trim();
  const receivedAt = formatReceivedAt(contact.receivedAt);
  const replyTo = isValidReplyAddress(senderEmail) ? senderEmail : undefined;
  const replyHint = replyTo
    ? `Pour répondre, utilisez simplement « Répondre » : la réponse partira directement à ${replyTo}.`
    : "L'adresse indiquée ne semble pas valide : « Répondre » ne joindra pas cette personne.";

  const subject = truncate(`Formulaire de contact : ${senderName}`, 120);
  const preheader = truncate(singleLine(message), 120);

  const text = `Nouveau message reçu par le formulaire de contact le ${receivedAt}.

De : ${senderName}
E-mail : ${senderEmail}

Message :
${message}

${replyHint}

Tous les messages : ${ADMIN_CONTACT_URL}`;

  const html = fillTemplate(CONTACT_NOTIFICATION_HTML, {
    preheader: escapeHtml(preheader),
    receivedAt: escapeHtml(receivedAt),
    senderName: escapeHtml(senderName),
    senderEmail: escapeHtml(senderEmail),
    message: escapeHtml(message).replaceAll("\n", "<br />"),
    replyHint: escapeHtml(replyHint),
  });

  return { to: CONTACT_NOTIFICATION_RECIPIENT, subject, html, text, replyTo };
}
