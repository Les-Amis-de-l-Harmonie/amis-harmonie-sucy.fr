import type { CommGmailCredentialsRow } from "@/db/types";
import { auditStatement } from "@/lib/communication/audit";
import { googleToken, revokeGmailToken } from "@/lib/communication/gmail";
import type { GmailFetch } from "@/lib/communication/gmail";
import {
  checkGmailState,
  decryptRefreshToken,
  encryptRefreshToken,
  googleIdentity,
  makeGmailState,
  STATE_MAX_AGE,
} from "@/lib/communication/gmail-secrets";
import { COMM_ORIGIN } from "@/lib/communication/links";
import { pauseAfterAuthFailure } from "@/lib/communication/queue";
import { GMAIL_SEND_SCOPE, normalizeEmail, readCommSettings } from "@/lib/communication/settings";
import { ApiError, update } from "./common";
import type { CommRequest } from "./common";

const path = "/api/admin/communication/gmail";
const cookieName = "comm_gmail_state";
const settingsPage = "/admin/communication/reglages";

type OAuthError =
  | "refus"
  | "etat_invalide"
  | "compte_inattendu"
  | "echange_impossible"
  | "non_configure";

function redirectUri(request: Request) {
  const url = new URL(request.url);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return `${local ? url.origin : COMM_ORIGIN}${path}/callback`;
}

function cookie(request: Request, value: string, age: number) {
  const secure = redirectUri(request).startsWith("https:") ? "; Secure" : "";
  return `${cookieName}=${value}; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=${age}${secure}`;
}

function redirect(ctx: CommRequest, location: string, value = "", age = 0): Response {
  return new Response(null, {
    status: 302,
    headers: {
      Location: location,
      "Set-Cookie": cookie(ctx.request, value, age),
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

function failure(ctx: CommRequest, code: OAuthError) {
  return redirect(ctx, `${settingsPage}?gmail=erreur&raison=${code}`);
}

async function sender(ctx: CommRequest): Promise<string | null> {
  return normalizeEmail(
    await ctx.db
      .prepare("SELECT sender_email FROM comm_settings WHERE id=1")
      .first<string>("sender_email")
  );
}

export async function startGmail(ctx: CommRequest): Promise<Response> {
  if (!ctx.gmail || !ctx.sessionId) return failure(ctx, "non_configure");
  try {
    const address = await sender(ctx);
    if (!address) return failure(ctx, "echange_impossible");
    const callback = redirectUri(ctx.request);
    const { state, nonce } = await makeGmailState(
      ctx.gmail,
      ctx.userId,
      ctx.sessionId,
      callback,
      ctx.now
    );
    const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    auth.search = new URLSearchParams({
      response_type: "code",
      client_id: ctx.gmail.clientId,
      redirect_uri: callback,
      scope: `openid email ${GMAIL_SEND_SCOPE}`,
      access_type: "offline",
      prompt: "consent",
      login_hint: address,
      state,
      nonce,
    }).toString();
    return redirect(ctx, auth.href, state, STATE_MAX_AGE);
  } catch {
    return failure(ctx, "echange_impossible");
  }
}

function stateCookie(request: Request) {
  const values = (request.headers.get("Cookie") ?? "")
    .split(";")
    .map((value) => value.trim())
    .filter((value) => value.startsWith(`${cookieName}=`));
  return values.length === 1 ? values[0].slice(cookieName.length + 1) : null;
}

export async function finishGmail(ctx: CommRequest, request?: GmailFetch): Promise<Response> {
  if (!ctx.gmail || !ctx.sessionId) return failure(ctx, "non_configure");
  const callback = redirectUri(ctx.request);
  const state = await checkGmailState(
    ctx.gmail,
    ctx.query.get("state"),
    stateCookie(ctx.request),
    ctx.userId,
    ctx.sessionId,
    callback,
    ctx.now
  );
  if (!state) return failure(ctx, "etat_invalide");
  if (ctx.query.has("error")) return failure(ctx, "refus");
  const code = ctx.query.get("code");
  if (!code || code.length > 2048) return failure(ctx, "echange_impossible");
  try {
    const outcome = await googleToken(
      ctx.gmail,
      { grant_type: "authorization_code", code, redirect_uri: callback },
      request
    );
    if (!outcome.ok) return failure(ctx, "echange_impossible");
    const { id_token: idToken, refresh_token: refreshToken, scope } = outcome.payload;
    if (typeof idToken !== "string" || typeof refreshToken !== "string" || !refreshToken)
      return failure(ctx, "echange_impossible");
    const address = await sender(ctx);
    if (!address || normalizeEmail(googleIdentity(idToken, ctx.gmail, state, ctx.now)) !== address)
      return failure(ctx, "compte_inattendu");
    if (typeof scope !== "string" || !scope.split(/\s+/).includes(GMAIL_SEND_SCOPE))
      return failure(ctx, "refus");
    const encrypted = await encryptRefreshToken(ctx.gmail, address, refreshToken);
    await update(
      ctx,
      [
        ctx.db
          .prepare(
            `INSERT INTO comm_gmail_credentials
      (id,account_email,refresh_token_enc,scope,connected_at,connected_by,auth_failed_at)
      SELECT 1,?1,?2,?3,?4,?5,NULL FROM comm_settings WHERE id=1 AND sender_email=?1
      ON CONFLICT(id) DO UPDATE SET account_email=excluded.account_email,refresh_token_enc=excluded.refresh_token_enc,
        scope=excluded.scope,connected_at=excluded.connected_at,connected_by=excluded.connected_by,auth_failed_at=NULL`
          )
          .bind(address, encrypted, scope.split(/\s+/).join(" "), ctx.at, ctx.userId),
      ],
      "gmail_connect",
      "settings",
      1
    );
    return redirect(ctx, `${settingsPage}?gmail=connecte`);
  } catch {
    return failure(ctx, "echange_impossible");
  }
}

export async function disconnectGmail(ctx: CommRequest, request?: GmailFetch) {
  const row = await ctx.db
    .prepare("SELECT * FROM comm_gmail_credentials WHERE id=1")
    .first<CommGmailCredentialsRow>();
  if (!row) return readCommSettings(ctx.db, Boolean(ctx.gmail));
  // Fermer la file avant l'appel réseau ; ne jamais supprimer une connexion rétablie en parallèle.
  await pauseAfterAuthFailure(ctx.db, ctx.at, row.connected_at);
  let revoked = false;
  if (ctx.gmail) {
    try {
      revoked = await revokeGmailToken(
        await decryptRefreshToken(ctx.gmail, row.account_email, row.refresh_token_enc),
        request
      );
    } catch {
      /* Le jeton reste localement bloqué pour permettre une nouvelle révocation. */
    }
  }
  if (!revoked) {
    await auditStatement(ctx.db, {
      userId: ctx.userId,
      action: "gmail_revoke_failed",
      entity: "settings",
      entityId: 1,
      at: ctx.at,
    }).run();
    throw new ApiError(
      502,
      "Connexion Gmail bloquée. La révocation n’a pas abouti ; réessayez après avoir vérifié les secrets du Worker."
    );
  }
  await update(
    ctx,
    [
      ctx.db
        .prepare(
          "DELETE FROM comm_gmail_credentials WHERE id=1 AND connected_at=? AND refresh_token_enc=?"
        )
        .bind(row.connected_at, row.refresh_token_enc),
    ],
    "gmail_disconnect",
    "settings",
    1
  );
  return readCommSettings(ctx.db, Boolean(ctx.gmail));
}
