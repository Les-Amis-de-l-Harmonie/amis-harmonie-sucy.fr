-- Décision du président du 17/12/2026 : le pixel d'ouverture est inséré sans consentement préalable
-- (écart assumé avec la recommandation CNIL du 12/03/2026, point 3.1). La personne peut s'y opposer
-- depuis sa page de préférences ; NULL = mesure active, une date = opposition enregistrée.
ALTER TABLE comm_contacts ADD COLUMN open_tracking_opt_out_at TEXT;
-- Un retrait explicite de l'ancien consentement « tracking » vaut opposition.
UPDATE comm_contacts SET open_tracking_opt_out_at = (
    SELECT max(withdrawn_at) FROM comm_consents
    WHERE contact_id = comm_contacts.id AND purpose = 'tracking' AND withdrawn_at IS NOT NULL)
  WHERE EXISTS (SELECT 1 FROM comm_consents WHERE contact_id = comm_contacts.id
      AND purpose = 'tracking' AND withdrawn_at IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM comm_consents WHERE contact_id = comm_contacts.id
      AND purpose = 'tracking' AND withdrawn_at IS NULL);
