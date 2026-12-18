"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, Loader2, RefreshCw } from "lucide-react";
import { Badge } from "@/app/components/ui/badge";
import { Button, buttonVariants } from "@/app/components/ui/button";
import { Card, CardContent } from "@/app/components/ui/card";
import { Input } from "@/app/components/ui/input";
import { Label } from "@/app/components/ui/label";
import { Skeleton } from "@/app/components/ui/skeleton";
import { Switch } from "@/app/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/app/components/ui/table";
import { formatEuros } from "@/lib/reservations/model";
import { apiCall } from "./EventReservationsConfig";

const API = "/api/admin/helloasso";

interface SyncRun {
  id: number;
  kind: string;
  started_at: string;
  finished_at: string | null;
  ok: number | null;
  orders_read: number;
  orders_changed: number;
  payments_read: number;
  payments_changed: number;
  reservations_changed: number;
  error: string | null;
}

interface Status {
  configured: boolean;
  organizationSlug: string | null;
  apiHost: string | null;
  mode: "on" | "off";
  lastSuccessAt: string | null;
  lastFullSyncAt: string | null;
  fullSyncInProgress: boolean;
  running: boolean;
  runs: SyncRun[];
  counts: { orders: number; items: number; payments: number; refunds: number; forms: number };
}

interface Accounting {
  totals: { collectedCents: number; refundedCents: number; netCents: number };
  byForm: Array<{
    formType: string | null;
    formSlug: string | null;
    title: string | null;
    orders: number;
    payments: number;
    collectedCents: number;
    refundedCents: number;
  }>;
  cashOuts: Array<{
    cashOutId: number;
    cashOutDate: string | null;
    payments: number;
    amountCents: number;
  }>;
  byCashOutState: Array<{ cashOutState: string; payments: number; amountCents: number }>;
  payments: Array<{
    id: number;
    paymentDate: string | null;
    formSlug: string | null;
    amountCents: number;
    refundedCents: number;
    state: string | null;
    means: string | null;
    cashOutState: string | null;
    payer: string | null;
  }>;
  truncated: boolean;
}

const CASH_OUT_LABELS: Record<string, string> = {
  CashedOut: "Versé sur le compte bancaire",
  Transfered: "Sur le compte HelloAsso de l'association",
  TransferInProgress: "Transfert en cours",
  WaitingForCashOutConfirmation: "Versement en attente de confirmation",
  MoneyIn: "Encaissé, pas encore transféré",
  Refunded: "Remboursé",
  Refunding: "Remboursement en cours",
  Contested: "Contesté",
};

function dateTime(value: string | null): string {
  if (!value) return "-";
  const time = Date.parse(value);
  if (Number.isNaN(time)) return "-";
  return new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    dateStyle: "short",
    timeStyle: "short",
  }).format(time);
}

function day(value: string | null): string {
  return value ? dateTime(value).slice(0, 10) : "-";
}

function seasonStart(): string {
  const now = new Date();
  const year = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
  return `${year}-09-01`;
}

export function HelloAssoAdminClient() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [from, setFrom] = useState(seasonStart());
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const [accounting, setAccounting] = useState<Accounting | null>(null);

  const loadStatus = useCallback(async () => {
    const result = await apiCall<Status>(API);
    if (result.ok) {
      setStatus(result.data);
      setError(null);
    } else setError(result.error);
  }, []);

  const loadAccounting = useCallback(async () => {
    const result = await apiCall<Accounting>(`${API}?action=accounting&from=${from}&to=${to}`);
    if (result.ok) setAccounting(result.data);
    else setNotice(result.error);
  }, [from, to]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);
  useEffect(() => {
    void loadAccounting();
  }, [loadAccounting]);

  async function act(name: string, url: string, body: unknown, success: string) {
    setBusy(name);
    setNotice(null);
    const result = await apiCall(url, "POST", body);
    setBusy(null);
    setNotice(result.ok ? success : result.error);
    await Promise.all([loadStatus(), loadAccounting()]);
  }

  if (error && !status) {
    return (
      <div
        role="alert"
        className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm"
      >
        {error}
      </div>
    );
  }
  if (!status) return <Skeleton className="h-40 w-full" />;

  const minutes = status.lastSuccessAt
    ? Math.round((Date.now() - Date.parse(status.lastSuccessAt)) / 60_000)
    : null;
  const late = status.mode === "on" && (minutes === null || minutes > 60);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header>
        <h1 className="text-2xl font-bold text-foreground sm:text-3xl">HelloAsso</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Le site lit les commandes, paiements et remboursements de HelloAsso, sans rien y modifier.
          La billetterie reste sur HelloAsso.
        </p>
      </header>

      <div aria-live="polite" role="status">
        {notice ? (
          <p className="rounded-lg border border-border bg-muted/40 px-4 py-2 text-sm">{notice}</p>
        ) : null}
      </div>

      <Card>
        <CardContent className="space-y-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold text-foreground">Synchronisation</h2>
              <p className="text-sm text-muted-foreground">
                {status.configured
                  ? `Clé API présente · association « ${status.organizationSlug} » · ${status.apiHost}`
                  : "La clé API HelloAsso n'est pas encore configurée sur le serveur : rien n'est lu."}
              </p>
            </div>
            <div className="flex items-center gap-2 text-sm font-medium">
              <Switch
                aria-label="Lecture automatique toutes les 10 minutes"
                checked={status.mode === "on"}
                disabled={!status.configured || busy !== null}
                onCheckedChange={(checked) =>
                  void act(
                    "mode",
                    `${API}?action=mode`,
                    { mode: checked ? "on" : "off" },
                    checked
                      ? "Synchronisation activée : lecture toutes les 10 minutes."
                      : "Synchronisation désactivée."
                  )
                }
              />
              <span aria-hidden="true">Lecture automatique toutes les 10 minutes</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant={status.mode === "on" ? (late ? "warning" : "success") : "muted"}>
              {status.mode === "on" ? (late ? "En retard" : "Active") : "Désactivée"}
            </Badge>
            <span className="text-muted-foreground">
              Dernière lecture réussie : {dateTime(status.lastSuccessAt)}
              {minutes !== null ? ` (il y a ${minutes} min)` : ""} · dernière relecture complète :{" "}
              {dateTime(status.lastFullSyncAt)}
              {status.fullSyncInProgress
                ? " · relecture complète en cours, reprise au prochain passage"
                : ""}
            </span>
          </div>
          <p className="text-sm text-muted-foreground">
            En base : {status.counts.orders} commandes, {status.counts.items} articles,{" "}
            {status.counts.payments} paiements, {status.counts.refunds} remboursements,{" "}
            {status.counts.forms} formulaires.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={!status.configured || busy !== null}
              onClick={() => void act("sync", `${API}?action=sync`, {}, "Lecture terminée.")}
            >
              {busy === "sync" ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              Lire maintenant
            </Button>
            <Button
              variant="outline"
              disabled={!status.configured || busy !== null}
              onClick={() =>
                void act(
                  "full",
                  `${API}?action=sync`,
                  { full: true },
                  "Relecture complète terminée."
                )
              }
            >
              {busy === "full" ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : null}
              Tout relire depuis HelloAsso
            </Button>
          </div>
          {status.runs.length > 0 ? (
            <details>
              <summary className="cursor-pointer text-sm font-medium text-foreground">
                Journal des 20 derniers passages
              </summary>
              <div className="mt-2 overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Début</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Résultat</TableHead>
                      <TableHead className="text-right">Commandes lues / modifiées</TableHead>
                      <TableHead className="text-right">Paiements lus / modifiés</TableHead>
                      <TableHead className="text-right">Réservations modifiées</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {status.runs.map((run) => (
                      <TableRow key={run.id}>
                        <TableCell className="whitespace-nowrap">
                          {dateTime(run.started_at)}
                        </TableCell>
                        <TableCell>
                          {run.kind.includes("full") ? "Complète" : "Courante"}
                          {run.kind.startsWith("manual") ? " (manuelle)" : ""}
                        </TableCell>
                        <TableCell>
                          {run.ok === 1 ? (
                            <Badge variant="success">Réussie</Badge>
                          ) : run.ok === 0 ? (
                            <span className="text-destructive">{run.error ?? "Échec"}</span>
                          ) : (
                            <Badge>En cours ou interrompue</Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {run.orders_read} / {run.orders_changed}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {run.payments_read} / {run.payments_changed}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {run.reservations_changed}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </details>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-4 p-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="font-semibold text-foreground">Comptabilité, toutes campagnes</h2>
              <p className="text-sm text-muted-foreground">
                Paiements par date d'encaissement. Le pourboire laissé à HelloAsso n'est pas compté.
              </p>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <Label htmlFor="ha-from">Du</Label>
                <Input
                  id="ha-from"
                  type="date"
                  className="mt-1"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="ha-to">Au</Label>
                <Input
                  id="ha-to"
                  type="date"
                  className="mt-1"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                />
              </div>
              <a
                href={`${API}?action=export&from=${from}&to=${to}`}
                className={buttonVariants({ variant: "outline" })}
              >
                <Download className="mr-2 h-4 w-4" aria-hidden="true" />
                Export CSV
              </a>
            </div>
          </div>
          {!accounting ? (
            <Skeleton className="h-24 w-full" />
          ) : (
            <>
              <div className="grid grid-cols-3 gap-3">
                {(
                  [
                    ["Encaissé", accounting.totals.collectedCents],
                    ["Remboursé", accounting.totals.refundedCents],
                    ["Net", accounting.totals.netCents],
                  ] as const
                ).map(([label, cents]) => (
                  <div key={label} className="rounded-lg border border-border p-3">
                    <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
                    <p className="mt-1 text-xl font-bold tabular-nums">{formatEuros(cents)}</p>
                  </div>
                ))}
              </div>

              <h3 className="text-sm font-semibold text-foreground">Par formulaire</h3>
              <div className="overflow-x-auto rounded-lg border border-border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Formulaire</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead className="text-right">Commandes</TableHead>
                      <TableHead className="text-right">Encaissé</TableHead>
                      <TableHead className="text-right">Remboursé</TableHead>
                      <TableHead className="text-right">Net</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {accounting.byForm.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={6} className="text-center text-muted-foreground">
                          Aucun paiement sur cette période.
                        </TableCell>
                      </TableRow>
                    ) : null}
                    {accounting.byForm.map((row) => (
                      <TableRow key={`${row.formType}/${row.formSlug}`}>
                        <TableCell>
                          {row.title ?? row.formSlug ?? "Formulaire inconnu"}
                          {row.title ? (
                            <span className="block text-xs text-muted-foreground">
                              {row.formSlug}
                            </span>
                          ) : null}
                        </TableCell>
                        <TableCell>{row.formType}</TableCell>
                        <TableCell className="text-right tabular-nums">{row.orders}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatEuros(row.collectedCents)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatEuros(row.refundedCents)}
                        </TableCell>
                        <TableCell className="text-right font-medium tabular-nums">
                          {formatEuros(row.collectedCents - row.refundedCents)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">Où est l'argent</h3>
                  <ul className="mt-2 divide-y divide-border rounded-lg border border-border text-sm">
                    {accounting.byCashOutState.map((row) => (
                      <li key={row.cashOutState} className="flex justify-between gap-3 px-3 py-2">
                        <span>{CASH_OUT_LABELS[row.cashOutState] ?? row.cashOutState}</span>
                        <span className="tabular-nums">
                          {row.payments} paiement{row.payments > 1 ? "s" : ""} ·{" "}
                          <span className="font-medium">{formatEuros(row.amountCents)}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-foreground">
                    Versements de la période
                  </h3>
                  <ul className="mt-2 divide-y divide-border rounded-lg border border-border text-sm">
                    {accounting.cashOuts.length === 0 ? (
                      <li className="px-3 py-2 text-muted-foreground">
                        Aucun versement daté sur cette période.
                      </li>
                    ) : null}
                    {accounting.cashOuts.map((row) => (
                      <li key={row.cashOutId} className="flex justify-between gap-3 px-3 py-2">
                        <span>
                          Versement n°{row.cashOutId} du {day(row.cashOutDate)}
                        </span>
                        <span className="tabular-nums">
                          {row.payments} paiement{row.payments > 1 ? "s" : ""} ·{" "}
                          <span className="font-medium">{formatEuros(row.amountCents)}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <details>
                <summary className="cursor-pointer text-sm font-medium text-foreground">
                  Détail des paiements ({accounting.payments.length}
                  {accounting.truncated ? " premiers, utilisez l'export pour tout voir" : ""})
                </summary>
                <div className="mt-2 overflow-x-auto rounded-lg border border-border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Date</TableHead>
                        <TableHead>Formulaire</TableHead>
                        <TableHead>Payeur</TableHead>
                        <TableHead className="text-right">Montant</TableHead>
                        <TableHead>État</TableHead>
                        <TableHead>Versement</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {accounting.payments.map((payment) => (
                        <TableRow key={payment.id}>
                          <TableCell className="whitespace-nowrap">
                            {day(payment.paymentDate)}
                          </TableCell>
                          <TableCell>{payment.formSlug}</TableCell>
                          <TableCell>{payment.payer}</TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatEuros(payment.amountCents)}
                            {payment.refundedCents > 0 ? (
                              <span className="block text-xs text-destructive">
                                remboursé {formatEuros(payment.refundedCents)}
                              </span>
                            ) : null}
                          </TableCell>
                          <TableCell>{payment.state}</TableCell>
                          <TableCell>
                            {payment.cashOutState
                              ? (CASH_OUT_LABELS[payment.cashOutState] ?? payment.cashOutState)
                              : ""}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </details>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
