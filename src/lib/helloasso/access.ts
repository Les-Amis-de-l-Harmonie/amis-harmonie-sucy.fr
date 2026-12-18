import type { UserRole } from "@/db/types";

/**
 * Qui voit la comptabilité HelloAsso toutes campagnes et règle la synchronisation
 * (`/admin/helloasso`, `/api/admin/helloasso`). C'est le SEUL endroit à modifier pour changer
 * ce niveau d'accès : mettre `["ADMIN", "SUPER_ADMIN"]` l'ouvre à tous les admins.
 * Les réservations d'un événement restent ouvertes à tous les admins.
 */
export const HELLOASSO_ADMIN_ROLES: readonly UserRole[] = ["SUPER_ADMIN"];

export function canManageHelloAsso(role: UserRole | null | undefined): boolean {
  return role !== null && role !== undefined && HELLOASSO_ADMIN_ROLES.includes(role);
}
