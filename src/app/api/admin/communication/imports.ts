import { z } from "zod";
import type { D1PreparedStatement } from "@cloudflare/workers-types";
import type { ConsentPurpose, ImportReport } from "@/lib/communication/api-types";
import { normalizeEmail } from "@/lib/communication/settings";
import { canonicalTimestamp, monthsAgo } from "@/lib/communication/time";
import { newToken } from "@/lib/communication/tokens";
import { suppressionInput } from "./audience";
import {
  ApiError,
  dryRun,
  email,
  mutate,
  name,
  note,
  parse,
  readJson,
  shortText,
  tags,
  timestamp,
} from "./common";
import type { CommImportRequest } from "./common";
import { planStructureImport } from "./import-crm";

const consentSchema = z.strictObject({
  purpose: z.enum(["newsletter", "tracking"]),
  grantedAt: timestamp,
  source: name(200),
  proof: note(1000).refine(Boolean),
  textVersion: shortText(200).nullable().optional(),
});
const contactInput = z.strictObject({
  email,
  firstName: shortText(120).nullable().optional(),
  lastName: shortText(120).nullable().optional(),
  tags: tags.optional(),
  source: name(200),
  sourceRef: shortText(300).nullable().optional(),
  consent: consentSchema.nullable().optional(),
});
const importInput = z.strictObject({
  contacts: z.array(z.unknown()).max(2000).default([]),
  suppressions: z.array(z.unknown()).max(2000).default([]),
  structures: z.array(z.unknown()).max(2000).default([]),
});

type Contact = Omit<z.infer<typeof contactInput>, "consent"> & { token: string };
type Consent = z.infer<typeof consentSchema> & { email: string; line: number };
type Opposition = z.infer<typeof suppressionInput> & { at: string };
interface Withdrawal {
  email: string;
  at: string;
  source: string;
  proof: string;
  textVersion: string | null;
}
interface InputSet {
  contacts: Map<string, Contact>;
  consents: Map<string, Consent>;
  oppositions: Map<string, Opposition>;
  withdrawals: Map<string, Withdrawal>;
}
const seed = (): InputSet => ({
  contacts: new Map(),
  consents: new Map(),
  oppositions: new Map(),
  withdrawals: new Map(),
});

function reportFor(ctx: CommImportRequest): ImportReport {
  return {
    dryRun: dryRun(ctx.query),
    contactsCreated: 0,
    contactsUpdated: 0,
    consentsAdded: 0,
    suppressionsAdded: 0,
    structuresCreated: 0,
    structuresUpdated: 0,
    skipped: [],
  };
}

function collect(
  input: InputSet,
  { consent, ...contact }: z.infer<typeof contactInput>,
  line: number,
  cutoff: string,
  report: ImportReport
) {
  const existing = input.contacts.get(contact.email);
  input.contacts.set(contact.email, {
    ...contact,
    firstName: contact.firstName || existing?.firstName,
    lastName: contact.lastName || existing?.lastName,
    tags: [...new Set([...(existing?.tags ?? []), ...(contact.tags ?? [])])],
    token: existing?.token ?? newToken(),
  });
  if (!consent) return;
  if (consent.grantedAt < cutoff) {
    report.skipped.push({ line, reason: "accord de plus de 3 ans, non importé" });
    return;
  }
  const key = `${contact.email}:${consent.purpose}`;
  const previous = input.consents.get(key);
  if (!previous || previous.grantedAt < consent.grantedAt)
    input.consents.set(key, { ...consent, email: contact.email, line });
}

const contactCte = `WITH incoming AS (SELECT value AS data,value->>'email' AS email FROM json_each(?1))`;
const changed = `coalesce(nullif(i.data->>'firstName',''),c.first_name) IS NOT c.first_name
  OR coalesce(nullif(i.data->>'lastName',''),c.last_name) IS NOT c.last_name OR i.data->>'source' IS NOT c.source
  OR coalesce(i.data->>'sourceRef',c.source_ref) IS NOT c.source_ref`;
const consentCte = `WITH incoming AS (SELECT value AS data,value->>'email' AS email,value->>'purpose' AS purpose,
  value->>'grantedAt' AS granted FROM json_each(?1)),
  withdrawals AS (SELECT value->>'email' AS email,value->>'at' AS withdrawn FROM json_each(?2)),
  incoming_oppositions AS (SELECT value->>'email' AS email,value->>'at' AS withdrawn FROM json_each(?3) WHERE value->>'reason'='unsubscribe')`;
const consentDisposition = `CASE WHEN EXISTS (SELECT 1 FROM comm_consents n WHERE n.contact_id=c.id AND n.purpose=i.purpose
    AND n.withdrawn_at IS NULL AND NOT (i.purpose='newsletter' AND EXISTS (SELECT 1 FROM withdrawals r
      WHERE r.email=i.email AND julianday(r.withdrawn)>=julianday(n.granted_at)))) THEN 'active'
  WHEN EXISTS (SELECT 1 FROM comm_consents n WHERE n.contact_id=c.id AND n.purpose=i.purpose AND n.withdrawn_at IS NOT NULL
    AND NOT coalesce(julianday(i.granted)>julianday(n.withdrawn_at),0))
  OR (i.purpose='newsletter' AND (EXISTS (SELECT 1 FROM withdrawals r WHERE r.email=i.email AND julianday(i.granted)<=julianday(r.withdrawn))
    OR EXISTS (SELECT 1 FROM incoming_oppositions s WHERE s.email=i.email AND julianday(i.granted)<=julianday(s.withdrawn))
    OR EXISTS (SELECT 1 FROM comm_suppressions s WHERE s.email_normalized=i.email AND s.reason='unsubscribe'
      AND NOT coalesce(julianday(i.granted)>julianday(s.created_at),0)))) THEN 'withdrawn' ELSE 'insert' END`;
const withdrawalCte = `WITH withdrawals AS (SELECT value AS data,value->>'email' AS email,value->>'at' AS withdrawn FROM json_each(?1))`;
const oppositionCte = `WITH input AS (SELECT value AS data,value->>'email' AS email,value->>'at' AS withdrawn FROM json_each(?1))`;
const admissibleOpposition = `(i.data->>'reason'<>'unsubscribe' OR NOT EXISTS (SELECT 1 FROM comm_contacts c
  JOIN comm_consents n ON n.contact_id=c.id AND n.purpose='newsletter' AND n.withdrawn_at IS NULL
  WHERE c.email_normalized=i.email AND julianday(n.granted_at)>julianday(i.withdrawn)))`;

async function applyInput(
  ctx: CommImportRequest,
  input: InputSet,
  report: ImportReport,
  action: string,
  structures: D1PreparedStatement[] = [],
  reconcileAttendance = false
): Promise<ImportReport> {
  const { db, at } = ctx;
  const contactData = JSON.stringify([...input.contacts.values()]);
  const consentData = JSON.stringify([...input.consents.values()]);
  const oppositionData = JSON.stringify([...input.oppositions.values()]);
  const withdrawalData = JSON.stringify([...input.withdrawals.values()]);
  const createsAndUpdates = db
    .prepare(
      `${contactCte} SELECT count(CASE WHEN c.id IS NULL THEN 1 END) AS created,
    count(CASE WHEN c.id IS NOT NULL AND (${changed} OR EXISTS (SELECT 1 FROM json_each(i.data->'tags') j
      WHERE NOT EXISTS (SELECT 1 FROM comm_contact_tags t WHERE t.contact_id=c.id AND t.tag=j.value))) THEN 1 END) AS updated
    FROM incoming i LEFT JOIN comm_contacts c ON c.email_normalized=i.email`
    )
    .bind(contactData);
  const dispositions = db
    .prepare(
      `${consentCte} SELECT i.data->>'line' AS line,${consentDisposition} AS disposition
    FROM incoming i LEFT JOIN comm_contacts c ON c.email_normalized=i.email`
    )
    .bind(consentData, withdrawalData, oppositionData);
  const oppCount = db
    .prepare(
      `${oppositionCte} SELECT count(*) AS count FROM input i
    WHERE ${admissibleOpposition} AND NOT EXISTS (SELECT 1 FROM comm_suppressions s WHERE s.email_normalized=i.email)`
    )
    .bind(oppositionData);

  const counts = (row: { created?: number; updated?: number } | undefined) => {
    report.contactsCreated += row?.created ?? 0;
    report.contactsUpdated += row?.updated ?? 0;
  };
  const recordDispositions = (rows: { line: number; disposition: string }[]) => {
    for (const row of rows) {
      if (row.disposition === "insert") report.consentsAdded++;
      else if (row.disposition === "withdrawn")
        report.skipped.push({
          line: row.line,
          reason: "Accord ignoré : un retrait plus récent ou de même date est déjà connu.",
        });
    }
  };
  if (report.dryRun) {
    const [contactCounts, consents, suppressions] = await db.batch([
      createsAndUpdates,
      dispositions,
      oppCount,
    ]);
    counts(contactCounts.results[0] as { created: number; updated: number } | undefined);
    recordDispositions(consents.results as { line: number; disposition: string }[]);
    report.suppressionsAdded += Number(
      (suppressions.results[0] as { count: number } | undefined)?.count ?? 0
    );
    return report;
  }

  const statements = [
    createsAndUpdates,
    dispositions,
    oppCount,
    db
      .prepare(
        `${contactCte} INSERT INTO comm_contacts
      (email_normalized,email_display,first_name,last_name,source,source_ref,pref_token,created_at,updated_at)
      SELECT email,email,nullif(data->>'firstName',''),nullif(data->>'lastName',''),data->>'source',data->>'sourceRef',data->>'token',?2,?2 FROM incoming WHERE true
      ON CONFLICT(email_normalized) DO UPDATE SET first_name=coalesce(excluded.first_name,comm_contacts.first_name),
      last_name=coalesce(excluded.last_name,comm_contacts.last_name),source=excluded.source,
      source_ref=coalesce(excluded.source_ref,comm_contacts.source_ref),updated_at=excluded.updated_at
      WHERE coalesce(excluded.first_name,comm_contacts.first_name) IS NOT comm_contacts.first_name
        OR coalesce(excluded.last_name,comm_contacts.last_name) IS NOT comm_contacts.last_name
        OR excluded.source IS NOT comm_contacts.source OR coalesce(excluded.source_ref,comm_contacts.source_ref) IS NOT comm_contacts.source_ref`
      )
      .bind(contactData, at),
    ...(reconcileAttendance
      ? [
          db
            .prepare(
              `${contactCte} DELETE FROM comm_contact_tags WHERE EXISTS (
      SELECT 1 FROM incoming i JOIN comm_contacts c ON c.email_normalized=i.email
      WHERE c.id=comm_contact_tags.contact_id AND ((comm_contact_tags.tag='rencontre_2026_reservation' AND
        EXISTS (SELECT 1 FROM json_each(i.data->'tags') WHERE value='rencontre_2026_presence')) OR
        (comm_contact_tags.tag='rencontre_2026_presence' AND EXISTS (SELECT 1 FROM json_each(i.data->'tags') WHERE value='rencontre_2026_reservation'))))`
            )
            .bind(contactData),
        ]
      : []),
    db
      .prepare(
        `${contactCte} INSERT INTO comm_contact_tags (contact_id,tag) SELECT c.id,j.value FROM incoming i
      JOIN comm_contacts c ON c.email_normalized=i.email JOIN json_each(i.data->'tags') j WHERE true
      ON CONFLICT(contact_id,tag) DO NOTHING`
      )
      .bind(contactData),
    db
      .prepare(
        `${oppositionCte} INSERT INTO comm_suppressions (email_normalized,reason,source,note,created_at)
      SELECT i.email,i.data->>'reason',i.data->>'source',i.data->>'note',i.withdrawn FROM input i WHERE ${admissibleOpposition}
      ON CONFLICT(email_normalized) DO NOTHING`
      )
      .bind(oppositionData),
    db
      .prepare(
        `${withdrawalCte} UPDATE comm_consents SET withdrawn_at=r.withdrawn FROM withdrawals r
      JOIN comm_contacts c ON c.email_normalized=r.email WHERE comm_consents.contact_id=c.id AND comm_consents.purpose='newsletter'
      AND comm_consents.withdrawn_at IS NULL AND julianday(comm_consents.granted_at)<=julianday(r.withdrawn)`
      )
      .bind(withdrawalData),
    db
      .prepare(
        `${withdrawalCte} INSERT INTO comm_consents (contact_id,purpose,granted_at,source,proof,text_version,withdrawn_at,created_at)
      SELECT c.id,'newsletter',r.withdrawn,r.data->>'source',r.data->>'proof',r.data->>'textVersion',r.withdrawn,?2 FROM withdrawals r
      JOIN comm_contacts c ON c.email_normalized=r.email WHERE NOT EXISTS (SELECT 1 FROM comm_consents n
      WHERE n.contact_id=c.id AND n.purpose='newsletter' AND (julianday(n.withdrawn_at)>=julianday(r.withdrawn)
      OR (n.withdrawn_at IS NULL AND julianday(n.granted_at)>julianday(r.withdrawn))))`
      )
      .bind(withdrawalData, at),
    db
      .prepare(
        `${consentCte} INSERT INTO comm_consents (contact_id,purpose,granted_at,source,proof,text_version,created_at)
      SELECT c.id,i.purpose,i.granted,i.data->>'source',i.data->>'proof',i.data->>'textVersion',?4
      FROM incoming i JOIN comm_contacts c ON c.email_normalized=i.email WHERE (${consentDisposition})='insert'
      ON CONFLICT(contact_id,purpose) WHERE withdrawn_at IS NULL DO NOTHING`
      )
      .bind(consentData, withdrawalData, oppositionData, at),
    db
      .prepare(
        `WITH interactions AS (SELECT contact_id,max(coalesce(withdrawn_at,granted_at)) AS recent FROM comm_consents
      WHERE created_at=?1 GROUP BY contact_id) UPDATE comm_contacts SET last_interaction_at=i.recent, updated_at=?1
      FROM interactions i WHERE comm_contacts.id=i.contact_id AND
      (last_interaction_at IS NULL OR julianday(last_interaction_at)<julianday(i.recent))`
      )
      .bind(at),
    ...structures,
  ];
  const [contactCounts, consents, suppressions] = await mutate(
    ctx,
    statements,
    ctx.userId === null ? "import_cli" : action,
    "communication",
    null,
    {
      contactsExamined: input.contacts.size,
      suppressionsExamined: input.oppositions.size,
      structuresCreated: report.structuresCreated,
      structuresUpdated: report.structuresUpdated,
      operation: action,
    }
  );
  counts(contactCounts.results[0] as { created: number; updated: number } | undefined);
  recordDispositions(consents.results as { line: number; disposition: string }[]);
  report.suppressionsAdded += Number(
    (suppressions.results[0] as { count: number } | undefined)?.count ?? 0
  );
  return report;
}

export async function importCommunication(ctx: CommImportRequest): Promise<ImportReport> {
  const data = parse(importInput, await readJson(ctx.request, 1_048_576));
  if (data.contacts.length + data.suppressions.length + data.structures.length > 2000)
    throw new ApiError(413, "Un import est limité à 2 000 lignes.");
  const report = reportFor(ctx);
  const input = seed();
  const cutoff = monthsAgo(ctx.now, 36);
  for (const [index, value] of data.contacts.entries()) {
    const parsed = contactInput.safeParse(value);
    const line = index + 1;
    if (parsed.success) collect(input, parsed.data, line, cutoff, report);
    else
      report.skipped.push({ line, reason: "Contact, adresse ou preuve de consentement invalide." });
  }
  for (const [index, value] of data.suppressions.entries()) {
    const parsed = suppressionInput.safeParse(value);
    const line = data.contacts.length + index + 1;
    if (parsed.success) input.oppositions.set(parsed.data.email, { ...parsed.data, at: ctx.at });
    else report.skipped.push({ line, reason: "Adresse ou motif d’opposition invalide." });
  }
  const structures = await planStructureImport(
    ctx,
    data.structures,
    data.contacts.length + data.suppressions.length + 1,
    report
  );
  return applyInput(ctx, input, report, "import", structures);
}

interface ReservationRow {
  id: number;
  event_slug: string;
  email_normalized: string;
  first_name: string | null;
  last_name: string | null;
  status: string;
  newsletter_opt_in: number;
  newsletter_consent_at: string | null;
  consent_text_version: string | null;
  unsubscribed_at: string | null;
  attended: number;
}
function reservationTime(value: string | null) {
  return canonicalTimestamp(value) ?? (value && canonicalTimestamp(`${value.replace(" ", "T")}Z`));
}

export async function syncReservations(ctx: CommImportRequest): Promise<ImportReport> {
  const report = reportFor(ctx);
  const rows = await ctx.db
    .prepare(
      `SELECT r.id,r.event_slug,r.email_normalized,r.first_name,r.last_name,r.status,
    r.newsletter_opt_in,r.newsletter_consent_at,r.consent_text_version,r.unsubscribed_at,
    CASE WHEN r.event_slug='rencontre-harmonies-2026' THEN (SELECT coalesce(sum(delta),0) FROM free_reservation_checkins k
      WHERE k.event_slug=r.event_slug AND k.reservation_id=r.id) ELSE 0 END AS attended
    FROM free_reservations r WHERE r.anonymized_at IS NULL AND r.email_normalized IS NOT NULL
    AND (r.unsubscribed_at IS NOT NULL OR (r.status='active' AND r.newsletter_opt_in=1 AND r.newsletter_consent_at IS NOT NULL))
    ORDER BY r.id`
    )
    .all<ReservationRow>();
  const input = seed();
  const cutoff = monthsAgo(ctx.now, 36);
  const attendance = new Map<string, boolean>();
  for (const r of rows.results) {
    const address = normalizeEmail(r.email_normalized);
    const consentAt = reservationTime(r.newsletter_consent_at);
    const withdrawnAt = reservationTime(r.unsubscribed_at);
    if (
      !address ||
      (r.unsubscribed_at && !withdrawnAt) ||
      (r.newsletter_opt_in === 1 && !consentAt && !withdrawnAt)
    ) {
      report.skipped.push({ line: r.id, reason: "Adresse ou date de réservation invalide." });
      continue;
    }
    const source = `Réservation site ${r.event_slug}`;
    const proof = `Réservation n°${r.id} · version ${r.consent_text_version ?? "non renseignée"}`;
    if (address && r.status === "active" && r.newsletter_opt_in === 1 && consentAt) {
      collect(
        input,
        {
          email: address,
          firstName: r.first_name,
          lastName: r.last_name,
          source,
          sourceRef: String(r.id),
          consent: {
            purpose: "newsletter" satisfies ConsentPurpose,
            grantedAt: consentAt,
            source,
            proof,
            textVersion: r.consent_text_version,
          },
        },
        r.id,
        cutoff,
        report
      );
    }
    if (address && withdrawnAt && (input.withdrawals.get(address)?.at ?? "") < withdrawnAt) {
      input.withdrawals.set(address, {
        email: address,
        at: withdrawnAt,
        source,
        proof,
        textVersion: r.consent_text_version,
      });
      input.oppositions.set(address, {
        email: address,
        reason: "unsubscribe",
        source,
        at: withdrawnAt,
      });
    }
    if (address && r.event_slug === "rencontre-harmonies-2026" && r.status === "active")
      attendance.set(address, (attendance.get(address) ?? false) || r.attended > 0);
  }
  for (const [address, present] of attendance) {
    const contact = input.contacts.get(address);
    if (contact)
      contact.tags = [present ? "rencontre_2026_presence" : "rencontre_2026_reservation"];
  }
  return applyInput(ctx, input, report, "sync_reservations", [], true);
}
