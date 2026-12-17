"use client";

import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/app/components/ui/button";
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
import type { ImportReport } from "@/lib/communication/api-types";
import { commApi } from "./communication-client";
import { ErrorBox, SuccessBox } from "./CommonParts";

export function ReportSummary({ report }: { report: ImportReport }) {
  const rows: [string, number][] = [
    ["Contacts créés", report.contactsCreated],
    ["Contacts mis à jour", report.contactsUpdated],
    ["Consentements ajoutés", report.consentsAdded],
    ["Oppositions ajoutées", report.suppressionsAdded],
    ["Structures créées", report.structuresCreated],
    ["Structures mises à jour", report.structuresUpdated],
  ];
  return (
    <div className="space-y-2 text-sm" data-testid="import-report">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
        {rows.map(([label, value]) => (
          <div
            key={label}
            className="flex items-baseline justify-between gap-2 border-b border-border py-1"
          >
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {report.skipped.length > 0 && (
        <details>
          <summary className="cursor-pointer text-muted-foreground">
            {report.skipped.length} ligne{report.skipped.length > 1 ? "s" : ""} ignorée
            {report.skipped.length > 1 ? "s" : ""}
          </summary>
          <ul className="mt-1 max-h-40 list-disc space-y-0.5 overflow-y-auto pl-5 text-xs">
            {report.skipped.map((row, index) => (
              <li key={index}>
                Ligne {row.line} : {row.reason}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** Synchronisation des réservations du site : simulation (dryRun), puis confirmation. */
export function SyncReservations({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<ImportReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportReport | null>(null);

  const start = async () => {
    setBusy(true);
    setError(null);
    setResult(null);
    setPreview(null);
    setOpen(true);
    const response = await commApi.syncReservations(true);
    setBusy(false);
    if (!response.ok || !response.data) {
      setError(response.error);
      return;
    }
    setPreview(response.data);
  };

  const apply = async () => {
    setBusy(true);
    setError(null);
    const response = await commApi.syncReservations(false);
    setBusy(false);
    if (!response.ok || !response.data) {
      setError(response.error);
      return;
    }
    setOpen(false);
    setPreview(null);
    setResult(response.data);
    onDone();
  };

  return (
    <div className="space-y-2">
      <Button type="button" variant="outline" disabled={busy} onClick={() => void start()}>
        <RefreshCw
          className={busy && !open ? "mr-2 h-4 w-4 animate-spin" : "mr-2 h-4 w-4"}
          aria-hidden="true"
        />
        Synchroniser les réservations du site
      </Button>
      {result && (
        <div className="space-y-2">
          <SuccessBox message="Synchronisation terminée." />
          <ReportSummary report={result} />
        </div>
      )}

      <AlertDialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Synchroniser les réservations ?</AlertDialogTitle>
            <AlertDialogDescription>
              Les consentements et les retraits saisis à la réservation sur le site sont recopiés
              ici. Voici d&apos;abord ce qui changerait : rien n&apos;est modifié tant que vous ne
              confirmez pas.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {busy && !preview && (
            <p role="status" className="text-sm text-muted-foreground">
              Simulation en cours…
            </p>
          )}
          {error && <ErrorBox message={error} />}
          {preview && <ReportSummary report={preview} />}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy || !preview}
              onClick={(event) => {
                event.preventDefault();
                void apply();
              }}
            >
              {busy && preview ? "Synchronisation…" : "Oui, appliquer"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
