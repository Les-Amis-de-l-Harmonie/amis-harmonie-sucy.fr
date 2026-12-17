// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Buffer } from "node:buffer";
import { runCampaignTick } from "../engine";
import { freezeWave } from "../freeze";
import { GmailRefreshAuthError } from "../gmail";
import { purgeCommunication } from "../purge";
import { resolveSend } from "../transitions";
import { classifyGmail } from "../transport";
import type { MailResult } from "../transport";
import { unsubscribe } from "../unsubscribe";
import { AT, NOW, ONE_HOUR, database } from "./db";

let f: ReturnType<typeof database>;
let w: number;
const accepted: MailResult = { kind: "accepted", messageId: "gmail-factice" };
async function tick(
  send = vi.fn().mockResolvedValue(accepted),
  token = vi.fn().mockResolvedValue("test-token"),
  now = NOW
) {
  await runCampaignTick(f.db, {
    transport: { send },
    getAccessToken: token,
    gmailConfigured: true,
    clock: () => now,
  });
  return send;
}

beforeEach(async () => {
  f = database();
  const campaign = f.campaign();
  f.variant(campaign);
  f.contact("a@example.test");
  f.contact("b@example.test");
  f.contact("c@example.test");
  w = f.wave(campaign);
  await freezeWave(f.db, w, 1, NOW);
  f.exec("UPDATE comm_waves SET status='approved', approved_hash=frozen_hash");
  f.realTrial(w);
  f.gmail();
});
afterEach(() => f.sqlite.close());

describe("passage des campagnes", () => {
  it("en mode off, même une vague due et essayée réellement ne provoque aucun appel", async () => {
    f.exec("UPDATE comm_settings SET mode='off'");
    const send = vi.fn();
    const token = vi.fn();
    await tick(send, token);
    expect(token).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(f.get("SELECT status FROM comm_waves WHERE id=?", w)?.status).toBe("approved");
  });
  it("ne rafraîchit le jeton qu’en présence d’une vague due et essayée réellement", async () => {
    const send = vi.fn();
    const token = vi.fn().mockResolvedValue("test-token");
    f.exec("UPDATE comm_waves SET scheduled_at='2027-01-15T18:00:00.000Z'");
    await tick(send, token);
    f.exec("UPDATE comm_waves SET scheduled_at='2027-01-15T10:00:00.000Z',status='running'");
    f.exec("UPDATE comm_test_sends SET transport='simulated'");
    await tick(send, token);
    expect(token).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(f.get("SELECT COUNT(*) AS n FROM comm_sends WHERE status='pending'")?.n).toBe(3);
  });
  it("deux passages concurrents ne réservent jamais le même destinataire", async () => {
    const send = vi.fn().mockResolvedValue(accepted);
    await Promise.all([tick(send), tick(send)]);
    expect(send).toHaveBeenCalledTimes(3);
    const mimes = send.mock.calls.map(([{ raw }]) => Buffer.from(raw, "base64url").toString());
    expect(new Set(mimes.map((mime) => /^To: (.+)$/m.exec(mime)?.[1])).size).toBe(3);
    expect(f.get("SELECT status FROM comm_waves WHERE id=?", w)?.status).toBe("done");
  });

  it("respecte le plafond exact : juste dans les 24 h compte, exactement à J-1 ne compte pas", async () => {
    f.exec("UPDATE comm_settings SET daily_cap=2");
    f.exec(
      `UPDATE comm_sends SET status='accepted', claimed_at=? WHERE email_normalized='a@example.test'`,
      new Date(NOW.getTime() - 24 * ONE_HOUR + 1).toISOString()
    );
    f.exec(
      `UPDATE comm_sends SET status='accepted', claimed_at=? WHERE email_normalized='b@example.test'`,
      new Date(NOW.getTime() - 24 * ONE_HOUR).toISOString()
    );
    const send = vi.fn().mockResolvedValue(accepted);
    await Promise.all([tick(send), tick(send)]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(f.get("SELECT count(*) AS n FROM comm_sends WHERE status='accepted'")?.n).toBe(3);
  });

  it("contrôle le désabonnement entre le gel et la réservation", async () => {
    const token = String(
      f.get("SELECT unsub_token FROM comm_sends WHERE email_normalized='a@example.test'")
        ?.unsub_token
    );
    const auth = vi.fn(async () => {
      await unsubscribe(f.db, token, NOW);
      return "test-token";
    });
    const send = await tick(undefined, auth);
    expect(send).toHaveBeenCalledTimes(2);
    expect(
      f.get("SELECT status,excluded_reason FROM comm_sends WHERE email_normalized='a@example.test'")
    ).toEqual({ status: "excluded", excluded_reason: "suppressed" });
  });

  it("429 et 403 de quota repassent la ligne en attente et mettent la vague en pause", async () => {
    expect(classifyGmail({ status: 403, reasons: ["userRateLimitExceeded"] }).kind).toBe("quota");
    const send = await tick(vi.fn().mockResolvedValue(classifyGmail({ status: 429 })));
    expect(send).toHaveBeenCalledTimes(1);
    expect(f.get("SELECT status,block_reason FROM comm_waves")).toEqual({
      status: "paused",
      block_reason: "gmail_quota",
    });
    expect(
      f.get("SELECT status, claim_token FROM comm_sends WHERE email_normalized='a@example.test'")
    ).toEqual({ status: "pending", claim_token: null });
    expect(await tick()).not.toHaveBeenCalled();
  });

  it("un 401 à l’obtention du jeton marque l’authentification et met en pause sans toucher la file", async () => {
    const before = f.all("SELECT * FROM comm_sends");
    const send = await tick(undefined, vi.fn().mockRejectedValue(new GmailRefreshAuthError()));
    expect(send).not.toHaveBeenCalled();
    expect(f.get("SELECT auth_failed_at FROM comm_gmail_credentials")?.auth_failed_at).toBe(AT);
    expect(f.get("SELECT status FROM comm_waves")?.status).toBe("paused");
    expect(f.all("SELECT * FROM comm_sends")).toEqual(before);
  });

  it("saute un passage sans mettre la connexion en défaut si le jeton est indisponible", async () => {
    const before = f.all("SELECT * FROM comm_sends");
    for (const token of [
      vi.fn().mockResolvedValue(null),
      vi.fn().mockRejectedValue(new Error("Réseau indisponible")),
    ]) {
      const send = await tick(undefined, token);
      expect(send).not.toHaveBeenCalled();
      expect(f.get("SELECT auth_failed_at FROM comm_gmail_credentials")?.auth_failed_at).toBeNull();
      expect(f.get("SELECT status FROM comm_waves")?.status).toBe("approved");
      expect(f.all("SELECT * FROM comm_sends")).toEqual(before);
    }
  });

  it("un 401 après réservation repasse la ligne en attente et verrouille le mode on", async () => {
    await tick(vi.fn().mockResolvedValue(classifyGmail({ status: 401 })));
    expect(f.get("SELECT auth_failed_at FROM comm_gmail_credentials")?.auth_failed_at).toBe(AT);
    expect(f.get("SELECT status FROM comm_waves")?.status).toBe("paused");
    expect(
      f.get("SELECT status FROM comm_sends WHERE email_normalized='a@example.test'")?.status
    ).toBe("pending");
    expect(await tick()).not.toHaveBeenCalled();
  });

  it("un délai rend la ligne incertaine, bloque la vague et interdit le renvoi automatique", async () => {
    const send = await tick(
      vi.fn().mockRejectedValue(new globalThis.DOMException("Délai dépassé", "TimeoutError"))
    );
    expect(send).toHaveBeenCalledTimes(1);
    expect(
      f.get("SELECT status FROM comm_sends WHERE email_normalized='a@example.test'")?.status
    ).toBe("uncertain");
    expect(f.get("SELECT status FROM comm_waves")?.status).toBe("blocked");
    expect(await tick()).not.toHaveBeenCalled();
    const sendId = Number(f.get("SELECT id FROM comm_sends WHERE status='uncertain'")?.id);
    await expect(resolveSend(f.db, w, 1, { sendId, outcome: "pending" }, NOW)).rejects.toThrow(
      /quinze minutes/
    );
    await resolveSend(
      f.db,
      w,
      1,
      { sendId, outcome: "pending" },
      new Date(NOW.getTime() + ONE_HOUR / 4)
    );
    expect(f.get("SELECT status FROM comm_waves")?.status).toBe("running");
  });

  it("deux erreurs 400 visant le destinataire déclenchent le disjoncteur", async () => {
    const send = await tick(
      vi.fn().mockResolvedValue(classifyGmail({ status: 400, invalidRecipient: true }))
    );
    expect(send).toHaveBeenCalledTimes(2);
    expect(f.get("SELECT count(*) AS n FROM comm_sends WHERE status='refused'")?.n).toBe(2);
    expect(f.get("SELECT status,block_reason FROM comm_waves")).toEqual({
      status: "paused",
      block_reason: "recipient_circuit_breaker",
    });
  });

  it("expire à l’échéance même en mode off, seulement sur les lignes en attente", async () => {
    f.exec("UPDATE comm_settings SET mode='off'");
    f.exec("UPDATE comm_waves SET deadline_at=?", AT);
    f.exec("UPDATE comm_sends SET status='accepted' WHERE email_normalized='a@example.test'");
    expect(await tick()).not.toHaveBeenCalled();
    expect(f.get("SELECT status FROM comm_waves")?.status).toBe("expired");
    expect(f.get("SELECT count(*) AS n FROM comm_sends WHERE status='expired'")?.n).toBe(2);
  });

  it.each(["pending", "claimed", "uncertain"])(
    "ne termine pas la vague tant qu’une ligne est %s",
    async (status) => {
      f.exec("UPDATE comm_waves SET status='running'");
      f.exec("UPDATE comm_sends SET status='accepted',claimed_at=?", AT);
      f.exec("UPDATE comm_sends SET status=? WHERE email_normalized='a@example.test'", status);
      f.exec("UPDATE comm_settings SET daily_cap=2");
      expect(await tick()).not.toHaveBeenCalled();
      expect(f.get("SELECT status FROM comm_waves")?.status).not.toBe("done");
    }
  );

  it("bloque une réservation de plus de dix minutes sans la réessayer", async () => {
    f.exec("UPDATE comm_waves SET status='running'");
    f.exec(
      "UPDATE comm_sends SET status='claimed',claimed_at=? WHERE email_normalized='a@example.test'",
      new Date(NOW.getTime() - 600_001).toISOString()
    );
    expect(await tick()).not.toHaveBeenCalled();
    expect(f.get("SELECT status,block_reason FROM comm_waves")).toEqual({
      status: "blocked",
      block_reason: "stale_claim",
    });
  });

  it("purge de manière idempotente, conserve l’opposition et trace uniquement des comptes", async () => {
    const old = "2021-01-01T11:00:00.000Z";
    f.exec("UPDATE comm_waves SET status='done',updated_at=?", old);
    f.exec("UPDATE comm_contacts SET last_interaction_at=?", old);
    f.exec("UPDATE comm_settings SET mode='off', last_purge_day=NULL");
    f.exec("INSERT INTO comm_suppressions VALUES ('a@example.test','manual',?,'test',NULL)", old);
    const results = await Promise.all([
      purgeCommunication(f.db, NOW),
      purgeCommunication(f.db, NOW),
    ]);
    expect(results.sort()).toEqual([false, true]);
    expect(f.count("comm_contacts")).toBe(0);
    expect(f.count("comm_sends")).toBe(3);
    expect(
      f.get("SELECT email_normalized, contact_id, unsub_token, open_token FROM comm_sends LIMIT 1")
    ).toEqual({ email_normalized: null, contact_id: null, unsub_token: null, open_token: null });
    expect(f.count("comm_suppressions")).toBe(1);
    const audit = f.all("SELECT detail_json FROM comm_audit WHERE action='purge'");
    expect(audit).toHaveLength(1);
    expect(JSON.parse(String(audit[0].detail_json))).toMatchObject({ sends: 3, contacts: 3 });
  });
});
