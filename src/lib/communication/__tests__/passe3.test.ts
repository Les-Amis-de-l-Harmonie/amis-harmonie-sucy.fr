// @vitest-environment node
import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  handleCampaignClick,
  handleCampaignOpen,
  handleCampaignPreferences,
  handleCampaignRelay,
  handleCampaignUnsubscribe,
} from "@/app/api/communication-public";
import { overview } from "@/app/api/admin/communication/dashboard";
import { getWave } from "@/app/api/admin/communication/waves-read";
import type { CommRequest } from "@/app/api/admin/communication/common";
import { runCampaignTick } from "../engine";
import { freezeWave } from "../freeze";
import { GmailTransport } from "../gmail";
import type { GmailFetch } from "../gmail";
import { COMM_ORIGIN, relayDestination } from "../links";
import { readPreferences } from "../preferences";
import { resolveSend } from "../transitions";
import { inWindow, parisTime } from "../time";
import { newToken } from "../tokens";
import { unsubscribe } from "../unsubscribe";
import { AT, NOW, ONE_HOUR, database } from "./db";

vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

let f: ReturnType<typeof database>;
let pending: Promise<unknown>[];
const worker = {
  waitUntil: (promise: Promise<unknown>) => {
    pending.push(promise);
  },
};

async function frozenWave(contacts = ["a@example.test", "b@example.test", "c@example.test"]) {
  const campaign = f.campaign();
  f.variant(campaign);
  for (const address of contacts) f.contact(address, [], true);
  const wave = f.wave(campaign);
  await freezeWave(f.db, wave, 1, NOW);
  return { campaign, wave };
}

beforeEach(() => {
  f = database();
  pending = [];
});
afterEach(() => f.sqlite.close());

describe("M1 — désinscription et compteurs bornés", () => {
  it("ne lance aucune écriture pour un jeton inconnu, et regénère le lien de préférences pour un jeton connu", async () => {
    await frozenWave(["a@example.test"]);
    const batch = vi.spyOn(f.db, "batch");
    await unsubscribe(f.db, newToken(), NOW);
    expect(batch).not.toHaveBeenCalled();

    const oldPreferences = String(f.get("SELECT pref_token FROM comm_contacts")?.pref_token);
    const token = String(f.get("SELECT unsub_token FROM comm_sends")?.unsub_token);
    await unsubscribe(f.db, token, NOW);
    expect(batch).toHaveBeenCalledTimes(1);
    const fresh = String(f.get("SELECT pref_token FROM comm_contacts")?.pref_token);
    expect(fresh).not.toBe(oldPreferences);
    expect(await readPreferences(f.db, oldPreferences)).toBeNull();
    expect(await readPreferences(f.db, fresh)).toMatchObject({ newsletter: false });
    expect(f.count("comm_suppressions")).toBe(1);
  });

  it("ne dépasse jamais 5 000 clics par jour ni 50 ouvertures par message", async () => {
    f.exec("UPDATE comm_settings SET open_tracking_enabled=1");
    const { wave } = await frozenWave(["a@example.test"]);
    f.exec("UPDATE comm_waves SET status='running' WHERE id=?", wave);
    f.exec("UPDATE comm_sends SET status='accepted'");
    const link = String(f.get("SELECT token FROM comm_links")?.token);
    f.exec("INSERT INTO comm_link_clicks_daily SELECT id,'2027-01-15',4999,4999 FROM comm_links");
    const click = () =>
      handleCampaignClick(f.db, new Request(`${COMM_ORIGIN}/m/c/${link}`), link, worker, NOW);
    for (let i = 0; i < 3; i++) expect((await click()).status).toBe(302);
    await Promise.all(pending);
    expect(f.get("SELECT raw_count,filtered_count FROM comm_link_clicks_daily")).toEqual({
      raw_count: 5000,
      filtered_count: 5000,
    });

    f.exec(
      "INSERT INTO comm_structures (name,kind,relay_slug,created_at,updated_at) VALUES ('R','club','relais-borne',?,?)",
      AT,
      AT
    );
    f.exec("INSERT INTO comm_relay_visits_daily SELECT id,'2027-01-15',4999 FROM comm_structures");
    for (let i = 0; i < 3; i++)
      await handleCampaignRelay(
        f.db,
        new Request(`${COMM_ORIGIN}/r/relais-borne`),
        "relais-borne",
        worker,
        NOW
      );
    await Promise.all(pending);
    expect(f.get("SELECT count FROM comm_relay_visits_daily")?.count).toBe(5000);

    const open = String(f.get("SELECT open_token FROM comm_sends")?.open_token);
    f.exec("INSERT INTO comm_opens SELECT id,?,?,49 FROM comm_sends", AT, AT);
    for (let i = 0; i < 4; i++)
      handleCampaignOpen(
        f.db,
        new Request(`${COMM_ORIGIN}/m/o/${open}.gif`),
        `${open}.gif`,
        worker,
        NOW
      );
    await Promise.all(pending);
    expect(f.get("SELECT count FROM comm_opens")?.count).toBe(50);
    expect(f.get("SELECT count FROM comm_opens_daily")?.count).toBe(1);
  });
});

describe("F1/F2/F6 — pages publiques", () => {
  it("accepte le formulaire de la page (Origin: null du navigateur) et refuse les origines étrangères", async () => {
    await frozenWave(["a@example.test"]);
    const token = String(f.get("SELECT pref_token FROM comm_contacts")?.pref_token);
    const form = (headers: Record<string, string> = {}) =>
      handleCampaignPreferences(
        f.db,
        new Request(`${COMM_ORIGIN}/preferences/${token}`, {
          method: "POST",
          headers,
          body: new URLSearchParams({ newsletter: "no", tracking: "no" }),
        }),
        token
      );
    const refused: Record<string, string>[] = [
      { Origin: "https://evil.example" },
      { Origin: "null", "Sec-Fetch-Site": "cross-site" },
      { Origin: COMM_ORIGIN, "Sec-Fetch-Site": "same-site" },
      { "Sec-Fetch-Site": "cross-site" },
    ];
    for (const headers of refused) expect((await form(headers)).status).toBe(403);
    expect(f.count("comm_suppressions")).toBe(0);
    expect((await form({ Origin: "null", "Sec-Fetch-Site": "same-origin" })).status).toBe(200);
    expect(f.count("comm_suppressions")).toBe(1);
    // Sans Sec-Fetch-Site : Origin absent, « null » ou identique au site.
    const accepted: Record<string, string>[] = [
      {},
      { Origin: "null" },
      { Origin: COMM_ORIGIN },
      { "Sec-Fetch-Site": "none" },
    ];
    for (const headers of accepted) expect((await form(headers)).status).toBe(200);
  });

  it("ajoute HSTS aux réponses publiques", async () => {
    const response = await handleCampaignUnsubscribe(
      f.db,
      new Request(`${COMM_ORIGIN}/m/u/${newToken()}`),
      newToken()
    );
    expect(response.headers.get("Strict-Transport-Security")).toBe(
      "max-age=63072000; includeSubDomains; preload"
    );
  });

  it("limite les cibles de relais au site et à la billetterie", async () => {
    expect(relayDestination("/sucy-dansant-2027")).toBe(`${COMM_ORIGIN}/sucy-dansant-2027`);
    expect(relayDestination("https://www.helloasso.com/x")).toBe("https://www.helloasso.com/x");
    expect(relayDestination("https://amis-harmonie-sucy.fr/a")).toBe(`${COMM_ORIGIN}/a`);
    for (const refused of [
      "//evil.example",
      "https://evil.example",
      "https://amis-harmonie-sucy.fr.evil.example/",
      "https://amis-harmonie-sucy.fr@evil.example/",
      "http://amis-harmonie-sucy.fr/",
      "/\\evil.example",
      null,
    ])
      expect(relayDestination(refused)).toBeNull();

    f.exec(
      "INSERT INTO comm_structures (name,kind,relay_slug,relay_target_url,created_at,updated_at) VALUES ('R','club','relais-b','https://evil.example/ancien',?,?)",
      AT,
      AT
    );
    f.exec(
      "INSERT INTO comm_structures (name,kind,relay_slug,created_at,updated_at) VALUES ('S','club','relais-s',?,?)",
      AT,
      AT
    );
    const campaign = f.campaign();
    const event = Number(
      f.exec(
        "INSERT INTO events (title,date,is_public,details_link) VALUES ('Concert','2027-02-01',1,NULL)"
      ).lastInsertRowid
    );
    f.exec("UPDATE comm_campaigns SET event_id=? WHERE id=?", event, campaign);
    const where = async (slug: string) =>
      (
        await handleCampaignRelay(f.db, new Request(`${COMM_ORIGIN}/r/${slug}`), slug, worker, NOW)
      ).headers.get("Location");
    expect(await where("relais-b")).toBe(`${COMM_ORIGIN}/`);
    for (const [link, expected] of [
      ["https://evil.example/", `${COMM_ORIGIN}/`],
      ["//evil.example", `${COMM_ORIGIN}/`],
      ["/sucy-dansant-2027", `${COMM_ORIGIN}/sucy-dansant-2027`],
      ["https://www.helloasso.com/b", "https://www.helloasso.com/b"],
    ]) {
      f.exec("UPDATE events SET details_link=? WHERE id=?", link, event);
      expect(await where("relais-s")).toBe(expected);
    }
  });
});

describe("Heure de Paris : changements d'heure 2027", () => {
  const window = (iso: string) => inWindow(new Date(iso), "09:00", "19:00");

  it("applique la fenêtre 09:00–19:00 le 28 mars 2027 (passage à l'heure d'été)", () => {
    expect(window("2027-03-28T06:59:00Z")).toBe(false); // 08:59 CEST
    expect(window("2027-03-28T07:00:00Z")).toBe(true); // 09:00 CEST
    expect(window("2027-03-28T16:59:00Z")).toBe(true); // 18:59 CEST
    expect(window("2027-03-28T17:00:00Z")).toBe(false); // 19:00 CEST
  });

  it("applique la fenêtre 09:00–19:00 le 31 octobre 2027 (retour à l'heure d'hiver)", () => {
    expect(window("2027-10-31T07:59:00Z")).toBe(false); // 08:59 CET
    expect(window("2027-10-31T08:00:00Z")).toBe(true); // 09:00 CET
    expect(window("2027-10-31T17:59:00Z")).toBe(true); // 18:59 CET
    expect(window("2027-10-31T18:00:00Z")).toBe(false); // 19:00 CET
  });

  it("donne le jour de Paris autour des changements d'heure", () => {
    expect(parisTime(new Date("2027-03-27T23:30:00Z")).day).toBe("2027-03-28");
    expect(parisTime(new Date("2027-10-30T22:30:00Z")).day).toBe("2027-10-31");
    expect(parisTime(new Date("2027-10-31T22:30:00Z")).day).toBe("2027-10-31");
    expect(parisTime(new Date("2027-10-31T23:30:00Z")).day).toBe("2027-11-01");
  });

  it("range les clics dans le jour de Paris", async () => {
    const { wave } = await frozenWave(["a@example.test"]);
    f.exec("UPDATE comm_waves SET status='running' WHERE id=?", wave);
    const token = String(f.get("SELECT token FROM comm_links")?.token);
    for (const at of [
      "2027-03-27T23:30:00Z",
      "2027-10-30T22:30:00Z",
      "2027-10-31T22:30:00Z",
      "2027-10-31T23:30:00Z",
    ])
      await handleCampaignClick(
        f.db,
        new Request(`${COMM_ORIGIN}/m/c/${token}`),
        token,
        worker,
        new Date(at)
      );
    await Promise.all(pending);
    expect(f.all("SELECT day,raw_count FROM comm_link_clicks_daily ORDER BY day")).toEqual([
      { day: "2027-03-28", raw_count: 1 },
      { day: "2027-10-31", raw_count: 2 },
      { day: "2027-11-01", raw_count: 1 },
    ]);
  });

  it.each([
    ["2027-03-28", "2027-03-28T06:59:00Z", "2027-03-28T07:00:00Z"],
    ["2027-10-31", "2027-10-31T07:59:00Z", "2027-10-31T08:00:00Z"],
  ])("le moteur n'envoie qu'à 09:00 de Paris le %s", async (day, before, opening) => {
    const { wave } = await frozenWave();
    f.exec(
      "UPDATE comm_waves SET status='approved',approved_hash=frozen_hash,scheduled_at=?,deadline_at=? WHERE id=?",
      `${day}T00:00:00.000Z`,
      `${day}T23:59:00.000Z`,
      wave
    );
    f.realTrial(wave);
    f.gmail();
    f.exec("UPDATE comm_settings SET last_purge_day=?", day);
    const network = vi.fn<GmailFetch>(async () => Response.json({ id: newToken() }));
    const tick = (iso: string) =>
      runCampaignTick(f.db, {
        transport: new GmailTransport(network),
        getAccessToken: async () => "jeton-fictif",
        gmailConfigured: true,
        clock: () => new Date(iso),
      });
    await tick(before);
    expect(network).not.toHaveBeenCalled();
    await tick(opening);
    expect(network).toHaveBeenCalledTimes(3);
  });
});

describe("Moteur : deux passages concurrents avec le transport Gmail simulé", () => {
  it("n'envoie qu'une fois à chaque destinataire", async () => {
    const { wave } = await frozenWave();
    f.exec("UPDATE comm_waves SET status='approved',approved_hash=frozen_hash WHERE id=?", wave);
    f.realTrial(wave);
    f.gmail();
    let counter = 0;
    const network = vi.fn<GmailFetch>(async () => Response.json({ id: `gmail-${++counter}` }));
    const tick = () =>
      runCampaignTick(f.db, {
        transport: new GmailTransport(network),
        getAccessToken: async () => "jeton-fictif",
        gmailConfigured: true,
        clock: () => NOW,
      });
    await Promise.all([tick(), tick()]);
    const recipients = network.mock.calls.map(([, init]) => {
      const { raw } = JSON.parse(String(init?.body)) as { raw: string };
      return /^To: <(.+)>/m.exec(Buffer.from(raw, "base64url").toString())?.[1];
    });
    expect(network.mock.calls.every(([target]) => String(target).endsWith("/messages/send"))).toBe(
      true
    );
    expect(recipients.sort()).toEqual(["a@example.test", "b@example.test", "c@example.test"]);
    expect(f.get("SELECT count(*) AS n FROM comm_sends WHERE status='accepted'")?.n).toBe(3);
    expect(f.get("SELECT status FROM comm_waves WHERE id=?", wave)?.status).toBe("done");
  });
});

describe("Lignes à trancher dans une vague qui n'est plus active", () => {
  it("les signale dans l'aperçu et dans la vague, et une absence confirmée ne les remet pas en file", async () => {
    const { wave, campaign } = await frozenWave(["a@example.test"]);
    const old = new Date(NOW.getTime() - ONE_HOUR).toISOString();
    f.exec(
      "UPDATE comm_sends SET status='claimed',claimed_at=?,attempted_at=?,claim_token='x'",
      old,
      old
    );
    f.exec("UPDATE comm_waves SET status='expired' WHERE id=?", wave);
    const ctx: CommRequest = {
      db: f.db,
      request: new Request(COMM_ORIGIN),
      query: new URLSearchParams(),
      userId: 1,
      now: NOW,
      at: AT,
    };
    const summary = await overview(ctx);
    expect(summary.alerts[0]).toMatchObject({
      level: "error",
      message: expect.stringContaining("1 envoi à vérifier"),
      href: `/admin/communication/campagnes/${campaign}#validation`,
    });
    const detail = await getWave(ctx, wave);
    expect(detail.toResolve).toHaveLength(1);

    await resolveSend(
      f.db,
      wave,
      1,
      { sendId: detail.toResolve[0].sendId, outcome: "pending" },
      NOW
    );
    expect(f.get("SELECT status FROM comm_sends")?.status).toBe("expired");
    expect(f.get("SELECT status FROM comm_waves WHERE id=?", wave)?.status).toBe("expired");
    expect((await overview(ctx)).alerts.some((a) => a.message.includes("à vérifier"))).toBe(false);
  });
});

describe("Migration 0025 — droits d'opérateur résiduels", () => {
  it("retire les droits des comptes rétrogradés ou désactivés, garde les autres, et se rejoue sans effet", () => {
    const ids = [
      ["admin@example.test", "ADMIN", 1],
      ["super@example.test", "SUPER_ADMIN", 1],
      ["musicien@example.test", "MUSICIAN", 1],
      ["inactif@example.test", "ADMIN", 0],
    ].map(([email, role, active]) =>
      Number(
        f.exec("INSERT INTO users (email,role,is_active) VALUES (?,?,?)", email, role, active)
          .lastInsertRowid
      )
    );
    for (const id of ids) f.exec("INSERT OR IGNORE INTO comm_operators (user_id) VALUES (?)", id);
    const migration = readFileSync(
      "migrations/0025_revoke_stale_communication_operators.sql",
      "utf8"
    );
    f.sqlite.exec(migration);
    f.sqlite.exec(migration);
    expect(f.all("SELECT user_id FROM comm_operators ORDER BY user_id")).toEqual([
      { user_id: ids[0] },
      { user_id: ids[1] },
    ]);
    const audits = f.all(
      "SELECT user_id, action, entity_id, detail_json FROM comm_audit ORDER BY entity_id"
    );
    expect(audits).toEqual([
      { user_id: null, action: "operator_revoked_migration", entity_id: ids[2], detail_json: null },
      { user_id: null, action: "operator_revoked_migration", entity_id: ids[3], detail_json: null },
    ]);
  });
});
