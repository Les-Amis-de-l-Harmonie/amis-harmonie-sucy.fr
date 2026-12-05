-- Formulaire de contact : numéro de téléphone facultatif. Le visiteur doit donner au moins un
-- e-mail ou un téléphone (vérifié côté serveur, src/lib/contact/fields.ts).
-- Migration uniquement additive : email reste NOT NULL et vaut '' quand seul le téléphone est donné.

ALTER TABLE contact_submissions ADD COLUMN telephone TEXT;
