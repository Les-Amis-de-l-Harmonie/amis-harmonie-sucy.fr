import { env } from "cloudflare:workers";
import { requireAdminAuth } from "@/app/api/auth";
import { logger } from "@/lib/logger";

const GRAPHQL_ENDPOINT = "https://api.cloudflare.com/client/v4/graphql";
/** Identifiant (public) de la zone amis-harmonie-sucy.fr : l'API refuse le nom de domaine. */
const ZONE_TAG = "5f86a044f6aa000f92d058e2bf28a68f";
/** Le tableau de bord attend cette réponse : une API lente ne doit pas le bloquer. */
const TIMEOUT_MS = 5000;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * `httpRequests1dGroups` n'a pas de champ « visits » : le nombre de visites vient des visiteurs
 * uniques de chaque jour (`uniq.uniques`), additionnés sur la période.
 */
const QUERY = `
  query GetZoneAnalytics($zoneTag: string, $since: Date, $until: Date) {
    viewer {
      zones(filter: { zoneTag: $zoneTag }) {
        httpRequests1dGroups(
          limit: 30
          filter: { date_geq: $since, date_leq: $until }
          orderBy: [date_DESC]
        ) {
          dimensions {
            date
          }
          sum {
            requests
            pageViews
          }
          uniq {
            uniques
          }
        }
      }
    }
  }
`;

export interface AnalyticsData {
  visits: {
    total: number;
    last24h: number;
    last7d: number;
    last30d: number;
  };
  pageViews: {
    total: number;
    last24h: number;
    last7d: number;
    last30d: number;
  };
  requests: {
    total: number;
  };
}

export type AnalyticsFailure = "missing_token" | "refused" | "unavailable";

export type AnalyticsResult =
  | { ok: true; data: AnalyticsData }
  | { ok: false; reason: AnalyticsFailure };

/** Messages montrés aux administrateurs : ni nom de secret, ni réponse de Cloudflare. */
export const ANALYTICS_MESSAGES: Record<AnalyticsFailure, string> = {
  missing_token:
    "Les statistiques de visite ne sont pas encore configurées. Le reste de l'administration fonctionne normalement.",
  refused:
    "Cloudflare a refusé l'accès aux statistiques de visite : l'autorisation du site est à vérifier.",
  unavailable:
    "Les statistiques de visite sont momentanément indisponibles. Réessayez dans quelques minutes.",
};

interface DailyStats {
  dimensions: { date: string };
  sum: { pageViews: number; requests: number };
  uniq: { uniques: number };
}

interface GraphQLResponse {
  errors?: { message?: string }[] | null;
  data?: { viewer?: { zones?: { httpRequests1dGroups?: DailyStats[] }[] } } | null;
}

function readToken(): string {
  const value = (env as unknown as Record<string, unknown>).CLOUDFLARE_ANALYTICS_TOKEN;
  return typeof value === "string" ? value.trim() : "";
}

/** Cloudflare signale un refus par un 401/403, ou par un 200/400 avec un message d'erreur. */
function isRefusal(status: number, messages: string): boolean {
  return (
    status === 401 ||
    status === 403 ||
    /authori[sz]ed|authentication|authorization|does not have access/i.test(messages)
  );
}

function summarize(days: DailyStats[]): AnalyticsData {
  const now = Date.now();
  const visits = { total: 0, last24h: 0, last7d: 0, last30d: 0 };
  const pageViews = { total: 0, last24h: 0, last7d: 0, last30d: 0 };
  let requests = 0;

  for (const day of days) {
    const age = (now - new Date(day.dimensions.date).getTime()) / DAY_MS;
    const dayVisits = day.uniq.uniques || 0;
    const dayPageViews = day.sum.pageViews || 0;

    pageViews.total += dayPageViews;
    requests += day.sum.requests || 0;

    if (age <= 1) {
      visits.last24h += dayVisits;
      pageViews.last24h += dayPageViews;
    }
    if (age <= 7) {
      visits.last7d += dayVisits;
      pageViews.last7d += dayPageViews;
    }
    if (age <= 30) {
      visits.last30d += dayVisits;
      pageViews.last30d += dayPageViews;
    }
  }

  // Estimation sur un an : l'API ne donne ici que les 30 derniers jours.
  visits.total = days.length > 0 ? Math.round((visits.last30d / days.length) * 365) : 0;

  return { visits, pageViews, requests: { total: requests } };
}

/** Lit les statistiques de visite. Ne lève jamais : le tableau de bord doit rester affiché. */
export async function getVisitAnalytics(): Promise<AnalyticsResult> {
  const token = readToken();
  if (!token) {
    logger.warn("Visit analytics: CLOUDFLARE_ANALYTICS_TOKEN is not set");
    return { ok: false, reason: "missing_token" };
  }

  try {
    const now = Date.now();
    const response = await fetch(GRAPHQL_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: QUERY,
        variables: {
          zoneTag: ZONE_TAG,
          since: new Date(now - 30 * DAY_MS).toISOString().split("T")[0],
          until: new Date(now).toISOString().split("T")[0],
        },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    const body = (await response.json().catch(() => null)) as GraphQLResponse | null;
    const messages = (body?.errors ?? []).map((error) => error.message ?? "").join(" | ");

    if (!response.ok || !body || body.errors?.length) {
      logger.error("Cloudflare Analytics API error:", messages, { status: response.status });
      const refused = isRefusal(response.status, messages);
      return { ok: false, reason: refused ? "refused" : "unavailable" };
    }

    const days = body.data?.viewer?.zones?.[0]?.httpRequests1dGroups;
    if (!days) {
      // Zone absente de la réponse : le jeton n'y a pas accès.
      logger.error("Cloudflare Analytics API returned no zone");
      return { ok: false, reason: "refused" };
    }

    return { ok: true, data: summarize(days) };
  } catch (error) {
    // Une erreur d'en-tête peut citer le jeton : il est retiré avant d'être journalisé.
    logger.error("Analytics API error:", String(error).replaceAll(token, "***"));
    return { ok: false, reason: "unavailable" };
  }
}

export async function handleAdminAnalyticsApi(request: Request): Promise<Response> {
  const auth = await requireAdminAuth(request);
  if (auth instanceof Response) return auth;

  const result = await getVisitAnalytics();
  if (result.ok) return Response.json(result.data);

  return Response.json(
    { error: ANALYTICS_MESSAGES[result.reason] },
    { status: result.reason === "missing_token" ? 503 : 502 }
  );
}
