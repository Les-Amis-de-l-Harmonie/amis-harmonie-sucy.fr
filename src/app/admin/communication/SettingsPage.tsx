"use client";

import { useEffect, useId, useState } from "react";
import { AlertTriangle, CheckCircle2, Mail } from "lucide-react";
import { Badge } from "@/app/components/ui/badge";
import { Button } from "@/app/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/app/components/ui/card";
import { Input } from "@/app/components/ui/input";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/app/components/ui/alert-dialog";
import { cn } from "@/lib/utils";
import type {
  AuditEntry,
  CommMode,
  CommSettings,
  CommSettingsInput,
} from "@/lib/communication/api-types";
import {
  COMM_BASE,
  MODE_LABELS,
  commApi,
  formatDateTime,
  isPlausibleEmail,
} from "./communication-client";
import { GmailAuthFailedBanner, GmailReturnBanner, useGmailReturn } from "./GmailBanners";
import {
  EmptyLine,
  ErrorBox,
  Field,
  LoadingBlock,
  PageTitle,
  Pager,
  SuccessBox,
  useLoad,
} from "./CommonParts";

const MODES: CommMode[] = ["off", "test", "on"];

const MODE_DESCRIPTIONS: Record<CommMode, string> = {
  off: "Rien ne part : ni essai, ni vague. C'est le réglage par défaut.",
  test: "Seuls les envois d'essai explicites partent, uniquement vers l'adresse d'essai. Les vagues ne tournent pas.",
  on: "Les vagues approuvées partent vraiment à l'heure prévue. Il faut que Gmail soit connecté.",
};

function toDraft(settings: CommSettings): CommSettingsInput {
  return {
    mode: settings.mode,
    testRecipient: settings.testRecipient,
    senderNameDefault: settings.senderNameDefault,
    replyTo: settings.replyTo,
    dailyCap: settings.dailyCap,
    batchSize: settings.batchSize,
    windowStart: settings.windowStart,
    windowEnd: settings.windowEnd,
    openTrackingEnabled: settings.openTrackingEnabled,
  };
}

function ModeChoice({
  value,
  onChange,
  disabled,
  gmailConnected,
}: {
  value: CommMode;
  onChange: (mode: CommMode) => void;
  disabled: boolean;
  gmailConnected: boolean;
}) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label="Mode des envois" className="grid gap-3 md:grid-cols-3">
      {MODES.map((mode) => {
        const blocked = mode === "on" && !gmailConnected;
        return (
          <label key={mode} className="block cursor-pointer has-[:disabled]:cursor-not-allowed">
            <input
              type="radio"
              name={name}
              value={mode}
              checked={value === mode}
              disabled={disabled || blocked}
              onChange={() => onChange(mode)}
              className="peer sr-only"
            />
            <span
              className={cn(
                "block h-full rounded-lg border-2 p-3 transition-colors",
                "border-border bg-card hover:bg-muted/50",
                "peer-focus-visible:ring-2 peer-focus-visible:ring-primary",
                "peer-disabled:opacity-60",
                value === mode &&
                  (mode === "on"
                    ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-900/20"
                    : mode === "test"
                      ? "border-amber-500 bg-amber-50 dark:bg-amber-900/20"
                      : "border-slate-500 bg-slate-100 dark:bg-slate-800")
              )}
            >
              <span className="block text-sm font-semibold text-foreground">
                {MODE_LABELS[mode]}
              </span>
              <span className="mt-1 block text-xs text-muted-foreground">
                {MODE_DESCRIPTIONS[mode]}
              </span>
              {blocked && (
                <span className="mt-1 block text-xs font-medium text-warning">
                  Indisponible : connectez d&apos;abord Gmail.
                </span>
              )}
            </span>
          </label>
        );
      })}
    </div>
  );
}

function GmailCard({
  settings,
  onChange,
}: {
  settings: CommSettings;
  onChange: (settings: CommSettings) => void;
}) {
  const { gmail } = settings;
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const disconnect = async () => {
    setBusy(true);
    setError(null);
    const result = await commApi.disconnectGmail();
    setBusy(false);
    setConfirmOpen(false);
    if (!result.ok || !result.data) {
      setError(result.error);
      return;
    }
    onChange(result.data);
  };

  return (
    <Card data-testid="gmail-card">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Mail className="h-4 w-4" aria-hidden="true" />
          Boîte d&apos;envoi Gmail
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {gmail.authFailedAt ? (
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant="destructive">Connexion à refaire</Badge>
            <span className="text-muted-foreground">
              {gmail.accountEmail ? `${gmail.accountEmail} : ` : ""}Google a refusé l&apos;accès le{" "}
              {formatDateTime(gmail.authFailedAt)}.
            </span>
          </p>
        ) : gmail.connected ? (
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant="success">
              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
              Connecté
            </Badge>
            <span className="font-medium text-foreground">{gmail.accountEmail}</span>
            <span className="text-muted-foreground">
              depuis le {formatDateTime(gmail.connectedAt)}
            </span>
          </p>
        ) : (
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant="warning">Non connecté</Badge>
            <span className="text-muted-foreground">
              Tant que Gmail n&apos;est pas connecté, les envois sont simulés et le mode Activé est
              impossible.
            </span>
          </p>
        )}
        {!gmail.configured && (
          <p className="flex items-start gap-1.5 text-sm text-warning">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            La connexion Google n&apos;est pas encore configurée sur le serveur (identifiants OAuth
            manquants).
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {!gmail.connected && !gmail.authFailedAt ? (
            gmail.configured ? (
              <Button asChild>
                <a href={`${COMM_BASE}/gmail/connect`}>Connecter Gmail</a>
              </Button>
            ) : (
              <Button type="button" disabled>
                Connecter Gmail
              </Button>
            )
          ) : (
            <>
              <Button asChild variant={gmail.authFailedAt ? "default" : "outline"}>
                <a href={`${COMM_BASE}/gmail/connect`}>
                  {gmail.authFailedAt ? "Connecter Gmail" : "Reconnecter"}
                </a>
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setConfirmOpen(true)}
              >
                Déconnecter Gmail
              </Button>
            </>
          )}
        </div>
        {error && <ErrorBox message={error} />}
      </CardContent>

      <AlertDialog open={confirmOpen} onOpenChange={(open) => !busy && setConfirmOpen(open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Déconnecter Gmail ?</AlertDialogTitle>
            <AlertDialogDescription>
              L&apos;accès est révoqué chez Google et le jeton est supprimé. Le mode Activé
              redevient impossible tant que vous ne reconnectez pas la boîte.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(event) => {
                event.preventDefault();
                void disconnect();
              }}
            >
              {busy ? "Déconnexion…" : "Oui, déconnecter"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

const AUDIT_ACTIONS: Record<string, string> = {
  create: "Création",
  update: "Modification",
  delete: "Suppression",
  freeze: "Liste figée",
  unfreeze: "Liste dégelée",
  test: "Essai envoyé",
  test_start: "Essai lancé",
  approve: "Approbation",
  pause: "Mise en pause",
  resume: "Reprise",
  cancel: "Annulation",
  resolve: "Envoi tranché",
  add_variant: "Version ajoutée",
  update_variant: "Version modifiée",
  delete_variant: "Version supprimée",
  exclude: "Exclusions ajoutées",
  import: "Import",
  stop: "Arrêt d'urgence",
  grant: "Consentement ajouté",
  withdraw: "Consentement retiré",
};
const AUDIT_ENTITIES: Record<string, string> = {
  wave: "vague",
  campaign: "campagne",
  structure: "structure",
  structure_action: "action CRM",
  settings: "réglages",
  communication: "module",
  contact: "contact",
  suppression: "opposition",
  gmail: "Gmail",
};

function auditActionLabel(action: string): string {
  return AUDIT_ACTIONS[action] ?? action;
}
function auditEntityLabel(entity: string): string {
  return AUDIT_ENTITIES[entity] ?? entity;
}

/** Détail d'audit (JSON) en une ligne lisible : `recipients: 5`. Texte inconnu : tel quel. */
function formatAuditDetail(detail: string | null): string {
  if (!detail) return "";
  try {
    const parsed: unknown = JSON.parse(detail);
    if (parsed && typeof parsed === "object") {
      return Object.entries(parsed as Record<string, unknown>)
        .map(
          ([key, value]) =>
            `${key} : ${typeof value === "object" ? JSON.stringify(value) : String(value)}`
        )
        .join(", ");
    }
  } catch {
    // pas du JSON : affiché tel quel
  }
  return detail;
}

function AuditLog() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(0);
  const { data, error, loading, reload } = useLoad(() => commApi.audit(page), `audit-${page}`);

  useEffect(() => {
    // Le contrat ne donne pas la taille de page : on retient celle de la première page.
    if (data && page === 1 && data.items.length > 0) setPageSize(data.items.length);
  }, [data, page]);

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Journal d&apos;audit</CardTitle>
      </CardHeader>
      <CardContent>
        {loading && !data ? (
          <LoadingBlock label="Chargement du journal…" rows={2} />
        ) : error ? (
          <ErrorBox message={error} onRetry={reload} />
        ) : !data || data.items.length === 0 ? (
          <EmptyLine>Aucune action enregistrée.</EmptyLine>
        ) : (
          <>
            <ul className="divide-y divide-border" data-testid="audit-list">
              {data.items.map((entry: AuditEntry) => (
                <li key={entry.id} className="space-y-0.5 py-2 text-sm">
                  <p className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="font-medium text-foreground">
                      {auditActionLabel(entry.action)}
                      <span className="font-normal text-muted-foreground">
                        {" · "}
                        {auditEntityLabel(entry.entity)}
                        {entry.entityId !== null ? ` n° ${entry.entityId}` : ""}
                      </span>
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {formatDateTime(entry.at)}
                    </span>
                  </p>
                  <p className="break-all text-xs text-muted-foreground">
                    {entry.userName ?? "Système"}
                    {formatAuditDetail(entry.detail) ? ` · ${formatAuditDetail(entry.detail)}` : ""}
                  </p>
                </li>
              ))}
            </ul>
            <Pager
              page={page}
              pageSize={pageSize || data.items.length}
              total={data.total}
              onChange={setPage}
              disabled={loading}
            />
          </>
        )}
      </CardContent>
    </Card>
  );
}

export function SettingsPage() {
  const { data, error, loading, reload, setData } = useLoad(() => commApi.settings(), "settings");
  const [gmailReturn, closeGmailReturn] = useGmailReturn();
  const [draft, setDraft] = useState<CommSettingsInput | null>(null);
  const [confirmOn, setConfirmOn] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const ids = {
    recipient: useId(),
    sender: useId(),
    replyTo: useId(),
    cap: useId(),
    batch: useId(),
    start: useId(),
    end: useId(),
    tracking: useId(),
  };

  useEffect(() => {
    if (data) setDraft(toDraft(data));
  }, [data]);

  if (loading && !data) return <LoadingBlock label="Chargement des réglages…" />;
  if (error && !data) return <ErrorBox message={error} onRetry={reload} />;
  if (!data || !draft) return null;

  const original = toDraft(data);
  const dirty = JSON.stringify(original) !== JSON.stringify(draft);
  const recipient = (draft.testRecipient ?? "").trim();
  const recipientInvalid = recipient !== "" && !isPlausibleEmail(recipient);
  const testNeedsRecipient = draft.mode === "test" && !isPlausibleEmail(recipient);
  const replyInvalid = !isPlausibleEmail(draft.replyTo);
  const numbersInvalid =
    !Number.isInteger(draft.dailyCap) ||
    draft.dailyCap < 1 ||
    !Number.isInteger(draft.batchSize) ||
    draft.batchSize < 1;
  const windowInvalid =
    !draft.windowStart || !draft.windowEnd || draft.windowStart >= draft.windowEnd;
  const senderInvalid = draft.senderNameDefault.trim() === "";
  const invalid =
    recipientInvalid ||
    testNeedsRecipient ||
    replyInvalid ||
    numbersInvalid ||
    windowInvalid ||
    senderInvalid;

  const update = <K extends keyof CommSettingsInput>(key: K, value: CommSettingsInput[K]) => {
    setSaveMessage(null);
    setDraft((current) => (current ? { ...current, [key]: value } : current));
  };

  const persist = async () => {
    setSaving(true);
    setSaveError(null);
    setSaveMessage(null);
    const result = await commApi.saveSettings({
      ...draft,
      testRecipient: recipient === "" ? null : recipient,
    });
    setSaving(false);
    setConfirmOn(false);
    if (!result.ok || !result.data) {
      setSaveError(result.error);
      return;
    }
    setData(result.data);
    setSaveMessage("Réglages enregistrés.");
  };

  const save = () => {
    if (draft.mode === "on" && data.mode !== "on") {
      setConfirmOn(true);
      return;
    }
    void persist();
  };

  return (
    <div className="space-y-6">
      <PageTitle
        title="Réglages"
        description="Le mode global décide si quelque chose peut partir. Il est vérifié côté serveur."
      />
      <GmailReturnBanner
        result={gmailReturn}
        onClose={closeGmailReturn}
        connected={data.gmail.connected && !data.gmail.authFailedAt}
      />
      <GmailAuthFailedBanner gmail={data.gmail} />

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Mode des envois</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <ModeChoice
            value={draft.mode}
            onChange={(mode) => update("mode", mode)}
            disabled={saving}
            gmailConnected={data.gmail.connected && !data.gmail.authFailedAt}
          />
          {data.mode !== data.effectiveMode && (
            <p className="flex items-start gap-1.5 text-sm text-warning">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              Mode enregistré : {MODE_LABELS[data.mode]}. Mode réellement appliqué :{" "}
              {MODE_LABELS[data.effectiveMode]}.
            </p>
          )}
          {dirty && (
            <p className="text-xs text-muted-foreground">
              Rien n&apos;a changé tant que vous n&apos;enregistrez pas.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Expéditeur et cadence</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <Field
            label="Adresse d'essai"
            htmlFor={ids.recipient}
            hint="Les envois d'essai partent uniquement ici."
          >
            <Input
              id={ids.recipient}
              type="email"
              value={draft.testRecipient ?? ""}
              onChange={(event) => update("testRecipient", event.target.value)}
              aria-invalid={recipientInvalid || testNeedsRecipient}
              disabled={saving}
            />
            {recipientInvalid && (
              <p className="text-xs text-destructive">
                Cette adresse e-mail n&apos;est pas valide.
              </p>
            )}
            {!recipientInvalid && testNeedsRecipient && (
              <p className="text-xs text-destructive">
                Indiquez une adresse valide pour utiliser le mode Essai.
              </p>
            )}
          </Field>
          <Field
            label="Nom d'expéditeur par défaut"
            htmlFor={ids.sender}
            hint="Chaque version du message peut avoir son propre nom."
          >
            <Input
              id={ids.sender}
              value={draft.senderNameDefault}
              onChange={(event) => update("senderNameDefault", event.target.value)}
              disabled={saving}
            />
          </Field>
          <Field
            label="Adresse de réponse (Reply-To)"
            htmlFor={ids.replyTo}
            hint={`Adresse d'envoi : ${data.senderEmail}`}
          >
            <Input
              id={ids.replyTo}
              type="email"
              value={draft.replyTo}
              onChange={(event) => update("replyTo", event.target.value)}
              aria-invalid={replyInvalid}
              disabled={saving}
            />
            {replyInvalid && (
              <p className="text-xs text-destructive">
                Cette adresse e-mail n&apos;est pas valide.
              </p>
            )}
          </Field>
          <Field
            label="Plafond sur 24 h glissantes"
            htmlFor={ids.cap}
            hint="Nombre maximal d'e-mails acceptés par Gmail sur 24 heures."
          >
            <Input
              id={ids.cap}
              type="number"
              min={1}
              value={Number.isNaN(draft.dailyCap) ? "" : draft.dailyCap}
              onChange={(event) => update("dailyCap", event.target.valueAsNumber)}
              disabled={saving}
            />
          </Field>
          <Field
            label="Taille de lot"
            htmlFor={ids.batch}
            hint="Messages envoyés à chaque passage (toutes les 5 minutes)."
          >
            <Input
              id={ids.batch}
              type="number"
              min={1}
              value={Number.isNaN(draft.batchSize) ? "" : draft.batchSize}
              onChange={(event) => update("batchSize", event.target.valueAsNumber)}
              disabled={saving}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Fenêtre : début" htmlFor={ids.start} hint="Heure de Paris">
              <Input
                id={ids.start}
                type="time"
                value={draft.windowStart}
                onChange={(event) => update("windowStart", event.target.value)}
                disabled={saving}
              />
            </Field>
            <Field label="Fenêtre : fin" htmlFor={ids.end} hint="Heure de Paris">
              <Input
                id={ids.end}
                type="time"
                value={draft.windowEnd}
                onChange={(event) => update("windowEnd", event.target.value)}
                aria-invalid={windowInvalid}
                disabled={saving}
              />
            </Field>
            {windowInvalid && (
              <p className="col-span-2 text-xs text-destructive">
                La fin de la fenêtre doit être après le début.
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Mesure d&apos;ouverture</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <label htmlFor={ids.tracking} className="flex items-start gap-3 text-sm">
            <input
              id={ids.tracking}
              type="checkbox"
              checked={draft.openTrackingEnabled}
              onChange={(event) => update("openTrackingEnabled", event.target.checked)}
              disabled={saving}
              className="mt-0.5 h-4 w-4 rounded border-input"
            />
            <span>
              <span className="font-medium text-foreground">
                Insérer un pixel d&apos;ouverture dans les messages
              </span>
              <span className="mt-1 block text-muted-foreground">
                Le pixel est ajouté à tous les contacts, sauf à ceux qui ont refusé la mesure depuis
                leur page de préférences (décision du 17/12/2026). Le résultat indique des «
                chargements détectés », pas des lectures.
              </span>
            </span>
          </label>
          {draft.openTrackingEnabled && (
            <p className="flex items-start gap-1.5 rounded-md bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-900/20 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              Pixel inséré sans consentement préalable : écart assumé avec la recommandation de la
              CNIL du 12/03/2026. Chaque e-mail le signale en pied de page et la politique de
              confidentialité le décrit.
            </p>
          )}
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" disabled={!dirty || invalid || saving} onClick={save}>
          {saving ? "Enregistrement…" : "Enregistrer"}
        </Button>
        {dirty && !saving && (
          <Button type="button" variant="ghost" onClick={() => setDraft(toDraft(data))}>
            Annuler les modifications
          </Button>
        )}
      </div>
      {saveError && <ErrorBox message={saveError} />}
      {saveMessage && <SuccessBox message={saveMessage} />}

      <GmailCard settings={data} onChange={setData} />
      <AuditLog />

      <AlertDialog open={confirmOn} onOpenChange={(open) => !saving && setConfirmOn(open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Activer les envois ?</AlertDialogTitle>
            <AlertDialogDescription>
              En mode Activé, les vagues déjà approuvées partent vraiment, à l&apos;heure prévue et
              dans la fenêtre horaire. Vérifiez qu&apos;aucune vague approuvée ne doit rester en
              attente.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              disabled={saving}
              onClick={(event) => {
                event.preventDefault();
                void persist();
              }}
            >
              {saving ? "Enregistrement…" : "Oui, activer les envois"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
