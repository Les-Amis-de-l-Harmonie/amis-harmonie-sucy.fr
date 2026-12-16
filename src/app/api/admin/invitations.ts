import { env } from "cloudflare:workers";
import { checkAdminAuth } from "@/app/api/admin-crud";
import { createLoginLink } from "@/app/api/auth";
import { isAdmin, isReservedEmail, type UserKind, type UserRole } from "@/db/types";
import { sendEmail } from "@/lib/email";
import { INVITATION_VALIDITY_MS } from "@/lib/invitations/constants";
import { buildInvitationEmail } from "@/lib/invitations/invitation-email";
import { getRequestLogContext, logger } from "@/lib/logger";

/** Deux clics rapprochés n'envoient qu'une invitation (créneau de 2 minutes par compte). */
const INVITATION_COOLDOWN_MS = 2 * 60 * 1000;

interface InvitationTarget {
  id: number;
  email: string;
  role: UserRole;
  kind: UserKind;
  is_active: number;
  first_name: string | null;
  children_names: string | null;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function parseUserId(body: unknown): number | null {
  if (typeof body !== "object" || body === null || !("userId" in body)) return null;
  const { userId } = body;
  return typeof userId === "number" && Number.isSafeInteger(userId) && userId > 0 ? userId : null;
}

/** Message d'erreur si le compte ne peut pas recevoir d'invitation, sinon null. */
export function invitationRefusal(target: InvitationTarget): string | null {
  if (isAdmin(target.role)) {
    return "Les administrateurs se connectent par la page de connexion de l'administration.";
  }
  if (target.kind === "managed" || isReservedEmail(target.email)) {
    return "Ce musicien n'a pas d'adresse e-mail : invitez plutôt l'un de ses responsables.";
  }
  if (target.is_active === 0) {
    return "Ce compte est inactif : réactivez-le avant d'envoyer une invitation.";
  }
  return null;
}

/**
 * POST /api/admin/invitations { userId } : envoie à un compte de l'espace musicien un e-mail
 * d'invitation avec un lien de connexion à usage unique. Envoi manuel décidé par un admin,
 * journalisé dans notification_log (kind « invitation »).
 */
export async function handleInvitationsApi(request: Request): Promise<Response> {
  const authError = await checkAdminAuth(request);
  if (authError) return authError;

  if (request.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  let logKey: string | null = null;
  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      body = null;
    }
    const userId = parseUserId(body);
    if (userId === null) return json({ error: "Utilisateur invalide." }, 400);

    const target = await env.DB.prepare(
      `SELECT u.id, u.email, u.role, u.kind, u.is_active, p.first_name,
              (SELECT GROUP_CONCAT(NULLIF(TRIM(COALESCE(cp.first_name, '') || ' ' || COALESCE(cp.last_name, '')), ''), ', ')
               FROM guardian_links gl JOIN musician_profiles cp ON cp.user_id = gl.child_user_id
               WHERE gl.guardian_user_id = u.id) AS children_names
       FROM users u LEFT JOIN musician_profiles p ON p.user_id = u.id
       WHERE u.id = ?`
    )
      .bind(userId)
      .first<InvitationTarget>();
    if (!target) return json({ error: "Utilisateur introuvable." }, 404);

    const refusal = invitationRefusal(target);
    if (refusal) return json({ error: refusal }, 400);

    // Réservé avant l'envoi : un second clic dans le même créneau ne renvoie rien.
    const key = `invitation:${target.id}:${Math.floor(Date.now() / INVITATION_COOLDOWN_MS)}`;
    const reserved = await env.DB.prepare(
      `INSERT INTO notification_log (dedupe_key, kind, recipient_user_id, recipient_email,
         subject_user_ids, status)
       VALUES (?, 'invitation', ?, ?, ?, 'pending')
       ON CONFLICT(dedupe_key) DO NOTHING`
    )
      .bind(key, target.id, target.email, JSON.stringify([target.id]))
      .run();
    if (reserved.meta.changes === 0) {
      return json(
        {
          error:
            "Une invitation vient d'être envoyée à ce compte. Réessayez dans quelques minutes.",
        },
        429
      );
    }
    logKey = key;

    const origin = new URL(request.url).origin;
    const login = await createLoginLink(target.email, "musician", origin, INVITATION_VALIDITY_MS);
    const result = await sendEmail(
      buildInvitationEmail({
        to: target.email,
        firstName: target.first_name,
        isGuardian: target.kind === "guardian",
        childrenNames: target.children_names,
        loginUrl: login.url,
        loginPageUrl: `${origin}/musician/login`,
      })
    );

    if (!result.ok) {
      // Rien n'est parti : le lien ne doit pas rester utilisable et l'admin peut réessayer.
      await env.DB.batch([
        env.DB.prepare("UPDATE auth_tokens SET used = 1 WHERE token = ?").bind(login.token),
        env.DB.prepare("DELETE FROM notification_log WHERE dedupe_key = ?").bind(key),
      ]);
      return json(
        {
          error:
            result.error === "missing_key"
              ? "L'envoi d'e-mails n'est pas configuré sur ce serveur."
              : "L'e-mail n'a pas pu être envoyé. Réessayez plus tard.",
        },
        502
      );
    }

    await env.DB.prepare(
      `UPDATE notification_log SET status = 'sent', sent_at = datetime('now'), error = NULL
       WHERE dedupe_key = ?`
    )
      .bind(key)
      .run();
    return json({ success: true });
  } catch (error) {
    logger.error("Erreur lors de l'envoi d'une invitation", error, {
      ...getRequestLogContext(request),
      reserved: logKey !== null,
    });
    return json({ error: "Une erreur est survenue." }, 500);
  }
}
