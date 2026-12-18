-- Migration number: 0027 	 2026-12-18T00:00:00.000Z
-- Réservations génériques par événement + données HelloAsso (docs/reservations-helloasso.md).
-- Uniquement des ajouts : `free_reservations` et `free_reservation_checkins` ne sont ni
-- modifiées ni supprimées (sauvegarde). Rejouable : IF NOT EXISTS / INSERT OR IGNORE.

-- ---------------------------------------------------------------------------
-- Événements et tarifs
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- Réservations (une ligne = une personne ou un groupe au même tarif)
-- ---------------------------------------------------------------------------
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

-- Bilan de l'événement hors billetterie (bar, tombola, dépenses…).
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

-- ---------------------------------------------------------------------------
-- Données HelloAsso, toutes campagnes (montants en centimes)
-- ---------------------------------------------------------------------------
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

-- Ligne unique (id = 1) : réglage, repères, verrou et jetons chiffrés.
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

INSERT OR IGNORE INTO helloasso_sync_state (id, mode) VALUES (1, 'off');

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

-- ---------------------------------------------------------------------------
-- Événements de départ
-- ---------------------------------------------------------------------------
INSERT OR IGNORE INTO reservation_events (slug, title, starts_at, place, capacity, kind)
VALUES (
  'rencontre-harmonies-2026', 'Rencontre d''Harmonies', '2026-11-14T15:00:00+01:00',
  'Espace Jean-Marie Poirier, Sucy-en-Brie', 513, 'free'
);

INSERT OR IGNORE INTO reservation_events (
  slug, title, starts_at, place, capacity, kind, helloasso_form_type, helloasso_form_slug
) VALUES (
  'sucy-dansant-2027', 'Sucy Dansant 2027', '2027-01-31T14:00:00+01:00',
  'Espace Jean-Marie Poirier, Sucy-en-Brie', 156, 'paid', 'Event', 'the-dansant-2027-sucy-en-brie'
);

INSERT INTO reservation_rates (event_slug, label, price_cents, sort_order)
SELECT 'rencontre-harmonies-2026', 'Entrée gratuite', 0, 0
WHERE NOT EXISTS (
  SELECT 1 FROM reservation_rates WHERE event_slug = 'rencontre-harmonies-2026'
);

INSERT INTO reservation_rates (event_slug, label, price_cents, sort_order)
SELECT 'sucy-dansant-2027', 'Offert', 0, 100
WHERE NOT EXISTS (SELECT 1 FROM reservation_rates WHERE event_slug = 'sucy-dansant-2027');

-- ---------------------------------------------------------------------------
-- Reprise de la Rencontre d'Harmonies : copie avec les mêmes identifiants.
-- Les anciennes tables restent intactes.
-- ---------------------------------------------------------------------------
INSERT OR IGNORE INTO reservations (
  id, event_slug, last_name, first_name, email, email_normalized, party_size, interests, source,
  newsletter_opt_in, newsletter_consent_at, consent_text_version, status, origin,
  confirmation_sent_at, confirmation_error, unsubscribed_at, anonymized_at, created_at,
  updated_at, payment_status, rate_id, rate_label, unit_price_cents, email_unique, reserved_at
)
SELECT
  f.id, f.event_slug, f.last_name, f.first_name, f.email, f.email_normalized, f.party_size,
  f.interests, f.source, f.newsletter_opt_in, f.newsletter_consent_at, f.consent_text_version,
  f.status, f.origin, f.confirmation_sent_at, f.confirmation_error, f.unsubscribed_at,
  f.anonymized_at, f.created_at, f.updated_at, 'none',
  (SELECT r.id FROM reservation_rates r WHERE r.event_slug = f.event_slug ORDER BY r.id LIMIT 1),
  (SELECT r.label FROM reservation_rates r WHERE r.event_slug = f.event_slug ORDER BY r.id LIMIT 1),
  0, 1, f.created_at
FROM free_reservations f;

INSERT OR IGNORE INTO reservation_checkins (
  id, event_slug, reservation_id, delta, op_id, operator, created_at
)
SELECT id, event_slug, reservation_id, delta, op_id, operator, created_at
FROM free_reservation_checkins;
