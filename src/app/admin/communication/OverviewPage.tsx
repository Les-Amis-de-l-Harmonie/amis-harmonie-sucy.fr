"use client";

import { useState } from "react";
import { AlertTriangle, BellOff, BellRing, FlaskConical, OctagonX, Info } from "lucide-react";
import { Badge } from "@/app/components/ui/badge";
import { Button } from "@/app/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/app/components/ui/card";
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
import type { CommMode, CommOverview } from "@/lib/communication/api-types";
import {
  COMM_ROOT,
  MODE_LABELS,
  commApi,
  formatDate,
  formatDateTime,
  formatNumber,
  PIPELINE_LABELS,
} from "./communication-client";
import {
  EmptyLine,
  ErrorBox,
  LoadingBlock,
  PageTitle,
  SuccessBox,
  WaveStatusBadge,
  StatCard,
  useLoad,
} from "./CommonParts";
import { GmailAuthFailedBanner } from "./GmailBanners";
import { TotalsGrid } from "./StatsView";

function ModeBanner({ overview }: { overview: CommOverview }) {
  const { mode, effectiveMode } = overview;
  let tone =
    "border-slate-300 bg-slate-100 text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100";
  let icon = <BellOff className="h-7 w-7 shrink-0" aria-hidden="true" />;
  let title = "Désactivé : aucun e-mail ne part";
  let detail = "Ni essai ni vague. C'est l'état normal tant que vous n'avez pas décidé d'activer.";

  if (effectiveMode === "test") {
    tone =
      "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-100";
    icon = <FlaskConical className="h-7 w-7 shrink-0" aria-hidden="true" />;
    title = "Essai : seuls les envois d'essai partent";
    detail = "Uniquement vers l'adresse d'essai des réglages. Les vagues ne tournent pas.";
  } else if (effectiveMode === "on") {
    tone =
      "border-emerald-400 bg-emerald-50 text-emerald-950 dark:border-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-100";
    icon = <BellRing className="h-7 w-7 shrink-0" aria-hidden="true" />;
    title = "Activé : les vagues approuvées partent vraiment";
    detail = "Chaque vague approuvée est envoyée à l'heure prévue, dans la fenêtre horaire.";
  }

  const differs = mode !== effectiveMode;
  return (
    <div
      role="status"
      data-testid="mode-banner"
      data-mode={mode}
      data-effective-mode={effectiveMode}
      className={cn("flex items-start gap-4 rounded-xl border-2 p-5", tone)}
    >
      {icon}
      <div className="min-w-0">
        <p className="text-xl font-bold leading-tight">{title}</p>
        <p className="mt-1 text-sm opacity-90">{detail}</p>
        {differs && (
          <p className="mt-2 flex items-start gap-1.5 text-sm font-medium">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            Mode choisi : {MODE_LABELS[mode]}. Mode réellement appliqué :{" "}
            {MODE_LABELS[effectiveMode]} (Gmail n&apos;est pas connecté ou une erreur d&apos;accès a
            bloqué les envois).
          </p>
        )}
      </div>
    </div>
  );
}

function EmergencyStop({ mode, onDone }: { mode: CommMode; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const stop = async () => {
    setBusy(true);
    setError(null);
    const result = await commApi.stop();
    setBusy(false);
    setOpen(false);
    if (!result.ok || !result.data) {
      setError(result.error);
      return;
    }
    const n = result.data.pausedWaves;
    setMessage(
      `Arrêt d'urgence effectué : mode Désactivé, ${n} vague${n > 1 ? "s" : ""} mise${n > 1 ? "s" : ""} en pause.`
    );
    onDone();
  };

  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="destructive"
        className="w-full sm:w-auto"
        disabled={busy}
        onClick={() => setOpen(true)}
      >
        <OctagonX className="mr-2 h-4 w-4" aria-hidden="true" />
        Arrêt d&apos;urgence
      </Button>
      {mode === "off" && (
        <p className="text-xs text-muted-foreground">
          Le mode est déjà Désactivé ; l&apos;arrêt d&apos;urgence met aussi en pause les vagues en
          cours.
        </p>
      )}
      {message && <SuccessBox message={message} />}
      {error && <ErrorBox message={error} />}

      <AlertDialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Arrêter tous les envois ?</AlertDialogTitle>
            <AlertDialogDescription>
              Le mode passe sur Désactivé et toutes les vagues en cours sont mises en pause. Rien ne
              part tant que vous n&apos;avez pas réactivé le mode et repris les vagues à la main.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(event) => {
                event.preventDefault();
                void stop();
              }}
            >
              {busy ? "Arrêt en cours…" : "Oui, tout arrêter"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

const ALERT_TONES = {
  info: "border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-800 dark:bg-sky-900/20 dark:text-sky-100",
  warning:
    "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-100",
  error:
    "border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-900/20 dark:text-red-100",
} as const;

export function OverviewPage() {
  const { data, error, loading, reload } = useLoad(() => commApi.overview(), "overview");
  // Les réglages ne servent qu'au bandeau Gmail : une panne ici ne bloque pas la page.
  const settings = useLoad(() => commApi.settings(), "overview-settings");

  if (loading && !data) return <LoadingBlock label="Chargement de la vue d'ensemble…" />;
  if (error && !data) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return null;

  const { opens } = data;
  return (
    <div className="space-y-6">
      <PageTitle title="Vue d'ensemble" />
      {settings.data && <GmailAuthFailedBanner gmail={settings.data.gmail} />}
      <ModeBanner overview={data} />
      <EmergencyStop mode={data.mode} onDone={reload} />

      <section aria-labelledby="next-decision" className="space-y-3">
        <h3 id="next-decision" className="text-lg font-semibold text-foreground">
          Prochaine décision
        </h3>
        {data.nextWaves.length === 0 ? (
          <EmptyLine>Aucune vague à contrôler ou à approuver.</EmptyLine>
        ) : (
          <ul className="grid gap-3 md:grid-cols-2">
            {data.nextWaves.map((wave) => (
              <li key={wave.id}>
                <a
                  href={`${COMM_ROOT}/campagnes/${wave.campaignId}#validation`}
                  className="block rounded-xl border border-border bg-card p-4 shadow-sm transition-colors hover:bg-muted/50"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-foreground">{wave.name}</p>
                    <WaveStatusBadge status={wave.status} />
                  </div>
                  <p className="text-sm text-muted-foreground">{wave.campaignName}</p>
                  <p className="mt-2 text-sm text-foreground">{formatDateTime(wave.scheduledAt)}</p>
                  <p className="text-xs text-muted-foreground">
                    {wave.recipients > 0
                      ? `${formatNumber(wave.recipients)} destinataire${wave.recipients > 1 ? "s" : ""}`
                      : "Liste pas encore figée"}
                  </p>
                  {wave.blockReason && (
                    <p className="mt-1 text-xs text-destructive">{wave.blockReason}</p>
                  )}
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="counters" className="space-y-3">
        <h3 id="counters" className="text-lg font-semibold text-foreground">
          Compteurs
        </h3>
        <TotalsGrid
          totals={data.totals}
          extra={
            <>
              <StatCard
                label="Clics filtrés"
                value={formatNumber(data.clicks.filtered)}
                hint={`${formatNumber(data.clicks.raw)} clics bruts, robots compris`}
              />
              <StatCard label="Désinscriptions" value={formatNumber(data.unsubscribes)} />
              {opens !== null && (
                <StatCard
                  label="Chargements détectés"
                  value={formatNumber(opens.detected)}
                  hint={`sur ${formatNumber(opens.measurable)} mesurables`}
                />
              )}
            </>
          }
        />
        <p className="text-xs text-muted-foreground">
          Mis à jour le {formatDateTime(data.updatedAt)}.
        </p>
      </section>

      <section aria-labelledby="alerts" className="space-y-3">
        <h3 id="alerts" className="text-lg font-semibold text-foreground">
          Alertes
        </h3>
        {data.alerts.length === 0 ? (
          <EmptyLine>Aucune alerte.</EmptyLine>
        ) : (
          <ul className="space-y-2">
            {data.alerts.map((alert, index) => (
              <li
                key={index}
                className={cn(
                  "flex items-start gap-2 rounded-lg border p-3 text-sm",
                  ALERT_TONES[alert.level]
                )}
              >
                {alert.level === "info" ? (
                  <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span className="min-w-0 flex-1">{alert.message}</span>
                {alert.href && (
                  <a href={alert.href} className="shrink-0 font-medium underline">
                    Voir
                  </a>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="crm-due" className="space-y-3">
        <h3 id="crm-due" className="text-lg font-semibold text-foreground">
          Actions CRM dues
        </h3>
        {data.structuresDue.length === 0 ? (
          <EmptyLine>Aucune action prévue dans les 7 prochains jours.</EmptyLine>
        ) : (
          <Card>
            <CardHeader className="sr-only">
              <CardTitle>Structures à relancer</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <ul className="divide-y divide-border">
                {data.structuresDue.map((structure) => (
                  <li key={structure.id}>
                    <a
                      href={`${COMM_ROOT}/structures#${structure.id}`}
                      className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm hover:bg-muted/50"
                    >
                      <span className="min-w-0">
                        <span className="font-medium text-foreground">{structure.name}</span>
                        <span className="block text-muted-foreground">
                          {structure.nextAction ?? "Action à définir"}
                        </span>
                      </span>
                      <span className="flex items-center gap-2">
                        <Badge variant="muted">{PIPELINE_LABELS[structure.pipelineStatus]}</Badge>
                        <span className="text-muted-foreground">
                          {formatDate(structure.nextActionAt)}
                        </span>
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}
      </section>
    </div>
  );
}
