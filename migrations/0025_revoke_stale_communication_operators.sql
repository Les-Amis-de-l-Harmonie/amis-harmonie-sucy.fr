-- Passe 3 : un droit d'opérateur ne survit ni à un rôle non administrateur ni à un compte désactivé.
-- Avant ce correctif, rétrograder ou désactiver un compte laissait sa ligne comm_operators en place.
INSERT INTO comm_audit (user_id, action, entity, entity_id, detail_json, created_at)
  SELECT NULL, 'operator_revoked_migration', 'operator', o.user_id, NULL,
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM comm_operators o JOIN users u ON u.id = o.user_id
  WHERE u.role NOT IN ('ADMIN', 'SUPER_ADMIN') OR u.is_active = 0;
DELETE FROM comm_operators WHERE user_id IN (
  SELECT id FROM users WHERE role NOT IN ('ADMIN', 'SUPER_ADMIN') OR is_active = 0);
