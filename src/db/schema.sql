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
