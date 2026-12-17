-- Passe 3 : index manquants repérés à la revue de sécurité (aucune donnée modifiée).
-- Recherche des réservations par adresse (désinscription, synchronisation).
CREATE INDEX IF NOT EXISTS idx_free_reservations_email ON free_reservations(email_normalized);
-- Statistiques par version figée et journal d'administration trié par date / purgé par date.
CREATE INDEX IF NOT EXISTS idx_comm_sends_version ON comm_sends(wave_version_id);
CREATE INDEX IF NOT EXISTS idx_comm_audit_created ON comm_audit(created_at);
