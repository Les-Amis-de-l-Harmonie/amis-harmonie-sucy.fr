import { env } from "cloudflare:workers";
import { verifySession } from "@/app/api/auth";
import { isAdmin, isSuperAdmin, type UserKind, type UserRole } from "@/db/types";
import { invalidateCache } from "@/lib/cache";
import { getRequestLogContext, logger } from "@/lib/logger";

/**
 * Suppression définitive d'un compte (super-administrateurs seulement).
 *
 * GET    /api/admin/user-deletion?id=X : ce que la suppression effacera, pour la confirmation.
 * DELETE /api/admin/user-deletion?id=X : supprime le compte.
 *
 * Toutes les tables qui pointent vers users(id) sont en ON DELETE CASCADE (ou SET NULL pour
 * guardian_links.created_by) : un seul DELETE sur users suffit, D1 appliquant les clés
 * étrangères. Restent volontairement les traces sans clé étrangère (notification_log,
 * event_presences.updated_by, event_authorizations.guardian_user_id / recorded_by), qui
 * s'affichent alors sans nom. Les jetons de connexion (par adresse) sont effacés à part.
 */

interface DeletionTarget {
  id: number;
  email: string;
  role: UserRole;
  kind: UserKind;
  first_name: string | null;
  last_name: string | null;
  avatar: string | null;
}

interface ImpactCounts {
  presences: number;
  ideas: number;
  authorizations: number;
  insuredInstruments: number;
}

interface LinkedAccountRow {
  name: string | null;
  kind: UserKind;
  otherGuardians: number;
}

export interface UserDeletionImpact extends ImpactCounts {
  name: string;
  /** null pour un compte géré : l'adresse interne n'est jamais affichée. */
  email: string | null;
  role: UserRole;
  kind: UserKind;
  /** Responsables liés à ce compte (s'il s'agit d'un enfant). */
  guardians: string[];
  /** Enfants liés à ce compte ; `orphaned` : compte sans e-mail qui n'aura plus de responsable. */
  children: Array<{ name: string; orphaned: boolean }>;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function fullName(firstName: string | null, lastName: string | null): string {
  return `${firstName ?? ""} ${lastName ?? ""}`.replace(/\s+/g, " ").trim();
}

async function loadTarget(id: number): Promise<DeletionTarget | null> {
  return env.DB.prepare(
    `SELECT u.id, u.email, u.role, u.kind, p.first_name, p.last_name, p.avatar
     FROM users u LEFT JOIN musician_profiles p ON p.user_id = u.id
     WHERE u.id = ?`
  )
    .bind(id)
    .first<DeletionTarget>();
}

async function getImpact(target: DeletionTarget): Promise<UserDeletionImpact> {
  const counts = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM event_presences WHERE user_id = ?) AS presences,
            (SELECT COUNT(*) FROM ideas WHERE user_id = ?) AS ideas,
            (SELECT COUNT(*) FROM event_authorizations WHERE child_user_id = ?) AS authorizations,
            (SELECT COUNT(*) FROM insurance_instruments WHERE user_id = ?) AS insuredInstruments`
  )
    .bind(target.id, target.id, target.id, target.id)
    .first<ImpactCounts>();

  const guardians = await env.DB.prepare(
    `SELECT TRIM(COALESCE(p.first_name, '') || ' ' || COALESCE(p.last_name, '')) AS name,
            u.kind, 0 AS otherGuardians
     FROM guardian_links gl
     JOIN users u ON u.id = gl.guardian_user_id
     LEFT JOIN musician_profiles p ON p.user_id = u.id
     WHERE gl.child_user_id = ?
     ORDER BY p.first_name`
  )
    .bind(target.id)
    .all<LinkedAccountRow>();

  const children = await env.DB.prepare(
    `SELECT TRIM(COALESCE(p.first_name, '') || ' ' || COALESCE(p.last_name, '')) AS name,
            u.kind,
            (SELECT COUNT(*) FROM guardian_links other
             WHERE other.child_user_id = u.id AND other.guardian_user_id <> ?) AS otherGuardians
     FROM guardian_links gl
     JOIN users u ON u.id = gl.child_user_id
     LEFT JOIN musician_profiles p ON p.user_id = u.id
     WHERE gl.guardian_user_id = ?
     ORDER BY p.first_name`
  )
    .bind(target.id, target.id)
    .all<LinkedAccountRow>();

  return {
    name: fullName(target.first_name, target.last_name) || target.email,
    email: target.kind === "managed" ? null : target.email,
    role: target.role,
    kind: target.kind,
    presences: counts?.presences ?? 0,
    ideas: counts?.ideas ?? 0,
    authorizations: counts?.authorizations ?? 0,
    insuredInstruments: counts?.insuredInstruments ?? 0,
    guardians: (guardians.results ?? []).map((row) => row.name || "Sans nom"),
    children: (children.results ?? []).map((row) => ({
      name: row.name || "Sans nom",
      orphaned: row.kind === "managed" && row.otherGuardians === 0,
    })),
  };
}

/** Clé R2 d'une photo de profil envoyée sur le site, sinon null (URL externe, vide…). */
export function avatarKey(avatar: string | null): string | null {
  if (!avatar?.startsWith("/images/r2/avatars/")) return null;
  const key = avatar.slice("/images/r2/".length);
  return key.includes("..") ? null : key;
}

export async function handleUserDeletionApi(request: Request): Promise<Response> {
  const actor = await verifySession(request, "admin");
  if (!actor || !isAdmin(actor.role)) return json({ error: "Unauthorized" }, 401);
  if (!isSuperAdmin(actor.role)) {
    return json({ error: "Seul un super-administrateur peut supprimer un compte." }, 403);
  }
  if (request.method !== "GET" && request.method !== "DELETE") {
    return json({ error: "Method not allowed" }, 405);
  }

  const rawId = new URL(request.url).searchParams.get("id") ?? "";
  const id = /^\d+$/.test(rawId) ? Number(rawId) : NaN;
  if (!Number.isSafeInteger(id) || id <= 0) return json({ error: "Utilisateur invalide." }, 400);

  try {
    const target = await loadTarget(id);
    if (!target) return json({ error: "Utilisateur introuvable." }, 404);
    if (target.id === actor.id) {
      return json({ error: "Vous ne pouvez pas supprimer votre propre compte." }, 400);
    }

    if (request.method === "GET") {
      return json(await getImpact(target));
    }

    if (target.role === "SUPER_ADMIN") {
      const superAdmins = await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM users WHERE role = 'SUPER_ADMIN'"
      ).first<{ count: number }>();
      if ((superAdmins?.count ?? 0) <= 1) {
        return json({ error: "Impossible de supprimer le dernier super-administrateur." }, 400);
      }
    }

    await env.DB.batch([
      env.DB.prepare("DELETE FROM auth_tokens WHERE email = ?").bind(target.email),
      env.DB.prepare("DELETE FROM users WHERE id = ?").bind(target.id),
    ]);

    const key = avatarKey(target.avatar);
    if (key) {
      try {
        await env.R2.delete(key);
      } catch (error) {
        // Le compte est supprimé : une photo restée dans R2 ne doit pas transformer cela en erreur.
        logger.error("Photo de profil non supprimée de R2", error, getRequestLogContext(request));
      }
    }

    await invalidateCache();
    logger.info(
      "Compte supprimé",
      getRequestLogContext(request, {
        userId: actor.id,
        deletedUserId: target.id,
        deletedRole: target.role,
        deletedKind: target.kind,
      })
    );
    return json({ success: true });
  } catch (error) {
    logger.error("Erreur lors de la suppression d'un compte", error, getRequestLogContext(request));
    return json({ error: "Une erreur est survenue." }, 500);
  }
}
