CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  image TEXT,
  location TEXT,
  description TEXT,
  date TEXT NOT NULL,
  time TEXT,
  price TEXT,
  -- Colonne héritée de migrations/0001_initial.sql, inutilisée dans src/.
  is_past INTEGER DEFAULT 0,
  details_link TEXT,
  reservation_link TEXT,
  is_public INTEGER NOT NULL DEFAULT 1,
  presence_required INTEGER NOT NULL DEFAULT 0,
  address TEXT,
  response_deadline TEXT
    CHECK (response_deadline IS NULL
           OR response_deadline GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  parental_authorization_required INTEGER NOT NULL DEFAULT 0, -- 0018
  authorization_details TEXT, -- 0018
  dress_code TEXT, -- 0020 : tenue attendue (musiciens seulement)
  call_time TEXT, -- 0020 : heure de rendez-vous (musiciens seulement)
  musician_notes TEXT -- 0020 : consignes pour les musiciens
);

CREATE TABLE IF NOT EXISTS videos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  youtube_id TEXT NOT NULL,
  thumbnail TEXT,
  is_short INTEGER NOT NULL DEFAULT 0,
  publication_date TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS publications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  instagram_post_id TEXT NOT NULL,
  thumbnail TEXT,
  publication_date TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS guestbook (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  message TEXT NOT NULL,
  date TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS contact_submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nom TEXT NOT NULL,
  prenom TEXT NOT NULL,
  email TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  telephone TEXT
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK(role IN ('SUPER_ADMIN', 'ADMIN', 'MUSICIAN')),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  kind TEXT NOT NULL DEFAULT 'member' -- 'member' | 'guardian' | 'managed' (0017, validé en TS)
);

CREATE TABLE IF NOT EXISTS musician_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  first_name TEXT,
  last_name TEXT,
  avatar TEXT,
  date_of_birth TEXT,
  phone TEXT,
  address_line1 TEXT,
  address_line2 TEXT,
  postal_code TEXT,
  city TEXT,
  harmonie_start_date TEXT,
  is_conservatory_student INTEGER NOT NULL DEFAULT 0,
  music_theory_level TEXT,
  emergency_contact_last_name TEXT,
  emergency_contact_first_name TEXT,
  emergency_contact_email TEXT,
  emergency_contact_phone TEXT,
  image_consent INTEGER,
  adhesion_2026_2027 INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS musician_instruments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  instrument_name TEXT NOT NULL,
  start_date TEXT,
  level TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS harmonie_instruments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  instrument_name TEXT NOT NULL,
  is_primary INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ideas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL CHECK(category IN ('association', 'harmonie')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'reviewed', 'accepted', 'rejected')),
  is_public INTEGER NOT NULL DEFAULT 0,
  admin_notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS idea_likes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  idea_id INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(idea_id, user_id)
);

CREATE TABLE IF NOT EXISTS insurance_instruments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  instrument_name TEXT NOT NULL,
  brand TEXT NOT NULL,
  model TEXT NOT NULL,
  serial_number TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS auth_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  acting_user_id INTEGER -- 0017 : musicien pour lequel un responsable agit
);

CREATE TABLE IF NOT EXISTS guardian_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guardian_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  child_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  relation TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (guardian_user_id <> child_user_id),
  UNIQUE (guardian_user_id, child_user_id)
);

CREATE INDEX IF NOT EXISTS idx_guardian_links_child ON guardian_links(child_user_id);

CREATE TABLE IF NOT EXISTS gallery_images (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL CHECK(category IN (
    'home_slideshow',
    'harmonie_gallery',
    'association_gallery',
    'team',
    'partners',
    'thedansant_gallery',
    'thedansant_flyers',
    'thedansant_sponsors'
  )),
  image_url TEXT NOT NULL,
  alt_text TEXT,
  link_url TEXT,
  link_name TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_events_date ON events(date);
CREATE INDEX IF NOT EXISTS idx_videos_publication_date ON videos(publication_date);
CREATE INDEX IF NOT EXISTS idx_guestbook_date ON guestbook(date);
CREATE INDEX IF NOT EXISTS idx_contact_submissions_created_at ON contact_submissions(created_at);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_expires_at ON auth_tokens(expires_at);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_sessions_session_id ON sessions(session_id);
CREATE INDEX IF NOT EXISTS idx_gallery_category ON gallery_images(category);
CREATE INDEX IF NOT EXISTS idx_gallery_sort_order ON gallery_images(category, sort_order);
CREATE INDEX IF NOT EXISTS idx_ideas_user_id ON ideas(user_id);
CREATE INDEX IF NOT EXISTS idx_ideas_status ON ideas(status);
CREATE INDEX IF NOT EXISTS idx_ideas_created_at ON ideas(created_at);
CREATE INDEX IF NOT EXISTS idx_insurance_user_id ON insurance_instruments(user_id);

CREATE TABLE IF NOT EXISTS planning_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  date TEXT NOT NULL,
  time TEXT,
  location TEXT,
  address TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS planning_availability (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  planning_event_id INTEGER NOT NULL REFERENCES planning_events(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK(status IN ('oui', 'non', 'peut-etre')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(planning_event_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_planning_events_date ON planning_events(date);
CREATE INDEX IF NOT EXISTS idx_planning_availability_event ON planning_availability(planning_event_id);
CREATE INDEX IF NOT EXISTS idx_planning_availability_user ON planning_availability(user_id);

CREATE TABLE IF NOT EXISTS event_presences (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK(status IN ('present', 'absent')),
  comment TEXT,
  status_changed_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by INTEGER, -- 0017 : compte qui a donné la réponse
  UNIQUE(event_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_event_presences_user ON event_presences(user_id);

CREATE TABLE IF NOT EXISTS free_reservations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_slug TEXT NOT NULL,
  last_name TEXT,
  first_name TEXT,
  email TEXT,
  email_normalized TEXT,
  party_size INTEGER NOT NULL CHECK (party_size BETWEEN 1 AND 50),
  interests TEXT NOT NULL DEFAULT '[]',
  source TEXT,
  newsletter_opt_in INTEGER NOT NULL DEFAULT 0,
  newsletter_consent_at TEXT,
  consent_text_version TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  origin TEXT NOT NULL DEFAULT 'web' CHECK (origin IN ('web', 'admin')),
  confirmation_sent_at TEXT,
  confirmation_error TEXT,
  unsubscribed_at TEXT,
  anonymized_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_free_reservations_event_email
  ON free_reservations(event_slug, email_normalized)
  WHERE email_normalized IS NOT NULL AND anonymized_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_free_reservations_event_status
  ON free_reservations(event_slug, status);

CREATE TABLE IF NOT EXISTS free_reservation_checkins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_slug TEXT NOT NULL,
  reservation_id INTEGER REFERENCES free_reservations(id),
  delta INTEGER NOT NULL CHECK (delta <> 0 AND delta BETWEEN -99 AND 99),
  op_id TEXT NOT NULL,
  operator TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_free_reservation_checkins_op_id
  ON free_reservation_checkins(op_id);

CREATE INDEX IF NOT EXISTS idx_free_reservation_checkins_event_reservation
  ON free_reservation_checkins(event_slug, reservation_id);

-- 0018 : droit à l'image par responsable et autorisations de sortie
CREATE TABLE IF NOT EXISTS guardian_image_consents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  child_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  guardian_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  consent INTEGER NOT NULL CHECK (consent IN (0, 1)),
  recorded_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (child_user_id, guardian_user_id)
);

CREATE TABLE IF NOT EXISTS event_authorizations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  child_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  guardian_user_id INTEGER,
  recorded_by INTEGER,
  details_snapshot TEXT,
  authorized_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (event_id, child_user_id)
);

CREATE INDEX IF NOT EXISTS idx_event_authorizations_child ON event_authorizations(child_user_id);

-- 0019 : e-mails automatiques (désactivés par défaut) et journal anti-doublon
CREATE TABLE IF NOT EXISTS notification_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  presence_reminders_mode TEXT NOT NULL DEFAULT 'off', -- 'off' | 'test' | 'on', inconnu = off
  test_recipient TEXT,
  last_run_at TEXT,
  last_run_summary TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by INTEGER
);

CREATE TABLE IF NOT EXISTS notification_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dedupe_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  event_id INTEGER,
  stage INTEGER,
  recipient_user_id INTEGER,
  recipient_email TEXT NOT NULL,
  subject_user_ids TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  sent_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_notification_log_created ON notification_log(created_at);

-- Réservations génériques et données HelloAsso (migration 0027). Les tables
-- free_reservations / free_reservation_checkins ci-dessus ne servent plus que de sauvegarde.
CREATE TABLE IF NOT EXISTS reservation_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  starts_at TEXT,
  place TEXT,
  capacity INTEGER,
  -- 'free' (gratuit sur réservation) ou 'paid' (payant, tarifs). Sans CHECK : valider dans le code.
  kind TEXT NOT NULL DEFAULT 'paid',
  helloasso_form_type TEXT,
  helloasso_form_slug TEXT,
  archived_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_reservation_events_helloasso_form
  ON reservation_events(helloasso_form_type, helloasso_form_slug)
  WHERE helloasso_form_slug IS NOT NULL;

CREATE TABLE IF NOT EXISTS reservation_rates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_slug TEXT NOT NULL REFERENCES reservation_events(slug),
  label TEXT NOT NULL,
  price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  helloasso_tier_id INTEGER,
  -- Nombre de places qu'occupe un article à ce tarif (0 = pas une place, ex. don ou option).
  seats INTEGER NOT NULL DEFAULT 1 CHECK (seats IN (0, 1)),
  -- 1 = tarif créé automatiquement par la synchronisation, à vérifier par un admin.
  needs_review INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_reservation_rates_event_tier
  ON reservation_rates(event_slug, helloasso_tier_id)
  WHERE helloasso_tier_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_reservation_rates_event ON reservation_rates(event_slug);

CREATE TABLE IF NOT EXISTS reservations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_slug TEXT NOT NULL,
  last_name TEXT,
  first_name TEXT,
  email TEXT,
  email_normalized TEXT,
  party_size INTEGER NOT NULL CHECK (party_size BETWEEN 1 AND 50),
  interests TEXT NOT NULL DEFAULT '[]',
  source TEXT,
  newsletter_opt_in INTEGER NOT NULL DEFAULT 0,
  newsletter_consent_at TEXT,
  consent_text_version TEXT,
  -- 'active' (confirmée), 'pending' (à confirmer), 'cancelled'. Sans CHECK : valider dans le code.
  status TEXT NOT NULL DEFAULT 'active',
  -- 'web' (formulaire public du site), 'admin' (saisie manuelle), 'helloasso'.
  origin TEXT NOT NULL DEFAULT 'web',
  confirmation_sent_at TEXT,
  confirmation_error TEXT,
  unsubscribed_at TEXT,
  anonymized_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  -- Champs génériques (événements payants, HelloAsso, saisie manuelle)
  -- 'none' (gratuit), 'paid', 'unpaid', 'offered', 'refunded'.
  payment_status TEXT NOT NULL DEFAULT 'none',
  -- 'helloasso', 'card', 'cash', 'check' ou NULL.
  payment_means TEXT,
  rate_id INTEGER REFERENCES reservation_rates(id),
  rate_label TEXT,
  unit_price_cents INTEGER NOT NULL DEFAULT 0 CHECK (unit_price_cents >= 0),
  requester_name TEXT,
  phone TEXT,
  partner_association TEXT,
  dance_club TEXT,
  group_label TEXT,
  comment TEXT,
  helloasso_item_id INTEGER,
  helloasso_order_id INTEGER,
  -- 1 = un admin a forcé le statut d'une réservation HelloAsso : la synchronisation n'y touche plus.
  status_locked INTEGER NOT NULL DEFAULT 0,
  -- 1 = une seule réservation par adresse e-mail et par événement (formulaire gratuit du site).
  email_unique INTEGER NOT NULL DEFAULT 0,
  -- Date de la réservation (commande HelloAsso ou saisie), pour le tri et l'affichage.
  reserved_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_reservations_event_email
  ON reservations(event_slug, email_normalized)
  WHERE email_normalized IS NOT NULL AND anonymized_at IS NULL AND email_unique = 1;

CREATE UNIQUE INDEX IF NOT EXISTS idx_reservations_helloasso_item
  ON reservations(helloasso_item_id)
  WHERE helloasso_item_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_reservations_event_status ON reservations(event_slug, status);

CREATE INDEX IF NOT EXISTS idx_reservations_helloasso_order ON reservations(helloasso_order_id);

CREATE TABLE IF NOT EXISTS reservation_checkins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_slug TEXT NOT NULL,
  reservation_id INTEGER REFERENCES reservations(id),
  delta INTEGER NOT NULL CHECK (delta <> 0 AND delta BETWEEN -99 AND 99),
  op_id TEXT NOT NULL,
  operator TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_reservation_checkins_op_id ON reservation_checkins(op_id);

CREATE INDEX IF NOT EXISTS idx_reservation_checkins_event_reservation
  ON reservation_checkins(event_slug, reservation_id);

CREATE TABLE IF NOT EXISTS reservation_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_slug TEXT NOT NULL REFERENCES reservation_events(slug),
  -- 'income' ou 'expense'.
  kind TEXT NOT NULL,
  category TEXT NOT NULL,
  label TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  payment_means TEXT,
  entry_date TEXT,
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_reservation_ledger_event ON reservation_ledger(event_slug);

CREATE TABLE IF NOT EXISTS helloasso_orders (
  id INTEGER PRIMARY KEY,
  form_slug TEXT NOT NULL,
  form_type TEXT NOT NULL,
  order_date TEXT,
  total_cents INTEGER NOT NULL DEFAULT 0,
  discount_cents INTEGER NOT NULL DEFAULT 0,
  payer_first_name TEXT,
  payer_last_name TEXT,
  payer_email TEXT,
  ha_created_at TEXT,
  ha_updated_at TEXT,
  content_hash TEXT NOT NULL,
  synced_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_helloasso_orders_form ON helloasso_orders(form_type, form_slug);

CREATE INDEX IF NOT EXISTS idx_helloasso_orders_date ON helloasso_orders(order_date);

CREATE TABLE IF NOT EXISTS helloasso_items (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES helloasso_orders(id),
  name TEXT,
  tier_id INTEGER,
  type TEXT,
  state TEXT,
  amount_cents INTEGER NOT NULL DEFAULT 0,
  initial_amount_cents INTEGER,
  price_category TEXT,
  first_name TEXT,
  last_name TEXT,
  custom_fields TEXT NOT NULL DEFAULT '[]',
  qr_code TEXT,
  tier_description TEXT,
  synced_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_helloasso_items_order ON helloasso_items(order_id);

CREATE TABLE IF NOT EXISTS helloasso_payments (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL,
  form_slug TEXT,
  form_type TEXT,
  amount_cents INTEGER NOT NULL DEFAULT 0,
  tip_cents INTEGER NOT NULL DEFAULT 0,
  payment_date TEXT,
  state TEXT,
  payment_means TEXT,
  installment_number INTEGER,
  cash_out_state TEXT,
  cash_out_id INTEGER,
  cash_out_date TEXT,
  receipt_url TEXT,
  ha_updated_at TEXT,
  content_hash TEXT NOT NULL,
  synced_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_helloasso_payments_order ON helloasso_payments(order_id);

CREATE INDEX IF NOT EXISTS idx_helloasso_payments_date ON helloasso_payments(payment_date);

CREATE INDEX IF NOT EXISTS idx_helloasso_payments_cash_out ON helloasso_payments(cash_out_id);

CREATE TABLE IF NOT EXISTS helloasso_refunds (
  id INTEGER PRIMARY KEY,
  payment_id INTEGER NOT NULL,
  amount_cents INTEGER NOT NULL DEFAULT 0,
  tip_cents INTEGER NOT NULL DEFAULT 0,
  status TEXT,
  ha_created_at TEXT,
  ha_updated_at TEXT,
  synced_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_helloasso_refunds_payment ON helloasso_refunds(payment_id);

CREATE TABLE IF NOT EXISTS helloasso_forms (
  form_type TEXT NOT NULL,
  form_slug TEXT NOT NULL,
  title TEXT,
  state TEXT,
  url TEXT,
  tiers TEXT NOT NULL DEFAULT '[]',
  synced_at TEXT NOT NULL,
  PRIMARY KEY (form_type, form_slug)
);

CREATE TABLE IF NOT EXISTS helloasso_sync_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  -- 'off' (défaut) ou 'on'. Toute autre valeur, comme une ligne absente, vaut 'off'.
  mode TEXT NOT NULL DEFAULT 'off',
  orders_watermark TEXT,
  payments_watermark TEXT,
  last_full_sync_at TEXT,
  -- Reprise d'une relecture complète interrompue : date de la dernière commande traitée.
  full_cursor TEXT,
  last_success_at TEXT,
  locked_until TEXT,
  lock_owner TEXT,
  token_ciphertext TEXT,
  token_version INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_by TEXT
);

CREATE TABLE IF NOT EXISTS helloasso_sync_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  -- 'incremental', 'full' ou 'manual-full'.
  kind TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  ok INTEGER,
  orders_read INTEGER NOT NULL DEFAULT 0,
  orders_changed INTEGER NOT NULL DEFAULT 0,
  payments_read INTEGER NOT NULL DEFAULT 0,
  payments_changed INTEGER NOT NULL DEFAULT 0,
  reservations_changed INTEGER NOT NULL DEFAULT 0,
  error TEXT
);

CREATE INDEX IF NOT EXISTS idx_helloasso_sync_runs_started ON helloasso_sync_runs(started_at);

-- Codes promo HelloAsso (migration 0028).
ALTER TABLE helloasso_items ADD COLUMN discount_code TEXT;
ALTER TABLE helloasso_items ADD COLUMN discount_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reservations ADD COLUMN initial_price_cents INTEGER;
ALTER TABLE reservations ADD COLUMN discount_code TEXT;

-- Réservations manuelles à plusieurs personnes (migration 0029).
ALTER TABLE reservations ADD COLUMN booking_id TEXT;
CREATE INDEX IF NOT EXISTS idx_reservations_booking
  ON reservations(event_slug, booking_id) WHERE booking_id IS NOT NULL;
