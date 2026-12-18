# Module Communication — conception technique

Statut : en développement (décembre 2026). Plan fonctionnel validé par Maxime le 17/12/2026.
Ce document est la référence pour le code de `src/lib/communication/`, des API
`/api/admin/communication/*`, des routes publiques `/m/*`, `/r/*`, `/preferences/*` et
des pages `/admin/communication/*`.

## 1. Décisions fixées

- **Campagnes facultatives uniquement** (newsletters, invitations, relances). Les convocations
  d'AG, les rappels de présence (`src/lib/notifications/`) et les e-mails transactionnels
  (Resend, `src/lib/email.ts`) restent hors du module et ne sont pas modifiés.
- **Transport des campagnes** : API Gmail (`gmail.send`) depuis la boîte dédiée
  `communication@amis-harmonie-sucy.fr`, OAuth « Interne ». `Reply-To` :
  `maxime@amis-harmonie-sucy.fr`. Nom d'expéditeur choisi par variante ; défaut
  « Les Amis de l'Harmonie de Sucy-en-Brie ». Le transport est derrière une interface
  (`MailTransport`). Seul un essai explicite peut être simulé si Gmail n'est pas connecté.
- **Mode global** `off | test | on`, **off par défaut**, vérifié côté serveur, fail-closed
  (ligne absente, valeur inconnue, Gmail non connecté pour `on` ⇒ `off`).
  - `off` : rien ne part, ni essai ni vague.
  - `test` : seuls les envois d'essai explicites partent, et uniquement vers le destinataire
    d'essai des réglages. Les vagues ne tournent pas.
  - `on` : les vagues **approuvées** tournent. Les essais vont toujours au destinataire d'essai.
- **Accès** : table `comm_operators` (droit nominatif, résolu par l'identifiant du compte de la session, jamais par son adresse). Au départ, seul le compte de Maxime.
  Le lien de navigation est affiché aux `SUPER_ADMIN`, mais chaque page et chaque API vérifie
  l'appartenance à `comm_operators` (sinon 403 / page « Accès réservé »).
- **Aucune approbation automatique.** Une vague n'est approuvée que par un clic d'opérateur,
  après un essai réel réussi pour toutes les versions figées.
- **Pixel d'ouverture** : réglage global (`open_tracking_enabled`). **Décision du président du
  17/12/2026** : quand le réglage est actif, le pixel est inséré **sans consentement préalable**
  pour tous les contacts, sauf opposition (`comm_contacts.open_tracking_opt_out_at`, migration
  0026), avec le suivi individuel `comm_opens`. C'est un écart assumé avec la recommandation CNIL du
  12/03/2026 (point 3.1 : consentement requis pour mesurer la performance des campagnes).
  Contreparties : phrase dans le pied de chaque e-mail, paragraphe dans les mentions légales
  (`src/app/pages/Legal.tsx`), opposition sur la page de préférences ou par l'opérateur (fiche
  contact, « Mesure d'ouverture » + Retirer). L'opposition efface les `comm_opens` de la personne.
  Le consentement `tracking` n'est plus lu ; un retrait antérieur a été converti en opposition.
- **Clics** : comptés de façon agrégée par lien et par jour, sans identifiant de personne,
  sans cookie, sans IP ni user-agent stockés. Pas de suivi individuel des clics en v1.
- **HelloAsso** : pas d'API. On compte les clics sortants vers la billetterie.
- **Pas de rotation de comptes, pas d'envoi à des adresses publiques collectées** : seuls les
  contacts avec un consentement `newsletter` actif sont éligibles. Les structures (CRM) ne
  reçoivent rien du moteur ; leurs échanges sont suivis comme actions CRM.

## 2. Modèle de données (migration `0022_add_communication.sql`, additive)

Toutes les dates en UTC ISO 8601. Adresses normalisées : `trim().toLowerCase()`.

| Table                                                                                                                                                                                                                                                                            | Rôle                                                                                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `comm_operators(user_id PK → users.id, granted_at, granted_by)`                                                                                                                                                                                                                  | Droit d'accès. Amorcée par migration pour `maxime@amis-harmonie-sucy.fr`.                                                                                                                                                              |
| `comm_settings(id=1, mode, test_recipient, sender_name_default, reply_to, sender_email, daily_cap, batch_size, window_start, window_end, open_tracking_enabled, updated_at, updated_by)`                                                                                         | Réglages. Défauts : `off`, `leducmaxime@gmail.com`, nom par défaut, `maxime@…`, `communication@…`, 100, 10, `09:00`, `19:00`, 0.                                                                                                       |
| `comm_gmail_credentials(id=1, account_email, refresh_token_enc, scope, connected_at, connected_by)`                                                                                                                                                                              | Jeton de rafraîchissement chiffré AES-GCM (secret `COMM_TOKEN_KEY`).                                                                                                                                                                   |
| `comm_contacts(id, email_normalized UNIQUE, email_display, first_name, last_name, source, source_ref, pref_token UNIQUE, notes, created_at, updated_at, last_interaction_at)`                                                                                                    | Personnes (particuliers).                                                                                                                                                                                                              |
| `comm_contact_tags(contact_id, tag, PK(contact_id, tag))`                                                                                                                                                                                                                        | Étiquettes servant aux segments (`adherent_2026_2027`, `ancien_adherent`, `rencontre_2026_presence`, `the_dansant`, `club`, `partenaire`, `grand_public`…).                                                                            |
| `comm_consents(id, contact_id, purpose, granted_at, source, proof, text_version, withdrawn_at, created_at)`                                                                                                                                                                      | `purpose ∈ {newsletter, tracking}`. Ligne la plus récente par (contact, purpose) = état.                                                                                                                                               |
| `comm_suppressions(email_normalized PK, reason, created_at, source, note)`                                                                                                                                                                                                       | Opposition **indépendante des fiches**. `reason ∈ {unsubscribe, hard_bounce, complaint, manual, imported}`. Un import ne la lève jamais. Seul un opérateur peut la retirer, avec trace d'audit.                                        |
| `comm_segments(id, name, definition_json, created_at, updated_at)`                                                                                                                                                                                                               | Filtres sauvegardés : `{ tagsAll?: string[], tagsAny?: string[], tagsNone?: string[] }`.                                                                                                                                               |
| `comm_structures(id, name, short_name, kind, city, distance_km, priority, styles, website, phone, email, owner_user_id, pipeline_status, next_action, next_action_at, relay_slug UNIQUE, relay_target_url, history_json, notes, created_at, updated_at)`                         | CRM. `kind ∈ {club, partenaire, association, seniors, organisateur}`, `priority ∈ {A,B,C}`, `pipeline_status ∈ {a_qualifier, contact_verifie, a_contacter, contacte, relais_accepte, diffusion_confirmee, participation, sans_suite}`. |
| `comm_structure_actions(id, structure_id, kind, summary, done_at, user_id, created_at)`                                                                                                                                                                                          | `kind ∈ {note, email, appel, visite, reponse}`.                                                                                                                                                                                        |
| `comm_campaigns(id, name, event_id NULL → events.id, goal_text, status, created_by, created_at, updated_at)`                                                                                                                                                                     | `status ∈ {active, archived}`.                                                                                                                                                                                                         |
| `comm_campaign_exclusions(campaign_id, email_normalized, reason, created_at, PK(campaign_id, email_normalized))`                                                                                                                                                                 | Exclusions propres à une campagne (ex. a déjà réservé). Peut être complétée à tout moment ; ne fait que retirer.                                                                                                                       |
| `comm_variants(id, campaign_id, name, template_key, subject, preheader, fields_json, sender_name, segment_json, priority, created_at, updated_at)`                                                                                                                               | Une version de message par public. `priority` : plus petit = prioritaire pour le dédoublonnage.                                                                                                                                        |
| `comm_waves(id, campaign_id, name, kind, parent_wave_id, scheduled_at, deadline_at, status, frozen_at, frozen_hash, tested_hash, tested_at, approved_hash, approved_at, approved_by, block_reason, created_at, updated_at)`                                                      | `kind ∈ {principale, relance}`. Machine d'états §3.                                                                                                                                                                                    |
| `comm_wave_versions(id, wave_id, variant_id, subject, preheader, sender_name, reply_to, html, text, content_hash, open_pixel INTEGER)`                                                                                                                                           | Contenu **figé** par variante (HTML compilé, liens déjà réécrits, jetons par destinataire en marqueurs).                                                                                                                               |
| `comm_links(id, wave_version_id, link_key, token UNIQUE, destination_url, label)`                                                                                                                                                                                                | Redirections : uniquement par jeton opaque.                                                                                                                                                                                            |
| `comm_sends(id, wave_id, wave_version_id, contact_id, email_normalized, status, claim_token, claimed_at, attempted_at, provider_message_id, error_code, excluded_reason, unsub_token UNIQUE, open_token UNIQUE NULL, created_at, updated_at, UNIQUE(wave_id, email_normalized))` | File d'envoi. Index `(wave_id, status)`.                                                                                                                                                                                               |
| `comm_link_clicks_daily(link_id, day, raw_count, filtered_count, PK(link_id, day))`                                                                                                                                                                                              | Compteurs agrégés.                                                                                                                                                                                                                     |
| `comm_opens(send_id PK, first_at, last_at, count)`                                                                                                                                                                                                                               | Si pixel actif et pas d'opposition de la personne. Purge à 13 mois.                                                                                                                                                                 |
| `comm_opens_daily(wave_version_id, day, count, PK(wave_version_id, day))`                                                                                                                                                                                                        | Agrégat des chargements détectés.                                                                                                                                                                                                      |
| `comm_relay_visits_daily(structure_id, day, count, PK(structure_id, day))`                                                                                                                                                                                                       | Visites via `/r/:slug`.                                                                                                                                                                                                                |
| `comm_test_sends(id, wave_id, wave_version_id, content_hash, recipient, status, provider_message_id, error_code, created_at)`                                                                                                                                                    | Essais.                                                                                                                                                                                                                                |
| `comm_audit(id, user_id, action, entity, entity_id, detail_json, created_at)`                                                                                                                                                                                                    | Journal d'administration (pas de contenu de mail, pas de liste d'adresses).                                                                                                                                                            |

## 3. Machine d'états d'une vague

```
brouillon ─geler→ figée ─essai réussi (même empreinte)→ testée ─approuver→ approuvée
   ↑                │                                              │
   └── toute modification de variante, de segment, d'horaire ou de lien ramène à brouillon
approuvée ─(mode on, heure atteinte)→ en_cours ─plus de lignes à envoyer→ terminée
en_cours ⇄ en_pause (bouton, ou quota Gmail 429)
en_cours → bloquée (ligne `claimed` périmée ou `uncertain`) ─décision humaine→ en_cours
approuvée/en_cours/en_pause ─échéance dépassée→ expirée (reliquat `expired`)
tout état non terminal ─annuler→ annulée
```

Statuts en base : `draft, frozen, tested, approved, running, paused, blocked, done, expired, cancelled`.

- **Geler** : calcule les destinataires de chaque variante (segment ∩ consentement
  `newsletter` actif ∖ suppressions ∖ exclusions de campagne ∖ destinataires d'une autre vague
  `principale` non annulée de la même campagne), dédoublonne entre variantes par `priority`,
  rend le HTML et le texte, réécrit les liens, crée `comm_wave_versions`, `comm_links`,
  `comm_sends(status='pending')` et l'empreinte SHA-256 de
  `{versions (hash), adresses triées, scheduled_at, deadline_at, expéditeur, reply_to}`.
- **Essai** : envoie chaque version au seul destinataire d'essai des réglages (modes `test`/`on`),
  liens directs, jetons personnels factices, objet `[ESSAI]`. Réussite de toutes les versions ⇒
  `tested_hash = frozen_hash`. Le transport et l'identifiant du même essai sont enregistrés par version.
- **Approuver** : opérateur, exige `tested_hash = frozen_hash` et `testedReal`, c'est-à-dire toutes
  les versions acceptées pour cette empreinte **dans le même essai Gmail**. Le moteur vérifie aussi
  `testedReal` avant de démarrer une vague et avant de réserver une ligne. La migration 0023 ramène
  les anciens états `tested` et `approved` à `frozen` et efface les preuves de test et d'approbation.
- **Liste figée = plafond** : à chaque prise en charge, la requête exclut les suppressions,
  les exclusions de campagne et les consentements retirés (`excluded` + motif).

## 4. Moteur d'envoi (cron `*/5 * * * *`)

Le cron existant `0 9 * * *` reste dédié aux rappels de présence ; `scheduled()` route selon
`controller.cron`. Chaque tick :

1. `mode ≠ on` ⇒ rien. Hors fenêtre horaire (heure de Paris) ⇒ rien.
2. Vagues `approved` dont `scheduled_at ≤ now` ⇒ `running` (si `approved_hash = frozen_hash`).
   Vagues dont `deadline_at < now` ⇒ `expired`, lignes `pending` ⇒ `expired`.
3. Toute vague `running` ayant une ligne `claimed` depuis plus de 10 min ou une ligne
   `uncertain` ⇒ `blocked` (aucun renvoi automatique).
4. Capacité = `min(batch_size, daily_cap − envois acceptés/claimed/uncertain sur 24 h glissantes)`.
5. Prise en charge atomique : marquer `excluded` les lignes `pending` supprimées/exclues, puis
   `UPDATE comm_sends SET status='claimed', claim_token=?, claimed_at=? WHERE id IN (SELECT …
status='pending' … LIMIT ?) AND status='pending' RETURNING …`.
6. Pour chaque ligne réservée : remplacer les marqueurs (désinscription, préférences, pixel),
   construire le MIME, appeler le transport, puis :
   - `accepted` ⇒ `accepted` + identifiant ;
   - `refused` (400 adresse invalide) ⇒ `refused` ;
   - `quota` (429) ⇒ la ligne repasse `pending`, la vague passe `paused` (motif quota) ;
   - `auth` (401/403) ⇒ la ligne repasse `pending`, mode effectif bloqué, vague `paused` ;
   - tout le reste (délai, 5xx, réseau, exception) ⇒ `uncertain`, vague `blocked`.
7. Une ligne `uncertain` ou `claimed` périmée se tranche à la main dans l'admin
   (« trouvée dans Envoyés » ⇒ `accepted`, « absente » ⇒ `pending`), avec audit.

## 5. Routes publiques (jamais en cache, `noindex`)

- `GET /m/c/:token` : lien de campagne ⇒ 302 vers la destination enregistrée. Comptage via
  `waitUntil`, un échec de comptage n'empêche jamais la redirection. Jeton inconnu ⇒ 302 vers
  l'accueil. `filtered_count` exclut `HEAD` et les user-agents de robots/antivirus connus
  (décidé à la volée, rien n'est stocké).
- `GET /m/o/:token.gif` : pixel 1×1, compté seulement si le réglage est actif et le jeton connu.
- `GET /m/u/:token` : page avec un bouton ; `POST /m/u/:token` : désinscription immédiate
  (formulaire ou `List-Unsubscribe=One-Click`, RFC 8058). Idempotent. Crée la suppression,
  retire le consentement `newsletter` et marque `free_reservations.unsubscribed_at` pour la
  même adresse.
- `GET/POST /preferences/:pref_token` : centre de préférences (newsletter oui/non,
  mesure d'ouverture oui/non : « non » enregistre l'opposition), sans compte.
- `GET /r/:slug` : lien de relais d'une structure ⇒ compteur du jour, 302 vers
  `relay_target_url` (sinon page de l'événement de la campagne en cours, sinon l'accueil).

Les URL ne contiennent jamais d'adresse e-mail. Les jetons sont aléatoires (≥ 128 bits,
base64url).

## 6. Gmail

- Secrets Worker : `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `COMM_TOKEN_KEY`
  (32 octets aléatoires encodés en base64 ou base64url). Les clés HMAC et AES-GCM sont dérivées
  séparément de la même clé racine ; changer celle-ci exige une reconnexion Gmail.
- `GET /api/admin/communication/gmail/connect` ⇒ Google (`scope=openid email
https://www.googleapis.com/auth/gmail.send`, `access_type=offline`, `prompt=consent`,
  `login_hint=sender_email`, `state` signé HMAC lié à la session et à l'utilisateur, cookie
  `HttpOnly; SameSite=Lax` de 10 min). Sans les secrets : `gmail.configured=false` et retour `non_configure`.
- `GET /api/admin/communication/gmail/callback` (URI enregistré chez Google) : échange du code,
  validation du state et du cookie, lecture de l'`id_token` obtenu directement du serveur de jetons
  Google par TLS (émetteur, audience, expiration, nonce, `email` = `sender_email`, `email_verified`).
  URI de production : `https://amis-harmonie-sucy.fr/api/admin/communication/gmail/callback` ;
  en local : même chemin sur l'origine de la requête. Jeton de rafraîchissement chiffré AES-GCM,
  `auth_failed_at` effacé et audit. Retour aux réglages avec `gmail=connecte` ou
  `gmail=erreur&raison=<code>` (`refus`, `etat_invalide`, `compte_inattendu`, `echange_impossible`, `non_configure`).
- `POST /api/admin/communication/gmail/disconnect` : ferme la file, révoque le jeton puis le supprime.
  Si la révocation échoue, la connexion reste bloquée et le jeton chiffré est conservé pour réessayer.
- Rafraîchissement : `POST https://oauth2.googleapis.com/token`. Le jeton d'accès n'est pas persisté.
- Les appels au point de jeton, à Gmail et à la révocation ne suivent jamais les redirections.
- Envoi : `POST https://gmail.googleapis.com/gmail/v1/users/me/messages/send` avec `raw`
  base64url. En-têtes : `From`, `To`, `Reply-To`, `Subject` (RFC 2047),
  `MIME-Version`, `multipart/alternative` (texte + HTML), `List-Unsubscribe:
<https://amis-harmonie-sucy.fr/m/u/{token}>`, `List-Unsubscribe-Post:
List-Unsubscribe=One-Click`.

## 7. Modèles

Sources MJML dans `src/lib/communication/templates/`, compilées par
`npm run emails:build` (le Worker n'exécute pas MJML). Marqueurs dans le HTML compilé :

- `{{field:clé}}` : texte saisi dans l'admin, échappé HTML à l'insertion ;
- `{{link:clé}}` : lien déclaré par le modèle, réécrit au gel en `/m/c/:token` ;
- `{{unsubscribe_url}}`, `{{preferences_url}}`, `{{open_pixel}}` : remplacés à l'envoi.

Premiers modèles : les cinq invitations Sucy Dansant 2027 (texte figé, objet et pré-en-tête
éditables) et un modèle générique « annonce » à blocs.

## 8. API admin (préfixe `/api/admin/communication`, opérateur obligatoire)

Types dans `src/lib/communication/api-types.ts`. Corps et réponses JSON (sauf redirections OAuth) ; erreur ⇒ `{ error }`.
Les GET des contacts et oppositions refusent `q` (400), afin que les adresses recherchées ne transitent pas dans les URL.

| Méthode et chemin                                                                          | Corps                                                                                                               | Réponse                                                           |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `GET /me`                                                                                  |                                                                                                                     | `CommMe` (seule route accessible aux admins non opérateurs)       |
| `GET /settings` · `PUT /settings`                                                          | `Partial<CommSettingsInput>`                                                                                        | `CommSettings`                                                    |
| `POST /stop`                                                                               |                                                                                                                     | `StopResult`                                                      |
| `GET /overview?campaignId=`                                                                |                                                                                                                     | `CommOverview`                                                    |
| `GET /contacts?tag=&consent=&page=` · `POST /contacts/search`                              | `ContactSearchInput` pour le POST                                                                                   | `ContactList`                                                     |
| `GET /contacts/:id` · `PATCH /contacts/:id`                                                | `{ notes?, tags? }`                                                                                                 | `ContactDetail`                                                   |
| `POST /contacts/:id/consent`                                                               | `{ purpose, action: "grant"\|"withdraw", proof }`                                                                   | `ContactDetail`                                                   |
| `GET /suppressions?page=` · `POST /suppressions/search`                                    | `SuppressionSearchInput` pour le POST                                                                               | `SuppressionList`                                                 |
| `POST /suppressions` · `POST /suppressions/remove`                                         | `ImportSuppressionRow` ou `{ email, proof, confirmComplaint? }` pour la levée                                       | `{ ok }`                                                          |
| `POST /import?dryRun=1`                                                                    | `{ contacts?: ImportContactRow[], suppressions?: ImportSuppressionRow[], structures?: Partial<StructureDetail>[] }` | `ImportReport`                                                    |
| `POST /sync-reservations?dryRun=1`                                                         |                                                                                                                     | `ImportReport` (consentements et retraits de `free_reservations`) |
| `GET /segments` · `POST /segments` · `PUT /segments/:id` · `DELETE /segments/:id`          | `{ name, definition }`                                                                                              | `Segment[]` / `Segment`                                           |
| `POST /segments/preview`                                                                   | `SegmentPreviewInput` (`campaignId` facultatif, retire les exclusions de la campagne)                               | `SegmentPreview`                                                  |
| `GET /structures?kind=&priority=&status=` · `POST /structures/search` · `POST /structures` | `StructureSearchInput` pour la recherche (`GET` refuse `q`)                                                         | `StructureSummary[]` / `StructureDetail`                          |
| `GET /structures/:id` · `PATCH /structures/:id` · `POST /structures/:id/actions`           | `{ kind, summary, doneAt }`                                                                                         | `StructureDetail`                                                 |
| `GET /templates` · `POST /templates/preview`                                               | `{ templateKey, preheader, fields, links }`                                                                         | `TemplateInfo[]` / `TemplatePreview`                              |
| `GET /campaigns` · `POST /campaigns`                                                       | `{ name, eventId?, goalText? }`                                                                                     | `CampaignSummary[]` / `CampaignDetail`                            |
| `GET /campaigns/:id` · `PATCH /campaigns/:id`                                              |                                                                                                                     | `CampaignDetail`                                                  |
| `POST /campaigns/:id/variants` · `PUT /variants/:id` · `DELETE /variants/:id`              | `Omit<Variant,"id">`                                                                                                | `CampaignDetail`                                                  |
| `POST /campaigns/:id/exclusions`                                                           | `{ emails: string[], reason }`                                                                                      | `{ added }`                                                       |
| `POST /campaigns/:id/waves` · `PUT /waves/:id` · `DELETE /waves/:id`                       | `{ name, kind, parentWaveId?, scheduledAt, deadlineAt }`                                                            | `WaveDetail`                                                      |
| `GET /waves/:id` · `GET /waves/:id/recipients?page=` · `GET /waves/:id/preview/:versionId` |                                                                                                                     | `WaveDetail` / `WaveRecipients` / `TemplatePreview`               |
| `POST /waves/:id/{freeze,unfreeze,test,approve,pause,resume,cancel}`                       |                                                                                                                     | `WaveActionResult`                                                |
| `POST /waves/:id/resolve`                                                                  | `{ sendId, outcome }`                                                                                               | `WaveActionResult`                                                |
| `GET /calendar?from=&to=`                                                                  |                                                                                                                     | `CalendarItem[]`                                                  |
| `GET /stats?campaignId=&waveId=`                                                           |                                                                                                                     | `CommStats`                                                       |
| `GET /audit?page=`                                                                         |                                                                                                                     | `{ items: AuditEntry[], total }`                                  |
| `GET /gmail/connect` · `GET /gmail/callback` · `POST /gmail/disconnect`                    |                                                                                                                     | redirection / `CommSettings`                                      |

## 10. Corrections issues de la revue du 17/12/2026 (priment sur §2 à §8)

**Routes publiques** : `/m/`, `/r/`, `/preferences/` exclus de `shouldCachePath` (test). Réponses
HTML autonomes (pas `Document`, aucun script ni ressource tierce, pas de balise Insights), en-têtes
`Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`.
`head` déclaré sur `/m/c`, `/m/u`, `/r` (rwsdk répond 405 sinon). `POST /m/u/:token` : aucun corps
exigé, ni cookie ni CSRF, 200 direct, pas de limitation par IP. Jeton inconnu ou purgé : même page
neutre en 200 (GET et POST). Destinations (`destination_url`, `relay_target_url`) : `https:` absolu,
validé à la saisie et au gel ; `mailto:`/`tel:` jamais réécrits. Compteurs : un seul upsert, `day` =
jour de Paris ; clics comptés seulement si la vague est `running`/`paused`/`blocked`/`done`/`expired`.
Les essais utilisent les destinations directes, pas les jetons de clic. Le compteur de relais
utilise le même filtre robots/antivirus et exclut `HEAD` (pas de compteur brut de relais).

**Cron** : `scheduled()` fait un `switch` sur deux constantes exactes (`"0 9 * * *"` ⇒ rappels de
présence, `"*/5 * * * *"` ⇒ campagnes), un `try/catch` par branche, toute autre valeur ⇒ rien +
`logger.error` avec l'expression reçue. `wrangler.jsonc` contient les deux crons. Test : chaque cron appartient aux constantes et
`"0 9 * * *"` est présent.

**Moteur, par passage** : (a) tâche quotidienne de purge si `last_purge_day` ≠ aujourd'hui (même en
mode off) ; (b) expirations ; (c) blocages (`claimed` > 10 min, `uncertain`) ; (d) si mode `on` et
fenêtre ouverte et une vague approuvée ou en cours est due : obtenir le jeton d'accès **avant** toute réservation
(`401` ou `invalid_grant` ⇒ `auth_failed_at`, vagues `paused`, aucune ligne touchée ; autre échec, délai ou réseau ⇒ passage sauté, sans blocage) ; (e) boucle bornée (`batch_size` ≤ 20, ~90 s,
`AbortSignal.timeout(20000)` par appel) qui réserve **une ligne à la fois** par un unique
`UPDATE … WHERE id = (SELECT … LIMIT 1) AND status='pending' RETURNING`, la sous-requête vérifiant
vague `running`, `approved_hash = frozen_hash`, preuve `testedReal`, fenêtre `scheduled_at ≤ now < deadline_at`, mode
`on` relu en SQL, absence de suppression et d'exclusion de campagne, consentement newsletter actif,
plafond 24 h (`count` des `accepted/claimed/uncertain` avec `claimed_at > now-24h` < `daily_cap`) ;
(f) résultat écrit par `UPDATE … WHERE id=? AND claim_token=? AND status='claimed'` ; (g) si rien
n'est réservable et plafond non atteint : `pending` inéligibles ⇒ `excluded` (motif), puis vague
`done` (UPDATE conditionné à l'absence de `pending`/`claimed`/`uncertain`).

**Classement Gmail** : tout 2xx ⇒ `accepted`. 429, et 403 de motif quota (`rateLimitExceeded`,
`userRateLimitExceeded`, `dailyLimitExceeded`) ⇒ ligne `pending`, vague
`paused` (reprise manuelle). 401, `invalid_grant`, 403 autre ⇒ ligne `pending`, `auth_failed_at`
posé (effacé à la reconnexion ; mode effectif `off` tant qu'il est posé), vagues `paused`. 400
visant explicitement le destinataire (`Invalid To/Cc/Bcc header`, `Recipient address required`)
⇒ `refused` ; autre 400 ⇒ ligne `pending`, vague `blocked`. Le motif générique `invalidArgument`
ne suffit pas. [Google documente les motifs de quota 403 et la structure des erreurs](https://developers.google.com/workspace/gmail/api/guides/handle-errors),
mais pas de motif stable propre au destinataire pour les 400 de `messages.send` ; le classement est donc conservateur. Disjoncteur :
deux `refused` dans un passage ⇒ vague `paused`. Délai, 5xx, réseau ⇒ `uncertain`, vague `blocked`.
2xx puis échec D1 : 3 tentatives, puis `logger.error` (id de ligne, id Gmail), arrêt de la boucle.
Résolution manuelle : deux issues, `accepted` (trouvé dans Envoyés) ou `pending` (absent, permis
15 min après `attempted_at`), avec audit.

**Transitions** : chaque transition (API et cron) = un seul `UPDATE … WHERE id=? AND status IN (…)`
avec contrôle `changes = 1`. Approuver reçoit `{ frozenHash }` vu par l'opérateur ; l'essai
enregistre l'empreinte relevée à son lancement. Gel = un seul `db.batch` : chaque insertion
`INSERT … SELECT … FROM json_each(?) WHERE EXISTS (vague encore draft)`, `UPDATE` de la vague en
dernier. Les destinataires sont insérés par priorité de variante, puis par `comm_contacts.id` :
c'est l'ordre d'envoi (décision du 18/12/2026, les publics les plus proches partent d'abord).
L'empreinte trie les destinataires, elle ne dépend donc pas de cet ordre. Dégel seulement depuis `frozen/tested/approved`. Modifier une variante, un segment, un lien
ou un horaire invalide dans le même batch les vagues `frozen/tested/approved` concernées (⇒ `draft`,
lignes figées supprimées). Aucun `UPDATE` sur les tables figées hors colonnes d'état de `comm_sends`.
`cancelled` : `pending` ⇒ `excluded` (`wave_cancelled`). Expirations à chaque passage.
`relance` : population = lignes `accepted` de `parent_wave_id` encore éligibles, parent
`done`/`expired`.

**Empreintes** : `content_hash` = SHA-256 de `[template_key, subject, preheader, sender_name,
sender_email, reply_to, html, text, open_pixel, liens triés [link_key, token, destination_url]]`.
`frozen_hash` = SHA-256 de `["v1", wave_id, kind, parent_wave_id, scheduled_at, deadline_at,
content_hash triés, destinataires triés [email_normalized, content_hash, pixel 0/1]]` (tableaux
JSON). Hors empreinte : jetons personnels, réglages globaux, suppressions/exclusions. Gel refusé si
horaires absents ou `deadline_at ≤ scheduled_at`, `{{unsubscribe_url}}` absent du HTML ou du texte,
marqueur `{{link:…}}` restant dans le HTML **ou le texte**, zéro destinataire.

**Consentement et opposition** : consentement actif = ligne `withdrawn_at IS NULL` (index unique
partiel `(contact_id, purpose) WHERE withdrawn_at IS NULL`) ; retrait = `UPDATE` ; nouvel accord =
nouvelle ligne ; l'import n'ajoute jamais d'accord daté d'avant un retrait existant et ignore les accords de plus de 3 ans. `/m/u` et
« newsletter non » écrivent suppression `unsubscribe` + retrait dans le même batch, et
`free_reservations.newsletter_opt_in = 0, unsubscribed_at = now` pour l'adresse, uniquement pour les
lignes dont `newsletter_opt_in = 1` (`updated_at = datetime('now')`). « Newsletter oui »
par la personne lève seulement une suppression `unsubscribe`. Pixel inséré à l'envoi et compté
seulement si la personne ne s'y est pas opposée ; l'opposition efface les `comm_opens`.

**Schéma `0022`** : `IF NOT EXISTS` / `INSERT OR IGNORE` partout (la migration est rejouée sous
`node:sqlite` dans les tests). Pas de `CHECK` sur les énumérations (validation TypeScript,
valeur inconnue ⇒ fermé). Clés étrangères : `comm_campaigns.event_id` et
`comm_structures.owner_user_id` ⇒ `ON DELETE SET NULL` ; `comm_operators.user_id` ⇒ `CASCADE` ;
colonnes de trace (`granted_by`, `updated_by`, `connected_by`, `created_by`, `approved_by`,
`comm_audit.user_id`, `comm_structure_actions.user_id`) sans clé étrangère ; `comm_sends.wave_id` ⇒
`RESTRICT`, `contact_id` ⇒ `SET NULL`, `email_normalized` nullable. Unicités :
`comm_wave_versions(wave_id, variant_id)`, `comm_links(wave_version_id, link_key)`,
`comm_variants(campaign_id, priority)`. Index : `comm_sends(claimed_at) WHERE status IN
('accepted','claimed','uncertain')`, `comm_sends(contact_id)`, `comm_sends(email_normalized)`,
`comm_waves(status, scheduled_at)`, `comm_contact_tags(tag, contact_id)`. Colonnes en plus :
`comm_variants.links_json`, `comm_gmail_credentials.auth_failed_at`, `comm_settings.last_purge_day`.
Bornes serveur : `batch_size` 1–20, `daily_cap` 1–500, `window_start < window_end`. Amorçage
`comm_operators` contrôlé après application (`count = 1`). Retours chariot refusés dans adresse,
objet, nom d'expéditeur.

**Import en ligne de commande** : `node scripts/communication-import.mjs --file payload.json`
et/ou `--sync-reservations`. Simulation par défaut (`--dry-run`), `--apply` écrit. Sans `--remote`, la
liaison est celle du D1 local. Avec `--remote`, Wrangler 4.54 utilise une configuration temporaire
limitée à la liaison `DB` explicitement marquée `remote: true` ; le dépôt n'est pas modifié. Le
script appelle les mêmes fonctions et imprime le seul rapport d’import, qui indique `target` (`local` ou `remote`). Chaque opération appliquée
est auditée sous `import_cli`, sans utilisateur ni liste d'adresses.

**Import en production** (éprouvé le 17/12/2026) : `getPlatformProxy` avec liaison distante reste
bloqué avec un jeton de compte ; `--remote` du script est conservé mais ne sert pas. Voie utilisée,
mode Communication sur `off`, dossier privé `$T` (droits 700) supprimé à la fin car il contient des
données personnelles :

1. n'exporter que les tables sources nécessaires, une par commande (`--table` n'accepte qu'une
   valeur) : `npx wrangler d1 export amis-harmonie-db --remote --no-schema --table free_reservations
--output "$T/fr.sql"`, idem `free_reservation_checkins` ;
2. copie jetable : `npx wrangler d1 migrations apply amis-harmonie-db --local --persist-to "$T/state"`,
   puis `npx wrangler d1 execute amis-harmonie-db --local --persist-to "$T/state" --file "$T/fr.sql"`
   (et l'autre fichier) ;
3. copie temporaire du script pointant vers cette base (le script lit en dur `.wrangler/state/v3`) :
   `sed 's#join(root, ".wrangler/state/v3")#"'"$T"'/state/v3"#' scripts/communication-import.mjs >
scripts/.import-tmp.mjs`, puis `--sync-reservations` et `--file payload.json`, en simulation puis
   `--apply` ; supprimer `scripts/.import-tmp.mjs` ;
4. exporter les lignes produites depuis le fichier SQLite de `$T/state/v3/d1/…` avec la fonction
   SQLite `quote()` (`INSERT INTO t (colonnes) VALUES (quote(a)||','||…)`) pour `comm_contacts`,
   `comm_contact_tags`, `comm_consents`, `comm_suppressions`, `comm_structures`, et `comm_audit` **sans
   la colonne `id`** (la production a déjà des lignes d'audit) ;
5. vérifier que ces tables sont vides en production, puis `npx wrangler d1 execute amis-harmonie-db
--remote --file "$T/to-remote.sql" -y` (580 instructions passées en une exécution le 17/12) et
   comparer les comptes.

Limite : des `INSERT` simples, donc **premier import seulement** (tables vides). Pour la suite, la
synchronisation des réservations se fait depuis l'admin (bouton « Synchroniser les réservations du
site »).

**Revue de sécurité de la passe 3** :

- Mutations de l'API admin : `Origin` identique à l'hôte (à défaut `Sec-Fetch-Site: same-origin`) et
  `Content-Type: application/json` obligatoires (403 / 415) ; l'interface déclare du JSON même sans
  corps. Une action **sans aucun corps ni `Content-Type`** reste acceptée (onglet chargé avant le
  déploiement), l'origine devant avoir été prouvée. Les routes OAuth `GET` ne sont pas concernées.
- Formulaire public de préférences : les pages publiques sont servies avec `Referrer-Policy:
  no-referrer`, donc le navigateur envoie `Origin: null` sur leur propre formulaire. Règle :
  si `Sec-Fetch-Site` est présent, seuls `same-origin` et `none` passent ; sinon on ne refuse qu'une
  `Origin` présente, différente de `null` et de l'origine du site.
- `workers_dev` et `preview_urls` sont désactivés : l'origine de production est la seule.
- Le droit d'opérateur ne survit à aucune voie : changer l'adresse d'un compte (comparée après
  `trim().toLowerCase()`), quitter ADMIN/SUPER_ADMIN ou désactiver le compte, par `/api/admin/users`
  ou par `handover` / `give-access` de `/api/admin/guardians`, supprime son droit d'opérateur (audit
  `operator_revoked_email_change|role_change|deactivation`, sans adresse) et ses sessions, dans le
  même batch que la modification ; le changement d'adresse supprime aussi ses liens de connexion en
  attente (anciens et nouveaux). La migration 0025 purge les lignes laissées avant ce correctif.
  L'interface demande une confirmation avant qu'on change sa propre adresse. Les identifiants de requête de cette API sont des
  entiers décimaux stricts (`10e-1` ⇒ 400).
- Relais `/r/:slug` : cibles limitées aux chemins du site, à `amis-harmonie-sucy.fr` et à
  `www.helloasso.com` (saisie et redirection) ; autrement, l'accueil.
- Recherche de structures par `POST /structures/search` (comme contacts et oppositions).
- Levée d'une opposition : preuve obligatoire ; une plainte exige `confirmComplaint: true` ; l'audit
  conserve le motif précédent, la preuve (adresses masquées) et un HMAC de l'adresse (clé dérivée de
  `COMM_TOKEN_KEY` seule, usage `audit` ; les secrets Google ne sont pas requis), jamais l'adresse.
  Sans clé, la levée est refusée (503).
- Une désinscription en un clic régénère le `pref_token` du contact (pas la désinscription faite
  depuis la page de préférences elle-même). Les anciens liens de préférences cessent de marcher.
- Compteurs publics bornés : 5 000 clics ou visites par lien et par jour, 50 ouvertures par message.
- Réponses publiques : `Strict-Transport-Security` identique à `setCommonHeaders`.
- Une ligne `uncertain` ou `claimed` périmée dans une vague terminée, expirée ou annulée est signalée
  dans l'aperçu (alerte) et dans `toResolve` ; confirmer son absence la passe à `expired`, pas à `pending`.

**Purge** : `comm_sends` anonymisées 13 mois après la fin de la vague (adresse, contact, jetons ⇒
`NULL`, ligne conservée) ; exclusions de campagne effacées 13 mois après archivage ; consentements
et étiquettes effacés avec le contact ; suppressions conservées ; `comm_opens` 13 mois ; contacts
sans interaction de la personne (accord, préférences, réservation — jamais un envoi) depuis 3 ans
supprimés. Ligne d'audit avec des comptes.

**Budget d'un passage** (plan Workers à confirmer, viser les limites du plan gratuit) :
1 rafraîchissement de jeton + `batch_size` appels Gmail + ~4 + 2 × `batch_size` requêtes D1.
Les API du module n'appellent pas `invalidateCache()`.

## 9. Conservation

Contact sans interaction : purge après 3 ans. Suppression : conservée (adresse seule).
Compteurs agrégés : sans limite. `comm_opens` : 13 mois. Audit : 3 ans.
