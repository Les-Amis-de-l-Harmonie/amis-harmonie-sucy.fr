/**
 * Contrat entre l'API `/api/admin/communication/*` et les pages `/admin/communication/*`.
 * Référence : docs/communication.md. Toute évolution se fait ici d'abord.
 *
 * Convention : toutes les routes répondent en JSON. Erreur ⇒ `{ error: string }` (message
 * en français, affichable) avec un statut HTTP 4xx/5xx. Dates en ISO 8601 UTC.
 */

export type CommMode = "off" | "test" | "on";

/**
 * Pages admin. Routes (déclarées dans src/worker.tsx) :
 * /admin/communication (overview), …/campagnes, …/campagnes/:id (campagne), …/calendrier,
 * …/contacts, …/structures, …/modeles, …/statistiques, …/reglages.
 * Wrapper serveur dans src/app/admin/pages.tsx :
 * `AdminCommunicationPage({ email, role, section, id, isOperator })`.
 */
export type CommSection =
  | "overview"
  | "campagnes"
  | "campagne"
  | "calendrier"
  | "contacts"
  | "structures"
  | "modeles"
  | "statistiques"
  | "reglages";

export type WaveStatus =
  | "draft"
  | "frozen"
  | "tested"
  | "approved"
  | "running"
  | "paused"
  | "blocked"
  | "done"
  | "expired"
  | "cancelled";

export type SendStatus =
  | "pending"
  | "claimed"
  | "accepted"
  | "refused"
  | "excluded"
  | "uncertain"
  | "expired";

export type StructureKind = "club" | "partenaire" | "association" | "seniors" | "organisateur";
export type StructurePriority = "A" | "B" | "C";
export type PipelineStatus =
  | "a_qualifier"
  | "contact_verifie"
  | "a_contacter"
  | "contacte"
  | "relais_accepte"
  | "diffusion_confirmee"
  | "participation"
  | "sans_suite";
export type StructureActionKind = "note" | "email" | "appel" | "visite" | "reponse";
export type SuppressionReason = "unsubscribe" | "hard_bounce" | "complaint" | "manual" | "imported";
export type ConsentPurpose = "newsletter" | "tracking";

/** GET /api/admin/communication/me */
export interface CommMe {
  isOperator: boolean;
  email: string;
}

/** GET /api/admin/communication/settings ; PUT avec Partial<CommSettingsInput> */
export interface CommSettings {
  mode: CommMode;
  /** Mode réellement appliqué (fail-closed : `on` sans Gmail connecté ⇒ `off`). */
  effectiveMode: CommMode;
  testRecipient: string | null;
  senderNameDefault: string;
  senderEmail: string;
  replyTo: string;
  dailyCap: number;
  batchSize: number;
  windowStart: string; // "HH:MM", heure de Paris
  windowEnd: string;
  openTrackingEnabled: boolean;
  gmail: {
    configured: boolean; // secrets OAuth présents
    connected: boolean;
    accountEmail: string | null;
    connectedAt: string | null;
    /** Posé sur 401 / invalid_grant ; le mode effectif retombe à `off` tant qu'il est posé. */
    authFailedAt: string | null;
  };
  updatedAt: string | null;
}
export type CommSettingsInput = Omit<CommSettings, "effectiveMode" | "gmail" | "updatedAt" | "senderEmail">;

/** POST /api/admin/communication/stop ⇒ mode off + toutes les vagues running ⇒ paused. */
export interface StopResult {
  pausedWaves: number;
}

/** GET /api/admin/communication/overview?campaignId= */
export interface CommOverview {
  mode: CommMode;
  effectiveMode: CommMode;
  totals: SendTotals;
  clicks: { raw: number; filtered: number };
  opens: { detected: number; measurable: number } | null; // null si pixel désactivé
  unsubscribes: number;
  nextWaves: WaveSummary[]; // 5 prochaines vagues approuvées ou à valider
  alerts: CommAlert[];
  structuresDue: StructureSummary[]; // prochaines actions CRM échues ou à 7 jours
  updatedAt: string;
}

export interface SendTotals {
  planned: number;
  pending: number;
  accepted: number;
  refused: number;
  excluded: number;
  uncertain: number;
  expired: number;
}

export interface CommAlert {
  level: "info" | "warning" | "error";
  message: string;
  href?: string;
}

/** Contacts */
export interface ContactSummary {
  id: number;
  email: string;
  firstName: string | null;
  lastName: string | null;
  tags: string[];
  newsletter: "granted" | "withdrawn" | "none";
  /** Mesure d'ouverture : active sauf opposition de la personne (décision du 17/12/2026). */
  tracking: "active" | "refused";
  suppressed: SuppressionReason | null;
  source: string | null;
  lastInteractionAt: string | null;
}
export interface ContactDetail extends ContactSummary {
  consents: {
    purpose: ConsentPurpose;
    grantedAt: string | null;
    withdrawnAt: string | null;
    source: string | null;
    proof: string | null;
    textVersion: string | null;
  }[];
  sends: { waveId: number; waveName: string; campaignName: string; status: SendStatus; at: string | null }[];
  notes: string | null;
}
/** GET /api/admin/communication/contacts?q=&tag=&consent=&page= */
/**
 * Recherche : POST /contacts/search et POST /suppressions/search (corps ci-dessous), pour que
 * les adresses saisies n'apparaissent jamais dans les URL (journaux). Les GET restent pour la
 * pagination sans `q`.
 */
export interface ContactSearchInput {
  q?: string;
  tag?: string;
  consent?: "granted" | "withdrawn" | "none";
  page?: number;
}
export interface SuppressionSearchInput {
  q?: string;
  page?: number;
}
export interface SuppressionList {
  items: { email: string; reason: SuppressionReason; source: string | null; note: string | null; createdAt: string }[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ContactList {
  items: ContactSummary[];
  total: number;
  page: number;
  pageSize: number;
  tags: { tag: string; count: number }[];
}

/** Import (JSON) : POST /api/admin/communication/import?dryRun=1|0 */
export interface ImportContactRow {
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  tags?: string[];
  source: string;
  sourceRef?: string | null;
  consent?: {
    purpose: ConsentPurpose;
    grantedAt: string;
    source: string;
    proof: string;
    textVersion?: string | null;
  } | null;
}
export interface ImportSuppressionRow {
  email: string;
  reason: SuppressionReason;
  source: string;
  note?: string | null;
}
export interface ImportReport {
  dryRun: boolean;
  contactsCreated: number;
  contactsUpdated: number;
  consentsAdded: number;
  suppressionsAdded: number;
  structuresCreated: number;
  structuresUpdated: number;
  skipped: { line: number; reason: string }[];
}

/** Segments */
export interface SegmentDefinition {
  tagsAll?: string[];
  tagsAny?: string[];
  tagsNone?: string[];
}
export interface Segment {
  id: number;
  name: string;
  definition: SegmentDefinition;
}
/** POST /api/admin/communication/segments/preview */
/** Corps de POST /segments/preview : avec `campaignId`, les exclusions de la campagne sont retirées. */
export type SegmentPreviewInput = SegmentDefinition & { campaignId?: number };
export interface SegmentPreview {
  matched: number;
  eligible: number; // consentement newsletter actif et non supprimé
  excludedNoConsent: number;
  excludedSuppressed: number;
  sample: { email: string; firstName: string | null }[]; // 10 max
}

/**
 * POST /api/admin/communication/structures/search : même principe que les contacts (la recherche
 * texte ne passe jamais par l'URL). `GET /structures` reste pour les filtres sans `q`.
 */
export interface StructureSearchInput {
  q?: string;
  kind?: StructureKind;
  priority?: StructurePriority;
  status?: PipelineStatus;
}

/** Structures (CRM) */
export interface StructureSummary {
  id: number;
  name: string;
  shortName: string | null;
  kind: StructureKind;
  city: string | null;
  distanceKm: number | null;
  priority: StructurePriority | null;
  pipelineStatus: PipelineStatus;
  nextAction: string | null;
  nextActionAt: string | null;
  ownerName: string | null;
  email: string | null;
  phone: string | null;
  relaySlug: string | null;
  relayVisits: number;
  participants: Record<string, number>; // { "2024": 15, ... }
}
export interface StructureDetail extends StructureSummary {
  styles: string | null;
  website: string | null;
  relayTargetUrl: string | null;
  notes: string | null;
  ownerUserId: number | null;
  actions: {
    id: number;
    kind: StructureActionKind;
    summary: string;
    doneAt: string;
    userName: string | null;
  }[];
}

/** Modèles */
export interface TemplateField {
  key: string;
  label: string;
  kind: "text" | "multiline";
  maxLength: number;
  defaultValue: string;
}
export interface TemplateInfo {
  key: string;
  name: string;
  description: string;
  fields: TemplateField[];
  links: { key: string; label: string; defaultUrl: string }[];
  defaultSubject: string;
  defaultPreheader: string;
}
/** POST /api/admin/communication/templates/preview ⇒ { html, text } (sans suivi) */
export interface TemplatePreview {
  html: string;
  text: string;
}

/** Campagnes */
export interface CampaignSummary {
  id: number;
  name: string;
  eventId: number | null;
  eventTitle: string | null;
  goalText: string | null;
  status: "active" | "archived";
  variants: number;
  waves: number;
  totals: SendTotals;
  clicksFiltered: number;
  updatedAt: string;
}
export interface Variant {
  id: number;
  name: string;
  templateKey: string;
  subject: string;
  preheader: string;
  fields: Record<string, string>;
  links: Record<string, string>; // clé de lien ⇒ URL de destination
  senderName: string;
  segment: SegmentDefinition;
  priority: number;
}
export interface WaveSummary {
  id: number;
  campaignId: number;
  campaignName: string;
  name: string;
  kind: "principale" | "relance";
  status: WaveStatus;
  scheduledAt: string | null;
  deadlineAt: string | null;
  recipients: number; // 0 tant que non figée
  parentWaveId: number | null;
  blockReason: string | null;
}
export interface WaveDetail extends WaveSummary {
  frozenAt: string | null;
  frozenHash: string | null;
  testedAt: string | null;
  testedMatches: boolean;
  /**
   * Vrai seulement si un essai RÉEL (transport Gmail, pas simulé) a été accepté pour l'empreinte
   * actuelle. L'approbation l'exige : sans connexion Gmail, aucune vague ne peut être approuvée.
   */
  testedReal: boolean;
  approvedAt: string | null;
  approvedByName: string | null;
  totals: SendTotals;
  versions: {
    id: number;
    variantId: number;
    variantName: string;
    subject: string;
    senderName: string;
    recipients: number;
  }[];
  /** Lignes à trancher à la main (claimed périmé ou uncertain). */
  toResolve: { sendId: number; email: string; status: SendStatus; attemptedAt: string | null }[];
}
export interface CampaignDetail extends CampaignSummary {
  variants_: Variant[];
  waves_: WaveSummary[];
  exclusions: number;
}

/** Actions sur une vague : POST /api/admin/communication/waves/:id/{freeze|unfreeze|test|approve|pause|resume|cancel} */
export interface WaveActionResult {
  wave: WaveDetail;
  message: string;
}
/** POST /api/admin/communication/waves/:id/approve — corps obligatoire : l'empreinte vue par l'opérateur. */
export interface ApproveWaveInput {
  frozenHash: string;
}
/**
 * POST /api/admin/communication/waves/:id/resolve
 * `accepted` = trouvé dans les Envoyés de la boîte ; `pending` = absent (permis 15 min après
 * `attemptedAt`, sinon 409).
 */
export interface ResolveSendInput {
  sendId: number;
  outcome: "accepted" | "pending";
}

/** GET /api/admin/communication/waves/:id/recipients?page= (liste figée, contrôle avant approbation) */
export interface WaveRecipients {
  items: { email: string; variantName: string; status: SendStatus; excludedReason: string | null }[];
  total: number;
  page: number;
  pageSize: number;
}

/**
 * Retour de Google après « Connecter Gmail » : redirection vers
 * /admin/communication/reglages?gmail=connecte  ou  ?gmail=erreur&raison=<code court>
 * (codes : refus, etat_invalide, compte_inattendu, echange_impossible, non_configure).
 */

/** GET /api/admin/communication/calendar?from=&to= */
export interface CalendarItem {
  date: string; // ISO
  kind: "vague" | "action_crm";
  title: string;
  status: string;
  href: string;
}

/** GET /api/admin/communication/stats?campaignId=&waveId= */
export interface CommStats {
  totals: SendTotals;
  byVariant: { variantName: string; campaignName: string; totals: SendTotals; clicksFiltered: number; opensDetected: number | null }[];
  /** Une ligne par `linkKey` (additionnée sur toutes les versions figées du périmètre). */
  byLink: { label: string; linkKey: string; raw: number; filtered: number }[];
  daily: { day: string; accepted: number; clicksFiltered: number; opensDetected: number | null }[];
  relays: { structureId: number; name: string; visits: number }[];
  opensMeasurable: number | null;
  unsubscribes: number;
  generatedAt: string;
}

/** GET /api/admin/communication/audit?page= */
export interface AuditEntry {
  id: number;
  at: string;
  userName: string | null;
  action: string;
  entity: string;
  entityId: number | null;
  detail: string | null;
}
