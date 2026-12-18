// @vitest-environment node
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  handleCampaignClick,
  handleCampaignOpen,
  handleCampaignPreferences,
  handleCampaignRelay,
  handleCampaignUnsubscribe,
} from "@/app/api/communication-public";
import { shouldCachePath } from "@/lib/cache";
import { freezeWave } from "../freeze";
import { COMM_ORIGIN } from "../links";
import { CAMPAIGNS_CRON,
  HELLOASSO_SYNC_CRON, PRESENCE_CRON, routeScheduled } from "../scheduled";
import { inWindow, parisTime } from "../time";
import { newToken } from "../tokens";
import { NOW, database } from "./db";

vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn() } }));

const headers = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
};
let f: ReturnType<typeof database>;
let wave: number;
let pending: Promise<unknown>[];
const worker = {
  waitUntil: (p: Promise<unknown>) => {
    pending.push(p);
  },
};
beforeEach(async () => {
  f = database();
  pending = [];
  const c = f.campaign();
  f.variant(c);
  f.contact("a@example.test", [], true);
  f.exec("UPDATE comm_settings SET open_tracking_enabled=1");
  wave = f.wave(c);
  await freezeWave(f.db, wave, 1, NOW);
});
afterEach(() => f.sqlite.close());

function checkHeaders(response: Response) {
  for (const [name, value] of Object.entries(headers))
    expect(response.headers.get(name)).toBe(value);
}

describe("liens publics de communication", () => {
  it("accepte un POST RFC 8058 sans corps et sans cookie, désinscrit en une fois et reste idempotent", async () => {
    const token = String(f.get("SELECT unsub_token FROM comm_sends")?.unsub_token);
    f.exec(`INSERT INTO reservations (event_slug,email_normalized,party_size,newsletter_opt_in)
      VALUES ('concert','a@example.test',1,1)`);
    f.exec(`INSERT INTO reservations (event_slug,email_normalized,party_size,newsletter_opt_in,updated_at)
      VALUES ('autre-concert','a@example.test',1,0,'2026-01-01 12:00:00')`);
    for (const body of [undefined, "List-Unsubscribe=One-Click"]) {
      const response = await handleCampaignUnsubscribe(
        f.db,
        new Request(`${COMM_ORIGIN}/m/u/${token}`, { method: "POST", body }),
        token
      );
      checkHeaders(response);
      expect(response.status).toBe(200);
      expect(response.headers.get("Location")).toBeNull();
    }
    expect(f.count("comm_suppressions")).toBe(1);
    expect(
      f.get("SELECT withdrawn_at FROM comm_consents WHERE purpose='newsletter'")?.withdrawn_at
    ).not.toBeNull();
    expect(
      f.get(
        "SELECT newsletter_opt_in,unsubscribed_at,updated_at FROM reservations WHERE event_slug='concert'"
      )
    ).toMatchObject({
      newsletter_opt_in: 0,
      unsubscribed_at: expect.any(String),
      updated_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/),
    });
    expect(
      f.get(
        "SELECT newsletter_opt_in,unsubscribed_at,updated_at FROM reservations WHERE event_slug='autre-concert'"
      )
    ).toEqual({ newsletter_opt_in: 0, unsubscribed_at: null, updated_at: "2026-01-01 12:00:00" });
  });

  it("affiche la même page neutre en GET et POST si le jeton est inconnu", async () => {
    const token = newToken();
    const get = await handleCampaignUnsubscribe(f.db, new Request(COMM_ORIGIN), token);
    const post = await handleCampaignUnsubscribe(
      f.db,
      new Request(COMM_ORIGIN, { method: "POST" }),
      token
    );
    expect([get.status, post.status]).toEqual([200, 200]);
    expect(await get.text()).toBe(await post.text());
    expect(f.count("comm_suppressions")).toBe(0);
  });

  it("renvoie les redirections inconnues vers l’accueil et ne les compte pas", async () => {
    for (const response of [
      await handleCampaignClick(f.db, new Request(COMM_ORIGIN), newToken(), worker),
      await handleCampaignRelay(f.db, new Request(COMM_ORIGIN), "inconnu", worker),
    ]) {
      expect(response.status).toBe(302);
      expect(response.headers.get("Location")).toBe(`${COMM_ORIGIN}/`);
      checkHeaders(response);
    }
    expect(pending).toHaveLength(0);
  });

  it("filtre les robots et les HEAD des visites de relais sans empêcher la redirection", async () => {
    f.exec(
      `INSERT INTO comm_structures (name,kind,relay_slug,relay_target_url,created_at,updated_at)
      VALUES ('Relais fictif','club','relais-fictif','https://www.helloasso.com/sortie',?,?)`,
      NOW.toISOString(),
      NOW.toISOString()
    );
    const url = `${COMM_ORIGIN}/r/relais-fictif`;
    for (const request of [
      new Request(url, { method: "HEAD" }),
      new Request(url, { headers: { "User-Agent": "Proofpoint" } }),
      new Request(url),
    ]) {
      const response = await handleCampaignRelay(f.db, request, "relais-fictif", worker, NOW);
      expect(response.status).toBe(302);
      expect(response.headers.get("Location")).toBe("https://www.helloasso.com/sortie");
    }
    await Promise.all(pending);
    expect(f.get("SELECT count FROM comm_relay_visits_daily")?.count).toBe(1);
  });

  it("ne compte pas un clic d’essai et accepte HEAD sans l’ajouter aux clics filtrés", async () => {
    const token = String(f.get("SELECT token FROM comm_links")?.token);
    const url = `${COMM_ORIGIN}/m/c/${token}`;
    const testClick = await handleCampaignClick(f.db, new Request(url), token, worker, NOW);
    expect(testClick.status).toBe(302);
    await Promise.all(pending);
    expect(f.count("comm_link_clicks_daily")).toBe(0);
    f.exec("UPDATE comm_waves SET status='running' WHERE id=?", wave);
    const head = new Request(url, { method: "HEAD" });
    expect((await handleCampaignClick(f.db, head, token, worker, NOW)).status).toBe(302);
    expect((await handleCampaignUnsubscribe(f.db, head, newToken())).status).toBe(200);
    expect((await handleCampaignRelay(f.db, head, "inconnu", worker)).status).toBe(302);
    await handleCampaignClick(f.db, new Request(url), token, worker, NOW);
    await handleCampaignClick(
      f.db,
      new Request(url, { headers: { "User-Agent": "Proofpoint" } }),
      token,
      worker,
      NOW
    );
    await Promise.all(pending);
    expect(f.get("SELECT day,raw_count,filtered_count FROM comm_link_clicks_daily")).toEqual({
      day: "2027-01-15",
      raw_count: 3,
      filtered_count: 1,
    });
  });

  it("respecte l’opposition à la mesure d’ouverture en temps réel et efface les ouvertures individuelles", async () => {
    f.exec("UPDATE comm_sends SET status='accepted'");
    const token = String(f.get("SELECT open_token FROM comm_sends")?.open_token);
    const preferences = String(f.get("SELECT pref_token FROM comm_contacts")?.pref_token);
    const request = new Request(`${COMM_ORIGIN}/m/o/${token}.gif`);
    const pixel = handleCampaignOpen(f.db, request, `${token}.gif`, worker, NOW);
    checkHeaders(pixel);
    expect(pixel.headers.get("Content-Type")).toBe("image/gif");
    await Promise.all(pending);
    expect(f.count("comm_opens")).toBe(1);
    const edit = new Request(`${COMM_ORIGIN}/preferences/${preferences}`, {
      method: "POST",
      body: new URLSearchParams({ newsletter: "yes", tracking: "no" }),
    });
    expect((await handleCampaignPreferences(f.db, edit, preferences)).status).toBe(200);
    handleCampaignOpen(f.db, request, `${token}.gif`, worker, NOW);
    await Promise.all(pending);
    expect(f.count("comm_opens")).toBe(0);
    expect(f.get("SELECT count FROM comm_opens_daily")?.count).toBe(1);
  });

  it("ne met aucun préfixe des routes à jeton en cache", () => {
    for (const path of [
      "/m/c/exemple",
      "/m/o/exemple.gif",
      "/m/u/exemple",
      "/preferences/exemple",
      "/r/exemple",
    ]) {
      expect(shouldCachePath(path)).toBe(false);
    }
    expect(shouldCachePath("/sucy-dansant-2027")).toBe(true);
    const source = readFileSync("src/worker.tsx", "utf8");
    for (const prefix of ["/m/c/:token", "/m/u/:token", "/r/:slug"]) {
      expect(source).toMatch(new RegExp(`route\\("${prefix}", \\{\\s*get:[^\n]+\\s*head:`));
    }
  });
});

describe("routage des crons et heure de Paris", () => {
  it("lance seulement la tâche correspondant à l’expression exacte", async () => {
    const presence = vi.fn().mockResolvedValue(null);
    const communication = vi.fn().mockResolvedValue(null);
    await routeScheduled(PRESENCE_CRON, presence, communication);
    expect(presence).toHaveBeenCalledTimes(1);
    expect(communication).not.toHaveBeenCalled();
    await routeScheduled(CAMPAIGNS_CRON, presence, communication);
    expect(presence).toHaveBeenCalledTimes(1);
    expect(communication).toHaveBeenCalledTimes(1);
    await routeScheduled("0 8 * * *", presence, communication);
    expect(presence).toHaveBeenCalledTimes(1);
    expect(communication).toHaveBeenCalledTimes(1);
  });

  it("reconnaît tous les crons Wrangler et garde les rappels activés", () => {
    const config = readFileSync("wrangler.jsonc", "utf8");
    const contents = config.match(/"crons"\s*:\s*\[([^\]]*)\]/)?.[1] ?? "";
    const crons = Array.from(contents.matchAll(/"([^"]+)"/g), (match) => match[1]);
    expect(crons).toContain(PRESENCE_CRON);
    expect(
      crons.every((cron) => [PRESENCE_CRON, CAMPAIGNS_CRON, HELLOASSO_SYNC_CRON].includes(cron))
    ).toBe(true);
  });

  it("lance la lecture HelloAsso sur son expression, et elle seule", async () => {
    const presence = vi.fn().mockResolvedValue(null);
    const communication = vi.fn().mockResolvedValue(null);
    const helloasso = vi.fn().mockResolvedValue(null);
    await routeScheduled(HELLOASSO_SYNC_CRON, presence, communication, helloasso);
    await routeScheduled(PRESENCE_CRON, presence, communication, helloasso);
    await routeScheduled(CAMPAIGNS_CRON, presence, communication, helloasso);
    expect(helloasso).toHaveBeenCalledTimes(1);
    expect(presence).toHaveBeenCalledTimes(1);
    expect(communication).toHaveBeenCalledTimes(1);
    helloasso.mockRejectedValueOnce(new Error("panne"));
    await expect(
      routeScheduled(HELLOASSO_SYNC_CRON, presence, communication, helloasso)
    ).resolves.toBeUndefined();
  });

  it("applique l’heure légale de Paris, y compris la nuit et le changement d’heure", () => {
    expect(parisTime(new Date("2027-01-01T23:30:00Z"))).toEqual({
      day: "2027-01-02",
      time: "00:30",
    });
    expect(inWindow(new Date("2027-03-27T07:30:00Z"), "09:00", "19:00")).toBe(false);
    expect(inWindow(new Date("2027-03-28T07:30:00Z"), "09:00", "19:00")).toBe(true);
    expect(inWindow(new Date("2027-03-28T17:00:00Z"), "09:00", "19:00")).toBe(false);
  });
});
