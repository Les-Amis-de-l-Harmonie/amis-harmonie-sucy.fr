import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";

export interface AuditEvent {
  userId: number | null;
  action: string;
  entity: string;
  entityId?: number | null;
  /** Métadonnées non nominatives uniquement (jamais d'adresse, de jeton ou de message). */
  detail?: Record<string, string | number | boolean | null>;
  at: string;
}

export function auditStatement(
  db: D1Database,
  event: AuditEvent,
  afterChange = false
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO comm_audit (user_id, action, entity, entity_id, detail_json, created_at)
    SELECT ?, ?, ?, ?, ?, ? ${afterChange ? "WHERE changes() = 1" : ""}`
    )
    .bind(
      event.userId,
      event.action,
      event.entity,
      event.entityId ?? null,
      event.detail ? JSON.stringify(event.detail) : null,
      event.at
    );
}
