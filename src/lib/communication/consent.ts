import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import type { ConsentPurpose } from "./api-types";

export interface ConsentGrant {
  contactId: number;
  purpose: ConsentPurpose;
  grantedAt: string;
  source: string;
  proof?: string | null;
  textVersion?: string | null;
  at: string;
  imported?: boolean;
  prefToken?: string;
}

export function grantConsentStatement(db: D1Database, grant: ConsentGrant): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO comm_consents (contact_id,purpose,granted_at,source,proof,text_version,created_at)
    SELECT id,?2,?3,?4,?5,?6,?7 FROM comm_contacts WHERE id=?1
    AND (?8 IS NULL OR pref_token=?8) AND (?9=0 OR NOT EXISTS (
      SELECT 1 FROM comm_consents previous WHERE previous.contact_id=?1 AND previous.purpose=?2
      AND previous.withdrawn_at IS NOT NULL AND (julianday(previous.withdrawn_at) IS NULL
        OR julianday(?3) IS NULL OR julianday(previous.withdrawn_at) >= julianday(?3))))
    ON CONFLICT(contact_id,purpose) WHERE withdrawn_at IS NULL DO NOTHING`
    )
    .bind(
      grant.contactId,
      grant.purpose,
      grant.grantedAt,
      grant.source,
      grant.proof ?? null,
      grant.textVersion ?? null,
      grant.at,
      grant.prefToken ?? null,
      Number(grant.imported ?? false)
    );
}

export function withdrawConsentStatements(
  db: D1Database,
  contactId: number,
  purpose: ConsentPurpose,
  at: string,
  prefToken: string | null = null,
  withdrawalProof: string | null = null
): D1PreparedStatement[] {
  const validContact = "SELECT id FROM comm_contacts WHERE id=?1 AND (?2 IS NULL OR pref_token=?2)";
  const statements = [
    db
      .prepare(
        `UPDATE comm_consents SET withdrawn_at=?3,
          proof=CASE WHEN ?5 IS NULL THEN proof ELSE coalesce(nullif(proof,'')||char(10),'')||'Retrait : '||?5 END
          WHERE contact_id IN (${validContact}) AND purpose=?4 AND withdrawn_at IS NULL`
      )
      .bind(contactId, prefToken, at, purpose, withdrawalProof),
  ];
  if (purpose === "tracking")
    statements.push(
      db
        .prepare(
          `DELETE FROM comm_opens WHERE send_id IN
    (SELECT id FROM comm_sends WHERE contact_id IN (${validContact}))`
        )
        .bind(contactId, prefToken)
    );
  return statements;
}
