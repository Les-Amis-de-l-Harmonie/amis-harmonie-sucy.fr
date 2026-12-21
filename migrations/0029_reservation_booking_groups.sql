-- Migration number: 0029 	 2026-12-21T00:00:00.000Z
-- Réservations manuelles à plusieurs personnes (docs/reservations-helloasso.md §11).
-- `booking_id` relie les personnes d'une même réservation saisie dans l'admin : c'est
-- l'équivalent manuel de la commande HelloAsso (`helloasso_order_id`). Ajout seulement ;
-- nul pour l'existant.

ALTER TABLE reservations ADD COLUMN booking_id TEXT;

CREATE INDEX IF NOT EXISTS idx_reservations_booking
  ON reservations(event_slug, booking_id) WHERE booking_id IS NOT NULL;
