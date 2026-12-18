# Réservations par événement et données HelloAsso - conception

Statut : **conception validée le 18/12/2026 pour le codage.** Le code est développé sur une branche dédiée et n'arrive sur `main` qu'au moment de la mise en production (migration, puis déploiement).

But : remplacer le montage Activepieces + Google Sheets par un système de réservation générique
sur le site (admin), utilisé d'abord pour le Thé Dansant « Sucy Dansant » du 31/01/2027
(payant, plusieurs tarifs, objectif 156 places), sans rien changer au parcours public : la
billetterie reste sur HelloAsso, la page du site garde son bouton vers HelloAsso.

## 1. Faits HelloAsso vérifiés (documentation officielle, lue le 18/12/2026)

| Sujet | Fait | Source |
| --- | --- | --- |
| Authentification | OAuth2 « client credentials » : `POST https://api.helloasso.com/oauth2/token`. Jeton d'accès valable 30 min, jeton de rafraîchissement valable 30 jours et renouvelé à chaque usage. Il est **interdit** de redemander un jeton avec l'identifiant et le secret à chaque appel : il faut rafraîchir. | [getting-started](https://dev.helloasso.com/docs/getting-started) |
| Limites | Sur l'API d'authentification seulement : 10 appels / 10 s, 20 / 10 min, 50 / h, sinon `429`. Aucune limite chiffrée n'est documentée pour l'API v5 elle-même. | [limitation-api](https://dev.helloasso.com/docs/limitation-api) |
| Clé d'une association | Créée dans « Mon compte > Intégrations et API ». Elle reçoit le rôle `OrganizationAdmin` et les privilèges `AccessPublicData`, `AccessTransactions`, `Checkout`. | [obtenir-une-clé-api](https://dev.helloasso.com/docs/obtenir-une-clé-api), [privilèges-et-rôles](https://dev.helloasso.com/docs/privilèges-et-rôles) |
| Commandes | `GET /v5/organizations/{slug}/orders` (toute l'association, filtre `formTypes`) et `GET /v5/organizations/{slug}/forms/{formType}/{formSlug}/orders`. Paramètres : `from`, `to` (exclusif), `pageSize` (défaut 20), `continuationToken`, `withDetails=true` (champs personnalisés), `sortOrder`. Une commande contient le payeur, les articles (`items` : tarif `name`, `tierId`, `amount`, participant `user`, `customFields`, `qrCode`, `state`) et les paiements (`payments` : `state`, `paymentMeans`, `cashOutState`, `idCashOut`, `cashOutDate`, `refundOperations`). Montants en centimes. | [orders (association)](https://dev.helloasso.com/reference/get_organizations-organizationslug-orders), [orders (formulaire)](https://dev.helloasso.com/reference/get_organizations-organizationslug-forms-formtype-formslug-orders) |
| Paiements | `GET /v5/organizations/{slug}/payments` : mêmes filtres, plus `states` et `sortField` = `Date`, `UpdateDate` ou `CreationDate`. Chaque paiement porte sa commande (`order.id`, `formSlug`, `formType`), ses remboursements et son état de versement. | [payments](https://dev.helloasso.com/reference/get_organizations-organizationslug-payments), [états](https://dev.helloasso.com/docs/etats-des-paiements) |
| Tarifs d'un formulaire | `GET /v5/organizations/{slug}/forms/{formType}/{formSlug}/public` : `tiers` (`id`, `label`, `price`, `tierType`) et leurs champs personnalisés. Liste des formulaires : `GET /v5/organizations/{slug}/forms`. | [form public](https://dev.helloasso.com/reference/get_organizations-organizationslug-forms-formtype-formslug-public) |
| Versements | Détail d'un versement : `GET /v5/organizations/{slug}/cash-out/{cashOutId}/export`. | [cash-out](https://dev.helloasso.com/reference/get_organizations-organizationslug-cash-out-cashoutid-export) |
| Pagination | Par `continuationToken`. Pas de total (`totalCount = -1`). **La fin est une page vide**, pas l'absence de jeton. La taille de page maximale n'est pas documentée. | [pagination](https://dev.helloasso.com/docs/pagination) |
| Notifications : URL | Pour une **association**, la doc ne décrit qu'**une** URL, saisie dans « Mon compte > Intégrations et API ». Plusieurs URL (jusqu'à 5, filtrables par type) n'existent que par l'API réservée aux **partenaires**. | [notifications-webhook](https://dev.helloasso.com/docs/notifications-webhook) |
| Notifications : sécurité | La signature (`x-ha-signature`, HMAC-SHA256) est **réservée aux partenaires**. Pour une association, seul contrôle documenté : l'adresse IP d'envoi (production `51.138.206.200`). Une demande de signature pour les associations est ouverte sur le forum, sans réponse. | [secure-webhook](https://dev.helloasso.com/docs/secure-webhook), [annonce](https://dev.helloasso.com/changelog/signature-de-notification), [forum](https://dev.helloasso.com/discuss/69f6fc1cf9bcc8322c5e2292) |
| Notifications : format | `{ eventType: "Order" \| "Payment" \| "Form" \| "Organization", data }`. Un remboursement arrive comme `Payment` avec `state: "Refunded"` et `refundOperations`. Sans réponse 200, HelloAsso réessaie 16 fois (de 3 s à 27 h). | [types](https://dev.helloasso.com/docs/notification-exemple), [remboursé](https://dev.helloasso.com/docs/paiement-remboursé) |
| Remboursement par API | Fermé aux clés d'association (obsolète). Les remboursements se font dans l'interface HelloAsso. | [changelog](https://dev.helloasso.com/changelog/mise-à-jour-de-sécurité-api-remboursement) |
| Bac à sable | `https://api.helloasso-sandbox.com`, comptes séparés. | [sandbox](https://dev.helloasso.com/docs/environnements-production-et-sandbox-test) |

Non vérifiable sans clé (on n'en dépend donc pas) : si une clé d'association peut, malgré la doc,
ajouter une 2e URL par `PUT /v5/partners/me/api-notifications/organizations/{slug}` ; la taille de
page maximale ; sur quelle date portent exactement `from`/`to`.

## 2. Stratégie d'ingestion : lecture périodique par l'API, sans toucher à la notification

Conséquence directe des faits : **l'URL de notification unique reste chez Activepieces**. Le site
va chercher lui-même les données par l'API (lecture seule). Aucun réglage HelloAsso n'est modifié,
et les deux systèmes tournent en parallèle sans se gêner.

- **Tâche programmée dédiée**, nouvelle expression cron `*/10 * * * *` (les deux existantes ne
  changent pas ; le compte autorise 1 000 crons). Elle ne fait rien tant que le réglage admin
  « Synchronisation HelloAsso » n'est pas activé (désactivé par défaut) et que les secrets ne sont
  pas présents.
- **À chaque passage** (1 à 3 appels) :
  1. commandes de toute l'association depuis le dernier repère moins 48 h (`from`, `withDetails`,
     ordre croissant), page après page jusqu'à la page vide ;
  2. paiements triés par date de mise à jour décroissante, jusqu'à retrouver des paiements plus
     anciens que le repère : c'est ce qui capte les **remboursements** et les **versements** des
     commandes anciennes.
- **Chaque nuit**, relecture complète (≈ 320 commandes, soit quelques pages) : elle rattrape tout
  écart, quelle que soit la sémantique exacte des filtres.
- **Reprise de l'historique** : bouton admin « Tout relire depuis HelloAsso », même code que la
  relecture complète, reprenable (curseur enregistré), sans doublon.
- **Idempotence** : chaque objet est enregistré sous son identifiant HelloAsso (commande, article,
  paiement, remboursement) avec `INSERT … ON CONFLICT DO UPDATE` ; relire dix fois donne le même
  résultat. Une ligne n'est réécrite que si son contenu a changé.
- **Jetons** : jeton d'accès et de rafraîchissement conservés chiffrés en base (AES-GCM, clé en
  secret), rafraîchis au lieu d'être redemandés, comme l'exige la doc. Un verrou en base évite
  deux synchronisations simultanées.
- **Pannes** : chaque passage est journalisé (`helloasso_sync_runs` : début, fin, nombres lus et
  modifiés, erreur). L'admin affiche « dernière synchronisation réussie il y a X min » et une
  alerte au-delà d'une heure. Aucun e-mail automatique.
- **Notification (webhook)** : pas dans cette version. Après l'arrêt d'Activepieces, on pourra
  pointer l'URL vers le site pour gagner les 10 minutes de délai ; comme elle n'est pas signée,
  elle ne servirait que de **signal** (contrôle de l'IP et d'un secret dans l'URL, puis relecture
  de la commande par l'API), jamais de source de données.
- Variable `HELLOASSO_API_BASE` : production, bac à sable, ou API simulée en local pour les tests.

## 3. Modèle de données (migration 0027, uniquement des ajouts)

Montants en centimes (entiers). Dates ISO UTC.

**Données HelloAsso, toutes campagnes (adhésions, dons, sorties, événements)** - pour la compta :

- `helloasso_orders` : `id` (HelloAsso), `form_slug`, `form_type`, `date`, `total_cents`,
  `discount_cents`, payeur (`payer_first_name`, `payer_last_name`, `payer_email`), `created_at`,
  `updated_at` HelloAsso, `synced_at`.
- `helloasso_items` : `id`, `order_id`, `name` (tarif), `tier_id`, `type`, `state`,
  `amount_cents`, `initial_amount_cents`, `price_category`, participant (`first_name`,
  `last_name`), `custom_fields` (JSON nom/réponse), `qr_code`, `tier_description`.
- `helloasso_payments` : `id`, `order_id`, `amount_cents`, `tip_cents`, `date`, `state`,
  `payment_means`, `installment_number`, `cash_out_state`, `cash_out_id`, `cash_out_date`,
  `receipt_url`, `updated_at`.
- `helloasso_refunds` : `id`, `payment_id`, `amount_cents`, `tip_cents`, `status`, dates.
- `helloasso_forms` : `form_type`, `form_slug`, `title`, `state`, `tiers` (JSON), `url`.
- `helloasso_sync_state` (repères, verrou, jetons chiffrés, réglage `mode` = `off` par défaut),
  `helloasso_sync_runs` (journal).

On ne stocke **pas** l'adresse postale ni la date de naissance du payeur, ni la charge brute :
l'API reste l'archive, une relecture complète peut ajouter un champ plus tard.

**Réservations génériques** :

- `reservation_events` : `id`, `slug` unique, `title`, `starts_at`, `place`, `capacity`,
  `kind` (`free` / `paid`), `helloasso_form_type`, `helloasso_form_slug` (lien facultatif),
  `archived_at`. Deux lignes au départ : `rencontre-harmonies-2026` (513 places, gratuit) et
  `sucy-dansant-2027` (156 places, formulaire `Event` / `the-dansant-2027-sucy-en-brie`).
- `reservation_rates` : `event_id`, `label`, `price_cents`, `helloasso_tier_id` (nul pour un tarif
  hors ligne), `seats` (1, ou 0 pour un article qui n'est pas une place), `sort_order`, `active`.
  Les tarifs du Thé Dansant 2027 sont **importés du formulaire HelloAsso** (bouton « Importer les
  tarifs »), puis complétés à la main (« Offert » 0 €). Un tarif HelloAsso inconnu rencontré à la
  synchronisation est créé automatiquement et signalé « à vérifier ».
- `reservations` : une ligne = une personne ou un groupe au même tarif.
  `event_id`, `origin` (`web`, `admin`, `helloasso`), `helloasso_item_id` (unique) et
  `helloasso_order_id`, `status` (`confirmed`, `pending` = à confirmer, `cancelled`),
  `payment_status` (`paid`, `unpaid`, `offered`, `refunded`, `none` pour le gratuit),
  `payment_means` (`helloasso`, `card`, `cash`, `check`), `rate_id`, `rate_label`,
  `unit_price_cents`, `party_size`, demandeur (`requester_name`), `last_name`, `first_name`,
  `email`, `email_normalized`, `phone`, `partner_association`, `dance_club`, `group_label`
  (table), `comment`, puis les colonnes de la Rencontre reprises telles quelles (`interests`,
  `source`, `newsletter_*`, `confirmation_*`, `unsubscribed_at`, `anonymized_at`), `created_at`,
  `updated_at`.
  Les 7 statuts de la feuille deviennent des libellés calculés : Payé, Non payé, À confirmer,
  Offert, Annulé (= annulé non payé ou remboursé), Annulé (payé) (= annulé, payé, non
  remboursé), Absent (= non pointé une fois l'événement passé).
- `reservation_checkins` : même structure que l'actuelle (`event_id`, `reservation_id`, `delta`,
  `op_id` unique, `operator`).
- `reservation_ledger` : bilan de l'événement hors billetterie : `event_id`, `kind`
  (`income` / `expense`), `category` (bar, tombola, salle, orchestre, autre…), `label`,
  `amount_cents`, `payment_means`, `date`, `note`.

**Lien HelloAsso → réservations.** Pour un événement lié à un formulaire, chaque article
HelloAsso de type inscription devient une réservation (`origin = helloasso`, 1 place). À chaque
synchronisation : les champs venus de HelloAsso (participant, demandeur = payeur, tarif, prix,
e-mail, téléphone, association partenaire, club de danse lus dans les champs personnalisés) sont
mis à jour ; les champs saisis par l'admin (table, commentaire, statut forcé) sont **conservés**.
Statut : Payé ; Annulé si l'article est annulé chez HelloAsso ou si le paiement est remboursé
(amélioration par rapport à la feuille : au niveau de l'article quand HelloAsso le permet, sinon
de la commande). Une réservation HelloAsso ne se supprime pas dans l'admin, elle s'annule.

## 4. Reprise de la Rencontre d'Harmonies (sans perte, pointage compris)

Le module actuel est **généralisé**, pas dupliqué : mêmes écrans, même API, branchés sur les
nouvelles tables.

1. La migration 0027 crée les tables et **copie** `free_reservations` → `reservations` et
   `free_reservation_checkins` → `reservation_checkins` **en gardant les mêmes identifiants**
   (les liens du module Communication restent valides). `status active` → `confirmed`,
   `payment_status = none`, tarif « Entrée gratuite » 0 €.
2. Les anciennes tables ne sont **ni modifiées ni supprimées** : elles servent de sauvegarde. Leur
   suppression fera l'objet d'une migration ultérieure, après validation.
3. Le code (formulaire public gratuit, admin, pointage, statistiques, imports et désinscription du
   module Communication) lit et écrit ensuite les nouvelles tables. Le pointage à l'entrée
   fonctionne pour tout événement, payant ou non.
4. Contrôle par agrégats, avant et après la mise en production : nombre de réservations, somme
   des places, somme des pointages, nombre d'abonnés newsletter, identiques entre anciennes et
   nouvelles tables. L'événement étant clos, aucune écriture publique n'arrive entre la migration
   et le déploiement ; une désinscription tombée dans cet intervalle est rattrapée par une
   requête de recopie de `unsubscribed_at`, rejouable.
5. L'anonymisation prévue au plus tard le 31/12/2026 reste possible avant ou après la bascule
   (elle agit sur la table en service).

## 5. Écrans admin

`/admin/reservations` (existant, généralisé), sélecteur d'événement en tête.

- **Tableau de bord** : places réservées / capacité, places restantes, taux de remplissage ;
  nombre et somme par tarif ; nombre par statut ; prix moyen par personne ; recettes en ligne,
  sur place (CB, espèces, chèque), à encaisser ; coût, bénéfice, seuil de rentabilité (en nombre
  d'entrées au prix moyen). État de la synchronisation HelloAsso.
- **Réservations** : liste triée (Date, Statut, Tarif, Demandeur, Nom, Prénom, E-mail, Téléphone,
  Association partenaire, Club de danse, Prix, Table, Commentaire), recherche, filtres (statut,
  tarif, origine, table), détail d'une réservation (avec la commande et les paiements HelloAsso
  liés), **ajout manuel** (tarif, prix modifiable, nombre de personnes, statut, moyen de
  paiement), modification, annulation.
- **Vues** : par demandeur (payé / à payer / par moyen), par table (plan de tables : effectif de
  chaque table), impression de la liste.
- **Accueil (pointage)** : écran actuel, pour tout événement.
- **Bilan** : recettes (entrées en ligne, entrées sur place, bar, tombola…) et dépenses, saisie
  des lignes hors billetterie, résultat.
- **Configuration de l'événement** : capacité, tarifs et prix, lien vers le formulaire HelloAsso,
  import des tarifs.
- **Exports CSV** : réservations, bilan.

`/admin/helloasso` (nouveau, réservé aux super-admins) : état et journal de la synchronisation,
activation, « Tout relire », et **comptabilité toutes campagnes** : paiements par période et par
formulaire (adhésions, dons, sorties, événements), remboursements, versements regroupés par
numéro de versement, export CSV.

Aucun e-mail automatique n'est ajouté. Une réservation manuelle d'un événement payant n'envoie
rien.

## 6. Ce que Maxime fait côté HelloAsso et Cloudflare (après son accord, pas avant)

1. HelloAsso > Mon compte > Intégrations et API : relever l'identifiant (`clientId`) et le secret
   de la clé API. **Ne pas régénérer** une clé existante si un autre outil s'en sert, et **ne pas
   toucher** au champ « URL de notification » (Activepieces).
2. Donner ces deux valeurs au Worker comme secrets (`HELLOASSO_CLIENT_ID`,
   `HELLOASSO_CLIENT_SECRET`), par la carte de saisie de secret, jamais dans le chat. La clé de
   chiffrement des jetons (`HELLOASSO_TOKEN_KEY`) est générée et posée sans être affichée.
3. Feux verts successifs : migration D1 distante, déploiement, activation de la synchronisation
   dans l'admin, reprise de l'historique.
4. Validation en parallèle : comparer, par agrégats (nombres et sommes), le tableau de bord du
   site aux données HelloAsso. Quand c'est bon : arrêt d'Activepieces, décidé par Maxime.

## 7. Vérification prévue

- Tests Vitest : client API (jetons, pagination jusqu'à la page vide, 401/429), ingestion
  idempotente (rejouer deux fois = aucun changement), remboursement, tarif inconnu, conservation
  des champs admin, calculs du tableau de bord et du bilan, copie de la Rencontre (agrégats).
- Essai de bout en bout en local : API HelloAsso simulée (`scripts/`), charges synthétiques,
  cron déclenché à la main, vérification des écrans.
- Aucune donnée personnelle de production n'est lue : contrôles en production par comptes et
  sommes uniquement.
