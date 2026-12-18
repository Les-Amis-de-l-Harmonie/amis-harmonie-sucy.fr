export interface Event {
  id: number;
  title: string;
  image: string | null;
  location: string | null;
  description: string | null;
  date: string;
  time: string | null;
  price: string | null;
  details_link: string | null;
  reservation_link: string | null;
  is_public: number;
  presence_required: number;
  address: string | null;
  response_deadline: string | null;
  /** 0018 : l'événement demande une autorisation parentale aux musiciens reliés. */
  parental_authorization_required: number;
  /** 0018 : précisions données aux parents (transport, horaires…). */
  authorization_details: string | null;
  /** 0020 : tenue attendue des musiciens (jamais publique). */
  dress_code: string | null;
  /** 0020 : heure de rendez-vous des musiciens, format libre comme `time` (jamais publique). */
  call_time: string | null;
  /** 0020 : consignes pour les musiciens (jamais publiques). */
  musician_notes: string | null;
  created_at: string;
}

/** 0018 : réponse d'un responsable relié sur le droit à l'image d'un enfant. */
export interface GuardianImageConsent {
  id: number;
  child_user_id: number;
  guardian_user_id: number;
  consent: number;
  /** Admin qui a saisi une réponse papier au nom du responsable ; null si donnée en ligne. */
  recorded_by: number | null;
  created_at: string;
  updated_at: string;
}

/** 0018 : autorisation de sortie d'un enfant pour un événement. */
export interface EventAuthorization {
  id: number;
  event_id: number;
  child_user_id: number;
  guardian_user_id: number | null;
  recorded_by: number | null;
  details_snapshot: string | null;
  authorized_at: string;
}

export interface Video {
  id: number;
  title: string;
  youtube_id: string;
  thumbnail: string | null;
  is_short: number;
  sort_order: number;
  publication_date: string | null;
  created_at: string;
}

export interface Publication {
  id: number;
  instagram_post_id: string;
  thumbnail: string | null;
  publication_date: string | null;
  created_at: string;
}

export interface GuestbookEntry {
  id: number;
  first_name: string;
  last_name: string;
  message: string;
  date: string;
  created_at: string;
}

export interface ContactSubmission {
  id: number;
  nom: string;
  prenom: string;
  /** "" quand le visiteur n'a donné que son téléphone (au moins l'un des deux est renseigné). */
  email: string;
  telephone: string | null;
  message: string;
  created_at: string;
}

export type UserRole = "SUPER_ADMIN" | "ADMIN" | "MUSICIAN";

/**
 * Type de compte (colonne `users.kind`, migration 0017, sans CHECK en base) :
 * - `member` : compte normal (musicien ou admin) ;
 * - `guardian` : responsable légal qui ne joue pas, exclu des listes de musiciens ;
 * - `managed` : musicien sans connexion, géré par ses responsables (adresse réservée).
 */
export const USER_KINDS = ["member", "guardian", "managed"] as const;
export type UserKind = (typeof USER_KINDS)[number];

export function isUserKind(value: unknown): value is UserKind {
  return typeof value === "string" && (USER_KINDS as readonly string[]).includes(value);
}

/** Domaine des adresses réservées aux comptes gérés : jamais saisi, affiché ni envoyé. */
export const MANAGED_EMAIL_DOMAIN = "interne.amis-harmonie-sucy.fr";

export function isReservedEmail(email: string): boolean {
  return email.trim().toLowerCase().endsWith(`@${MANAGED_EMAIL_DOMAIN}`);
}

export interface User {
  id: number;
  email: string;
  role: UserRole;
  kind: UserKind;
  is_active: number;
  last_login: string | null;
  created_at: string;
}

export interface GuardianLink {
  id: number;
  guardian_user_id: number;
  child_user_id: number;
  relation: string | null;
  created_by: number | null;
  created_at: string;
}

export function isSuperAdmin(role: UserRole): boolean {
  return role === "SUPER_ADMIN";
}

export function isAdmin(role: UserRole): boolean {
  return role === "ADMIN" || role === "SUPER_ADMIN";
}

export interface MusicianProfile {
  id: number;
  user_id: number;
  first_name: string | null;
  last_name: string | null;
  avatar: string | null;
  date_of_birth: string | null;
  phone: string | null;
  address_line1: string | null;
  address_line2: string | null;
  postal_code: string | null;
  city: string | null;
  harmonie_start_date: string | null;
  is_conservatory_student: number;
  music_theory_level: string | null;
  emergency_contact_last_name: string | null;
  emergency_contact_first_name: string | null;
  emergency_contact_email: string | null;
  emergency_contact_phone: string | null;
  image_consent: number;
  adhesion_2026_2027: number;
  updated_at: string;
  created_at: string;
}

export interface MusicianInstrument {
  id: number;
  user_id: number;
  instrument_name: string;
  start_date: string | null;
  level: string | null;
  sort_order: number;
  created_at: string;
}

export interface AuthToken {
  id: number;
  token: string;
  email: string;
  expires_at: string;
  used: number;
  created_at: string;
}

export interface Session {
  id: number;
  session_id: string;
  user_id: number;
  acting_user_id: number | null;
  expires_at: string;
  created_at: string;
}

export interface UserWithProfile extends User {
  profile?: MusicianProfile;
}

export type GalleryCategory =
  | "home_slideshow"
  | "harmonie_gallery"
  | "association_gallery"
  | "team"
  | "partners"
  | "thedansant_gallery"
  | "thedansant_flyers"
  | "thedansant_sponsors";

export interface GalleryImage {
  id: number;
  category: GalleryCategory;
  image_url: string;
  alt_text: string | null;
  link_url: string | null;
  link_name: string | null;
  sort_order: number;
  created_at: string;
}

// Category configuration for display and compression
export const GALLERY_CATEGORY_CONFIG: Record<
  GalleryCategory,
  {
    label: string;
    targetWidth: number;
    targetHeight: number;
    aspectRatio: number | null; // null = preserve original
  }
> = {
  home_slideshow: {
    label: "Accueil - Diaporama",
    targetWidth: 1600,
    targetHeight: 900,
    aspectRatio: 16 / 9,
  },
  harmonie_gallery: {
    label: "Harmonie - Galerie",
    targetWidth: 800,
    targetHeight: 534,
    aspectRatio: 3 / 2,
  },
  association_gallery: {
    label: "Association - Galerie",
    targetWidth: 800,
    targetHeight: 534,
    aspectRatio: 3 / 2,
  },
  team: { label: "Equipe", targetWidth: 500, targetHeight: 667, aspectRatio: 3 / 4 },
  partners: { label: "Partenaires", targetWidth: 400, targetHeight: 192, aspectRatio: null },
  thedansant_gallery: {
    label: "The Dansant - Galerie",
    targetWidth: 800,
    targetHeight: 534,
    aspectRatio: 3 / 2,
  },
  thedansant_flyers: {
    label: "The Dansant - Affiches",
    targetWidth: 800,
    targetHeight: 1200,
    aspectRatio: null,
  },
  thedansant_sponsors: {
    label: "The Dansant - Sponsors",
    targetWidth: 256,
    targetHeight: 128,
    aspectRatio: null,
  },
};

// Legacy aliases for backward compatibility during migration
export type AdminUser = User;
export type AdminSession = Session & { email?: string };

// Instruments de l'Harmonie (ordre alphabétique)
export const HARMONIE_INSTRUMENTS = [
  "Basse",
  "Batterie",
  "Clarinette",
  "Clarinette basse",
  "Contrebasse",
  "Cor",
  "Euphonium",
  "Flûte traversière",
  "Hautbois",
  "Percussions",
  "Saxophone alto",
  "Saxophone baryton",
  "Saxophone soprano",
  "Saxophone ténor",
  "Trombone",
  "Trompette",
  "Tuba",
  "Chef d'orchestre",
  "Chef adjoint",
] as const;

export type HarmonieInstrument = (typeof HARMONIE_INSTRUMENTS)[number];

export interface HarmonieInstrumentRecord {
  id: number;
  user_id: number;
  instrument_name: string;
  is_primary: number;
  created_at: string;
}

export type PresenceStatus = "present" | "absent";

export interface EventPresence {
  id: number;
  event_id: number;
  user_id: number;
  status: PresenceStatus;
  comment: string | null;
  status_changed_at: string;
  created_at: string;
  updated_at: string;
}

export type IdeaCategory = "association" | "harmonie" | "website";

export interface Idea {
  id: number;
  user_id: number;
  title: string;
  description: string;
  category: IdeaCategory;
  is_public: number;
  admin_notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface IdeaLike {
  id: number;
  idea_id: number;
  user_id: number;
  created_at: string;
}

export interface IdeaWithLikes extends Idea {
  likes_count: number;
  user_has_liked: boolean;
  author_first_name?: string;
  author_last_name?: string;
  likers?: Array<{ first_name: string | null; last_name: string | null }>;
}

export interface IdeaPreview {
  id: number;
  title: string;
  description: string;
  category: IdeaCategory;
  created_at: string;
  author_first_name: string | null;
  likes_count: number;
}

export interface InsuranceInstrument {
  id: number;
  user_id: number;
  instrument_name: string;
  brand: string;
  model: string;
  serial_number: string;
  created_at: string;
  updated_at: string;
}

export interface OutingSettings {
  id: number;
  title: string;
  subtitle: string | null;
  description: string | null;
  location: string | null;
  price: string | null;
  button_text: string;
  button_link: string | null;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface InfoSettings {
  id: number;
  title: string;
  subtitle: string | null;
  content: string | null;
  bg_color: string;
  text_color: string;
  border_color: string;
  icon: string;
  is_active: number;
  created_at: string;
  updated_at: string;
}

/**
 * Réservations de la Rencontre d'Harmonies (formulaire public gratuit). Depuis la migration
 * 0027, ces lignes vivent dans les tables génériques `reservations` / `reservation_checkins`,
 * qui portent d'autres colonnes (tarif, paiement, HelloAsso) : voir les types de
 * `src/lib/reservations/events.ts` et `src/lib/reservations/model.ts`. Les anciennes tables
 * `free_reservations` / `free_reservation_checkins` ne servent plus que de sauvegarde.
 */
export type FreeReservationStatus = "active" | "cancelled";
export type FreeReservationOrigin = "web" | "admin";

export interface FreeReservation {
  id: number;
  event_slug: string;
  last_name: string | null;
  first_name: string | null;
  email: string | null;
  email_normalized: string | null;
  party_size: number;
  interests: string;
  source: string | null;
  newsletter_opt_in: number;
  newsletter_consent_at: string | null;
  consent_text_version: string | null;
  status: FreeReservationStatus;
  origin: FreeReservationOrigin;
  confirmation_sent_at: string | null;
  confirmation_error: string | null;
  unsubscribed_at: string | null;
  anonymized_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface FreeReservationCheckin {
  id: number;
  event_slug: string;
  reservation_id: number | null;
  delta: number;
  op_id: string;
  operator: string | null;
  created_at: string;
}

// Les types PlanningEvent / PlanningAvailability / PlanningStatus / PlanningInput
// ont été supprimés : la table `events` est désormais la source unique, et les
// présences sont modélisées par `EventPresence` (statut à deux valeurs, sans
// « peut-être »). Les tables planning_events / planning_availability subsistent
// en base ; leur suppression fera l'objet d'une migration ultérieure séparée.

/**
 * 0019 : mode des rappels de présence par e-mail. Colonne sans CHECK : toute valeur
 * inconnue, comme une ligne absente, doit être lue comme "off" (rien n'est envoyé).
 */
export const NOTIFICATION_MODES = ["off", "test", "on"] as const;
export type NotificationMode = (typeof NOTIFICATION_MODES)[number];

export function toNotificationMode(value: unknown): NotificationMode {
  return typeof value === "string" && (NOTIFICATION_MODES as readonly string[]).includes(value)
    ? (value as NotificationMode)
    : "off";
}

/** 0019 : réglage unique des e-mails automatiques (id = 1). */
export interface NotificationSettings {
  id: number;
  presence_reminders_mode: string;
  test_recipient: string | null;
  last_run_at: string | null;
  last_run_summary: string | null;
  updated_at: string;
  updated_by: number | null;
}

// 0022 : valeurs d'énumérations lues comme chaînes ; la validation est côté serveur.
export interface CommOperatorRow {
  user_id: number;
  granted_at: string;
  granted_by: number | null;
}
export interface CommSettingsRow {
  id: number;
  mode: string;
  test_recipient: string | null;
  sender_name_default: string;
  reply_to: string;
  sender_email: string;
  daily_cap: number;
  batch_size: number;
  window_start: string;
  window_end: string;
  open_tracking_enabled: number;
  last_purge_day: string | null;
  updated_at: string;
  updated_by: number | null;
}
export interface CommGmailCredentialsRow {
  id: number;
  account_email: string;
  refresh_token_enc: string;
  scope: string;
  connected_at: string;
  connected_by: number | null;
  auth_failed_at: string | null;
}
export interface CommContactRow {
  id: number;
  email_normalized: string;
  email_display: string;
  first_name: string | null;
  last_name: string | null;
  source: string | null;
  source_ref: string | null;
  pref_token: string;
  notes: string | null;
  /** Opposition à la mesure d'ouverture (NULL = mesure active). */
  open_tracking_opt_out_at: string | null;
  created_at: string;
  updated_at: string;
  last_interaction_at: string | null;
}
export interface CommContactTagRow {
  contact_id: number;
  tag: string;
}
export interface CommConsentRow {
  id: number;
  contact_id: number;
  purpose: string;
  granted_at: string;
  source: string | null;
  proof: string | null;
  text_version: string | null;
  withdrawn_at: string | null;
  created_at: string;
}
export interface CommSuppressionRow {
  email_normalized: string;
  reason: string;
  created_at: string;
  source: string;
  note: string | null;
}
export interface CommSegmentRow {
  id: number;
  name: string;
  definition_json: string;
  created_at: string;
  updated_at: string;
}
export interface CommStructureRow {
  id: number;
  name: string;
  short_name: string | null;
  kind: string;
  city: string | null;
  distance_km: number | null;
  priority: string | null;
  styles: string | null;
  website: string | null;
  phone: string | null;
  email: string | null;
  owner_user_id: number | null;
  pipeline_status: string;
  next_action: string | null;
  next_action_at: string | null;
  relay_slug: string | null;
  relay_target_url: string | null;
  history_json: string;
  notes: string | null;
  created_at: string;
  updated_at: string;
}
export interface CommStructureActionRow {
  id: number;
  structure_id: number;
  kind: string;
  summary: string;
  done_at: string;
  user_id: number | null;
  created_at: string;
}
export interface CommCampaignRow {
  id: number;
  name: string;
  event_id: number | null;
  goal_text: string | null;
  status: string;
  created_by: number | null;
  created_at: string;
  updated_at: string;
}
export interface CommCampaignExclusionRow {
  campaign_id: number;
  email_normalized: string;
  reason: string;
  created_at: string;
}
export interface CommVariantRow {
  id: number;
  campaign_id: number;
  name: string;
  template_key: string;
  subject: string;
  preheader: string;
  fields_json: string;
  links_json: string;
  sender_name: string;
  segment_json: string;
  priority: number;
  created_at: string;
  updated_at: string;
}
export interface CommWaveRow {
  id: number;
  campaign_id: number;
  name: string;
  kind: string;
  parent_wave_id: number | null;
  scheduled_at: string | null;
  deadline_at: string | null;
  status: string;
  frozen_at: string | null;
  frozen_hash: string | null;
  tested_hash: string | null;
  tested_at: string | null;
  approved_hash: string | null;
  approved_at: string | null;
  approved_by: number | null;
  block_reason: string | null;
  created_at: string;
  updated_at: string;
}
export interface CommWaveVersionRow {
  id: number;
  wave_id: number;
  variant_id: number;
  subject: string;
  preheader: string;
  sender_name: string;
  sender_email: string;
  reply_to: string;
  html: string;
  text: string;
  content_hash: string;
  open_pixel: number;
}
export interface CommLinkRow {
  id: number;
  wave_version_id: number;
  link_key: string;
  token: string;
  destination_url: string;
  label: string;
}
export interface CommSendRow {
  id: number;
  wave_id: number;
  wave_version_id: number;
  contact_id: number | null;
  email_normalized: string | null;
  status: string;
  claim_token: string | null;
  claimed_at: string | null;
  attempted_at: string | null;
  provider_message_id: string | null;
  error_code: string | null;
  excluded_reason: string | null;
  unsub_token: string | null;
  open_token: string | null;
  created_at: string;
  updated_at: string;
}
export interface CommLinkClicksDailyRow {
  link_id: number;
  day: string;
  raw_count: number;
  filtered_count: number;
}
export interface CommOpenRow {
  send_id: number;
  first_at: string;
  last_at: string;
  count: number;
}
export interface CommOpensDailyRow {
  wave_version_id: number;
  day: string;
  count: number;
}
export interface CommRelayVisitsDailyRow {
  structure_id: number;
  day: string;
  count: number;
}
export interface CommTestSendRow {
  id: number;
  wave_id: number;
  wave_version_id: number | null;
  content_hash: string;
  frozen_hash: string;
  transport: string;
  trial_id: string | null;
  recipient: string;
  status: string;
  provider_message_id: string | null;
  error_code: string | null;
  created_at: string;
}
export interface CommAuditRow {
  id: number;
  user_id: number | null;
  action: string;
  entity: string;
  entity_id: number | null;
  detail_json: string | null;
  created_at: string;
}
