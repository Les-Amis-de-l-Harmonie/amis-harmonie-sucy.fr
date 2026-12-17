import type { D1Database } from "@cloudflare/workers-types";

/**
 * Après vérification de la session admin ; le rôle seul ne suffit pas. Le droit est résolu par
 * l'identifiant du compte de la session (jamais par l'adresse, qui peut changer).
 */
export async function communicationOperator(
  db: D1Database,
  userId: number
): Promise<number | null> {
  if (!Number.isSafeInteger(userId) || userId <= 0) return null;
  return db
    .prepare(
      `SELECT u.id FROM comm_operators o JOIN users u ON u.id = o.user_id
    WHERE o.user_id = ? AND u.is_active = 1 AND u.role IN ('ADMIN', 'SUPER_ADMIN')`
    )
    .bind(userId)
    .first<number>("id");
}
