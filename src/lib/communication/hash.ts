const encoder = new globalThis.TextEncoder();
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export async function hashJson(value: readonly unknown[]): Promise<string> {
  const bytes = new Uint8Array(
    await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify(value)))
  );
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

type LinkHashInput = readonly [linkKey: string, token: string, destinationUrl: string];
export type RecipientHashInput = readonly [email: string, contentHash: string, pixel: 0 | 1];

export function contentHash(input: {
  templateKey: string;
  subject: string;
  preheader: string;
  senderName: string;
  senderEmail: string;
  replyTo: string;
  html: string;
  text: string;
  openPixel: 0 | 1;
  links: readonly LinkHashInput[];
}): Promise<string> {
  return hashJson([
    input.templateKey,
    input.subject,
    input.preheader,
    input.senderName,
    input.senderEmail,
    input.replyTo,
    input.html,
    input.text,
    input.openPixel,
    [...input.links].sort((a, b) => compare(a[0], b[0])),
  ]);
}

export function frozenHash(input: {
  waveId: number;
  kind: string;
  parentWaveId: number | null;
  scheduledAt: string;
  deadlineAt: string;
  contentHashes: readonly string[];
  recipients: readonly RecipientHashInput[];
}): Promise<string> {
  return hashJson([
    "v1",
    input.waveId,
    input.kind,
    input.parentWaveId,
    input.scheduledAt,
    input.deadlineAt,
    [...input.contentHashes].sort(compare),
    [...input.recipients].sort((a, b) => compare(a[0], b[0])),
  ]);
}
