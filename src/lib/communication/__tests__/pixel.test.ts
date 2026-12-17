// @vitest-environment node
import { Buffer } from "node:buffer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handleCampaignPreferences } from "@/app/api/communication-public";
import { runCampaignTick } from "../engine";
import { freezeWave } from "../freeze";
import { COMM_ORIGIN } from "../links";
import type { MailResult } from "../transport";
import { NOW, database } from "./db";

vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn() } }));

// Décision du président du 17/12/2026 : pixel d'ouverture sans consentement, sauf opposition.
let f: ReturnType<typeof database>;
afterEach(() => f.sqlite.close());

async function frozen(pixel: boolean) {
  f = database();
  const campaign = f.campaign();
  f.variant(campaign);
  f.contact("libre@example.test");
  f.contact("oppose@example.test", [], false);
  f.contact("tardif@example.test");
  if (pixel) f.exec("UPDATE comm_settings SET open_tracking_enabled=1");
  const wave = f.wave(campaign);
  await freezeWave(f.db, wave, 1, NOW);
  return wave;
}

const pixels = () =>
  Object.fromEntries(
    f
      .all("SELECT email_normalized AS e, open_token IS NOT NULL AS p FROM comm_sends ORDER BY e")
      .map((row) => [row.e, row.p])
  );

function htmlPart(mime: string): string {
  const part = mime.split(/Content-Type: text\/html[^\n]*\n/)[1] ?? "";
  const body = part.split(/\r?\n\r?\n/)[1]?.split(/\r?\n--/)[0] ?? "";
  return Buffer.from(body.replace(/\s+/g, ""), "base64").toString();
}

async function prefer(email: string, tracking: "yes" | "no") {
  const token = String(
    f.get("SELECT pref_token FROM comm_contacts WHERE email_normalized=?", email)?.pref_token
  );
  const request = new Request(`${COMM_ORIGIN}/preferences/${token}`, {
    method: "POST",
    body: new URLSearchParams({ newsletter: "yes", tracking }),
  });
  expect((await handleCampaignPreferences(f.db, request, token)).status).toBe(200);
}

describe("pixel d’ouverture sans consentement", () => {
  it("prévoit le pixel pour chaque contact au gel, sauf opposition, sans aucun consentement tracking", async () => {
    await frozen(true);
    expect(f.get("SELECT count(*) AS n FROM comm_consents WHERE purpose='tracking'")?.n).toBe(0);
    expect(pixels()).toEqual({
      "libre@example.test": 1,
      "oppose@example.test": 0,
      "tardif@example.test": 1,
    });
  });

  it("ne prévoit aucun pixel quand le réglage global est inactif", async () => {
    await frozen(false);
    expect(Object.values(pixels())).toEqual([0, 0, 0]);
  });

  it("vérifie l’opposition à l’envoi et permet de la lever depuis la page de préférences", async () => {
    const wave = await frozen(true);
    await prefer("tardif@example.test", "no");
    expect(
      f.get(
        "SELECT open_tracking_opt_out_at IS NOT NULL AS refus FROM comm_contacts WHERE email_normalized='tardif@example.test'"
      )?.refus
    ).toBe(1);
    f.exec("UPDATE comm_waves SET status='approved', approved_hash=frozen_hash");
    f.realTrial(wave);
    f.gmail();
    const accepted: MailResult = { kind: "accepted", messageId: "gmail-factice" };
    const send = vi.fn().mockResolvedValue(accepted);
    await runCampaignTick(f.db, {
      transport: { send },
      getAccessToken: vi.fn().mockResolvedValue("test-token"),
      gmailConfigured: true,
      clock: () => NOW,
    });
    const sent = Object.fromEntries(
      send.mock.calls.map(([{ raw }]) => {
        const mime = Buffer.from(raw, "base64url").toString();
        return [/^To: <?([^>\r\n]+)>?/m.exec(mime)?.[1], htmlPart(mime)];
      })
    );
    expect(Object.keys(sent).sort()).toEqual([
      "libre@example.test",
      "oppose@example.test",
      "tardif@example.test",
    ]);
    expect(sent["libre@example.test"]).toContain(`${COMM_ORIGIN}/m/o/`);
    expect(sent["oppose@example.test"]).not.toContain("/m/o/");
    expect(sent["tardif@example.test"]).not.toContain("/m/o/");
    expect(sent["libre@example.test"]).toContain("une image invisible");

    await prefer("oppose@example.test", "yes");
    expect(
      f.get(
        "SELECT open_tracking_opt_out_at FROM comm_contacts WHERE email_normalized='oppose@example.test'"
      )?.open_tracking_opt_out_at
    ).toBeNull();
  });
});
