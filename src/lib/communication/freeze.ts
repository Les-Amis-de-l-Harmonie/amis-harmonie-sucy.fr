import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import type { CommSettingsRow, CommVariantRow, CommWaveRow } from "@/db/types";
import { auditStatement } from "./audit";
import { CommUserError } from "./errors";
import { contentHash, frozenHash } from "./hash";
import { rewriteLinks } from "./links";
import { matchesSegment, parseSegment } from "./segments";
import { normalizeEmail, validHeader } from "./settings";
import { templateRegistry } from "./templates";
import type { RenderInput, TemplateRegistry } from "./templates/types";
import { MARKER_UNSUBSCRIBE } from "./templates/types";
import { canonicalTimestamp } from "./time";
import { newToken } from "./tokens";

const primaryRecipients = `SELECT s.email_normalized FROM comm_sends s JOIN comm_waves previous
  ON previous.id = s.wave_id WHERE previous.campaign_id = ? AND previous.id <> ?
  AND previous.kind = 'principale' AND previous.status <> 'cancelled'`;

interface Candidate {
  id: number;
  email_normalized: string;
  tags: string;
  tracking: number;
}

function stringRecord(json: string): Record<string, string> {
  const value = configJson(json);
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.values(value).some((field) => typeof field !== "string")
  )
    throw new CommUserError(409, "Champs ou liens invalides.");
  return value as Record<string, string>;
}

function configJson(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    throw new CommUserError(409, "La configuration de la variante est invalide.");
  }
}

function renderVariant(registry: TemplateRegistry, key: string, input: RenderInput) {
  try {
    return registry.renderTemplate(key, input);
  } catch (error) {
    // Le registre synchrone lève des erreurs de validation destinées à l'opérateur.
    throw new CommUserError(
      409,
      error instanceof Error ? error.message : "Le modèle d’e-mail est invalide."
    );
  }
}

export async function freezeWave(
  db: D1Database,
  waveId: number,
  userId: number,
  now = new Date(),
  registry: TemplateRegistry = templateRegistry
): Promise<string> {
  const wave = await db
    .prepare(
      `SELECT w.* FROM comm_waves w JOIN comm_campaigns c ON c.id = w.campaign_id
    WHERE w.id = ? AND w.status = 'draft' AND c.status = 'active'`
    )
    .bind(waveId)
    .first<CommWaveRow>();
  if (!wave)
    throw new CommUserError(
      409,
      "Seule une vague en brouillon d’une campagne active peut être figée."
    );
  const scheduledAt = canonicalTimestamp(wave.scheduled_at);
  const deadlineAt = canonicalTimestamp(wave.deadline_at);
  if (!scheduledAt || !deadlineAt || deadlineAt <= scheduledAt)
    throw new CommUserError(409, "L’échéance doit être postérieure à l’horaire d’envoi.");
  if (wave.kind !== "principale" && wave.kind !== "relance")
    throw new CommUserError(409, "Type de vague inconnu.");
  if (wave.kind === "relance") {
    const parent = await db
      .prepare(
        `SELECT id FROM comm_waves WHERE id = ? AND campaign_id = ?
      AND status IN ('done','expired')`
      )
      .bind(wave.parent_wave_id, wave.campaign_id)
      .first();
    if (!parent) throw new CommUserError(409, "La vague de départ doit être terminée ou expirée.");
  }
  const [settings, { results: variants }, { results: candidates }] = await Promise.all([
    db.prepare("SELECT * FROM comm_settings WHERE id = 1").first<CommSettingsRow>(),
    db
      .prepare("SELECT * FROM comm_variants WHERE campaign_id = ? ORDER BY priority, id")
      .bind(wave.campaign_id)
      .all<CommVariantRow>(),
    db
      .prepare(
        `SELECT c.id, c.email_normalized,
      (SELECT json_group_array(tag) FROM comm_contact_tags WHERE contact_id = c.id) AS tags,
      (c.open_tracking_opt_out_at IS NULL) AS tracking
      FROM comm_contacts c WHERE EXISTS (SELECT 1 FROM comm_consents WHERE contact_id = c.id
        AND purpose = 'newsletter' AND withdrawn_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM comm_suppressions WHERE email_normalized = c.email_normalized)
      AND NOT EXISTS (SELECT 1 FROM comm_campaign_exclusions WHERE campaign_id = ? AND email_normalized = c.email_normalized)
      AND ${
        wave.kind === "principale"
          ? `NOT EXISTS (SELECT 1 FROM (${primaryRecipients}) p WHERE p.email_normalized = c.email_normalized)`
          : `EXISTS (SELECT 1 FROM comm_sends WHERE wave_id = ? AND status = 'accepted' AND email_normalized = c.email_normalized)`
      }
      ORDER BY c.id`
      )
      .bind(
        wave.campaign_id,
        ...(wave.kind === "principale" ? [wave.campaign_id, wave.id] : [wave.parent_wave_id])
      )
      .all<Candidate>(),
  ]);
  const senderEmail = normalizeEmail(settings?.sender_email);
  const replyTo = normalizeEmail(settings?.reply_to);
  if (!settings || !senderEmail || !replyTo)
    throw new CommUserError(409, "Les adresses des réglages Communication sont invalides.");
  const openPixel = settings.open_tracking_enabled === 1 ? 1 : 0;
  const versions = await Promise.all(
    variants.map(async (variant) => {
      const senderName = variant.sender_name || settings.sender_name_default;
      if (
        !validHeader(senderName) ||
        !senderName.trim() ||
        !validHeader(variant.subject) ||
        !variant.subject.trim()
      ) {
        throw new CommUserError(409, "L’objet ou le nom d’expéditeur est invalide.");
      }
      const model = registry.getTemplate(variant.template_key);
      if (!model) throw new CommUserError(409, "Modèle d’e-mail inconnu.");
      const rendered = renderVariant(registry, variant.template_key, {
        preheader: variant.preheader,
        fields: stringRecord(variant.fields_json),
      });
      if (
        !rendered.html.includes(MARKER_UNSUBSCRIBE) ||
        !rendered.text.includes(MARKER_UNSUBSCRIBE)
      ) {
        throw new CommUserError(
          409,
          "Le lien de désinscription est obligatoire dans le HTML et le texte."
        );
      }
      const { html, text, links } = rewriteLinks(rendered, model, stringRecord(variant.links_json));
      const version = {
        variantId: variant.id,
        templateKey: variant.template_key,
        subject: variant.subject,
        preheader: variant.preheader,
        senderName,
        senderEmail,
        replyTo,
        html,
        text,
        openPixel,
      } as const;
      const hash = await contentHash({
        ...version,
        links: links.map((link) => [link.key, link.token, link.destination]),
      });
      return { ...version, hash, links, segment: parseSegment(configJson(variant.segment_json)) };
    })
  );
  const recipients = candidates.flatMap((contact) => {
    const email = normalizeEmail(contact.email_normalized);
    if (!email || email !== contact.email_normalized) return [];
    const tags = new Set<string>(JSON.parse(contact.tags));
    const version = versions.find((v) => matchesSegment(tags, v.segment));
    return version
      ? [
          {
            contactId: contact.id,
            email,
            variantId: version.variantId,
            hash: version.hash,
            tags: [...tags],
            unsubToken: newToken(),
            openToken: openPixel && contact.tracking ? newToken() : null,
          },
        ]
      : [];
  });
  if (!recipients.length)
    throw new CommUserError(409, "Aucun destinataire éligible pour cette vague.");
  // Ordre d'envoi = ordre d'insertion : variantes par priorité (les publics les plus proches
  // d'abord, meilleur pour la délivrabilité), puis contacts par ancienneté (tri stable).
  const rank = new Map(versions.map((version, index) => [version.variantId, index]));
  recipients.sort((a, b) => (rank.get(a.variantId) ?? 0) - (rank.get(b.variantId) ?? 0));
  const hash = await frozenHash({
    waveId,
    kind: wave.kind,
    parentWaveId: wave.parent_wave_id,
    scheduledAt,
    deadlineAt,
    contentHashes: versions.map((v) => v.hash),
    recipients: recipients.map((r) => [r.email, r.hash, r.openToken ? 1 : 0]),
  });
  const at = now.toISOString();

  // La transaction refuse un brouillon, un public sélectionné ou une priorité modifiée depuis la lecture.
  const guard = `EXISTS (SELECT 1 FROM comm_waves w JOIN comm_campaigns c ON c.id = w.campaign_id
      WHERE w.id = ?1 AND w.status = 'draft' AND w.campaign_id = ?2 AND c.status = 'active'
        AND w.updated_at = ?3 AND w.scheduled_at = ?4 AND w.deadline_at = ?5
        AND w.kind = ?6 AND w.parent_wave_id IS ?7)
    AND (SELECT count(*) FROM comm_variants WHERE campaign_id = ?2) = json_array_length(?8)
    AND NOT EXISTS (SELECT 1 FROM json_each(?8) j WHERE NOT EXISTS (
      SELECT 1 FROM comm_variants v WHERE v.campaign_id = ?2 AND
       json_array(v.id,v.updated_at,v.priority,v.template_key,v.subject,v.preheader,v.fields_json,
         v.links_json,v.sender_name,v.segment_json) = j.value))
    AND NOT EXISTS (SELECT 1 FROM json_each(?9) j WHERE NOT EXISTS (
      SELECT 1 FROM comm_contacts c WHERE c.id=j.value->>'contactId' AND c.email_normalized=j.value->>'email'
        AND EXISTS (SELECT 1 FROM comm_consents n WHERE n.contact_id=c.id AND n.purpose='newsletter' AND n.withdrawn_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM comm_suppressions x WHERE x.email_normalized=c.email_normalized)
        AND NOT EXISTS (SELECT 1 FROM comm_campaign_exclusions x WHERE x.campaign_id=?2 AND x.email_normalized=c.email_normalized)
        AND (SELECT count(*) FROM comm_contact_tags t WHERE t.contact_id=c.id)=json_array_length(j.value->'tags')
        AND NOT EXISTS (SELECT 1 FROM json_each(j.value->'tags') tag WHERE NOT EXISTS
          (SELECT 1 FROM comm_contact_tags t WHERE t.contact_id=c.id AND t.tag=tag.value))
        AND ((j.value->>'openToken') IS NOT NULL) = (?10=1 AND c.open_tracking_opt_out_at IS NULL)))
    ${
      wave.kind === "principale"
        ? `AND NOT EXISTS (SELECT 1 FROM comm_sends s JOIN comm_waves other
       ON other.id = s.wave_id JOIN json_each(?9) j ON j.value->>'email' = s.email_normalized
       WHERE other.campaign_id = ?2 AND other.id <> ?1 AND other.kind = 'principale' AND other.status <> 'cancelled')`
        : `AND EXISTS (SELECT 1 FROM comm_waves parent WHERE parent.id = ?7 AND parent.campaign_id = ?2
         AND parent.status IN ('done','expired')) AND NOT EXISTS (SELECT 1 FROM json_each(?9) j
           WHERE NOT EXISTS (SELECT 1 FROM comm_sends s WHERE s.wave_id=?7 AND s.status='accepted' AND s.email_normalized=j.value->>'email'))`
    }`;
  const args = [
    waveId,
    wave.campaign_id,
    wave.updated_at,
    wave.scheduled_at,
    wave.deadline_at,
    wave.kind,
    wave.parent_wave_id,
    JSON.stringify(
      variants.map((v) => [
        v.id,
        v.updated_at,
        v.priority,
        v.template_key,
        v.subject,
        v.preheader,
        v.fields_json,
        v.links_json,
        v.sender_name,
        v.segment_json,
      ])
    ),
    JSON.stringify(recipients),
    openPixel,
  ];
  const statements = [
    db
      .prepare(
        `INSERT INTO comm_wave_versions (wave_id,variant_id,subject,preheader,sender_name,sender_email,reply_to,html,text,content_hash,open_pixel)
      SELECT ?1,value->>'variantId',value->>'subject',value->>'preheader',value->>'senderName',value->>'senderEmail',
        value->>'replyTo',value->>'html',value->>'text',value->>'hash',value->>'openPixel'
       FROM json_each(?11) WHERE ${guard}`
      )
      .bind(...args, JSON.stringify(versions)),
    db
      .prepare(
        `INSERT INTO comm_links (wave_version_id,link_key,token,destination_url,label)
      SELECT v.id,j.value->>'key',j.value->>'token',j.value->>'destination',j.value->>'label'
       FROM json_each(?11) j JOIN comm_wave_versions v ON v.wave_id = ?1 AND v.variant_id = j.value->>'variantId'
      WHERE ${guard}`
      )
      .bind(
        ...args,
        JSON.stringify(
          versions.flatMap((v) => v.links.map((l) => ({ ...l, variantId: v.variantId })))
        )
      ),
    db
      .prepare(
        `INSERT INTO comm_sends (wave_id,wave_version_id,contact_id,email_normalized,unsub_token,open_token,created_at,updated_at)
       SELECT ?1,v.id,j.value->>'contactId',j.value->>'email',
         j.value->>'unsubToken',j.value->>'openToken',?11,?11
       FROM json_each(?9) j JOIN comm_wave_versions v ON v.wave_id = ?1 AND v.variant_id = j.value->>'variantId'
       WHERE ${guard} ORDER BY j.key`
      )
      .bind(...args, at),
    db
      .prepare(
        `INSERT INTO comm_audit (user_id,action,entity,entity_id,detail_json,created_at)
        SELECT ?11,'freeze','wave',?1,json_object('recipients',json_array_length(?9)),?12 WHERE ${guard}`
      )
      .bind(...args, userId, at),
    db
      .prepare(
        `UPDATE comm_waves SET status='frozen', frozen_at=?11, frozen_hash=?12,
       scheduled_at=?13, deadline_at=?14, updated_at=?11 WHERE id=?1 AND status IN ('draft') AND ${guard}`
      )
      .bind(...args, at, hash, scheduledAt, deadlineAt),
  ];
  const result = await db.batch(statements);
  if (result[4].meta.changes !== 1)
    throw new CommUserError(409, "Le public ou le brouillon a changé. Relancez le gel.");
  return hash;
}

/** À inclure dans le batch d'une modification, avant de modifier la variante ou la vague. */
export function unfreezeStatements(
  db: D1Database,
  waveId: number,
  at: string,
  expectedAt: string | null = null
): D1PreparedStatement[] {
  const states = "('frozen','tested','approved')";
  return [
    db
      .prepare(
        `DELETE FROM comm_sends WHERE wave_id = ? AND EXISTS
      (SELECT 1 FROM comm_waves WHERE id = ? AND status IN ${states} AND (?3 IS NULL OR updated_at=?3))`
      )
      .bind(waveId, waveId, expectedAt),
    db
      .prepare(
        `DELETE FROM comm_wave_versions WHERE wave_id = ? AND EXISTS
      (SELECT 1 FROM comm_waves WHERE id = ? AND status IN ${states} AND (?3 IS NULL OR updated_at=?3))`
      )
      .bind(waveId, waveId, expectedAt),
    db
      .prepare(
        `UPDATE comm_waves SET status='draft', frozen_at=NULL, frozen_hash=NULL,
      tested_hash=NULL, tested_at=NULL, approved_hash=NULL, approved_at=NULL, approved_by=NULL,
      block_reason=NULL, updated_at=? WHERE id=? AND status IN ${states} AND (?3 IS NULL OR updated_at=?3)`
      )
      .bind(at, waveId, expectedAt),
  ];
}

export async function unfreezeWave(
  db: D1Database,
  waveId: number,
  userId: number,
  now = new Date()
): Promise<void> {
  const at = now.toISOString();
  const results = await db.batch([
    ...unfreezeStatements(db, waveId, at),
    auditStatement(db, { userId, action: "unfreeze", entity: "wave", entityId: waveId, at }, true),
  ]);
  if (results[2].meta.changes !== 1)
    throw new CommUserError(409, "Cette vague ne peut plus être dégelée.");
}
