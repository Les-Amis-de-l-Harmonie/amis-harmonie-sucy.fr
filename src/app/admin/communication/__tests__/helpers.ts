import { vi } from "vitest";
import type {
  CampaignDetail,
  CommOverview,
  CommSettings,
  CommStats,
  SendTotals,
  WaveDetail,
} from "@/lib/communication/api-types";

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export interface Call {
  method: string;
  /** Chemin sans le préfixe /api/admin/communication, avec la requête. */
  path: string;
  body: unknown;
}

/** Une valeur JSON, une `Response`, ou une fonction qui reçoit l'appel. */
type Handler = unknown;

/**
 * Simule `fetch` : les clés sont « METHODE /chemin » (sans la requête). Une route absente
 * répond 404, ce qui fait échouer visiblement tout appel imprévu. Un appel hors
 * /api/admin/communication/ est une erreur de test.
 */
export function mockApi(routes: Record<string, Handler>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: Parameters<typeof fetch>[1]) => {
      const url = String(input);
      const prefix = "/api/admin/communication";
      if (!url.startsWith(`${prefix}/`)) {
        throw new Error(`Appel réseau hors périmètre : ${url}`);
      }
      const path = url.slice(prefix.length);
      const method = init?.method ?? "GET";
      const call: Call = {
        method,
        path,
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      };
      calls.push(call);
      const handler = routes[`${method} ${path.split("?")[0]}`];
      if (!handler) return json({ error: `Route inconnue : ${method} ${path}` }, 404);
      const result =
        typeof handler === "function" ? (handler as (c: Call) => unknown)(call) : handler;
      return result instanceof Response ? result : json(result);
    })
  );
  return calls;
}

export const writes = (calls: Call[]) => calls.filter((call) => call.method !== "GET");

export function totals(overrides: Partial<SendTotals> = {}): SendTotals {
  return {
    planned: 0,
    pending: 0,
    accepted: 0,
    refused: 0,
    excluded: 0,
    uncertain: 0,
    expired: 0,
    ...overrides,
  };
}

export function overview(overrides: Partial<CommOverview> = {}): CommOverview {
  return {
    mode: "off",
    effectiveMode: "off",
    totals: totals({ planned: 120, pending: 20, accepted: 95, excluded: 5 }),
    clicks: { raw: 40, filtered: 31 },
    opens: null,
    unsubscribes: 2,
    nextWaves: [],
    alerts: [],
    structuresDue: [],
    updatedAt: "2026-12-17T09:00:00Z",
    ...overrides,
  };
}

export function settings(overrides: Partial<CommSettings> = {}): CommSettings {
  return {
    mode: "off",
    effectiveMode: "off",
    testRecipient: "essai@example.com",
    senderNameDefault: "Les Amis de l'Harmonie de Sucy-en-Brie",
    senderEmail: "communication@example.org",
    replyTo: "reponse@example.org",
    dailyCap: 100,
    batchSize: 10,
    windowStart: "09:00",
    windowEnd: "19:00",
    openTrackingEnabled: false,
    gmail: {
      configured: true,
      connected: false,
      accountEmail: null,
      connectedAt: null,
      authFailedAt: null,
    },
    updatedAt: null,
    ...overrides,
  };
}

export function wave(overrides: Partial<WaveDetail> = {}): WaveDetail {
  return {
    id: 7,
    campaignId: 3,
    campaignName: "Sucy Dansant 2027",
    name: "Vague 1",
    kind: "principale",
    status: "draft",
    scheduledAt: "2027-03-02T09:00:00Z",
    deadlineAt: "2027-03-04T18:00:00Z",
    recipients: 0,
    parentWaveId: null,
    blockReason: null,
    frozenAt: null,
    frozenHash: null,
    testedAt: null,
    testedMatches: false,
    testedReal: false,
    approvedAt: null,
    approvedByName: null,
    totals: totals(),
    versions: [],
    toResolve: [],
    ...overrides,
  };
}

export function campaign(overrides: Partial<CampaignDetail> = {}): CampaignDetail {
  return {
    id: 3,
    name: "Sucy Dansant 2027",
    eventId: null,
    eventTitle: null,
    goalText: "Remplir la salle",
    status: "active",
    variants: 0,
    waves: 0,
    totals: totals(),
    clicksFiltered: 0,
    updatedAt: "2026-12-17T09:00:00Z",
    variants_: [],
    waves_: [],
    exclusions: 0,
    ...overrides,
  };
}

export function stats(overrides: Partial<CommStats> = {}): CommStats {
  return {
    totals: totals({ planned: 100, accepted: 90 }),
    byVariant: [
      {
        variantName: "Clubs",
        campaignName: "Sucy Dansant 2027",
        totals: totals({ accepted: 50 }),
        clicksFiltered: 12,
        opensDetected: null,
      },
    ],
    byLink: [{ label: "Billetterie", linkKey: "ticket", raw: 30, filtered: 18 }],
    daily: [
      { day: "2027-03-02", accepted: 40, clicksFiltered: 3, opensDetected: null },
      { day: "2027-03-03", accepted: 50, clicksFiltered: 9, opensDetected: null },
    ],
    relays: [{ structureId: 4, name: "Club des Aînés", visits: 6 }],
    opensMeasurable: null,
    unsubscribes: 1,
    generatedAt: "2026-12-17T09:00:00Z",
    ...overrides,
  };
}
