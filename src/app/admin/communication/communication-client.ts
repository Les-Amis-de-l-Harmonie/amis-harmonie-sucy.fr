import type {
  ApproveWaveInput,
  AuditEntry,
  CalendarItem,
  CampaignDetail,
  CampaignSummary,
  CommMe,
  CommMode,
  CommOverview,
  CommSettings,
  CommSettingsInput,
  CommStats,
  ConsentPurpose,
  ContactDetail,
  ContactList,
  ContactSearchInput,
  ImportReport,
  PipelineStatus,
  ResolveSendInput,
  Segment,
  SegmentDefinition,
  SegmentPreview,
  SegmentPreviewInput,
  SendStatus,
  StopResult,
  StructureActionKind,
  StructureDetail,
  StructureKind,
  StructurePriority,
  StructureSummary,
  SuppressionList,
  SuppressionReason,
  SuppressionSearchInput,
  TemplateInfo,
  TemplatePreview,
  Variant,
  WaveActionResult,
  WaveDetail,
  WaveRecipients,
  WaveStatus,
} from "@/lib/communication/api-types";

export const COMM_BASE = "/api/admin/communication";
const GENERIC_ERROR = "Une erreur est survenue. Réessayez dans un instant.";

/** Résultat uniforme d'un appel : jamais d'exception côté composant. */
export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  error: string | null;
}

type Query = Record<string, string | number | boolean | null | undefined>;

export function buildQuery(params?: Query): string {
  if (!params) return "";
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === "" || value === false) continue;
    search.set(key, value === true ? "1" : String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

/** Retire les valeurs vides d'un corps de recherche (filtre non choisi). */
function withoutEmpty<T extends object>(body: T): T {
  return Object.fromEntries(
    Object.entries(body).filter(
      ([, value]) => value !== "" && value !== undefined && value !== null
    )
  ) as T;
}

async function request<T>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
  query?: Query
): Promise<ApiResult<T>> {
  const url = `${COMM_BASE}${path}${buildQuery(query)}`;
  try {
    const init: Parameters<typeof fetch>[1] = { method };
    // Toute mutation déclare du JSON, même sans corps : le serveur l'exige (protection CSRF).
    if (method !== "GET") init.headers = { "Content-Type": "application/json" };
    if (body !== undefined) init.body = JSON.stringify(body);
    const response = await fetch(url, init);
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    const message =
      payload && typeof payload === "object" && "error" in payload
        ? String((payload as { error: unknown }).error)
        : null;
    if (!response.ok) {
      return { ok: false, status: response.status, data: null, error: message || GENERIC_ERROR };
    }
    return { ok: true, status: response.status, data: payload as T, error: null };
  } catch {
    return { ok: false, status: 0, data: null, error: GENERIC_ERROR };
  }
}

// --- Points d'accès typés (contrat : docs/communication.md §8) ---------------------------

export const commApi = {
  me: () => request<CommMe>("GET", "/me"),
  settings: () => request<CommSettings>("GET", "/settings"),
  saveSettings: (input: Partial<CommSettingsInput>) =>
    request<CommSettings>("PUT", "/settings", input),
  stop: () => request<StopResult>("POST", "/stop"),
  overview: (campaignId?: number) =>
    request<CommOverview>("GET", "/overview", undefined, { campaignId }),
  disconnectGmail: () => request<CommSettings>("POST", "/gmail/disconnect"),
  audit: (page: number) =>
    request<{ items: AuditEntry[]; total: number }>("GET", "/audit", undefined, { page }),

  /**
   * Avec un texte de recherche, l'appel passe par `POST /contacts/search` : une adresse saisie
   * ne doit jamais figurer dans une URL (journaux). Sans texte, simple `GET` paginé.
   */
  contacts: (query: ContactSearchInput) => {
    const { q, ...filters } = query;
    return q && q.trim()
      ? request<ContactList>("POST", "/contacts/search", withoutEmpty({ ...filters, q: q.trim() }))
      : request<ContactList>("GET", "/contacts", undefined, filters);
  },
  contact: (id: number) => request<ContactDetail>("GET", `/contacts/${id}`),
  patchContact: (id: number, body: { notes?: string | null; tags?: string[] }) =>
    request<ContactDetail>("PATCH", `/contacts/${id}`, body),
  setConsent: (
    id: number,
    body: { purpose: ConsentPurpose; action: "grant" | "withdraw"; proof: string }
  ) => request<ContactDetail>("POST", `/contacts/${id}/consent`, body),
  suppressions: (query: SuppressionSearchInput) => {
    const { q, ...filters } = query;
    return q && q.trim()
      ? request<SuppressionList>(
          "POST",
          "/suppressions/search",
          withoutEmpty({ ...filters, q: q.trim() })
        )
      : request<SuppressionList>("GET", "/suppressions", undefined, filters);
  },
  addSuppression: (body: {
    email: string;
    reason: SuppressionReason;
    source: string;
    note?: string;
  }) => request<{ ok: boolean }>("POST", "/suppressions", body),
  /** La levée exige une preuve ; une plainte exige en plus `confirmComplaint`. */
  removeSuppression: (email: string, proof: string, confirmComplaint?: boolean) =>
    request<{ ok: boolean }>("POST", "/suppressions/remove", {
      email,
      proof,
      ...(confirmComplaint ? { confirmComplaint: true } : {}),
    }),
  syncReservations: (dryRun: boolean) =>
    request<ImportReport>("POST", "/sync-reservations", undefined, { dryRun }),

  /** Avec `campaignId`, le serveur retire aussi les exclusions de la campagne. */
  segmentPreview: (definition: SegmentDefinition, campaignId?: number) => {
    const body: SegmentPreviewInput = { ...definition, campaignId };
    return request<SegmentPreview>("POST", "/segments/preview", body);
  },
  segments: () => request<Segment[]>("GET", "/segments"),

  /** Avec un texte de recherche : `POST /structures/search` (jamais de texte saisi dans l'URL). */
  structures: (query: { kind?: string; priority?: string; status?: string; q?: string }) => {
    const { q, ...filters } = query;
    return q && q.trim()
      ? request<StructureSummary[]>(
          "POST",
          "/structures/search",
          withoutEmpty({ ...filters, q: q.trim() })
        )
      : request<StructureSummary[]>("GET", "/structures", undefined, filters);
  },
  createStructure: (body: Partial<StructureDetail> & { name: string; kind: StructureKind }) =>
    request<StructureDetail>("POST", "/structures", body),
  structure: (id: number) => request<StructureDetail>("GET", `/structures/${id}`),
  patchStructure: (id: number, body: Partial<StructureDetail>) =>
    request<StructureDetail>("PATCH", `/structures/${id}`, body),
  addStructureAction: (
    id: number,
    body: { kind: StructureActionKind; summary: string; doneAt: string }
  ) => request<StructureDetail>("POST", `/structures/${id}/actions`, body),

  templates: () => request<TemplateInfo[]>("GET", "/templates"),
  previewTemplate: (body: {
    templateKey: string;
    preheader: string;
    fields: Record<string, string>;
    links: Record<string, string>;
  }) => request<TemplatePreview>("POST", "/templates/preview", body),

  campaigns: () => request<CampaignSummary[]>("GET", "/campaigns"),
  createCampaign: (body: { name: string; eventId?: number | null; goalText?: string }) =>
    request<CampaignDetail>("POST", "/campaigns", body),
  campaign: (id: number) => request<CampaignDetail>("GET", `/campaigns/${id}`),
  createVariant: (campaignId: number, body: Omit<Variant, "id">) =>
    request<CampaignDetail>("POST", `/campaigns/${campaignId}/variants`, body),
  updateVariant: (id: number, body: Omit<Variant, "id">) =>
    request<CampaignDetail>("PUT", `/variants/${id}`, body),
  deleteVariant: (id: number) => request<CampaignDetail>("DELETE", `/variants/${id}`),
  addExclusions: (campaignId: number, body: { emails: string[]; reason: string }) =>
    request<{ added: number }>("POST", `/campaigns/${campaignId}/exclusions`, body),

  createWave: (campaignId: number, body: WaveInput) =>
    request<WaveDetail>("POST", `/campaigns/${campaignId}/waves`, body),
  updateWave: (id: number, body: WaveInput) => request<WaveDetail>("PUT", `/waves/${id}`, body),
  deleteWave: (id: number) => request<{ ok?: boolean }>("DELETE", `/waves/${id}`),
  wave: (id: number) => request<WaveDetail>("GET", `/waves/${id}`),
  waveRecipients: (id: number, page: number) =>
    request<WaveRecipients>("GET", `/waves/${id}/recipients`, undefined, { page }),
  wavePreview: (id: number, versionId: number) =>
    request<TemplatePreview>("GET", `/waves/${id}/preview/${versionId}`),
  waveAction: (id: number, action: Exclude<WaveAction, "approve">) =>
    request<WaveActionResult>("POST", `/waves/${id}/${action}`),
  /** L'empreinte envoyée est celle que l'opérateur a vue dans la confirmation. */
  approveWave: (id: number, body: ApproveWaveInput) =>
    request<WaveActionResult>("POST", `/waves/${id}/approve`, body),
  resolveSend: (id: number, body: ResolveSendInput) =>
    request<WaveActionResult>("POST", `/waves/${id}/resolve`, body),

  calendar: (from: string, to: string) =>
    request<CalendarItem[]>("GET", "/calendar", undefined, { from, to }),
  stats: (query: { campaignId?: number; waveId?: number }) =>
    request<CommStats>("GET", "/stats", undefined, query),
};

export type WaveAction = "freeze" | "unfreeze" | "test" | "approve" | "pause" | "resume" | "cancel";

export interface WaveInput {
  name: string;
  kind: "principale" | "relance";
  parentWaveId?: number | null;
  scheduledAt: string;
  deadlineAt: string;
}

// --- Libellés -----------------------------------------------------------------------------

export const MODE_LABELS: Record<CommMode, string> = {
  off: "Désactivé",
  test: "Essai",
  on: "Activé",
};

export const WAVE_STATUS_LABELS: Record<WaveStatus, string> = {
  draft: "Brouillon",
  frozen: "Figée",
  tested: "Testée",
  approved: "Approuvée",
  running: "En cours",
  paused: "En pause",
  blocked: "Bloquée",
  done: "Terminée",
  expired: "Expirée",
  cancelled: "Annulée",
};

export type BadgeTone = "primary" | "success" | "warning" | "destructive" | "muted";

export const WAVE_STATUS_TONES: Record<WaveStatus, BadgeTone> = {
  draft: "muted",
  frozen: "primary",
  tested: "primary",
  approved: "success",
  running: "success",
  paused: "warning",
  blocked: "destructive",
  done: "muted",
  expired: "warning",
  cancelled: "muted",
};

export const SEND_STATUS_LABELS: Record<SendStatus, string> = {
  pending: "En attente",
  claimed: "En cours d'envoi",
  accepted: "Accepté par Gmail",
  refused: "Refusé",
  excluded: "Exclu",
  uncertain: "À vérifier",
  expired: "Expiré",
};

export const KIND_LABELS: Record<StructureKind, string> = {
  club: "Club",
  partenaire: "Partenaire",
  association: "Association",
  seniors: "Seniors",
  organisateur: "Organisateur",
};

export const STRUCTURE_KINDS: StructureKind[] = [
  "club",
  "partenaire",
  "association",
  "seniors",
  "organisateur",
];
export const STRUCTURE_PRIORITIES: StructurePriority[] = ["A", "B", "C"];

export const PIPELINE_LABELS: Record<PipelineStatus, string> = {
  a_qualifier: "À qualifier",
  contact_verifie: "Contact vérifié",
  a_contacter: "À contacter",
  contacte: "Contactée",
  relais_accepte: "Relais accepté",
  diffusion_confirmee: "Diffusion confirmée",
  participation: "Participation",
  sans_suite: "Sans suite",
};

export const PIPELINE_ORDER: PipelineStatus[] = [
  "a_qualifier",
  "contact_verifie",
  "a_contacter",
  "contacte",
  "relais_accepte",
  "diffusion_confirmee",
  "participation",
  "sans_suite",
];

export const ACTION_KIND_LABELS: Record<StructureActionKind, string> = {
  note: "Note",
  email: "E-mail",
  appel: "Appel",
  visite: "Visite",
  reponse: "Réponse",
};

export const SUPPRESSION_LABELS: Record<SuppressionReason, string> = {
  unsubscribe: "Désinscription",
  hard_bounce: "Adresse invalide",
  complaint: "Plainte",
  manual: "Ajout manuel",
  imported: "Importée",
};

export const PURPOSE_LABELS: Record<ConsentPurpose, string> = {
  newsletter: "Newsletter",
  tracking: "Mesure d'ouverture",
};

export const CONSENT_STATE_LABELS: Record<"granted" | "withdrawn" | "none", string> = {
  granted: "Consentement actif",
  withdrawn: "Retiré",
  none: "Aucun",
};

/** Actions possibles sur une vague, selon son statut (la règle finale reste côté serveur). */
export const WAVE_ACTIONS_BY_STATUS: Record<WaveStatus, WaveAction[]> = {
  draft: ["freeze", "cancel"],
  frozen: ["test", "unfreeze", "cancel"],
  tested: ["approve", "test", "unfreeze", "cancel"],
  approved: ["unfreeze", "cancel"],
  running: ["pause", "cancel"],
  paused: ["resume", "cancel"],
  blocked: ["cancel"],
  done: [],
  expired: [],
  cancelled: [],
};

// --- Dates : tout est affiché et saisi à l'heure de Paris, transmis en UTC ISO ---------------

const PARIS_TZ = "Europe/Paris";

const dateTimeFormat = new Intl.DateTimeFormat("fr-FR", {
  timeZone: PARIS_TZ,
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const dateFormat = new Intl.DateTimeFormat("fr-FR", {
  timeZone: PARIS_TZ,
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});
const partsFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: PARIS_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function toDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  // Une date seule vaut midi UTC : le jour reste le même à Paris.
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? `${value}T12:00:00Z`
    : /[TZ]/.test(value)
      ? value
      : `${value.replace(" ", "T")}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** « mercredi 30 septembre 2026 à 10:00 » (heure de Paris), ou « — ». */
export function formatDateTime(value: string | null | undefined): string {
  const date = toDate(value);
  if (!date) return "—";
  return dateTimeFormat.format(date).replace(/[\u202f\u00a0]/g, " ");
}

export function formatDate(value: string | null | undefined): string {
  const date = toDate(value);
  return date ? dateFormat.format(date) : "—";
}

/** `{ date: "2026-09-30", time: "10:00" }` en heure de Paris. */
export function isoToParisFields(value: string | null | undefined): { date: string; time: string } {
  const date = toDate(value);
  if (!date) return { date: "", time: "" };
  const parts: Record<string, string> = {};
  for (const part of partsFormat.formatToParts(date)) parts[part.type] = part.value;
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}

/** Jour (AAAA-MM-JJ) à Paris d'un instant ISO. */
export function parisDayKey(value: string): string {
  return isoToParisFields(value).date;
}

/**
 * Convertit une date et une heure saisies à Paris en ISO UTC. Gère l'heure d'été : on
 * cherche le décalage valable à l'instant obtenu, deux passes suffisent.
 */
export function parisToIso(dateStr: string, timeStr: string): string | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(timeStr);
  if (!dateMatch || !timeMatch) return null;
  const [, y, m, d] = dateMatch.map(Number);
  const [, hh, mm] = timeMatch.map(Number);
  const wanted = Date.UTC(y, m - 1, d, hh, mm);
  if (Number.isNaN(wanted)) return null;
  let guess = wanted;
  for (let i = 0; i < 2; i += 1) {
    const fields = isoToParisFields(new Date(guess).toISOString());
    const [fy, fm, fd] = fields.date.split("-").map(Number);
    const [fh, fmin] = fields.time.split(":").map(Number);
    const shown = Date.UTC(fy, fm - 1, fd, fh, fmin);
    guess += wanted - shown;
  }
  return new Date(guess).toISOString();
}

export function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

export function todayParis(now: Date = new Date()): string {
  return isoToParisFields(now.toISOString()).date;
}

export function shortHash(hash: string | null | undefined, length = 8): string {
  return hash ? hash.slice(0, length) : "—";
}

export function isPlausibleEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

export function fullName(c: { firstName: string | null; lastName: string | null }): string {
  return [c.firstName, c.lastName].filter(Boolean).join(" ");
}

export function formatNumber(n: number): string {
  return new Intl.NumberFormat("fr-FR").format(n);
}

/** Pourcentage arrondi, ou « — » si le dénominateur est nul. */
export function percent(part: number, total: number): string {
  if (!total) return "—";
  return `${Math.round((part / total) * 100)} %`;
}

export const RELAY_BASE_URL = "https://amis-harmonie-sucy.fr/r/";
export const COMM_ROOT = "/admin/communication";
