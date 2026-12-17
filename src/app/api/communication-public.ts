import type { D1Database } from "@cloudflare/workers-types";
import { logger } from "@/lib/logger";
import {
  COMM_ORIGIN,
  httpsDestination,
  isFilteredClick,
  MAX_DAILY_COUNT,
  recordClick,
  relayDestination,
} from "@/lib/communication/links";
import { readPreferences, recordOpen, savePreferences } from "@/lib/communication/preferences";
import { parisTime } from "@/lib/communication/time";
import { isPublicToken } from "@/lib/communication/tokens";
import { unsubscribe } from "@/lib/communication/unsubscribe";

type Wait = Pick<ExecutionContext, "waitUntil">;
const home = `${COMM_ORIGIN}/`;
const gif = Uint8Array.from(
  globalThis.atob("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"),
  (c) => c.charCodeAt(0)
);

function headers(extra: Record<string, string> = {}): Headers {
  const result = new Headers(extra);
  result.set("Cache-Control", "no-store");
  result.set("X-Robots-Tag", "noindex, nofollow");
  result.set("Referrer-Policy", "no-referrer");
  result.set("X-Content-Type-Options", "nosniff");
  // Même valeur que setCommonHeaders (ces routes sont déclarées avant ce middleware).
  if (!import.meta.env.VITE_IS_DEV_SERVER)
    result.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
  result.set(
    "Content-Security-Policy",
    "default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
  );
  return result;
}

function page(request: Request, title: string, content: string, status = 200): Response {
  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} — Les Amis de l’Harmonie</title></head><body><main><h1>${title}</h1>${content}<p><a href="/">Accueil des Amis de l’Harmonie</a></p></main></body></html>`;
  return new Response(request.method === "HEAD" ? null : html, {
    status,
    headers: headers({ "Content-Type": "text/html; charset=utf-8" }),
  });
}

const neutral = (request: Request) =>
  page(
    request,
    "Désinscription",
    "<p>Si ce lien permettait encore une désinscription, elle a été prise en compte.</p>"
  );
const redirect = (location: string) =>
  new Response(null, { status: 302, headers: headers({ Location: location }) });

/**
 * Les pages publiques sont servies avec `Referrer-Policy: no-referrer` : le navigateur envoie alors
 * `Origin: null` sur leur propre formulaire. `Sec-Fetch-Site`, quand il est présent, fait foi.
 */
function isOwnForm(request: Request): boolean {
  const site = request.headers.get("Sec-Fetch-Site");
  if (site !== null) return site === "same-origin" || site === "none";
  const origin = request.headers.get("Origin");
  return origin === null || origin === "null" || origin === new URL(request.url).origin;
}

function background(cf: Wait, promise: Promise<unknown>, message: string): void {
  cf.waitUntil(
    promise.catch(() => {
      logger.error(message);
    })
  );
}

export async function handleCampaignClick(
  db: D1Database,
  request: Request,
  token: string,
  cf: Wait,
  now = new Date()
): Promise<Response> {
  try {
    if (!isPublicToken(token)) return redirect(home);
    const link = await db
      .prepare("SELECT id,destination_url FROM comm_links WHERE token=?")
      .bind(token)
      .first<{ id: number; destination_url: string }>();
    const destination = httpsDestination(link?.destination_url);
    if (!link || !destination) return redirect(home);
    background(
      cf,
      recordClick(db, link.id, request, now),
      "Impossible de compter un clic de campagne."
    );
    return redirect(destination);
  } catch {
    logger.error("Lecture d’un lien de campagne impossible.");
    return redirect(home);
  }
}

export function handleCampaignOpen(
  db: D1Database,
  request: Request,
  token: string,
  cf: Wait,
  now = new Date()
): Response {
  if (request.method === "GET" && token.endsWith(".gif")) {
    background(
      cf,
      recordOpen(db, token.slice(0, -4), now),
      "Impossible de compter une ouverture de campagne."
    );
  }
  return new Response(request.method === "HEAD" ? null : gif, {
    headers: headers({ "Content-Type": "image/gif" }),
  });
}

export async function handleCampaignUnsubscribe(
  db: D1Database,
  request: Request,
  token: string
): Promise<Response> {
  try {
    if (!isPublicToken(token)) return neutral(request);
    if (request.method === "POST") {
      await unsubscribe(db, token);
      return neutral(request);
    }
    const known = await db
      .prepare("SELECT id FROM comm_sends WHERE unsub_token=? AND email_normalized IS NOT NULL")
      .bind(token)
      .first();
    return known
      ? page(
          request,
          "Désinscription",
          '<p>Pour ne plus recevoir les lettres d’information des Amis de l’Harmonie, confirmez ci-dessous.</p><form method="post"><button type="submit">Me désinscrire</button></form>'
        )
      : neutral(request);
  } catch {
    logger.error("Désinscription de campagne impossible.");
    return page(
      request,
      "Désinscription indisponible",
      "<p>Veuillez réessayer dans quelques instants.</p>",
      503
    );
  }
}

function options(name: string, label: string, active: boolean, hint = ""): string {
  return `<fieldset><legend>${label}</legend>${hint && `<p>${hint}</p>`}<label><input type="radio" name="${name}" value="yes"${active ? " checked" : ""}> Oui</label> <label><input type="radio" name="${name}" value="no"${active ? "" : " checked"}> Non</label></fieldset>`;
}

export async function handleCampaignPreferences(
  db: D1Database,
  request: Request,
  token: string
): Promise<Response> {
  const title = "Préférences de communication";
  try {
    const choices = await readPreferences(db, token);
    if (!choices)
      return page(request, title, "<p>Ce lien ne permet plus de modifier vos préférences.</p>");
    if (request.method === "POST") {
      // Formulaire de la page elle-même : une origine étrangère est refusée, une absente tolérée.
      if (!isOwnForm(request))
        return page(request, title, "<p>Requête refusée : origine non autorisée.</p>", 403);
      const values = await request.formData().catch(() => null);
      const newsletter = values?.get("newsletter");
      const tracking = values?.get("tracking");
      if (
        (newsletter !== "yes" && newsletter !== "no") ||
        (tracking !== "yes" && tracking !== "no")
      ) {
        return page(
          request,
          title,
          "<p>Indiquez un choix pour chaque préférence, puis réessayez.</p>",
          400
        );
      }
      await savePreferences(db, token, {
        newsletter: newsletter === "yes",
        tracking: tracking === "yes",
      });
      return page(
        request,
        title,
        '<p>Vos préférences ont été enregistrées.</p><p><a href="">Revoir mes préférences</a></p>'
      );
    }
    return page(
      request,
      title,
      `<form method="post">${options("newsletter", "Recevoir la lettre d’information", choices.newsletter)}${options("tracking", "Mesurer l’ouverture de mes e-mails", choices.tracking, "Une image invisible nous indique si nos e-mails sont ouverts. Choisissez « Non » pour refuser cette mesure.")}<p><button type="submit">Enregistrer mes préférences</button></p></form>`
    );
  } catch {
    logger.error("Lecture ou enregistrement des préférences impossible.");
    return page(
      request,
      title,
      "<p>Le service est indisponible. Veuillez réessayer dans quelques instants.</p>",
      503
    );
  }
}

export async function handleCampaignRelay(
  db: D1Database,
  request: Request,
  slug: string,
  cf: Wait,
  now = new Date()
): Promise<Response> {
  try {
    if (!/^[a-z0-9][a-z0-9_-]{0,127}$/i.test(slug)) return redirect(home);
    const structure = await db
      .prepare("SELECT id,relay_target_url FROM comm_structures WHERE relay_slug=?")
      .bind(slug)
      .first<{ id: number; relay_target_url: string | null }>();
    if (!structure) return redirect(home);
    if (isFilteredClick(request))
      background(
        cf,
        db
          .prepare(
            `INSERT INTO comm_relay_visits_daily (structure_id,day,count)
      VALUES (?,?,1) ON CONFLICT(structure_id,day) DO UPDATE SET count=count+1
      WHERE count < ${MAX_DAILY_COUNT}`
          )
          .bind(structure.id, parisTime(now).day)
          .run(),
        "Impossible de compter une visite de relais."
      );
    const target = relayDestination(structure.relay_target_url);
    if (target) return redirect(target);
    const event = await db
      .prepare(
        `SELECT e.details_link FROM comm_campaigns c JOIN events e ON e.id=c.event_id
      WHERE c.status='active' AND e.is_public=1 AND e.details_link IS NOT NULL
      ORDER BY c.updated_at DESC,c.id DESC LIMIT 1`
      )
      .first<{ details_link: string }>();
    return redirect(relayDestination(event?.details_link) ?? home);
  } catch {
    logger.error("Lecture d’un lien de relais impossible.");
    return redirect(home);
  }
}
