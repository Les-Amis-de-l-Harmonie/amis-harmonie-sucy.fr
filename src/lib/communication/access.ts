import type { D1Database } from "@cloudflare/workers-types";
import { normalizeEmail } from "./settings";

/** Après vérification de la session admin ; le rôle seul ne suffit pas. */
export async function communicationOperator(db: D1Database, email: string): Promise<number | null> {
  const address = normalizeEmail(email);
  if (!address) return null;
  return db
    .prepare(
      `SELECT u.id FROM comm_operators o JOIN users u ON u.id = o.user_id
    WHERE u.email = ? AND u.is_active = 1 AND u.role IN ('ADMIN', 'SUPER_ADMIN')`
    )
    .bind(address)
    .first<number>("id");
}
