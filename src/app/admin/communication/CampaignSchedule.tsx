"use client";

import { useId, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/app/components/ui/button";
import { Card, CardContent } from "@/app/components/ui/card";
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
import type { CampaignDetail, WaveSummary } from "@/lib/communication/api-types";
import {
  addDays,
  commApi,
  formatDateTime,
  isoToParisFields,
  parisToIso,
} from "./communication-client";
import { EmptyLine, ErrorBox, Field, NativeSelect, WaveStatusBadge } from "./CommonParts";

const EDITABLE: WaveSummary["status"][] = ["draft", "frozen", "tested", "approved"];

function WaveForm({
  campaign,
  wave,
  onSaved,
  onCancel,
}: {
  campaign: CampaignDetail;
  wave: WaveSummary | null;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const ids = {
    name: useId(),
    kind: useId(),
    parent: useId(),
    sDate: useId(),
    sTime: useId(),
    dDate: useId(),
    dTime: useId(),
  };
  const start = isoToParisFields(wave?.scheduledAt);
  const end = isoToParisFields(wave?.deadlineAt);
  const [name, setName] = useState(wave?.name ?? "");
  const [kind, setKind] = useState<"principale" | "relance">(wave?.kind ?? "principale");
  const [parentId, setParentId] = useState<number | null>(wave?.parentWaveId ?? null);
  const [sDate, setSDate] = useState(start.date);
  const [sTime, setSTime] = useState(start.time || "10:00");
  const [dDate, setDDate] = useState(end.date);
  const [dTime, setDTime] = useState(end.time || "19:00");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parents = campaign.waves_.filter(
    (item) => item.kind === "principale" && item.id !== wave?.id
  );
  const scheduledAt = parisToIso(sDate, sTime);
  const deadlineAt = parisToIso(dDate, dTime);
  const orderInvalid = scheduledAt !== null && deadlineAt !== null && deadlineAt <= scheduledAt;
  const invalid =
    !name.trim() ||
    scheduledAt === null ||
    deadlineAt === null ||
    orderInvalid ||
    (kind === "relance" && parentId === null);

  const changeStartDate = (value: string) => {
    setSDate(value);
    // Échéance proposée : deux jours après l'envoi, tant qu'on n'en a pas choisi une.
    if (!dDate && value) setDDate(addDays(value, 2));
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (invalid || scheduledAt === null || deadlineAt === null) return;
    setBusy(true);
    setError(null);
    const body = {
      name: name.trim(),
      kind,
      parentWaveId: kind === "relance" ? parentId : null,
      scheduledAt,
      deadlineAt,
    };
    const result = wave
      ? await commApi.updateWave(wave.id, body)
      : await commApi.createWave(campaign.id, body);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onSaved();
  };

  return (
    <Card>
      <CardContent className="p-4">
        <form
          onSubmit={submit}
          className="space-y-4"
          aria-label={wave ? "Modifier la vague" : "Nouvelle vague"}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Nom de la vague" htmlFor={ids.name}>
              <Input
                id={ids.name}
                value={name}
                onChange={(event) => setName(event.target.value)}
                disabled={busy}
                required
              />
            </Field>
            <Field label="Type" htmlFor={ids.kind}>
              <NativeSelect
                id={ids.kind}
                value={kind}
                onChange={(event) => setKind(event.target.value as "principale" | "relance")}
                disabled={busy || wave !== null}
              >
                <option value="principale">Principale</option>
                <option value="relance">Relance</option>
              </NativeSelect>
            </Field>
            {kind === "relance" && (
              <Field
                label="Vague principale à relancer"
                htmlFor={ids.parent}
                hint="La relance ne part qu'aux personnes de cette vague."
                className="sm:col-span-2"
              >
                <NativeSelect
                  id={ids.parent}
                  value={parentId ?? ""}
                  onChange={(event) =>
                    setParentId(event.target.value ? Number(event.target.value) : null)
                  }
                  disabled={busy || wave !== null}
                >
                  <option value="">Choisir…</option>
                  {parents.map((parent) => (
                    <option key={parent.id} value={parent.id}>
                      {parent.name}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            )}
            <fieldset className="grid grid-cols-2 gap-3">
              <legend className="mb-1.5 text-sm font-medium">Envoi (heure de Paris)</legend>
              <Field label="Date d'envoi" htmlFor={ids.sDate}>
                <Input
                  id={ids.sDate}
                  type="date"
                  value={sDate}
                  onChange={(event) => changeStartDate(event.target.value)}
                  disabled={busy}
                  required
                />
              </Field>
              <Field label="Heure d'envoi" htmlFor={ids.sTime}>
                <Input
                  id={ids.sTime}
                  type="time"
                  value={sTime}
                  onChange={(event) => setSTime(event.target.value)}
                  disabled={busy}
                  required
                />
              </Field>
            </fieldset>
            <fieldset className="grid grid-cols-2 gap-3">
              <legend className="mb-1.5 text-sm font-medium">Échéance (heure de Paris)</legend>
              <Field label="Date d'échéance" htmlFor={ids.dDate}>
                <Input
                  id={ids.dDate}
                  type="date"
                  value={dDate}
                  onChange={(event) => setDDate(event.target.value)}
                  disabled={busy}
                  required
                />
              </Field>
              <Field label="Heure d'échéance" htmlFor={ids.dTime}>
                <Input
                  id={ids.dTime}
                  type="time"
                  value={dTime}
                  onChange={(event) => setDTime(event.target.value)}
                  disabled={busy}
                  required
                />
              </Field>
            </fieldset>
          </div>
          <p className="text-xs text-muted-foreground">
            Passé l&apos;échéance, les messages restants ne partent plus. Modifier l&apos;horaire
            d&apos;une vague figée la ramène en brouillon.
          </p>
          {orderInvalid && (
            <p className="text-xs text-destructive">
              L&apos;échéance doit être après l&apos;envoi.
            </p>
          )}
          {error && <ErrorBox message={error} />}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || invalid}>
              {busy ? "Enregistrement…" : "Enregistrer la vague"}
            </Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>
              Annuler
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export function CampaignSchedule({
  campaign,
  onChange,
}: {
  campaign: CampaignDetail;
  onChange: () => void;
}) {
  const [editing, setEditing] = useState<WaveSummary | "new" | null>(null);
  const [toDelete, setToDelete] = useState<WaveSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  if (editing !== null) {
    return (
      <WaveForm
        campaign={campaign}
        wave={editing === "new" ? null : editing}
        onSaved={() => {
          setEditing(null);
          onChange();
        }}
        onCancel={() => setEditing(null)}
      />
    );
  }

  const remove = async () => {
    if (!toDelete) return;
    setBusy(true);
    setDeleteError(null);
    const result = await commApi.deleteWave(toDelete.id);
    setBusy(false);
    if (!result.ok) {
      setDeleteError(result.error);
      return;
    }
    setToDelete(null);
    onChange();
  };

  const waves = [...campaign.waves_].sort((a, b) =>
    (a.scheduledAt ?? "").localeCompare(b.scheduledAt ?? "")
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Les horaires se saisissent à l&apos;heure de Paris. Aucune vague n&apos;est approuvée
          automatiquement.
        </p>
        <Button type="button" onClick={() => setEditing("new")}>
          <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
          Ajouter une vague
        </Button>
      </div>

      {waves.length === 0 ? (
        <EmptyLine>Aucune vague. Ajoutez-en une pour fixer une date d&apos;envoi.</EmptyLine>
      ) : (
        <ul className="space-y-3">
          {waves.map((wave) => (
            <li key={wave.id}>
              <Card>
                <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="min-w-0 space-y-1">
                    <p className="flex flex-wrap items-center gap-2 font-semibold text-foreground">
                      {wave.name}
                      <WaveStatusBadge status={wave.status} />
                      <span className="text-xs font-normal text-muted-foreground">
                        {wave.kind === "relance" ? "Relance" : "Principale"}
                      </span>
                    </p>
                    {wave.kind === "relance" && (
                      <p className="text-xs text-muted-foreground">
                        Relance de «{" "}
                        {waves.find((item) => item.id === wave.parentWaveId)?.name ??
                          "vague principale inconnue"}{" "}
                        »
                      </p>
                    )}
                    <p className="text-sm text-foreground">
                      Envoi : {formatDateTime(wave.scheduledAt)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Échéance : {formatDateTime(wave.deadlineAt)}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!EDITABLE.includes(wave.status)}
                      onClick={() => setEditing(wave)}
                    >
                      <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      Modifier
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={wave.status !== "draft"}
                      onClick={() => {
                        setDeleteError(null);
                        setToDelete(wave);
                      }}
                    >
                      <Trash2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      Supprimer
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}

      <AlertDialog
        open={toDelete !== null}
        onOpenChange={(open) => !busy && !open && setToDelete(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer cette vague ?</AlertDialogTitle>
            <AlertDialogDescription>
              « {toDelete?.name} » sera supprimée définitivement.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {deleteError && <ErrorBox message={deleteError} />}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(event) => {
                event.preventDefault();
                void remove();
              }}
            >
              {busy ? "Suppression…" : "Oui, supprimer"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
