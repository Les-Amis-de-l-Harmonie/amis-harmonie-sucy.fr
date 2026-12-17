// @vitest-environment node
import { Buffer } from "node:buffer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  disconnectGmail,
  finishGmail,
  startGmail,
} from "@/app/api/admin/communication/gmail-oauth";
import type { CommRequest } from "@/app/api/admin/communication/common";
import { freezeWave } from "../freeze";
import {
  getGmailAccessToken,
  GmailRefreshAuthError,
  GmailTransport,
  revokeGmailToken,
} from "../gmail";
import type { GmailFetch } from "../gmail";
import { decryptRefreshToken, readGmailConfig } from "../gmail-secrets";
import { testWave } from "../test-send";
import { approveWave } from "../transitions";
import { GMAIL_SEND_SCOPE, readCommSettings } from "../settings";
import { sendWithTimeout } from "../transport";
import { AT, database, NOW, realTrialMigration } from "./db";

const config = readGmailConfig({
  GOOGLE_OAUTH_CLIENT_ID: "client-fictif",
  GOOGLE_OAUTH_CLIENT_SECRET: "secret-fictif",
  COMM_TOKEN_KEY: Buffer.alloc(32, 1).toString("base64url"),
})!;
const oauthBase = "https://amis-harmonie-sucy.fr/api/admin/communication/gmail";
const gmailAddress = "communication@amis-harmonie-sucy.fr";
let f: ReturnType<typeof database>;
beforeEach(() => {
  f = database();
});
afterEach(() => {
  f.sqlite.close();
});

function context(request: Request): CommRequest {
  return {
    request,
    db: f.db,
    userId: 1,
    sessionId: "session-fictive",
    gmail: config,
    now: NOW,
    at: AT,
    query: new URL(request.url).searchParams,
  };
}

async function authorization(origin = oauthBase) {
  const response = await startGmail(context(new Request(`${origin}/connect`)));
  const auth = new URL(response.headers.get("Location")!);
  const cookie = response.headers.get("Set-Cookie")!;
  const callback = new URL(`${origin}/callback`);
  callback.search = new URLSearchParams({
    state: auth.searchParams.get("state")!,
    code: "code-fictif",
  }).toString();
  const ctx = context(new Request(callback, { headers: { Cookie: cookie.split(";")[0] } }));
  return { auth, cookie, ctx };
}

function tokenResponse(nonce: string, email = gmailAddress, verified = true) {
  const claims = Buffer.from(
    JSON.stringify({
      iss: "https://accounts.google.com",
      aud: config.clientId,
      exp: NOW.getTime() / 1000 + 300,
      nonce,
      email,
      email_verified: verified,
    })
  ).toString("base64url");
  return Response.json({
    id_token: `a.${claims}.c`,
    refresh_token: "refresh-fictif",
    scope: `openid email ${GMAIL_SEND_SCOPE}`,
  });
}

describe("connexion Gmail", () => {
  it("ignore les espaces en bordure des trois secrets de configuration", () => {
    expect(
      readGmailConfig({
        GOOGLE_OAUTH_CLIENT_ID: " client-fictif\n",
        GOOGLE_OAUTH_CLIENT_SECRET: "\tsecret-fictif ",
        COMM_TOKEN_KEY: ` ${Buffer.alloc(32, 1).toString("base64")}\r\n`,
      })
    ).toEqual(config);
  });

  it("signe le state et impose la bonne session, le cookie et le délai de dix minutes", async () => {
    const { auth, cookie, ctx } = await authorization();
    expect(auth.origin).toBe("https://accounts.google.com");
    expect(Object.fromEntries(auth.searchParams)).toMatchObject({
      scope: `openid email ${GMAIL_SEND_SCOPE}`,
      access_type: "offline",
      prompt: "consent",
      login_hint: gmailAddress,
      redirect_uri: `${oauthBase}/callback`,
    });
    expect(cookie).toMatch(/HttpOnly; SameSite=Lax; Max-Age=600; Secure/);
    const network = vi.fn();
    const modified = new URLSearchParams(ctx.query);
    modified.set("state", `${modified.get("state")}x`);
    for (const invalid of [
      { ...ctx, sessionId: "autre-session" },
      { ...ctx, userId: 2 },
      { ...ctx, query: modified },
      { ...ctx, now: new Date(NOW.getTime() + 600_000) },
      { ...ctx, request: new Request(ctx.request.url) },
    ]) {
      expect((await finishGmail(invalid, network)).headers.get("Location")).toContain(
        "raison=etat_invalide"
      );
    }
    expect(network).not.toHaveBeenCalled();
    const local = await authorization("http://127.0.0.1:5178/api/admin/communication/gmail");
    expect(local.auth.searchParams.get("redirect_uri")).toBe(
      "http://127.0.0.1:5178/api/admin/communication/gmail/callback"
    );
    expect(local.cookie).not.toContain("; Secure");
  });

  it("refuse le mauvais compte, le compte non vérifié et un jeton d’identité d’un autre flux", async () => {
    const { auth, ctx } = await authorization();
    const nonce = auth.searchParams.get("nonce")!;
    for (const response of [
      tokenResponse(nonce, "autre@example.test"),
      tokenResponse(nonce, gmailAddress, false),
      tokenResponse("inattendu"),
    ]) {
      const result = await finishGmail(ctx, vi.fn().mockResolvedValue(response));
      expect(result.headers.get("Location")).toContain("raison=compte_inattendu");
      expect(f.count("comm_gmail_credentials")).toBe(0);
    }
  });

  it("échange le code, chiffre le jeton, efface la panne, rafraîchit puis révoque la connexion", async () => {
    f.gmail();
    f.exec("UPDATE comm_gmail_credentials SET auth_failed_at=?", AT);
    const { auth, ctx } = await authorization();
    const exchange = vi.fn().mockResolvedValue(tokenResponse(auth.searchParams.get("nonce")!));
    const result = await finishGmail(ctx, exchange);
    expect(result.headers.get("Location")).toBe("/admin/communication/reglages?gmail=connecte");
    expect(exchange).toHaveBeenCalledWith(
      "https://oauth2.googleapis.com/token",
      expect.objectContaining({ method: "POST", redirect: "manual" })
    );
    expect(exchange.mock.calls[0][1].body.get("code")).toBe("code-fictif");
    const row = f.get("SELECT refresh_token_enc,auth_failed_at FROM comm_gmail_credentials")!;
    const encrypted = String(row.refresh_token_enc);
    expect(encrypted).not.toContain("refresh-fictif");
    expect(row.auth_failed_at).toBeNull();
    expect(await decryptRefreshToken(config, gmailAddress, encrypted)).toBe("refresh-fictif");
    await expect(decryptRefreshToken(config, "autre@example.test", encrypted)).rejects.toThrow();
    expect(await readCommSettings(f.db, true)).toMatchObject({
      effectiveMode: "on",
      gmail: { connected: true, authFailedAt: null },
    });
    const refresh = vi.fn().mockResolvedValue(Response.json({ access_token: "acces-fictif" }));
    expect(await getGmailAccessToken(f.db, config, AT, refresh)).toBe("acces-fictif");
    expect(refresh.mock.calls[0][1].body.get("grant_type")).toBe("refresh_token");
    expect(refresh.mock.calls[0][1].body.get("refresh_token")).toBe("refresh-fictif");
    const revoke = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    expect(await disconnectGmail(ctx, revoke)).toMatchObject({
      effectiveMode: "off",
      gmail: { connected: false },
    });
    expect(revoke).toHaveBeenCalledWith(
      "https://oauth2.googleapis.com/revoke",
      expect.objectContaining({ method: "POST" })
    );
    expect(f.count("comm_gmail_credentials")).toBe(0);
    expect(f.all("SELECT action FROM comm_audit ORDER BY id")).toEqual([
      { action: "gmail_connect" },
      { action: "gmail_disconnect" },
    ]);
  });

  it("distingue une panne du point de jeton d’un refus des identifiants et ne suit pas une redirection", async () => {
    const { auth, ctx } = await authorization();
    await finishGmail(
      ctx,
      vi.fn().mockResolvedValue(tokenResponse(auth.searchParams.get("nonce")!))
    );
    const redirect = () =>
      new Response(null, { status: 302, headers: { Location: "https://example.test/inattendu" } });
    for (const response of [
      Response.json({ error: "invalid_grant" }, { status: 500 }),
      redirect(),
    ]) {
      const network = vi.fn().mockResolvedValue(response);
      await expect(getGmailAccessToken(f.db, config, AT, network)).resolves.toBeNull();
      expect(network).toHaveBeenCalledTimes(1);
      expect(network).toHaveBeenCalledWith(
        "https://oauth2.googleapis.com/token",
        expect.objectContaining({ redirect: "manual" })
      );
    }
    for (const response of [
      Response.json({ error: "invalid_grant" }, { status: 400 }),
      new Response(null, { status: 401 }),
    ]) {
      await expect(
        getGmailAccessToken(f.db, config, AT, vi.fn().mockResolvedValue(response))
      ).rejects.toBeInstanceOf(GmailRefreshAuthError);
    }
    await expect(revokeGmailToken("fictif", vi.fn().mockResolvedValue(redirect()))).resolves.toBe(
      false
    );
    const network = vi.fn().mockResolvedValue(redirect());
    await expect(
      sendWithTimeout(new GmailTransport(network), "mime", "fictif")
    ).resolves.toMatchObject({ kind: "uncertain" });
    expect(network).toHaveBeenCalledTimes(1);
  });

  it.each([
    [202, {}, "accepted"],
    [429, {}, "quota"],
    [403, { error: { errors: [{ reason: "dailyLimitExceeded" }] } }, "quota"],
    [403, { error: { errors: [{ reason: "userRateLimitExceeded" }] } }, "quota"],
    [403, { error: { errors: [{ reason: "rateLimitExceeded" }] } }, "quota"],
    [403, { error: { errors: [{ reason: "domainPolicy" }] } }, "auth"],
    [401, {}, "auth"],
    [400, { error: "invalid_grant" }, "auth"],
    [400, { error: { message: "Invalid To header" } }, "refused"],
    [400, { error: { errors: [{ message: "Recipient address required" }] } }, "refused"],
    [400, { error: { errors: [{ reason: "invalidArgument" }] } }, "content"],
    [503, {}, "uncertain"],
  ])("classe une réponse Gmail %i en %s", async (status, payload, kind) => {
    const network = vi.fn().mockResolvedValue(Response.json(payload, { status }));
    const result = await sendWithTimeout(
      new GmailTransport(network),
      "mime-en-base64url",
      "acces-fictif"
    );
    expect(result.kind).toBe(kind);
    expect(network).toHaveBeenCalledWith(
      "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
      expect.objectContaining({
        method: "POST",
        body: '{"raw":"mime-en-base64url"}',
        headers: expect.objectContaining({ Authorization: "Bearer acces-fictif" }),
      })
    );
  });
});

describe("preuve d’essai réel", () => {
  it("migre une ancienne approbation simulée et conserve le contenu figé", async () => {
    const old = database(false, true);
    try {
      const c = old.campaign();
      old.variant(c);
      old.contact("factice@example.test");
      const w = old.wave(c);
      const hash = await freezeWave(old.db, w, 1, NOW);
      old.exec(
        "UPDATE comm_waves SET status='approved',tested_hash=?,approved_hash=? WHERE id=?",
        hash,
        hash,
        w
      );
      old.exec(
        `INSERT INTO comm_test_sends (wave_id,wave_version_id,content_hash,frozen_hash,recipient,status,created_at)
        SELECT wave_id,id,content_hash,?,'essai@example.test','accepted',? FROM comm_wave_versions WHERE wave_id=?`,
        hash,
        AT,
        w
      );
      old.sqlite.exec(realTrialMigration());
      expect(
        old.get("SELECT status,tested_hash,approved_hash,frozen_hash FROM comm_waves")
      ).toEqual({ status: "frozen", tested_hash: null, approved_hash: null, frozen_hash: hash });
      expect(old.get("SELECT transport,trial_id FROM comm_test_sends")).toEqual({
        transport: "simulated",
        trial_id: null,
      });
      expect(old.count("comm_sends")).toBe(1);
    } finally {
      old.sqlite.close();
    }
  });

  it("n’approuve pas des versions acceptées sur des essais différents, accepte un essai Gmail complet", async () => {
    const c = f.campaign();
    f.variant(c);
    f.variant(c, 2, { tagsAll: ["club"] });
    f.contact("abonne-fictif@example.test");
    const w = f.wave(c);
    const hash = await freezeWave(f.db, w, 1, NOW);
    f.gmail();
    f.exec("UPDATE comm_settings SET mode='test',test_recipient='essai@example.test'");
    f.realTrial(w);
    f.exec("UPDATE comm_test_sends SET trial_id=trial_id||id");
    f.exec("UPDATE comm_waves SET status='tested',tested_hash=frozen_hash,tested_at=?", AT);
    await expect(approveWave(f.db, w, 1, hash, NOW)).rejects.toThrow();
    const network = vi.fn<GmailFetch>(async () => Response.json({ id: "gmail-factice" }));
    expect(
      await testWave(f.db, w, 1, {
        transport: new GmailTransport(network),
        getAccessToken: async () => "acces-fictif",
        gmailConfigured: true,
        clock: () => NOW,
      })
    ).toEqual({ hash, transport: "gmail" });
    expect(network).toHaveBeenCalledTimes(2);
    for (const [, request] of network.mock.calls) {
      const { raw } = JSON.parse(String(request?.body)) as { raw: string };
      const mime = Buffer.from(raw, "base64url").toString();
      expect(mime).toContain("To: <essai@example.test>");
      expect(mime).not.toContain("abonne-fictif@example.test");
      const encoded = /^Subject: =\?UTF-8\?B\?([^?]+)\?=/m.exec(mime)?.[1];
      expect(Buffer.from(encoded!, "base64").toString()).toMatch(/^\[ESSAI\]/);
    }
    await approveWave(f.db, w, 1, hash, NOW);
    expect(f.get("SELECT status FROM comm_waves")?.status).toBe("approved");
  });
});
