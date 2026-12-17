-- Migration number: 0022 	 2026-12-17T02:23:59.212Z
CREATE TABLE IF NOT EXISTS comm_operators (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  granted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  granted_by INTEGER
);
CREATE TABLE IF NOT EXISTS comm_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  mode TEXT NOT NULL DEFAULT 'off',
  test_recipient TEXT DEFAULT 'leducmaxime@gmail.com',
  sender_name_default TEXT NOT NULL DEFAULT 'Les Amis de l''Harmonie de Sucy-en-Brie',
  reply_to TEXT NOT NULL DEFAULT 'maxime@amis-harmonie-sucy.fr',
  sender_email TEXT NOT NULL DEFAULT 'communication@amis-harmonie-sucy.fr',
  daily_cap INTEGER NOT NULL DEFAULT 100 CHECK (daily_cap BETWEEN 1 AND 500),
  batch_size INTEGER NOT NULL DEFAULT 10 CHECK (batch_size BETWEEN 1 AND 20),
  window_start TEXT NOT NULL DEFAULT '09:00',
  window_end TEXT NOT NULL DEFAULT '19:00',
  open_tracking_enabled INTEGER NOT NULL DEFAULT 0 CHECK (open_tracking_enabled IN (0, 1)),
  last_purge_day TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_by INTEGER
);
CREATE TABLE IF NOT EXISTS comm_gmail_credentials (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  account_email TEXT NOT NULL,
  refresh_token_enc TEXT NOT NULL,
  scope TEXT NOT NULL,
  connected_at TEXT NOT NULL,
  connected_by INTEGER,
  auth_failed_at TEXT
);
CREATE TABLE IF NOT EXISTS comm_contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email_normalized TEXT NOT NULL UNIQUE,
  email_display TEXT NOT NULL,
  first_name TEXT,
  last_name TEXT,
  source TEXT,
  source_ref TEXT,
  pref_token TEXT NOT NULL UNIQUE,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_interaction_at TEXT
);
CREATE TABLE IF NOT EXISTS comm_contact_tags (
  contact_id INTEGER NOT NULL REFERENCES comm_contacts(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  PRIMARY KEY (contact_id, tag)
);
CREATE TABLE IF NOT EXISTS comm_consents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contact_id INTEGER NOT NULL REFERENCES comm_contacts(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL,
  granted_at TEXT NOT NULL,
  source TEXT,
  proof TEXT,
  text_version TEXT,
  withdrawn_at TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_comm_consents_active
  ON comm_consents(contact_id, purpose) WHERE withdrawn_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_comm_consents_contact_purpose ON comm_consents(contact_id, purpose);
CREATE TABLE IF NOT EXISTS comm_suppressions (
  email_normalized TEXT PRIMARY KEY NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL,
  source TEXT NOT NULL,
  note TEXT
);
CREATE TABLE IF NOT EXISTS comm_segments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  definition_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS comm_structures (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  short_name TEXT,
  kind TEXT NOT NULL,
  city TEXT,
  distance_km REAL,
  priority TEXT,
  styles TEXT,
  website TEXT,
  phone TEXT,
  email TEXT,
  owner_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  pipeline_status TEXT NOT NULL DEFAULT 'a_qualifier',
  next_action TEXT,
  next_action_at TEXT,
  relay_slug TEXT UNIQUE,
  relay_target_url TEXT,
  history_json TEXT NOT NULL DEFAULT '{}',
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS comm_structure_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  structure_id INTEGER NOT NULL REFERENCES comm_structures(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  summary TEXT NOT NULL,
  done_at TEXT NOT NULL,
  user_id INTEGER,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS comm_campaigns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  event_id INTEGER REFERENCES events(id) ON DELETE SET NULL,
  goal_text TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_by INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS comm_campaign_exclusions (
  campaign_id INTEGER NOT NULL REFERENCES comm_campaigns(id) ON DELETE CASCADE,
  email_normalized TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (campaign_id, email_normalized)
);
CREATE TABLE IF NOT EXISTS comm_variants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER NOT NULL REFERENCES comm_campaigns(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  template_key TEXT NOT NULL,
  subject TEXT NOT NULL,
  preheader TEXT NOT NULL DEFAULT '',
  fields_json TEXT NOT NULL DEFAULT '{}',
  links_json TEXT NOT NULL DEFAULT '{}',
  sender_name TEXT NOT NULL DEFAULT '',
  segment_json TEXT NOT NULL DEFAULT '{}',
  priority INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (campaign_id, priority)
);
CREATE TABLE IF NOT EXISTS comm_waves (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER NOT NULL REFERENCES comm_campaigns(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  parent_wave_id INTEGER REFERENCES comm_waves(id) ON DELETE RESTRICT,
  scheduled_at TEXT,
  deadline_at TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  frozen_at TEXT,
  frozen_hash TEXT,
  tested_hash TEXT,
  tested_at TEXT,
  approved_hash TEXT,
  approved_at TEXT,
  approved_by INTEGER,
  block_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS comm_wave_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wave_id INTEGER NOT NULL REFERENCES comm_waves(id) ON DELETE CASCADE,
  variant_id INTEGER NOT NULL REFERENCES comm_variants(id) ON DELETE RESTRICT,
  subject TEXT NOT NULL,
  preheader TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  sender_email TEXT NOT NULL,
  reply_to TEXT NOT NULL,
  html TEXT NOT NULL,
  text TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  open_pixel INTEGER NOT NULL CHECK (open_pixel IN (0, 1)),
  UNIQUE (wave_id, variant_id)
);
CREATE TABLE IF NOT EXISTS comm_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wave_version_id INTEGER NOT NULL REFERENCES comm_wave_versions(id) ON DELETE CASCADE,
  link_key TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  destination_url TEXT NOT NULL,
  label TEXT NOT NULL,
  UNIQUE (wave_version_id, link_key)
);
CREATE TABLE IF NOT EXISTS comm_sends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wave_id INTEGER NOT NULL REFERENCES comm_waves(id) ON DELETE RESTRICT,
  wave_version_id INTEGER NOT NULL REFERENCES comm_wave_versions(id) ON DELETE RESTRICT,
  contact_id INTEGER REFERENCES comm_contacts(id) ON DELETE SET NULL,
  email_normalized TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  claim_token TEXT,
  claimed_at TEXT,
  attempted_at TEXT,
  provider_message_id TEXT,
  error_code TEXT,
  excluded_reason TEXT,
  unsub_token TEXT UNIQUE,
  open_token TEXT UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (wave_id, email_normalized)
);
CREATE TABLE IF NOT EXISTS comm_link_clicks_daily (
  link_id INTEGER NOT NULL REFERENCES comm_links(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  raw_count INTEGER NOT NULL,
  filtered_count INTEGER NOT NULL,
  PRIMARY KEY (link_id, day)
);
CREATE TABLE IF NOT EXISTS comm_opens (
  send_id INTEGER PRIMARY KEY REFERENCES comm_sends(id) ON DELETE CASCADE,
  first_at TEXT NOT NULL,
  last_at TEXT NOT NULL,
  count INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS comm_opens_daily (
  wave_version_id INTEGER NOT NULL REFERENCES comm_wave_versions(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (wave_version_id, day)
);
CREATE TABLE IF NOT EXISTS comm_relay_visits_daily (
  structure_id INTEGER NOT NULL REFERENCES comm_structures(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (structure_id, day)
);
CREATE TABLE IF NOT EXISTS comm_test_sends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wave_id INTEGER NOT NULL REFERENCES comm_waves(id) ON DELETE CASCADE,
  wave_version_id INTEGER REFERENCES comm_wave_versions(id) ON DELETE SET NULL,
  content_hash TEXT NOT NULL,
  frozen_hash TEXT NOT NULL,
  recipient TEXT NOT NULL,
  status TEXT NOT NULL,
  provider_message_id TEXT,
  error_code TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS comm_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id INTEGER,
  detail_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_comm_sends_wave_status ON comm_sends(wave_id, status);
CREATE INDEX IF NOT EXISTS idx_comm_sends_quota ON comm_sends(claimed_at)
  WHERE status IN ('accepted', 'claimed', 'uncertain');
CREATE INDEX IF NOT EXISTS idx_comm_sends_contact ON comm_sends(contact_id);
CREATE INDEX IF NOT EXISTS idx_comm_sends_email ON comm_sends(email_normalized);
CREATE INDEX IF NOT EXISTS idx_comm_waves_status_schedule ON comm_waves(status, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_comm_contact_tags_tag_contact ON comm_contact_tags(tag, contact_id);

INSERT OR IGNORE INTO comm_settings (id) VALUES (1);
INSERT OR IGNORE INTO comm_operators (user_id)
  SELECT id FROM users WHERE email = 'maxime@amis-harmonie-sucy.fr';
