import { httpsDestination } from "./links";
import { normalizeEmail, validHeader } from "./settings";
import { base64, base64url, newToken } from "./tokens";

const encoder = new globalThis.TextEncoder();

/** Mots encodés RFC 2047 : découpe entre caractères, jamais au milieu d'un octet UTF-8. */
function encodedWords(value: string): string {
  if (!validHeader(value) || !value.trim()) throw new Error("En-tête d’e-mail invalide.");
  const words: string[] = [];
  let chunk = "";
  for (const character of value) {
    if (encoder.encode(chunk + character).length > 42) {
      words.push(`=?UTF-8?B?${base64(encoder.encode(chunk))}?=`);
      chunk = "";
    }
    chunk += character;
  }
  if (chunk) words.push(`=?UTF-8?B?${base64(encoder.encode(chunk))}?=`);
  return words.join("\r\n ");
}

function bodyBase64(body: string): string {
  return (
    base64(encoder.encode(body.replace(/\r\n|\n|\r/g, "\r\n")))
      .match(/.{1,76}/g)
      ?.join("\r\n") ?? ""
  );
}

export interface MimeInput {
  senderName: string;
  senderEmail: string;
  recipient: string;
  replyTo: string;
  subject: string;
  unsubscribeUrl: string;
  html: string;
  text: string;
}

export function buildMime(input: MimeInput): string {
  const from = normalizeEmail(input.senderEmail);
  const to = normalizeEmail(input.recipient);
  const replyTo = normalizeEmail(input.replyTo);
  const unsubscribeUrl = httpsDestination(input.unsubscribeUrl);
  if (!from || !to || !replyTo || !unsubscribeUrl || !validHeader(input.unsubscribeUrl)) {
    throw new Error("Adresse d’e-mail ou de désinscription invalide.");
  }
  const boundary = `comm_${newToken()}`;
  const part = (type: string, content: string) => [
    `--${boundary}`,
    `Content-Type: text/${type}; charset=UTF-8`,
    "Content-Transfer-Encoding: base64",
    "",
    bodyBase64(content),
  ];
  return [
    `From: ${encodedWords(input.senderName)}\r\n <${from}>`,
    `To: <${to}>`,
    `Reply-To: <${replyTo}>`,
    `Subject: ${encodedWords(input.subject)}`,
    `List-Unsubscribe: <${unsubscribeUrl}>`,
    "List-Unsubscribe-Post: List-Unsubscribe=One-Click",
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    ...part("plain", input.text),
    ...part("html", input.html),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

export function buildRawMime(input: MimeInput): string {
  return base64url(encoder.encode(buildMime(input)));
}
