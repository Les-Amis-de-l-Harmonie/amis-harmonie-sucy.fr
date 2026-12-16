import { env } from "cloudflare:workers";
import type { User, AuthToken, Session, UserKind, UserRole } from "@/db/types";
import { isAdmin } from "@/db/types";
import { invalidateCache } from "@/lib/cache";
import { AUTH_CONFIG } from "@/lib/constants";

import { logger } from "@/lib/logger";
function generateToken(): string {
  const array = new Uint8Array(32);
  crypto.getRandomValues(array);
  return Array.from(array, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function generateSessionId(): string {
  const array = new Uint8Array(32);
  crypto.getRandomValues(array);
  return Array.from(array, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

type LoginContext = "admin" | "musician";

function getRedirectPath(role: UserRole, context: LoginContext): string {
  if (context === "admin" && isAdmin(role)) {
    return "/admin";
  }
  if (context === "musician") {
    return "/musician/";
  }
  return "/";
}

function getLoginPath(context: LoginContext): string {
  return context === "admin" ? "/admin/login" : "/musician/login";
}

function getVerifyPath(context: LoginContext): string {
  return context === "admin" ? "/admin/verify" : "/musician/verify";
}

/**
 * Crée un jeton de connexion à usage unique (table auth_tokens) et renvoie le lien qui
 * l'utilise. 15 minutes pour un lien demandé par l'utilisateur, plus long pour une invitation.
 */
export async function createLoginLink(
  email: string,
  context: LoginContext,
  origin: string,
  validityMs: number
): Promise<{ url: string; token: string }> {
  const token = generateToken();
  const expiresAt = new Date(Date.now() + validityMs).toISOString();
  await env.DB.prepare("INSERT INTO auth_tokens (token, email, expires_at) VALUES (?, ?, ?)")
    .bind(token, email, expiresAt)
    .run();
  return { url: `${origin}${getVerifyPath(context)}?token=${token}`, token };
}

function getCookieName(context: LoginContext): string {
  return context === "admin" ? "admin_session" : "musician_session";
}

function getSessionDurationSeconds(context: LoginContext): number {
  return AUTH_CONFIG.SESSION_DURATION_SECONDS[context];
}

export async function handleMagicLinkRequest(
  request: Request,
  context: LoginContext = "admin"
): Promise<Response> {
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const formData = await request.formData();
    const email = formData.get("email")?.toString().toLowerCase().trim();

    if (!email) {
      return new Response(JSON.stringify({ error: "Email is required" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const user = await env.DB.prepare("SELECT * FROM users WHERE email = ?")
      .bind(email)
      .first<User>();

    if (!user) {
      return new Response(
        JSON.stringify({
          success: true,
          message: "Si cet email est enregistré, un lien de connexion a été envoyé.",
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }
      );
    }

    if (context === "admin" && !isAdmin(user.role)) {
      return new Response(
        JSON.stringify({
          success: true,
          message: "Si cet email est enregistré, un lien de connexion a été envoyé.",
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }
      );
    }

    // Prevent admins from requesting magic link for musician portal
    if (context === "musician" && isAdmin(user.role)) {
      return new Response(
        JSON.stringify({
          error: "Les administrateurs ne peuvent pas se connecter à l'espace musicien.",
        }),
        {
          status: 403,
          headers: { "Content-Type": "application/json" },
        }
      );
    }
    if (context === "musician" && user.kind === "managed") {
      return new Response(
        JSON.stringify({
          success: true,
          message: "Si cet email est enregistré, un lien de connexion a été envoyé.",
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }
      );
    }

    const { url: magicLink } = await createLoginLink(
      email,
      context,
      new URL(request.url).origin,
      15 * 60 * 1000
    );

    const contextLabel = context === "admin" ? "l'administration" : "l'espace musicien";
    const emailResponse = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
        "User-Agent": "amis-harmonie-app/1.0",
      },
      body: JSON.stringify({
        from: "Les Amis de l'Harmonie <noreply@notifications.amis-harmonie-sucy.fr>",
        to: email,
        subject: "Votre lien de connexion - Les Amis de l'Harmonie",
        html: `
          <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
            <h2 style="color: #1a365d;">Les Amis de l'Harmonie de Sucy</h2>
            <p>Bonjour,</p>
            <p>Vous avez demandé un lien de connexion pour accéder à ${contextLabel}.</p>
            <p style="margin: 24px 0;">
              <a href="${magicLink}" style="background-color: #2563eb; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; display: inline-block;">
                Se connecter
              </a>
            </p>
            <p style="color: #666; font-size: 14px;">Ce lien est valable 15 minutes et ne peut être utilisé qu'une seule fois.</p>
            <p style="color: #666; font-size: 14px;">Si vous n'êtes pas à l'origine de cette demande, vous pouvez ignorer cet email.</p>
            <hr style="border: none; border-top: 1px solid #eee; margin: 24px 0;">
            <p style="color: #999; font-size: 12px;">Les Amis de l'Harmonie de Sucy-en-Brie</p>
          </div>
        `,
      }),
    });

    if (!emailResponse.ok) {
      const errorData = await emailResponse.text();
      logger.error("Resend error:", errorData);
      return new Response(JSON.stringify({ error: "Erreur lors de l'envoi de l'email" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response(
      JSON.stringify({
        success: true,
        message: "Un lien de connexion a été envoyé à votre adresse email.",
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }
    );
  } catch (error) {
    logger.error("Magic link error:", error);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}

export async function handleMagicLinkVerifyGet(
  request: Request,
  context: LoginContext = "admin",
  nonce?: string
): Promise<Response> {
  const url = new URL(request.url);
  const token = url.searchParams.get("token");
  const loginPath = getLoginPath(context);
  const contextLabel = context === "admin" ? "l'administration" : "l'espace musicien";

  if (!token) {
    return Response.redirect(new URL(`${loginPath}?error=invalid_token`, url.origin).toString());
  }

  const nonceAttr = nonce ? ` nonce="${nonce}"` : "";
  const html = `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Connexion - Les Amis de l'Harmonie de Sucy</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #f3f4f6;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 1rem;
    }
    .card {
      background: white;
      border-radius: 12px;
      padding: 2rem;
      max-width: 420px;
      width: 100%;
      text-align: center;
      box-shadow: 0 4px 6px -1px rgba(0,0,0,0.1), 0 2px 4px -2px rgba(0,0,0,0.1);
    }
    .spinner {
      width: 40px;
      height: 40px;
      border: 4px solid #e5e7eb;
      border-top-color: #2563eb;
      border-radius: 50%;
      animation: spin 0.8s linear infinite;
      margin: 0 auto 1.5rem;
    }
    @keyframes spin { to { transform: rotate(360deg); } }
    h1 { font-size: 1.25rem; color: #1f2937; margin-bottom: 0.5rem; }
    p { color: #6b7280; font-size: 0.875rem; }
    .btn {
      display: inline-block;
      background: #2563eb;
      color: white;
      padding: 12px 24px;
      text-decoration: none;
      border-radius: 6px;
      font-size: 1rem;
      border: none;
      cursor: pointer;
      margin-top: 1rem;
      font-family: inherit;
    }
    .btn:hover { background: #1d4ed8; }
  </style>
</head>
<body>
  <div class="card">
    <div class="spinner"></div>
    <h1>Connexion en cours...</h1>
    <p>Veuillez patienter, vous allez être redirigé vers ${contextLabel}.</p>
    <noscript>
      <p style="margin-top:1rem; color:#dc2626;">JavaScript semble désactivé. Veuillez cliquer sur le bouton ci-dessous.</p>
      <form method="POST" action="${url.pathname}?token=${encodeURIComponent(token!)}">
        <button type="submit" class="btn">Se connecter</button>
      </form>
    </noscript>
  </div>
  <form id="auto-form" method="POST" action="${url.pathname}?token=${encodeURIComponent(token!)}" style="display:none;"></form>
  <script${nonceAttr}>document.getElementById('auto-form').submit();</script>
</body>
</html>`;

  return new Response(html, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

export async function handleMagicLinkVerify(
  request: Request,
  context: LoginContext = "admin"
): Promise<Response> {
  // Only accept POST for token verification (prevents email link scanners from consuming tokens)
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  const url = new URL(request.url);
  const token = url.searchParams.get("token");
  const loginPath = getLoginPath(context);
  const cookieName = getCookieName(context);

  if (!token) {
    return Response.redirect(new URL(`${loginPath}?error=invalid_token`, url.origin).toString());
  }

  try {
    const authToken = await env.DB.prepare("SELECT * FROM auth_tokens WHERE token = ? AND used = 0")
      .bind(token)
      .first<AuthToken>();

    if (!authToken) {
      return Response.redirect(new URL(`${loginPath}?error=invalid_token`, url.origin).toString());
    }

    if (new Date(authToken.expires_at) < new Date()) {
      return Response.redirect(new URL(`${loginPath}?error=expired_token`, url.origin).toString());
    }

    const user = await env.DB.prepare("SELECT * FROM users WHERE email = ?")
      .bind(authToken.email)
      .first<User>();

    if (!user) {
      return Response.redirect(new URL(`${loginPath}?error=invalid_token`, url.origin).toString());
    }

    if (user.is_active === 0) {
      return Response.redirect(
        new URL(`${loginPath}?error=account_inactive`, url.origin).toString()
      );
    }

    if (context === "musician" && user.kind === "managed") {
      return Response.redirect(
        new URL(`${loginPath}?error=account_inactive`, url.origin).toString()
      );
    }

    if (context === "admin" && !isAdmin(user.role)) {
      return Response.redirect(new URL(`${loginPath}?error=unauthorized`, url.origin).toString());
    }

    // Prevent admins from logging into musician portal
    if (context === "musician" && isAdmin(user.role)) {
      return Response.redirect(
        new URL(`${loginPath}?error=admin_not_allowed`, url.origin).toString()
      );
    }

    await env.DB.prepare("UPDATE auth_tokens SET used = 1 WHERE token = ?").bind(token).run();

    const sessionId = generateSessionId();
    const sessionDurationSeconds = getSessionDurationSeconds(context);
    const sessionExpiresAt = new Date(Date.now() + sessionDurationSeconds * 1000).toISOString();

    await env.DB.prepare("INSERT INTO sessions (session_id, user_id, expires_at) VALUES (?, ?, ?)")
      .bind(sessionId, user.id, sessionExpiresAt)
      .run();

    // Update last_login timestamp
    await env.DB.prepare("UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = ?")
      .bind(user.id)
      .run();
    await invalidateCache();

    const redirectPath = getRedirectPath(user.role, context);
    const response = Response.redirect(new URL(redirectPath, url.origin).toString());
    const headers = new Headers(response.headers);
    headers.set(
      "Set-Cookie",
      `${cookieName}=${sessionId}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${sessionDurationSeconds}`
    );

    return new Response(response.body, {
      status: response.status,
      headers,
    });
  } catch (error) {
    logger.error("Token verification error:", error);
    return Response.redirect(new URL(`${loginPath}?error=server_error`, url.origin).toString());
  }
}

export async function handleLogout(
  request: Request,
  context: LoginContext = "admin"
): Promise<Response> {
  const cookieName = getCookieName(context);
  const cookieHeader = request.headers.get("Cookie") || "";
  const sessionMatch = cookieHeader.match(new RegExp(`${cookieName}=([^;]+)`));
  const sessionId = sessionMatch ? sessionMatch[1] : null;

  if (sessionId) {
    await env.DB.prepare("DELETE FROM sessions WHERE session_id = ?").bind(sessionId).run();
  }

  const url = new URL(request.url);
  const response = Response.redirect(new URL("/?logout=success", url.origin).toString());
  const headers = new Headers(response.headers);
  headers.set("Set-Cookie", `${cookieName}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
  return new Response(response.body, {
    status: response.status,
    headers,
  });
}

export interface AuthenticatedUser extends User {
  sessionId: string;
  acting_user_id?: number | null;
}

export async function verifySession(
  request: Request,
  context: LoginContext = "admin"
): Promise<AuthenticatedUser | null> {
  const cookieName = getCookieName(context);
  const cookieHeader = request.headers.get("Cookie") || "";
  const sessionMatch = cookieHeader.match(new RegExp(`${cookieName}=([^;]+)`));
  const sessionId = sessionMatch ? sessionMatch[1] : null;

  if (!sessionId) {
    return null;
  }

  const session = await env.DB.prepare(
    "SELECT s.*, u.email, u.role, u.kind, u.is_active, u.created_at as user_created_at, u.last_login FROM sessions s JOIN users u ON s.user_id = u.id WHERE s.session_id = ?"
  )
    .bind(sessionId)
    .first<
      Session & {
        email: string;
        role: UserRole;
        kind: UserKind;
        is_active: number;
        user_created_at: string;
        last_login: string | null;
      }
    >();

  if (!session) {
    return null;
  }

  if (new Date(session.expires_at) < new Date()) {
    await env.DB.prepare("DELETE FROM sessions WHERE session_id = ?").bind(sessionId).run();
    return null;
  }

  if (session.is_active === 0) {
    await env.DB.prepare("DELETE FROM sessions WHERE session_id = ?").bind(sessionId).run();
    return null;
  }

  if (context === "musician" && session.kind === "managed") {
    await env.DB.prepare("DELETE FROM sessions WHERE session_id = ?").bind(sessionId).run();
    return null;
  }

  return {
    id: session.user_id,
    email: session.email,
    role: session.role,
    kind: session.kind,
    is_active: session.is_active,
    created_at: session.user_created_at,
    last_login: session.last_login,
    sessionId: session.session_id,
    acting_user_id: session.acting_user_id ?? null,
  };
}

export interface MusicianProfileOption {
  userId: number;
  isSelf: boolean;
  kind: UserKind;
  firstName: string;
  lastName: string;
  avatar: string | null;
}

export interface MusicianActorSummary {
  userId: number;
  kind: UserKind;
  firstName: string;
  lastName: string;
  avatar: string | null;
  /**
   * Le compte connecté peut répondre aux présences sur le site (bêta : voir
   * `src/lib/presence-beta.ts`). Absent ou false : renvoyer vers le fichier des présences.
   */
  canAnswerPresence?: boolean;
}

export interface MusicianIdentity {
  actor: AuthenticatedUser;
  effective: AuthenticatedUser;
  delegated: boolean;
  profiles: MusicianProfileOption[];
}

interface MusicianProfileRow extends User {
  first_name: string | null;
  last_name: string | null;
  avatar: string | null;
}

/** Résout à chaque requête l'acteur et les profils directement liés, sans délégation transitive. */
export async function resolveMusicianIdentity(request: Request): Promise<MusicianIdentity | null> {
  const actor = await verifySession(request, "musician");
  if (!actor) return null;

  const profileRows = await env.DB.prepare(
    `SELECT u.id, u.email, u.role, u.kind, u.is_active, u.last_login, u.created_at,
            mp.first_name, mp.last_name, mp.avatar
     FROM users u
     LEFT JOIN musician_profiles mp ON mp.user_id = u.id
     WHERE u.id = ?
        OR (u.is_active = 1 AND u.kind <> 'guardian' AND EXISTS (
          SELECT 1 FROM guardian_links gl
          WHERE gl.guardian_user_id = ? AND gl.child_user_id = u.id
        ))
     ORDER BY CASE WHEN u.id = ? THEN 0 ELSE 1 END, mp.first_name, u.id`
  )
    .bind(actor.id, actor.id, actor.id)
    .all<MusicianProfileRow>();

  const rows = profileRows.results || [];
  const actorRow = rows.find((row) => row.id === actor.id);
  const childRows = rows.filter((row) => row.id !== actor.id);
  const profiles: MusicianProfileOption[] = [
    {
      userId: actor.id,
      isSelf: true,
      kind: actor.kind,
      firstName: actorRow?.first_name || "",
      lastName: actorRow?.last_name || "",
      avatar: actorRow?.avatar ?? null,
    },
    ...childRows.map((row) => ({
      userId: row.id,
      isSelf: false,
      kind: row.kind,
      firstName: row.first_name || "",
      lastName: row.last_name || "",
      avatar: row.avatar,
    })),
  ];

  let selectedChild: MusicianProfileRow | undefined;
  if (actor.acting_user_id === actor.id) {
    // L'identifiant de l'acteur représente la sélection explicite « Moi » d'un responsable.
    return { actor, effective: actor, delegated: false, profiles };
  }
  if (actor.acting_user_id != null) {
    selectedChild = childRows.find((row) => row.id === actor.acting_user_id);
    if (!selectedChild) {
      await env.DB.prepare("UPDATE sessions SET acting_user_id = NULL WHERE session_id = ?")
        .bind(actor.sessionId)
        .run();
    }
  }

  if (selectedChild) {
    return {
      actor,
      effective: {
        ...selectedChild,
        sessionId: actor.sessionId,
        acting_user_id: actor.acting_user_id,
      },
      delegated: true,
      profiles,
    };
  }

  if (actor.kind === "guardian" && childRows[0]) {
    return {
      actor,
      effective: {
        ...childRows[0],
        sessionId: actor.sessionId,
        acting_user_id: actor.acting_user_id,
      },
      delegated: true,
      profiles,
    };
  }

  return { actor, effective: actor, delegated: false, profiles };
}

export async function requireAdminAuth(request: Request): Promise<Response | AuthenticatedUser> {
  const user = await verifySession(request, "admin");

  if (!user || !isAdmin(user.role)) {
    const url = new URL(request.url);
    return Response.redirect(new URL("/admin/login", url.origin).toString());
  }

  return user;
}

export async function requireSuperAdminAuth(
  request: Request
): Promise<Response | AuthenticatedUser> {
  const user = await verifySession(request, "admin");

  if (!user || user.role !== "SUPER_ADMIN") {
    const url = new URL(request.url);
    return Response.redirect(new URL("/admin/login", url.origin).toString());
  }

  return user;
}

export async function requireMusicianAuth(request: Request): Promise<Response | AuthenticatedUser> {
  const user = await verifySession(request, "musician");

  if (!user) {
    const url = new URL(request.url);
    return Response.redirect(new URL("/musician/login", url.origin).toString());
  }

  return user;
}
