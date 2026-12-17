import type { D1Database } from "@cloudflare/workers-types";
import { CommUserError } from "./errors";
import { validHeader } from "./settings";
import { newToken } from "./tokens";
import { parisTime } from "./time";
import {
  linkMarker,
  MARKER_OPEN_PIXEL,
  MARKER_PREFERENCES,
  MARKER_UNSUBSCRIBE,
} from "./templates/types";
import type { RenderOutput } from "./templates/types";
import type { TemplateInfo, TemplatePreview } from "./api-types";

export const COMM_ORIGIN = "https://amis-harmonie-sucy.fr";
/** Plafond des compteurs publics : un appel anonyme ne peut pas les gonfler indéfiniment. */
export const MAX_DAILY_COUNT = 5000;
/** Seules destinations autorisées pour un relais : le site et la billetterie. */
const RELAY_HOSTS = new Set(["amis-harmonie-sucy.fr", "www.helloasso.com"]);

export function relayDestination(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (value.startsWith("/") && !value.startsWith("//") && !value.includes("\\"))
    return httpsDestination(`${COMM_ORIGIN}${value}`);
  const href = httpsDestination(value);
  return href && RELAY_HOSTS.has(new URL(href).hostname) ? href : null;
}
export const CLICKABLE_WAVES_SQL = "('running','paused','blocked','done','expired')";

export function httpsDestination(value: unknown): string | null {
  if (typeof value !== "string" || !/^https:\/\//i.test(value) || /[\s\\]/u.test(value))
    return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function templateDestination(value: string): string | null {
  if (validHeader(value) && /^(?:mailto:|tel:)[^\s<>"`]+$/i.test(value)) return value;
  return httpsDestination(value);
}

export function escapeAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export interface FrozenLink {
  key: string;
  token: string;
  destination: string;
  label: string;
}

export function rewriteLinks(
  rendered: RenderOutput,
  model: TemplateInfo,
  values: Record<string, string>,
  tracked = true
): TemplatePreview & { links: FrozenLink[] } {
  let { html, text } = rendered;
  const links: FrozenLink[] = [];
  const declarations = new Map(model.links.map((link) => [link.key, link]));
  for (const [key, value] of Object.entries(values)) {
    if (!declarations.has(key) || !templateDestination(value))
      throw new CommUserError(409, "Une destination de lien est invalide.");
  }
  const keys = new Set([
    ...rendered.linkKeys,
    ...Array.from(text.matchAll(/\{\{link:([a-z0-9_]+)\}\}/g), (match) => match[1]),
  ]);
  for (const key of keys) {
    const spec = declarations.get(key);
    const destination =
      spec && templateDestination(Object.hasOwn(values, key) ? values[key] : spec.defaultUrl);
    if (!destination)
      throw new CommUserError(409, "Une destination de lien est invalide ou manquante.");
    const https = httpsDestination(destination);
    const token = tracked && https ? newToken() : null;
    const url = token ? `${COMM_ORIGIN}/m/c/${token}` : destination;
    if (token && https) links.push({ key, token, destination: https, label: spec.label });
    html = html.replaceAll(linkMarker(key), () => escapeAttribute(url));
    text = text.replaceAll(linkMarker(key), () => url);
  }
  if (html.includes("{{link:") || text.includes("{{link:"))
    throw new CommUserError(409, "Le message contient un marqueur de lien non résolu.");
  return { html, text, links };
}

export function personalize(
  content: TemplatePreview,
  unsubscribeToken: string,
  preferencesToken: string,
  openToken: string | null
): TemplatePreview & { unsubscribeUrl: string } {
  const unsubscribeUrl = `${COMM_ORIGIN}/m/u/${unsubscribeToken}`;
  const preferencesUrl = `${COMM_ORIGIN}/preferences/${preferencesToken}`;
  const pixel = openToken
    ? `<img src="${COMM_ORIGIN}/m/o/${openToken}.gif" width="1" height="1" alt="">`
    : "";
  const replace = (body: string, tracking: string) =>
    body
      .replaceAll(MARKER_UNSUBSCRIBE, unsubscribeUrl)
      .replaceAll(MARKER_PREFERENCES, preferencesUrl)
      .replaceAll(MARKER_OPEN_PIXEL, tracking);
  return { html: replace(content.html, pixel), text: replace(content.text, ""), unsubscribeUrl };
}

export function isFilteredClick(request: Request): boolean {
  const agent = request.headers.get("user-agent") ?? "";
  return (
    request.method === "GET" &&
    !/bot\b|crawler|spider|scanner|barracuda|proofpoint|mimecast|safelinks|urlscan|curl\/|wget\//i.test(
      agent
    )
  );
}

export function restoreDestinations(
  content: TemplatePreview,
  links: { token: string; destination_url: string }[]
): TemplatePreview {
  let { html, text } = content;
  for (const link of links) {
    const trackingUrl = `${COMM_ORIGIN}/m/c/${link.token}`;
    const destination = httpsDestination(link.destination_url) ?? COMM_ORIGIN;
    html = html.replaceAll(trackingUrl, () => escapeAttribute(destination));
    text = text.replaceAll(trackingUrl, () => destination);
  }
  return { html, text };
}

export function recordClick(db: D1Database, linkId: number, request: Request, now: Date) {
  const filtered = Number(isFilteredClick(request));
  return db
    .prepare(
      `INSERT INTO comm_link_clicks_daily (link_id, day, raw_count, filtered_count)
    SELECT l.id, ?, 1, ? FROM comm_links l JOIN comm_wave_versions v ON v.id = l.wave_version_id
      JOIN comm_waves w ON w.id = v.wave_id WHERE l.id = ? AND w.status IN ${CLICKABLE_WAVES_SQL}
    ON CONFLICT(link_id, day) DO UPDATE SET raw_count = raw_count + 1,
      filtered_count = filtered_count + excluded.filtered_count
      WHERE raw_count < ${MAX_DAILY_COUNT}`
    )
    .bind(parisTime(now).day, filtered, linkId)
    .run();
}
