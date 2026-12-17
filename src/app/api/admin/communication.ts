import { env } from "cloudflare:workers";
import { isAdmin } from "@/db/types";
import { verifySession } from "@/app/api/auth";
import { logger } from "@/lib/logger";
import { communicationOperator } from "@/lib/communication/access";
import { CommUserError } from "@/lib/communication/errors";
import { readGmailConfig, readTokenKey } from "@/lib/communication/gmail-secrets";
import { listTemplates } from "@/lib/communication/templates";
import {
  addSuppression,
  deleteSegment,
  getContact,
  handleSegmentPreview,
  listContacts,
  listSegments,
  listSuppressions,
  patchContact,
  removeSuppression,
  saveSegment,
  searchContacts,
  searchSuppressions,
  setContactConsent,
} from "./communication/audience";
import {
  addExclusions,
  deleteVariant,
  getCampaign,
  handleTemplatePreview,
  listCampaigns,
  saveCampaign,
  saveVariant,
} from "./communication/campaigns";
import { ApiError, hasEmptyBody, idString, json } from "./communication/common";
import type { CommRequest } from "./communication/common";
import {
  addStructureAction,
  getStructure,
  listStructures,
  saveStructure,
  searchStructures,
} from "./communication/crm";
import {
  auditLog,
  calendar,
  emergencyStop,
  overview,
  saveSettings,
  settings,
  stats,
} from "./communication/dashboard";
import { importCommunication, syncReservations } from "./communication/imports";
import { actOnWave, deleteWave, saveWave, waveActions } from "./communication/waves";
import { getWave, wavePreview, waveRecipients } from "./communication/waves-read";
import { startGmail, finishGmail, disconnectGmail } from "./communication/gmail-oauth";

const base = "/api/admin/communication/";

type Handler = (ctx: CommRequest, captures: string[]) => unknown | Promise<unknown>;
type Methods = Record<string, Handler>;

const routes: [RegExp, Methods][] = [
  [/^settings$/, { GET: settings, PUT: saveSettings }],
  [/^stop$/, { POST: emergencyStop }],
  [/^overview$/, { GET: overview }],
  [/^contacts$/, { GET: (ctx) => listContacts(ctx) }],
  [/^contacts\/search$/, { POST: searchContacts }],
  [
    /^contacts\/(\d+)$/,
    {
      GET: (c, [id]) => getContact(c, idString(id)),
      PATCH: (c, [id]) => patchContact(c, idString(id)),
    },
  ],
  [/^contacts\/(\d+)\/consent$/, { POST: (c, [id]) => setContactConsent(c, idString(id)) }],
  [/^suppressions$/, { GET: (ctx) => listSuppressions(ctx), POST: addSuppression }],
  [/^suppressions\/search$/, { POST: searchSuppressions }],
  [/^suppressions\/remove$/, { POST: removeSuppression }],
  [/^import$/, { POST: importCommunication }],
  [/^sync-reservations$/, { POST: syncReservations }],
  [/^segments$/, { GET: listSegments, POST: (c) => saveSegment(c) }],
  [
    /^segments\/(\d+)$/,
    {
      PUT: (c, [id]) => saveSegment(c, idString(id)),
      DELETE: (c, [id]) => deleteSegment(c, idString(id)),
    },
  ],
  [/^segments\/preview$/, { POST: handleSegmentPreview }],
  [/^structures$/, { GET: (c) => listStructures(c), POST: (c) => saveStructure(c) }],
  [/^structures\/search$/, { POST: searchStructures }],
  [
    /^structures\/(\d+)$/,
    {
      GET: (c, [id]) => getStructure(c, idString(id)),
      PATCH: (c, [id]) => saveStructure(c, idString(id)),
    },
  ],
  [/^structures\/(\d+)\/actions$/, { POST: (c, [id]) => addStructureAction(c, idString(id)) }],
  [/^templates$/, { GET: () => listTemplates() }],
  [/^templates\/preview$/, { POST: handleTemplatePreview }],
  [/^campaigns$/, { GET: listCampaigns, POST: (c) => saveCampaign(c) }],
  [
    /^campaigns\/(\d+)$/,
    {
      GET: (c, [id]) => getCampaign(c, idString(id)),
      PATCH: (c, [id]) => saveCampaign(c, idString(id)),
    },
  ],
  [/^campaigns\/(\d+)\/variants$/, { POST: (c, [id]) => saveVariant(c, idString(id)) }],
  [
    /^variants\/(\d+)$/,
    {
      PUT: (c, [id]) => saveVariant(c, idString(id), true),
      DELETE: (c, [id]) => deleteVariant(c, idString(id)),
    },
  ],
  [/^campaigns\/(\d+)\/exclusions$/, { POST: (c, [id]) => addExclusions(c, idString(id)) }],
  [/^campaigns\/(\d+)\/waves$/, { POST: (c, [id]) => saveWave(c, idString(id)) }],
  [
    /^waves\/(\d+)$/,
    {
      GET: (c, [id]) => getWave(c, idString(id)),
      PUT: (c, [id]) => saveWave(c, idString(id), true),
      DELETE: (c, [id]) => deleteWave(c, idString(id)),
    },
  ],
  [/^waves\/(\d+)\/recipients$/, { GET: (c, [id]) => waveRecipients(c, idString(id)) }],
  [
    /^waves\/(\d+)\/preview\/(\d+)$/,
    { GET: (c, [id, version]) => wavePreview(c, idString(id), idString(version)) },
  ],
  [
    /^waves\/(\d+)\/([a-z]+)$/,
    {
      POST: (c, [id, key]) => {
        const action = waveActions.find((value) => value === key);
        if (!action) throw new ApiError(404, "Action de vague inconnue.");
        return actOnWave(c, idString(id), action);
      },
    },
  ],
  [/^calendar$/, { GET: calendar }],
  [/^stats$/, { GET: stats }],
  [/^audit$/, { GET: auditLog }],
  [/^gmail\/connect$/, { GET: startGmail }],
  [/^gmail\/callback$/, { GET: (ctx) => finishGmail(ctx) }],
  [/^gmail\/disconnect$/, { POST: (ctx) => disconnectGmail(ctx) }],
];

export async function handleCommunicationApi(request: Request): Promise<Response> {
  try {
    const user = await verifySession(request, "admin");
    if (!user || !isAdmin(user.role))
      return json({ error: "Une session administrateur est nécessaire." }, 403);
    const url = new URL(request.url);
    if (!url.pathname.startsWith(base))
      return json({ error: "Route de communication inconnue." }, 404);
    const path = url.pathname.slice(base.length);
    const userId = await communicationOperator(env.DB, user.id);
    if (path === "me") {
      if (request.method !== "GET") return json({ error: "Méthode non autorisée." }, 405);
      return json({ isOperator: userId !== null, email: user.email });
    }
    if (userId === null)
      return json({ error: "Le module Communication est réservé aux opérateurs autorisés." }, 403);
    if (request.method !== "GET") {
      // Mutations : même origine prouvée (Origin, à défaut Sec-Fetch-Site) et JSON explicite,
      // ce qui impose un contrôle préalable (preflight) à tout site tiers.
      const origin = request.headers.get("Origin");
      const sameOrigin =
        origin !== null
          ? origin === url.origin
          : request.headers.get("Sec-Fetch-Site") === "same-origin";
      if (!sameOrigin) return json({ error: "Origine de la requête non autorisée." }, 403);
      const type = (request.headers.get("Content-Type") ?? "").split(";")[0].trim().toLowerCase();
      // Une action sans aucun corps ET sans Content-Type reste acceptée (anciens onglets) : l'origine
      // vient d'être prouvée, et un corps vide ne transporte rien. Un autre type est toujours refusé.
      if (type !== "application/json" && !(type === "" && (await hasEmptyBody(request))))
        return json({ error: "Le type de contenu doit être application/json." }, 415);
    }
    const now = new Date();
    const ctx: CommRequest = {
      db: env.DB,
      request,
      query: url.searchParams,
      userId,
      now,
      at: now.toISOString(),
      sessionId: user.sessionId,
      gmail: readGmailConfig(env),
      tokenKey: readTokenKey(env),
    };
    for (const [pattern, methods] of routes) {
      const matches = pattern.exec(path);
      if (!matches) continue;
      const handler = Object.hasOwn(methods, request.method) ? methods[request.method] : undefined;
      if (!handler) return json({ error: "Méthode non autorisée." }, 405);
      const result = await handler(ctx, matches.slice(1));
      return result instanceof Response ? result : json(result);
    }
    return json({ error: "Route de communication inconnue." }, 404);
  } catch (error) {
    if (error instanceof CommUserError) return json({ error: error.message }, error.status);
    if (error instanceof Error && /UNIQUE constraint failed/.test(error.message)) {
      return json(
        { error: "Cette valeur est déjà utilisée (priorité de variante ou lien de relais)." },
        409
      );
    }
    if (error instanceof Error && /FOREIGN KEY constraint failed/.test(error.message)) {
      return json(
        { error: "L’élément ne peut pas être modifié ou supprimé : il est référencé ailleurs." },
        409
      );
    }
    // Les erreurs D1 peuvent contenir des paramètres : ne pas journaliser le chemin ou l’exception brute.
    logger.error("Échec d’une opération de l’API Communication.");
    return json({ error: "Une erreur est survenue. Réessayez dans un instant." }, 500);
  }
}
