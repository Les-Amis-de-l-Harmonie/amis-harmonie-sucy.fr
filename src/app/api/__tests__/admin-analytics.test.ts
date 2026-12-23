// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { ANALYTICS_MESSAGES, getVisitAnalytics, handleAdminAnalyticsApi } from "../admin-analytics";
import { requireAdminAuth } from "../auth";
import { logger } from "@/lib/logger";

vi.mock("../auth", () => ({ requireAdminAuth: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn() } }));

const TOKEN = "jeton-de-test";
const envRecord = env as unknown as Record<string, unknown>;
const fetchMock = vi.fn<typeof fetch>();

const request = () => new Request("https://test.local/api/admin/analytics");
const day = (date: string, uniques: number, pageViews: number, requests: number) => ({
  dimensions: { date },
  sum: { pageViews, requests },
  uniq: { uniques },
});
const zones = (value: unknown[]) => Response.json({ data: { viewer: { zones: value } } });
const graphqlError = (message: string, status = 200) =>
  Response.json({ data: null, errors: [{ message }] }, { status });

/** Tout ce qui a été journalisé, pour vérifier que le jeton n'y est jamais. */
const logged = () =>
  JSON.stringify([...vi.mocked(logger.error).mock.calls, ...vi.mocked(logger.warn).mock.calls]);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T10:00:00Z") });
  vi.stubGlobal("fetch", fetchMock);
  envRecord.CLOUDFLARE_ANALYTICS_TOKEN = TOKEN;
  vi.mocked(requireAdminAuth).mockResolvedValue({} as Awaited<ReturnType<typeof requireAdminAuth>>);
});

afterEach(() => {
  delete envRecord.CLOUDFLARE_ANALYTICS_TOKEN;
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe("statistiques de visite - secret présent", () => {
  it("interroge la zone par son identifiant avec le jeton du secret", async () => {
    fetchMock.mockResolvedValue(zones([{ httpRequests1dGroups: [] }]));

    await getVisitAnalytics();

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.cloudflare.com/client/v4/graphql");
    expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${TOKEN}`);
    const body = JSON.parse(String(init?.body)) as {
      query: string;
      variables: Record<string, string>;
    };
    expect(body.variables).toEqual({
      zoneTag: expect.stringMatching(/^[0-9a-f]{32}$/),
      since: "2026-11-23",
      until: "2026-12-23",
    });
    // Champs du schéma Cloudflare : « visits » n'existe pas dans httpRequests1dGroups.
    expect(body.query).not.toContain("visits");
    expect(body.query).toMatch(/uniq\s*{\s*uniques\s*}/);
    expect(body.query).toContain("$since: Date, $until: Date");
  });

  it("additionne les visiteurs uniques par période", async () => {
    fetchMock.mockResolvedValue(
      zones([
        {
          httpRequests1dGroups: [
            day("2026-12-23", 10, 30, 100),
            day("2026-12-20", 20, 50, 200),
            day("2026-12-01", 30, 70, 300),
          ],
        },
      ])
    );

    const response = await handleAdminAnalyticsApi(request());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      visits: { total: 7300, last24h: 10, last7d: 30, last30d: 60 },
      pageViews: { total: 150, last24h: 30, last7d: 80, last30d: 150 },
      requests: { total: 600 },
    });
  });
});

describe("statistiques de visite - secret absent", () => {
  it.each([undefined, "", "   "])("répond par un message clair (%j), sans appel", async (value) => {
    envRecord.CLOUDFLARE_ANALYTICS_TOKEN = value;

    const response = await handleAdminAnalyticsApi(request());

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: ANALYTICS_MESSAGES.missing_token });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("statistiques de visite - refus ou panne de Cloudflare", () => {
  it.each([
    ["401", () => graphqlError("Unauthorized", 401)],
    ["403", () => graphqlError("zones [5f86] are not authorized", 403)],
    ["200 avec erreur", () => graphqlError("zone '5f86' does not have access to the path")],
    ["400", () => graphqlError("Authentication error", 400)],
    ["zone absente", () => zones([])],
  ])("signale un refus (%s) sans rien révéler", async (_label, reply) => {
    fetchMock.mockResolvedValue(reply());

    const response = await handleAdminAnalyticsApi(request());

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: ANALYTICS_MESSAGES.refused });
    expect(logged()).not.toContain(TOKEN);
  });

  it.each([
    ["erreur de requête", async () => graphqlError("unknown field", 400)],
    ["réponse vide", async () => new Response("")],
    ["réponse illisible", async () => new Response("<html>", { status: 503 })],
    [
      "échec de l'appel qui cite le jeton",
      async () => {
        throw new TypeError(`"Bearer ${TOKEN}" is an invalid header value`);
      },
    ],
  ])("signale une panne (%s) sans lever d'erreur", async (_label, reply) => {
    fetchMock.mockImplementation(reply);

    expect(await getVisitAnalytics()).toEqual({ ok: false, reason: "unavailable" });
    expect(logged()).not.toContain(TOKEN);
  });
});

it("refuse un visiteur non connecté avant tout appel à Cloudflare", async () => {
  const redirect = new Response(null, { status: 302 });
  vi.mocked(requireAdminAuth).mockResolvedValue(redirect);

  expect(await handleAdminAnalyticsApi(request())).toBe(redirect);
  expect(fetchMock).not.toHaveBeenCalled();
});
