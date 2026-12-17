// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { handleCommunicationApi } from "@/app/api/admin/communication";
import { database, AT } from "@/lib/communication/__tests__/db";

const url = "https://example.test/api/admin/communication";
const oldDb = env.DB;
let f: ReturnType<typeof database>;
let admin: number;

beforeEach(() => {
  f = database();
  Object.assign(env, { DB: f.db });
  admin = Number(
    f.exec("INSERT INTO users(email,role) VALUES ('operateur@example.test','ADMIN')")
      .lastInsertRowid
  );
  f.exec("INSERT INTO comm_operators (user_id) VALUES (?)", admin);
  f.exec(
    "INSERT INTO sessions (session_id,user_id,expires_at) VALUES ('operateur-test',?,'2099-12-31T00:00:00.000Z')",
    admin
  );
});
afterEach(() => {
  f.sqlite.close();
  Object.assign(env, { DB: oldDb });
});

async function call(method: string, path: string, input?: unknown, session = "operateur-test") {
  const response = await handleCommunicationApi(
    new Request(`${url}${path}`, {
      method,
      headers: { Cookie: `admin_session=${session}`, "Content-Type": "application/json" },
      body: input === undefined ? undefined : JSON.stringify(input),
    })
  );
  return { status: response.status, data: await response.json() };
}

describe("API admin Communication", () => {
  it("recherche les adresses par POST, retire les exclusions de campagne et regroupe les liens par clé", async () => {
    f.contact("correspondance@example.test", ["club"]);
    f.contact("exclusion@example.test", ["club"]);
    expect((await call("GET", "/contacts?q=correspondance")).status).toBe(400);
    expect((await call("GET", "/suppressions?q=")).status).toBe(400);
    expect(
      await call("POST", "/contacts/search", { q: "correspondance@example.test", tag: "club" })
    ).toMatchObject({
      status: 200,
      data: { total: 1, items: [{ email: "correspondance@example.test" }] },
    });
    f.exec("INSERT INTO comm_suppressions VALUES ('bloc@example.test','manual',?,'test',NULL)", AT);
    expect(await call("POST", "/suppressions/search", { q: "bloc" })).toMatchObject({
      status: 200,
      data: { total: 1, items: [{ email: "bloc@example.test" }] },
    });
    const campaign = f.campaign();
    f.variant(campaign, 1);
    f.variant(campaign, 2);
    f.exec(
      "INSERT INTO comm_campaign_exclusions VALUES (?,'exclusion@example.test','test',?)",
      campaign,
      AT
    );
    expect(
      await call("POST", "/segments/preview", { tagsAny: ["club"], campaignId: campaign })
    ).toMatchObject({
      status: 200,
      data: { eligible: 1, sample: [{ email: "correspondance@example.test" }] },
    });
    const wave = f.wave(campaign);
    expect((await call("POST", `/waves/${wave}/freeze`)).status).toBe(200);
    f.exec(
      "INSERT INTO comm_link_clicks_daily SELECT id,'2027-01-15',3,2 FROM comm_links WHERE link_key='bouton'"
    );
    expect(await call("GET", `/stats?campaignId=${campaign}`)).toMatchObject({
      status: 200,
      data: {
        byVariant: [{ campaignName: "Campagne" }, { campaignName: "Campagne" }],
        byLink: [{ linkKey: "bouton", raw: 6, filtered: 4 }],
      },
    });
  });

  it("ne crée pas de consentement lorsque l’accord importé a plus de trois ans", async () => {
    expect(
      await call("POST", "/import", {
        contacts: [
          {
            email: "ancien-accord@example.test",
            source: "Test",
            consent: {
              purpose: "newsletter",
              grantedAt: "2000-01-01T00:00:00.000Z",
              source: "Test",
              proof: "Accord ancien",
            },
          },
        ],
      })
    ).toMatchObject({
      status: 200,
      data: {
        consentsAdded: 0,
        skipped: [{ line: 1, reason: "accord de plus de 3 ans, non importé" }],
      },
    });
    expect(f.count("comm_consents")).toBe(0);
  });
  it("exige un opérateur sauf pour /me et redirige si Gmail n’est pas configuré", async () => {
    const another = Number(
      f.exec("INSERT INTO users(email,role) VALUES ('autre@example.test','SUPER_ADMIN')")
        .lastInsertRowid
    );
    f.exec(
      "INSERT INTO sessions (session_id,user_id,expires_at) VALUES ('autre-test',?,'2099-12-31T00:00:00.000Z')",
      another
    );
    expect(await call("GET", "/me", undefined, "autre-test")).toMatchObject({
      status: 200,
      data: { isOperator: false },
    });
    expect((await call("GET", "/settings", undefined, "autre-test")).status).toBe(403);
    expect((await call("GET", "/settings", undefined, "inconnu")).status).toBe(403);
    const response = await handleCommunicationApi(
      new Request(`${url}/gmail/connect`, { headers: { Cookie: "admin_session=operateur-test" } })
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(
      "/admin/communication/reglages?gmail=erreur&raison=non_configure"
    );
  });

  it("refuse les réglages hors bornes et les retours chariot, puis arrête la file en un batch", async () => {
    for (const input of [
      { batchSize: 21 },
      { dailyCap: 501 },
      { senderNameDefault: "Dupont\r\nX: oui" },
      { windowStart: "22:00" },
    ]) {
      expect((await call("PUT", "/settings", input)).status).toBe(400);
    }
    expect(
      await call("PUT", "/settings", { mode: "on", testRecipient: " TEST@EXAMPLE.TEST " })
    ).toMatchObject({
      status: 200,
      data: { mode: "on", effectiveMode: "off", testRecipient: "test@example.test" },
    });
    const id = f.wave(f.campaign());
    f.exec("UPDATE comm_waves SET status='running' WHERE id=?", id);
    expect(await call("POST", "/stop")).toEqual({ status: 200, data: { pausedWaves: 1 } });
    expect(f.get("SELECT status FROM comm_waves")?.status).toBe("paused");
    expect((await call("GET", "/audit")).data).toMatchObject({ total: 2 });
    expect(JSON.stringify(f.all("SELECT * FROM comm_audit"))).not.toContain("test@example.test");
  });

  it("filtre les contacts par consentement newsletter, expose les tags et pagine les oppositions", async () => {
    const id = f.contact("accord@example.test", ["rencontre_2026_presence"], true);
    const withdrawn = f.contact("retrait@example.test");
    f.exec("UPDATE comm_consents SET withdrawn_at=? WHERE contact_id=?", AT, withdrawn);
    const none = f.contact("aucun@example.test", [], true);
    f.exec("DELETE FROM comm_consents WHERE contact_id=? AND purpose='newsletter'", none);
    for (const [consent, address] of [
      ["granted", "accord@example.test"],
      ["withdrawn", "retrait@example.test"],
      ["none", "aucun@example.test"],
    ]) {
      expect(await call("GET", `/contacts?consent=${consent}`)).toMatchObject({
        status: 200,
        data: {
          items: [{ email: address }],
          pageSize: 50,
          tags: [{ tag: "rencontre_2026_presence", count: 1 }],
        },
      });
    }
    expect(
      (await call("PATCH", `/contacts/${id}`, { notes: "Note de test", tags: ["club"] })).status
    ).toBe(200);
    expect(
      (
        await call("POST", `/contacts/${id}/consent`, {
          purpose: "tracking",
          action: "withdraw",
          proof: "Demande de test",
        })
      ).data
    ).toMatchObject({ tracking: "withdrawn", newsletter: "granted" });
    expect(
      (
        await call("POST", "/suppressions", {
          email: " ACCORD@EXAMPLE.TEST ",
          reason: "manual",
          source: "Test",
        })
      ).status
    ).toBe(200);
    expect((await call("GET", "/suppressions")).data).toMatchObject({
      total: 1,
      pageSize: 50,
      items: [{ email: "accord@example.test", reason: "manual", source: "Test", note: null }],
    });
    expect((await call("DELETE", "/suppressions/accord%40example.test")).status).toBe(404);
    expect(await call("POST", "/suppressions/remove", { email: " ACCORD@EXAMPLE.TEST " })).toEqual({
      status: 200,
      data: { ok: true },
    });
  });

  it("importe en simulation puis en réel, rapproche le CRM et ignore les accords anciens", async () => {
    const id = f.contact("ancien@example.test");
    f.exec(
      "UPDATE comm_consents SET withdrawn_at='2027-01-16T12:00:00.000Z' WHERE contact_id=?",
      id
    );
    const data = {
      contacts: [
        {
          email: " NOUVEAU@EXAMPLE.TEST ",
          firstName: "Nouveau",
          tags: ["club"],
          source: "Test",
          consent: { purpose: "newsletter", grantedAt: AT, source: "Test", proof: "Accord fictif" },
        },
        {
          email: "ancien@example.test",
          source: "Test",
          consent: {
            purpose: "newsletter",
            grantedAt: AT,
            source: "Test",
            proof: "Accord fictif antérieur",
          },
        },
        { email: "adresse-invalide", source: "Test" },
      ],
      suppressions: [{ email: "bloque@example.test", reason: "manual", source: "Test" }],
      structures: [
        { name: "Cercle d’Été", city: "Sucy-en-Brie", kind: "club", participants: { "2026": 8 } },
      ],
    };
    expect(await call("POST", "/import?dryRun=1", data)).toMatchObject({
      status: 200,
      data: {
        dryRun: true,
        contactsCreated: 1,
        consentsAdded: 1,
        structuresCreated: 1,
        suppressionsAdded: 1,
        skipped: expect.arrayContaining([
          { line: 3, reason: expect.any(String) },
          { line: 2, reason: expect.any(String) },
        ]),
      },
    });
    expect(f.count("comm_audit")).toBe(0);
    expect(await call("POST", "/import?dryRun=0", data)).toMatchObject({
      status: 200,
      data: { contactsCreated: 1, consentsAdded: 1, structuresCreated: 1 },
    });
    expect(await call("POST", "/import?dryRun=0", data)).toMatchObject({
      status: 200,
      data: {
        contactsCreated: 0,
        contactsUpdated: 0,
        consentsAdded: 0,
        structuresCreated: 0,
        structuresUpdated: 0,
        suppressionsAdded: 0,
      },
    });
    expect(
      await call("POST", "/import", {
        structures: [
          {
            name: "Cercle d ete",
            city: "Sucy en brie",
            participants: { "2027": 10 },
            email: "club@example.test",
          },
        ],
      })
    ).toMatchObject({ status: 200, data: { structuresUpdated: 1 } });
    expect(
      await call("POST", "/import", {
        structures: [{ name: "Cercle renommé", email: "club@example.test" }],
      })
    ).toMatchObject({ status: 200, data: { structuresUpdated: 1 } });
    expect((await call("GET", "/structures")).data).toMatchObject([
      { name: "Cercle renommé", kind: "club", participants: { "2026": 8, "2027": 10 } },
    ]);
    expect(JSON.stringify(f.all("SELECT * FROM comm_audit"))).not.toContain("@example.test");
  });

  it("synchronise la preuve, le pointage et le retrait des réservations sans les dupliquer", async () => {
    const event = "rencontre-harmonies-2026";
    const rs = Number(
      f.exec(
        `INSERT INTO free_reservations (event_slug,email_normalized,party_size,newsletter_opt_in,newsletter_consent_at,consent_text_version)
      VALUES (?,'presence@example.test',1,1,?,'v1')`,
        event,
        AT
      ).lastInsertRowid
    );
    f.exec(
      "INSERT INTO free_reservation_checkins (event_slug,reservation_id,delta,op_id) VALUES (?,?,1,'pointage-fictif')",
      event,
      rs
    );
    f.exec(
      `INSERT INTO free_reservations (event_slug,email_normalized,party_size,newsletter_opt_in,newsletter_consent_at,consent_text_version)
      VALUES (?,'reservation@example.test',1,1,?,'v1')`,
      event,
      AT
    );
    const withdrawn = f.contact("retrait@example.test");
    f.exec(`INSERT INTO free_reservations (event_slug,email_normalized,party_size,status,unsubscribed_at)
      VALUES ('une-autre-edition','retrait@example.test',1,'cancelled','2027-01-20T12:00:00.000Z')`);
    expect(await call("POST", "/sync-reservations?dryRun=1")).toMatchObject({
      status: 200,
      data: { contactsCreated: 2, consentsAdded: 2, suppressionsAdded: 1 },
    });
    expect(await call("POST", "/sync-reservations")).toMatchObject({
      status: 200,
      data: { contactsCreated: 2, consentsAdded: 2, suppressionsAdded: 1 },
    });
    expect(await call("POST", "/sync-reservations")).toMatchObject({
      status: 200,
      data: { contactsCreated: 0, contactsUpdated: 0, consentsAdded: 0, suppressionsAdded: 0 },
    });
    expect(
      f.get(
        "SELECT proof,source,text_version FROM comm_consents WHERE proof IS NOT NULL AND granted_at=? ORDER BY id LIMIT 1",
        AT
      )
    ).toMatchObject({
      proof: `Réservation n°${rs} · version v1`,
      source: `Réservation site ${event}`,
      text_version: "v1",
    });
    expect(
      f.get("SELECT withdrawn_at FROM comm_consents WHERE contact_id=?", withdrawn)?.withdrawn_at
    ).toBe("2027-01-20T12:00:00.000Z");
    expect((await call("GET", "/contacts?tag=rencontre_2026_presence")).data).toMatchObject({
      total: 1,
      items: [{ email: "presence@example.test" }],
    });
    expect((await call("GET", "/contacts?tag=rencontre_2026_reservation")).data).toMatchObject({
      total: 1,
      items: [{ email: "reservation@example.test" }],
    });
  });

  it("valide le CRM, les segments et les liens du calendrier", async () => {
    const result = await call("POST", "/structures", {
      name: "Gym fictive",
      kind: "club",
      relaySlug: "gym-fictive",
    });
    expect(result.status).toBe(200);
    const id = (result.data as { id: number }).id;
    expect((await call("PATCH", `/structures/${id}`, { relaySlug: "/invalide" })).status).toBe(400);
    expect(
      (await call("PATCH", `/structures/${id}`, { relayTargetUrl: "http://example.test" })).status
    ).toBe(400);
    expect(
      (
        await call("PATCH", `/structures/${id}`, {
          pipelineStatus: "a_contacter",
          nextActionAt: AT,
          nextAction: "Relancer",
        })
      ).status
    ).toBe(200);
    expect((await call("GET", "/calendar?from=2027-01-01&to=2027-02-01")).data).toMatchObject([
      { kind: "action_crm", href: `/admin/communication/structures#${id}` },
    ]);
    const segment = await call("POST", "/segments", {
      name: "Clubs",
      definition: { tagsAny: ["club"] },
    });
    expect(segment.status).toBe(200);
    const segmentId = (segment.data as { id: number }).id;
    expect(
      (
        await call("PUT", `/segments/${segmentId}`, {
          name: "Clubs et partenaires",
          definition: { tagsAny: ["club", "partenaire"] },
        })
      ).status
    ).toBe(200);
    expect((await call("DELETE", `/segments/${segmentId}`)).status).toBe(200);
  });

  it("préserve le parent omis et remet l’approbation à zéro avec l’édition d’une variante", async () => {
    const campaign = f.campaign();
    const variant = f.variant(campaign);
    const parent = f.wave(campaign);
    f.contact("contact@example.test");
    f.exec("UPDATE comm_settings SET mode='test'");
    expect((await call("POST", `/waves/${parent}/freeze`)).status).toBe(200);
    const test = await call("POST", `/waves/${parent}/test`);
    expect(test.status).toBe(200);
    const hash = (test.data as { wave: { frozenHash: string } }).wave.frozenHash;
    expect(test.data).toMatchObject({ wave: { testedMatches: true, testedReal: false } });
    expect((await call("POST", `/waves/${parent}/approve`, { frozenHash: hash })).status).toBe(409);
    const child = f.wave(campaign, parent);
    expect(
      await call("PUT", `/waves/${child}`, {
        name: "Relance",
        kind: "relance",
        scheduledAt: AT,
        deadlineAt: "2027-02-01T12:00:00.000Z",
      })
    ).toMatchObject({ status: 200 });
    expect(f.get("SELECT parent_wave_id FROM comm_waves WHERE id=?", child)?.parent_wave_id).toBe(
      parent
    );
    const data = {
      name: "Public",
      templateKey: "annonce",
      subject: "Objet",
      preheader: "",
      senderName: "Harmonie",
      priority: 1,
      fields: {},
      links: {},
      segment: {},
    };
    expect(
      (await call("PUT", `/variants/${variant}`, { ...data, subject: "Objet\r\nX: valeur" })).status
    ).toBe(400);
    expect((await call("PUT", `/variants/${variant}`, data)).status).toBe(200);
    expect(
      f.get("SELECT status,frozen_hash,approved_hash FROM comm_waves WHERE id=?", parent)
    ).toEqual({ status: "draft", frozen_hash: null, approved_hash: null });
    expect(f.count("comm_sends")).toBe(0);
  });

  it("ajoute une variante et rend les aperçus sans transformer un lien en suivi", async () => {
    const campaign = f.campaign();
    f.contact("apercu@example.test");
    const content = {
      templateKey: "sucy-dansant-2027-adherents",
      preheader: "Aperçu",
      fields: {},
      links: { reserver: "https://example.test/reserver?a=1&b=2" },
    };
    expect(await call("POST", "/templates/preview", content)).toMatchObject({
      status: 200,
      data: { text: expect.stringContaining("https://example.test/reserver?a=1&b=2") },
    });
    expect(
      await call("POST", `/campaigns/${campaign}/variants`, {
        ...content,
        name: "Test",
        subject: "Objet",
        senderName: "Harmonie",
        priority: 1,
        segment: {},
      })
    ).toMatchObject({ status: 200, data: { variants: 1 } });
    const id = f.wave(campaign);
    const frozen = await call("POST", `/waves/${id}/freeze`);
    const version = (frozen.data as { wave: { versions: { id: number }[] } }).wave.versions[0].id;
    const preview = await call("GET", `/waves/${id}/preview/${version}`);
    expect(preview).toMatchObject({
      status: 200,
      data: {
        html: expect.stringContaining("https://example.test/reserver?a=1&amp;b=2"),
        text: expect.stringContaining("https://example.test/reserver?a=1&b=2"),
      },
    });
    expect(JSON.stringify(preview.data)).not.toMatch(/\/m\/[co]\//);
  });
});
