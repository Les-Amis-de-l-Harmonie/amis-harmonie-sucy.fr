-- Migration number: 0028 	 2026-12-18T00:00:00.000Z
-- Codes promo HelloAsso (docs/reservations-helloasso.md §10). Uniquement des ajouts de colonnes.
-- L'API donne, par article de commande, `discount.code` et `discount.amount` (centimes) :
-- https://dev.helloasso.com/reference/get_organizations-organizationslug-orders

ALTER TABLE helloasso_items ADD COLUMN discount_code TEXT;
ALTER TABLE helloasso_items ADD COLUMN discount_cents INTEGER NOT NULL DEFAULT 0;

-- Prix avant réduction (nul pour une saisie manuelle) et code promo utilisé.
ALTER TABLE reservations ADD COLUMN initial_price_cents INTEGER;
ALTER TABLE reservations ADD COLUMN discount_code TEXT;

-- Le prix initial est déjà connu pour les commandes lues ; le nom du code arrive à la
-- prochaine relecture complète.
UPDATE reservations
SET initial_price_cents = (
  SELECT i.initial_amount_cents FROM helloasso_items i WHERE i.id = reservations.helloasso_item_id
)
WHERE helloasso_item_id IS NOT NULL AND initial_price_cents IS NULL;
