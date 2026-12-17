"use client";

import { useState } from "react";
import {
  CheckCircle2,
  Eye,
  FlaskConical,
  Pause,
  Play,
  Snowflake,
  Sun,
  XCircle,
} from "lucide-react";
import { Badge } from "@/app/components/ui/badge";
import { Button } from "@/app/components/ui/button";
import { Card, CardContent } from "@/app/components/ui/card";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/app/components/ui/dialog";
import type {
  CampaignDetail,
  WaveDetail,
  WaveRecipients,
  WaveSummary,
} from "@/lib/communication/api-types";
import {
  SEND_STATUS_LABELS,
  WAVE_ACTIONS_BY_STATUS,
  commApi,
  formatDateTime,
  formatNumber,
  shortHash,
  type WaveAction,
} from "./communication-client";
import {
  EmptyLine,
  ErrorBox,
  LoadingBlock,
  Pager,
  PreviewFrame,
  SuccessBox,
  WaveStatusBadge,
  WidthToggle,
  useLoad,
} from "./CommonParts";
import { TotalsGrid } from "./StatsView";

const ACTION_LABELS: Record<WaveAction, string> = {
  freeze: "Geler la liste",
  unfreeze: "Dégeler",
  test: "Envoyer l'essai",
  approve: "Approuver",
  pause: "Pause",
  resume: "Reprendre",
  cancel: "Annuler la vague",
};

const ACTION_ICONS: Record<WaveAction, typeof Play> = {
  freeze: Snowflake,
  unfreeze: Sun,
  test: FlaskConical,
  approve: CheckCircle2,
  pause: Pause,
  resume: Play,
  cancel: XCircle,
};

function RecipientsPanel({ waveId }: { waveId: number }) {
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useLoad<WaveRecipients>(
    () => commApi.waveRecipients(waveId, page),
    `recipients-${waveId}-${page}`
  );
  if (loading && !data) return <LoadingBlock label="Chargement de la liste figée…" rows={2} />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!data || data.items.length === 0) return <EmptyLine>La liste figée est vide.</EmptyLine>;
  return (
    <div data-testid="recipients-panel">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th className="px-2 py-2 font-medium">Adresse</th>
              <th className="px-2 py-2 font-medium">Version</th>
              <th className="px-2 py-2 font-medium">Statut</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((row, index) => (
              <tr key={`${row.email}-${index}`} className="border-b border-border last:border-0">
                <td className="px-2 py-1.5">{row.email}</td>
                <td className="px-2 py-1.5">{row.variantName}</td>
                <td className="px-2 py-1.5">
                  {SEND_STATUS_LABELS[row.status]}
                  {row.excludedReason && (
                    <span className="block text-xs text-muted-foreground">
                      {row.excludedReason}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager
        page={page}
        pageSize={data.pageSize}
        total={data.total}
        onChange={setPage}
        disabled={loading}
      />
    </div>
  );
}

function VersionPreviewDialog({
  waveId,
  version,
  onClose,
}: {
  waveId: number;
  version: WaveDetail["versions"][number] | null;
  onClose: () => void;
}) {
  const [width, setWidth] = useState<600 | 375>(600);
  const { data, error, loading } = useLoad(
    async () =>
      version
        ? commApi.wavePreview(waveId, version.id)
        : { ok: true as const, status: 200, data: null, error: null },
    `wave-preview-${waveId}-${version?.id ?? "none"}`
  );
  return (
    <Dialog open={version !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{version ? `Version figée : ${version.variantName}` : "Aperçu"}</DialogTitle>
          <DialogDescription>
            Tel que le message partira, avec les liens déjà réécrits.
          </DialogDescription>
        </DialogHeader>
        <WidthToggle width={width} onChange={setWidth} />
        <PreviewFrame
          html={data?.html ?? null}
          loading={loading}
          error={error}
          width={width}
          title="Aperçu de la version figée"
        />
      </DialogContent>
    </Dialog>
  );
}

/**
 * Libellé d'une action. Sans Gmail connecté (ou en mode Désactivé), l'essai est simulé : rien
 * n'est envoyé et il ne suffit pas pour approuver.
 */
function actionLabel(action: WaveAction, realTest: boolean): string {
  if (action === "test" && !realTest) return "Essai simulé (rien n'est envoyé)";
  return ACTION_LABELS[action];
}

const APPROVAL_BLOCKED_MESSAGE =
  "Un essai réel doit avoir été reçu sur l'adresse d'essai. Connectez Gmail (Réglages), envoyez l'essai, vérifiez-le dans la boîte, puis approuvez.";

function WaveCard({
  summary,
  parentName,
  realTest,
  onChanged,
}: {
  summary: WaveSummary;
  parentName: string | null;
  realTest: boolean;
  onChanged: () => void;
}) {
  const { data, error, loading, reload, setData } = useLoad(
    () => commApi.wave(summary.id),
    `wave-${summary.id}-${summary.status}`
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"approve" | "cancel" | null>(null);
  const [showRecipients, setShowRecipients] = useState(false);
  const [previewVersion, setPreviewVersion] = useState<WaveDetail["versions"][number] | null>(null);

  const wave = data ?? null;
  const status = wave?.status ?? summary.status;

  const run = async (action: WaveAction) => {
    setBusy(action);
    setActionError(null);
    setMessage(null);
    const result =
      action === "approve"
        ? wave?.frozenHash
          ? await commApi.approveWave(summary.id, { frozenHash: wave.frozenHash })
          : {
              ok: false as const,
              status: 0,
              data: null,
              error: "La liste n'est pas figée : rien à approuver.",
            }
        : await commApi.waveAction(summary.id, action);
    setBusy(null);
    setConfirm(null);
    if (!result.ok || !result.data) {
      setActionError(result.error);
      return;
    }
    setData(result.data.wave);
    setMessage(result.data.message);
    onChanged();
  };

  const resolve = async (sendId: number, outcome: "accepted" | "pending") => {
    setBusy(`resolve-${sendId}`);
    setActionError(null);
    setMessage(null);
    const result = await commApi.resolveSend(summary.id, { sendId, outcome });
    setBusy(null);
    if (!result.ok || !result.data) {
      setActionError(result.error);
      return;
    }
    setData(result.data.wave);
    setMessage(result.data.message);
    onChanged();
  };

  const actions = WAVE_ACTIONS_BY_STATUS[status];
  const toResolve = wave?.toResolve ?? [];

  return (
    <Card data-testid={`wave-${summary.id}`}>
      <CardContent className="space-y-4 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2 font-semibold text-foreground">
              {summary.name}
              <WaveStatusBadge status={status} />
            </p>
            {summary.kind === "relance" && (
              <p className="text-xs text-muted-foreground">
                Relance de « {parentName ?? "vague principale inconnue"} »
              </p>
            )}
            <p className="text-sm text-muted-foreground">
              Envoi : {formatDateTime(wave?.scheduledAt ?? summary.scheduledAt)}
            </p>
            <p className="text-xs text-muted-foreground">
              Échéance : {formatDateTime(wave?.deadlineAt ?? summary.deadlineAt)}
            </p>
          </div>
          {wave?.frozenHash && (
            <p className="text-xs text-muted-foreground">
              Empreinte :{" "}
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono">
                {shortHash(wave.frozenHash)}
              </code>
            </p>
          )}
        </div>

        {(wave?.blockReason ?? summary.blockReason) && (
          <p
            role="alert"
            className="rounded-md bg-red-50 p-2 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300"
          >
            {wave?.blockReason ?? summary.blockReason}
          </p>
        )}

        {loading && !wave ? (
          <LoadingBlock label="Chargement de la vague…" rows={1} />
        ) : error && !wave ? (
          <ErrorBox message={error} onRetry={reload} />
        ) : wave ? (
          <>
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <div>
                <dt className="text-xs text-muted-foreground">Destinataires figés</dt>
                <dd className="text-lg font-bold tabular-nums">{formatNumber(wave.recipients)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Gel</dt>
                <dd>{wave.frozenAt ? formatDateTime(wave.frozenAt) : "Pas encore figée"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Essai</dt>
                <dd>
                  {wave.testedAt ? (
                    wave.testedMatches ? (
                      wave.testedReal ? (
                        <Badge variant="success">Réel, reçu : même empreinte</Badge>
                      ) : (
                        <Badge variant="warning">Simulé : ne suffit pas</Badge>
                      )
                    ) : (
                      <Badge variant="warning">Périmé : à refaire</Badge>
                    )
                  ) : (
                    <Badge variant="muted">Pas encore fait</Badge>
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Approbation</dt>
                <dd>
                  {wave.approvedAt
                    ? `${formatDateTime(wave.approvedAt)}${wave.approvedByName ? ` par ${wave.approvedByName}` : ""}`
                    : "Non approuvée"}
                </dd>
              </div>
            </dl>

            {wave.versions.length > 0 && (
              <ul
                aria-label="Versions figées"
                className="divide-y divide-border rounded-lg border border-border"
              >
                {wave.versions.map((version) => (
                  <li
                    key={version.id}
                    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 p-3 text-sm"
                  >
                    <div className="min-w-0 flex-1 basis-60">
                      <p className="flex flex-wrap items-baseline gap-x-2 font-medium text-foreground">
                        {version.variantName}
                        <span className="text-xs font-normal tabular-nums text-muted-foreground">
                          {formatNumber(version.recipients)} destinataire
                          {version.recipients > 1 ? "s" : ""}
                        </span>
                      </p>
                      <p className="text-foreground">{version.subject}</p>
                      <p className="text-xs text-muted-foreground">
                        Expéditeur : {version.senderName}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setPreviewVersion(version)}
                      aria-label={`Voir la version figée ${version.variantName}`}
                    >
                      <Eye className="mr-1.5 h-4 w-4" aria-hidden="true" />
                      Aperçu
                    </Button>
                  </li>
                ))}
              </ul>
            )}

            {wave.frozenAt && <TotalsGrid totals={wave.totals} />}

            {toResolve.length > 0 && (
              <section
                aria-label="Lignes à trancher"
                className="space-y-2 rounded-lg border border-red-300 p-3 dark:border-red-800"
              >
                <p className="text-sm font-semibold text-foreground">
                  {toResolve.length} envoi{toResolve.length > 1 ? "s" : ""} à trancher à la main
                </p>
                <p className="text-xs text-muted-foreground">
                  Le résultat de l&apos;envoi est inconnu. Cherchez le message dans les « Envoyés »
                  de la boîte d&apos;envoi, puis indiquez ce que vous y voyez. Rien n&apos;est
                  renvoyé tout seul.
                </p>
                <ul className="divide-y divide-border">
                  {toResolve.map((row) => (
                    <li
                      key={row.sendId}
                      className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                    >
                      <span className="min-w-0">
                        <span className="font-medium">{row.email}</span>
                        <span className="block text-xs text-muted-foreground">
                          {SEND_STATUS_LABELS[row.status]}
                          {row.attemptedAt
                            ? ` · tentative le ${formatDateTime(row.attemptedAt)}`
                            : ""}
                        </span>
                      </span>
                      <span className="flex gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy !== null}
                          onClick={() => void resolve(row.sendId, "accepted")}
                        >
                          Trouvé dans Envoyés
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy !== null}
                          onClick={() => void resolve(row.sendId, "pending")}
                        >
                          Absent des Envoyés
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {wave.frozenAt && (
              <div className="space-y-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-expanded={showRecipients}
                  onClick={() => setShowRecipients((value) => !value)}
                >
                  {showRecipients ? "Masquer la liste figée" : "Voir la liste figée"}
                </Button>
                {showRecipients && <RecipientsPanel waveId={summary.id} />}
              </div>
            )}
          </>
        ) : null}

        {actions.length > 0 && (
          <div className="flex flex-wrap gap-2 border-t border-border pt-3">
            {actions.map((action) => {
              const Icon = ACTION_ICONS[action];
              const needsConfirm = action === "approve" || action === "cancel";
              return (
                <Button
                  key={action}
                  type="button"
                  size="sm"
                  variant={
                    action === "approve" ? "default" : action === "cancel" ? "outline" : "secondary"
                  }
                  disabled={busy !== null || loading || (action === "approve" && !wave?.testedReal)}
                  onClick={() => (needsConfirm ? setConfirm(action) : void run(action))}
                >
                  <Icon className="mr-1.5 h-4 w-4" aria-hidden="true" />
                  {busy === action ? "En cours…" : actionLabel(action, realTest)}
                </Button>
              );
            })}
          </div>
        )}
        {status === "tested" && wave && !wave.testedReal && (
          <p
            role="note"
            data-testid="approval-blocked"
            className="rounded-md bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-900/20 dark:text-amber-200"
          >
            {APPROVAL_BLOCKED_MESSAGE}
          </p>
        )}
        {actionError && <ErrorBox message={actionError} />}
        {message && <SuccessBox message={message} />}
      </CardContent>

      <AlertDialog
        open={confirm === "approve"}
        onOpenChange={(open) => busy === null && !open && setConfirm(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Approuver « {summary.name} » ?</AlertDialogTitle>
            <AlertDialogDescription>
              L&apos;approbation déclenche l&apos;envoi réel à l&apos;heure prévue si le mode est
              Activé.
              {wave && (
                <>
                  {" "}
                  {formatNumber(wave.recipients)} destinataire{wave.recipients > 1 ? "s" : ""},
                  envoi le {formatDateTime(wave.scheduledAt)}, empreinte{" "}
                  <code className="font-mono">{shortHash(wave.frozenHash, 12)}</code>.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy !== null}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy !== null || !wave?.frozenHash || !wave?.testedReal}
              onClick={(event) => {
                event.preventDefault();
                void run("approve");
              }}
            >
              {busy === "approve" ? "Approbation…" : "Oui, approuver"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={confirm === "cancel"}
        onOpenChange={(open) => busy === null && !open && setConfirm(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Annuler « {summary.name} » ?</AlertDialogTitle>
            <AlertDialogDescription>
              Les messages qui n&apos;ont pas encore été envoyés ne partiront jamais. Cette action
              est définitive.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy !== null}>Retour</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy !== null}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(event) => {
                event.preventDefault();
                void run("cancel");
              }}
            >
              {busy === "cancel" ? "Annulation…" : "Oui, annuler la vague"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {previewVersion && (
        <VersionPreviewDialog
          waveId={summary.id}
          version={previewVersion}
          onClose={() => setPreviewVersion(null)}
        />
      )}
    </Card>
  );
}

export function CampaignValidation({
  campaign,
  onChange,
}: {
  campaign: CampaignDetail;
  onChange: () => void;
}) {
  const settings = useLoad(() => commApi.settings(), "validation-settings");
  const gmail = settings.data?.gmail;
  const realTest =
    !!gmail?.connected && !gmail.authFailedAt && settings.data?.effectiveMode !== "off";
  if (campaign.waves_.length === 0) {
    return <EmptyLine>Aucune vague à valider. Créez-en une dans l&apos;onglet Planning.</EmptyLine>;
  }
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Ordre à suivre : geler la liste, envoyer l&apos;essai, contrôler, puis approuver. Rien ne
        part sans votre clic d&apos;approbation.
      </p>
      {campaign.waves_.map((wave) => (
        <WaveCard
          key={wave.id}
          summary={wave}
          parentName={campaign.waves_.find((item) => item.id === wave.parentWaveId)?.name ?? null}
          realTest={realTest}
          onChanged={onChange}
        />
      ))}
    </div>
  );
}
