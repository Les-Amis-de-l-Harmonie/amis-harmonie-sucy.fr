import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";

export type RevocationReason = "email_change" | "role_change" | "deactivation";

const ADMIN_ROLES = ["ADMIN", "SUPER_ADMIN"];
export const isAdminRole = (role: string): boolean => ADMIN_ROLES.includes(role);

export interface AccountChange {
  oldRole: string;
  newRole: string;
  oldActive: boolean;
  newActive: boolean;
  emailChanged: boolean;
}

/**
 * Ce que doit perdre un compte dont le rôle, l'état ou l'adresse change. Tout est lié à une
 * transition : un simple enregistrement de fiche n'écrit rien de plus et ne déconnecte personne.
 * (Les lignes résiduelles d'avant ce correctif sont purgées par la migration 0025.)
 */
export function accessRevocation(change: AccountChange): {
  operator: RevocationReason | null;
  sessions: boolean;
} {
  const leavesAdmin = isAdminRole(change.oldRole) && !isAdminRole(change.newRole);
  const deactivated = change.oldActive && !change.newActive;
  const sessions = change.emailChanged || leavesAdmin || deactivated;
  const operator: RevocationReason | null = change.emailChanged
    ? "email_change"
    : leavesAdmin
      ? "role_change"
      : deactivated
        ? "deactivation"
        : null;
  return { operator, sessions };
}

/**
 * À placer dans le batch de la modification. L'audit (sans adresse) n'est écrit que si une ligne
 * `comm_operators` existait ; il précède donc la suppression.
 */
export function revokeAccessStatements(
  db: D1Database,
  input: {
    userId: number;
    actorId: number | null;
    at: string;
    operator: RevocationReason | null;
    sessions: boolean;
  }
): D1PreparedStatement[] {
  const statements: D1PreparedStatement[] = [];
  if (input.operator) {
    statements.push(
      db
        .prepare(
          `INSERT INTO comm_audit (user_id, action, entity, entity_id, detail_json, created_at)
           SELECT ?, ?, 'operator', ?, NULL, ?
           WHERE EXISTS (SELECT 1 FROM comm_operators WHERE user_id = ?)`
        )
        .bind(
          input.actorId,
          `operator_revoked_${input.operator}`,
          input.userId,
          input.at,
          input.userId
        ),
      db.prepare("DELETE FROM comm_operators WHERE user_id = ?").bind(input.userId)
    );
  }
  if (input.sessions)
    statements.push(db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(input.userId));
  return statements;
}
