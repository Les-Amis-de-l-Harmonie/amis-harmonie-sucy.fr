# Réservations par événement et données HelloAsso - conception

Statut : **conception validée le 18/12/2026 pour le codage.** Le code est développé sur une branche dédiée et n'arrive sur `main` qu'au moment de la mise en production (migration, puis déploiement).

But : remplacer le montage Activepieces + Google Sheets par un système de réservation générique
sur le site (admin), utilisé d'abord pour le Thé Dansant « Sucy Dansant » du 31/01/2027
(payant, plusieurs tarifs, objectif 156 places), sans rien changer au parcours public : la
billetterie reste sur HelloAsso, la page du site garde son bouton vers HelloAsso.

## 1. Faits HelloAsso vérifiés (documentation officielle, lue le 18/12/2026)

| Sujet                    | Fait                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Source                                                                                                                                                                                                                              |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authentification         | OAuth2 « client credentials » : `POST https://api.helloasso.com/oauth2/token`. Jeton d'accès valable 30 min, jeton de rafraîchissement valable 30 jours et renouvelé à chaque usage. Il est **interdit** de redemander un jeton avec l'identifiant et le secret à chaque appel : il faut rafraîchir.                                                                                                                                                                                                                                                                                              | [getting-started](https://dev.helloasso.com/docs/getting-started)                                                                                                                                                                   |
| Limites                  | Sur l'API d'authentification seulement : 10 appels / 10 s, 20 / 10 min, 50 / h, sinon `429`. Aucune limite chiffrée n'est documentée pour l'API v5 elle-même.                                                                                                                                                                                                                                                                                                                                                                                                                                     | [limitation-api](https://dev.helloasso.com/docs/limitation-api)                                                                                                                                                                     |
| Clé d'une association    | Créée dans « Mon compte > Intégrations et API ». Elle reçoit le rôle `OrganizationAdmin` et les privilèges `AccessPublicData`, `AccessTransactions`, `Checkout`.                                                                                                                                                                                                                                                                                                                                                                                                                                  | [obtenir-une-clé-api](https://dev.helloasso.com/docs/obtenir-une-clé-api), [privilèges-et-rôles](https://dev.helloasso.com/docs/privilèges-et-rôles)                                                                                |
| Commandes                | `GET /v5/organizations/{slug}/orders` (toute l'association, filtre `formTypes`) et `GET /v5/organizations/{slug}/forms/{formType}/{formSlug}/orders`. Paramètres : `from`, `to` (exclusif), `pageSize` (défaut 20), `continuationToken`, `withDetails=true` (champs personnalisés), `sortOrder`. Une commande contient le payeur, les articles (`items` : tarif `name`, `tierId`, `amount`, participant `user`, `customFields`, `qrCode`, `state`) et les paiements (`payments` : `state`, `paymentMeans`, `cashOutState`, `idCashOut`, `cashOutDate`, `refundOperations`). Montants en centimes. | [orders (association)](https://dev.helloasso.com/reference/get_organizations-organizationslug-orders), [orders (formulaire)](https://dev.helloasso.com/reference/get_organizations-organizationslug-forms-formtype-formslug-orders) |
| Paiements                | `GET /v5/organizations/{slug}/payments` : mêmes filtres, plus `states` et `sortField` = `Date`, `UpdateDate` ou `CreationDate`. Chaque paiement porte sa commande (`order.id`, `formSlug`, `formType`), ses remboursements et son état de versement.                                                                                                                                                                                                                                                                                                                                              | [payments](https://dev.helloasso.com/reference/get_organizations-organizationslug-payments), [états](https://dev.helloasso.com/docs/etats-des-paiements)                                                                            |
| Tarifs d'un formulaire   | `GET /v5/organizations/{slug}/forms/{formType}/{formSlug}/public` : `tiers` (`id`, `label`, `price`, `tierType`) et leurs champs personnalisés. Liste des formulaires : `GET /v5/organizations/{slug}/forms`.                                                                                                                                                                                                                                                                                                                                                                                     | [form public](https://dev.helloasso.com/reference/get_organizations-organizationslug-forms-formtype-formslug-public)                                                                                                                |
| Versements               | Détail d'un versement : `GET /v5/organizations/{slug}/cash-out/{cashOutId}/export`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | [cash-out](https://dev.helloasso.com/reference/get_organizations-organizationslug-cash-out-cashoutid-export)                                                                                                                        |
| Pagination               | Par `continuationToken`. Pas de total (`totalCount = -1`). **La fin est une page vide**, pas l'absence de jeton. La taille de page maximale n'est pas documentée.                                                                                                                                                                                                                                                                                                                                                                                                                                 | [pagination](https://dev.helloasso.com/docs/pagination)                                                                                                                                                                             |
| Notifications : URL      | Pour une **association**, la doc ne décrit qu'**une** URL, saisie dans « Mon compte > Intégrations et API ». Plusieurs URL (jusqu'à 5, filtrables par type) n'existent que par l'API réservée aux **partenaires**.                                                                                                                                                                                                                                                                                                                                                                                | [notifications-webhook](https://dev.helloasso.com/docs/notifications-webhook)                                                                                                                                                       |
| Notifications : sécurité | La signature (`x-ha-signature`, HMAC-SHA256) est **réservée aux partenaires**. Pour une association, seul contrôle documenté : l'adresse IP d'envoi (production `51.138.206.200`). Une demande de signature pour les associations est ouverte sur le forum, sans réponse.                                                                                                                                                                                                                                                                                                                         | [secure-webhook](https://dev.helloasso.com/docs/secure-webhook), [annonce](https://dev.helloasso.com/changelog/signature-de-notification), [forum](https://dev.helloasso.com/discuss/69f6fc1cf9bcc8322c5e2292)                      |
| Notifications : format   | `{ eventType: "Order" \| "Payment" \| "Form" \| "Organization", data }`. Un remboursement arrive comme `Payment` avec `state: "Refunded"` et `refundOperations`. Sans réponse 200, HelloAsso réessaie 16 fois (de 3 s à 27 h).                                                                                                                                                                                                                                                                                                                                                                    | [types](https://dev.helloasso.com/docs/notification-exemple), [remboursé](https://dev.helloasso.com/docs/paiement-remboursé)                                                                                                        |
| Remboursement par API    | Fermé aux clés d'association (obsolète). Les remboursements se font dans l'interface HelloAsso.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | [changelog](https://dev.helloasso.com/changelog/mise-à-jour-de-sécurité-api-remboursement)                                                                                                                                          |
| Bac à sable              | `https://api.helloasso-sandbox.com`, comptes séparés.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | [sandbox](https://dev.helloasso.com/docs/environnements-production-et-sandbox-test)                                                                                                                                                 |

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

- `reservation_events` : `slug` (clé, reprise telle quelle dans les autres tables : `event_slug`), `title`, `starts_at`, `place`, `capacity`,
  `kind` (`free` / `paid`), `helloasso_form_type`, `helloasso_form_slug` (lien facultatif),
  `archived_at`. Deux lignes au départ : `rencontre-harmonies-2026` (513 places, gratuit) et
  `sucy-dansant-2027` (156 places, formulaire `Event` / `the-dansant-2027-sucy-en-brie`).
- `reservation_rates` : `event_slug`, `label`, `price_cents`, `helloasso_tier_id` (nul pour un tarif
  hors ligne), `seats` (1, ou 0 pour un article qui n'est pas une place), `sort_order`, `active`, `needs_review`.
  Les tarifs du Thé Dansant 2027 sont **importés du formulaire HelloAsso** (bouton « Importer les
  tarifs »), puis complétés à la main (« Offert » 0 €). Un tarif HelloAsso inconnu rencontré à la
  synchronisation est créé automatiquement et signalé « à vérifier ».
- `reservations` : une ligne = une personne ou un groupe au même tarif.
  `event_slug`, `origin` (`web`, `admin`, `helloasso`), `helloasso_item_id` (unique) et
  `helloasso_order_id`, `status` (`active`, `pending` = à confirmer, `cancelled` ; `active` est
  gardé de la Rencontre pour que son code reste inchangé), `status_locked` (statut fixé par un
  admin : la synchronisation ne le change plus), `email_unique` (1 pour le formulaire gratuit du
  site : une réservation par e-mail ; 0 ailleurs, un payeur HelloAsso prend plusieurs places),
  `payment_status` (`paid`, `unpaid`, `offered`, `refunded`, `none` pour le gratuit),
  `payment_means` (`helloasso`, `card`, `cash`, `check`), `rate_id`, `rate_label`,
  `unit_price_cents`, `party_size`, demandeur (`requester_name`), `last_name`, `first_name`,
  `email`, `email_normalized`, `phone`, `partner_association`, `dance_club`, `group_label`
  (table), `comment`, puis les colonnes de la Rencontre reprises telles quelles (`interests`,
  `source`, `newsletter_*`, `confirmation_*`, `unsubscribed_at`, `anonymized_at`), `created_at`,
  `updated_at`.
  Les 7 statuts de la feuille deviennent des libellés calculés : Payé, Non payé, À confirmer,
  Offert, Annulé (= annulé non payé ou remboursé), Annulé (payé) (= annulé, payé, non
  remboursé), Absent (= non pointé 24 h après le début, si le pointage a été utilisé), et
  Réservé pour un événement gratuit. Aucune contrainte CHECK sur les statuts : la validation est
  dans le code (`src/lib/reservations/model.ts`).
- `reservation_checkins` : même structure que l'actuelle (`event_slug`, `reservation_id`, `delta`,
  `op_id` unique, `operator`).
- `reservation_ledger` : bilan de l'événement hors billetterie : `event_slug`, `kind`
  (`income` / `expense`), `category` (bar, tombola, salle, orchestre, autre…), `label`,
  `amount_cents`, `payment_means`, `entry_date`, `note`.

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
   (les liens du module Communication restent valides). `status` inchangé (`active` /
   `cancelled`), `payment_status = none`, `email_unique = 1`, tarif « Entrée gratuite » 0 €.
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

## 8. Réalisé (branche `feat/reservations-helloasso`) et écarts avec la conception

Code : `src/lib/helloasso/` (client, ingestion, dérivation des réservations, synchronisation,
accès), `src/lib/reservations/` (modèle, tableau de bord, accès base), API
`src/app/api/admin/{event-reservations,reservation-events,helloasso}.ts`, écrans
`src/app/admin/{ReservationsHub,EventReservationsAdmin,EventReservationsConfig,HelloAssoAdmin}.tsx`.
Le schéma exact est celui de `migrations/0027_generic_reservations_helloasso.sql`.

- **Cron** : `*/10 * * * *`, routé par `routeScheduled` comme les deux autres. Rien n'est lu tant
  que `helloasso_sync_state.mode` n'est pas `on` (réglage de `/admin/helloasso`, `off` par
  défaut) ou sans les trois secrets. Relecture complète toutes les 24 h, reprise là où elle
  s'est arrêtée si elle dépasse la limite de pages d'un passage.
- **Annulation sans mouvement de paiement** (article annulé chez HelloAsso sans remboursement) :
  vue à la relecture complète, donc sous 24 h au plus, ou tout de suite avec « Tout relire ».
  Un remboursement, lui, est vu au passage suivant (liste des paiements triée par mise à jour).
- **Accès** : réservations, tarifs et bilan d'un événement pour tous les admins ; `/admin/helloasso`
  (synchronisation et comptabilité toutes campagnes) pour les rôles de
  `HELLOASSO_ADMIN_ROLES` dans `src/lib/helloasso/access.ts`, seul endroit à modifier.
- **Montants** : le pourboire laissé à HelloAsso (`tip_cents`) est stocké à part et n'entre dans
  aucune recette. Dans le tableau de bord d'un événement, tout paiement HelloAsso (carte,
  prélèvement, virement) est regroupé sous « En ligne (HelloAsso) ». Une réservation « Annulé
  (payé) » reste comptée dans l'encaissé (l'argent n'a pas été rendu) mais plus dans les places.
- **Remboursement partiel** : si les remboursements connus d'un paiement font moins que son
  montant, la commande n'est pas annulée en bloc ; c'est l'état de chaque article chez HelloAsso
  qui décide. La comptabilité compte la somme des remboursements traités.
- **Paiement en plusieurs fois** : à vérifier sur le bac à sable HelloAsso avant de s'y fier. Si
  HelloAsso marque l'article réglé dès la première échéance, le tableau de bord de l'événement
  affichera le prix entier alors que la comptabilité ne compte que les échéances reçues.
- **Articles qui ne sont pas des places** (don, option) : visibles dans la comptabilité HelloAsso,
  pas dans les entrées de l'événement ; pour les compter au bilan, ajouter une ligne de recette.
- **Réservation HelloAsso** : participant, tarif et prix non modifiables dans l'admin ; table,
  commentaire et statut le sont. Un statut forcé pose `status_locked` ; « Revenir au statut
  HelloAsso » le lève. Pas de suppression (annulation seulement).
- **Événements** : créés et réglés dans l'admin (onglet Configuration). La Rencontre, qui a un
  formulaire public sur le site, garde son écran d'origine ; les autres événements utilisent
  l'écran générique. La liste imprimable `/admin/reservations/impression` reste propre à la
  Rencontre ; pour les autres, bouton « Imprimer » de la liste et export CSV.
- **Mode accueil** : pour tout événement ; affiche le tarif, le demandeur et « À encaisser » pour
  une réservation payante non réglée. Le `qr_code` des billets est stocké, pas encore scanné.
- **Hors version 1**, comme prévu : notification (webhook), scan des QR codes, détail des
  versements ligne à ligne.

### Essai local avec l'API simulée

```shell
npx wrangler d1 migrations apply amis-harmonie-db --local
npx wrangler d1 execute amis-harmonie-db --local --file src/db/seed-local.sql
node scripts/helloasso-mock.mjs --port 8787          # commandes fictives
# .dev.vars : HELLOASSO_API_BASE=http://localhost:8787, HELLOASSO_CLIENT_ID=mock,
#             HELLOASSO_CLIENT_SECRET=mock, HELLOASSO_TOKEN_KEY=$(head -c 32 /dev/urandom | base64)
npm run dev
curl "http://localhost:5173/cdn-cgi/handler/scheduled?cron=*/10+*+*+*+*"
```

Cookie `admin_session=dev-superadmin-session` pour `/admin/helloasso`. Scénarios : `POST
/_mock/order`, `/_mock/refund`, `/_mock/cashout`, `/_mock/expire` (voir l'en-tête du script).

## 9. Mise en production (dans cet ordre, chaque étape sur feu vert de Maxime)

1. Secrets du Worker : `HELLOASSO_CLIENT_ID`, `HELLOASSO_CLIENT_SECRET` (créés par Maxime dans
   HelloAsso), `HELLOASSO_TOKEN_KEY` (32 octets aléatoires en base64, jamais affichés). Sans eux,
   le site fonctionne et ne lit rien.
2. Relever les agrégats de la Rencontre avant bascule (aucun nom, aucun e-mail) :
   `SELECT COUNT(*), SUM(party_size), SUM(newsletter_opt_in), SUM(unsubscribed_at IS NOT NULL)
FROM free_reservations` et `SELECT COUNT(*), SUM(delta) FROM free_reservation_checkins`.
3. `npx wrangler d1 migrations apply amis-harmonie-db --remote` (0027, ajouts seulement).
4. **Tout de suite après**, sans rien faire dans l'admin entre les deux : fusion de la branche
   dans `main`, puis `npm run release`. Entre 3 et 4, l'ancien code écrit encore dans
   `free_reservations` : une modification faite dans cet intervalle ne serait pas recopiée.
5. Contrôle : mêmes agrégats sur `reservations WHERE event_slug = 'rencontre-harmonies-2026'` et
   `reservation_checkins`. En cas d'écart sur les désinscriptions, requête rejouable :
   `UPDATE reservations SET unsubscribed_at = (SELECT f.unsubscribed_at FROM free_reservations f
WHERE f.id = reservations.id) WHERE unsubscribed_at IS NULL AND id IN (SELECT id FROM
free_reservations WHERE unsubscribed_at IS NOT NULL)`.
6. Dans `/admin/reservations` > Sucy Dansant 2027 > Configuration : vérifier capacité (156) et
   lien vers le formulaire ; « Importer les tarifs HelloAsso ».
7. Dans `/admin/helloasso` : « Tout relire depuis HelloAsso » (reprise de l'historique), contrôle
   par agrégats avec HelloAsso et la feuille, puis activation de la lecture automatique.
8. Période en parallèle avec Activepieces ; son arrêt, et la suppression ultérieure des tables
   `free_*`, restent des décisions séparées.

## 10. Codes promo HelloAsso (migration 0028)

**Ce que donne l'API.** Dans la liste des commandes, chaque article porte `discount` :
`code` (le code promo appliqué à l'article, peut être nul) et `amount` (réduction en centimes),
en plus de `amount` (prix payé, après réduction) et `initialAmount` (prix avant réduction).
La commande ne porte que le total (`amount.discount`), sans le nom du code. Référence : schéma
`HelloAsso.Api.V5.Common.Models.Statistics.ItemDiscount` de
<https://dev.helloasso.com/reference/get_organizations-organizationslug-orders>.

**Stockage (ajouts de colonnes seulement).** `helloasso_items.discount_code` et
`discount_cents` ; `reservations.initial_price_cents` (prix avant réduction, nul pour une saisie
manuelle) et `reservations.discount_code`. `unit_price_cents` reste le prix réellement payé :
les recettes ne changent pas. La migration remplit tout de suite le prix initial des
réservations déjà lues (il était déjà en base) ; le **nom du code** arrive à la relecture
complète suivante (automatique sous 24 h, ou « Tout relire »), car le contenu enregistré de
chaque commande change et elle est donc réécrite.

**Affichage.** Fiche d'une réservation HelloAsso : prix initial, réduction, prix payé, code.
Liste : « 20 € au lieu de 25 € » et le code ; la recherche trouve un code. Tableau de bord :
« Par tarif » indique les places à prix réduit et le total de leurs réductions ; un bloc
« Réductions et codes promo » donne par code le nombre de billets et le total des réductions
(réservations non annulées). Export CSV des réservations : colonnes « Prix initial », « Réduction »,
« Code promo » ; export du bilan : ligne « Réductions accordées » (information, déjà déduite des
entrées).

**Limite.** Si HelloAsso renvoie une réduction sans code (`discount.code` nul), le site affiche
« Réduction sans code ».

**Mise en production** : `npx wrangler d1 migrations apply amis-harmonie-db --remote` (0028),
puis fusion et `npm run release`, puis « Tout relire depuis HelloAsso » (ou attendre la relecture
quotidienne). La migration peut précéder le déploiement sans risque : l'ancien code ignore les
nouvelles colonnes.

## 11. Réservation manuelle à plusieurs personnes (migration 0029)

**Demande (21/12/2026).** Dans l'ajout manuel, ne plus saisir un demandeur et un nombre de
personnes, mais ajouter les autres personnes à la réservation ; le demandeur est alors la
personne principale.

**Fonctionnement.**

- Le formulaire d'ajout demande la personne principale (nom, prénom, e-mail, téléphone, tarif,
  association partenaire, club de danse), puis « Ajouter une personne » ajoute des lignes (nom,
  prénom, tarif repris du principal, prix modifiable). Statut, paiement, moyen de paiement, table
  et commentaire sont communs. Les champs « Demandeur » et « Nombre de personnes » ont disparu de
  l'ajout.
- À l'enregistrement : **une réservation par personne** (1 place chacune, comme un billet
  HelloAsso), toutes avec le même `booking_id` (identifiant de groupe, équivalent manuel de la
  commande HelloAsso) et `requester_name` = la personne principale. Une place à 0 € d'un groupe
  est « Offert » même si le reste du groupe est « Non payé ». À la création, e-mail, téléphone et
  commentaire ne sont portés que par la personne principale ; une personne rattachée ensuite
  peut avoir les siens.
- Fiche d'une réservation : les autres personnes de la même réservation (ou de la même commande
  HelloAsso) sont listées ; « Ajouter une personne à cette réservation » rattache une personne à
  une réservation manuelle, même saisie seule au départ. Une commande HelloAsso ne se complète
  pas ainsi. Modification, annulation et suppression restent par personne ; renommer la personne
  principale met à jour le demandeur du groupe.
- Sans double comptage : chaque personne compte une place et son propre prix ; la vue par
  demandeur regroupe le groupe sous le nom du principal ; le mode accueil pointe chaque personne
  et la recherche par le nom du demandeur trouve tout le groupe ; l'export CSV a une colonne
  « Groupe » (groupe manuel ou numéro de commande HelloAsso).
- `party_size` reste pour l'existant (Rencontre, formulaire public gratuit, anciennes saisies) :
  le champ « Nombre de personnes » n'apparaît plus qu'à la modification d'une réservation qui
  compte déjà plusieurs personnes.

**Mise en production** : `npx wrangler d1 migrations apply amis-harmonie-db --remote` (0029,
une colonne et un index), puis fusion et `npm run release`. La migration d'abord : l'ancien code
ignore la colonne, le nouveau en a besoin.
