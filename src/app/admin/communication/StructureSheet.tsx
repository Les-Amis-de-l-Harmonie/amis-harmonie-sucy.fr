"use client";

import { useEffect, useId, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Badge } from "@/app/components/ui/badge";
import { Button } from "@/app/components/ui/button";
import { Input } from "@/app/components/ui/input";
import { Textarea } from "@/app/components/ui/textarea";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/app/components/ui/sheet";
import type { StructureActionKind, StructureDetail } from "@/lib/communication/api-types";
import {
  ACTION_KIND_LABELS,
  KIND_LABELS,
  PIPELINE_LABELS,
  RELAY_BASE_URL,
  commApi,
  formatDate,
  formatNumber,
  isoToParisFields,
  parisToIso,
  todayParis,
} from "./communication-client";
import {
  EmptyLine,
  ErrorBox,
  Field,
  LoadingBlock,
  NativeSelect,
  PRIMARY_BADGE_CLASS,
  SuccessBox,
  useLoad,
} from "./CommonParts";

function RelayBlock({
  structure,
  onUpdated,
}: {
  structure: StructureDetail;
  onUpdated: (structure: StructureDetail) => void;
}) {
  const slugId = useId();
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const [slug, setSlug] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const url = structure.relaySlug ? `${RELAY_BASE_URL}${structure.relaySlug}` : null;

  const copy = async () => {
    if (!url) return;
    setCopyError(false);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopyError(true);
    }
  };

  const defineSlug = async (event: React.FormEvent) => {
    event.preventDefault();
    const clean = slug.trim().toLowerCase();
    if (!/^[a-z0-9-]{2,60}$/.test(clean)) return;
    setBusy(true);
    setError(null);
    const result = await commApi.patchStructure(structure.id, { relaySlug: clean });
    setBusy(false);
    if (!result.ok || !result.data) {
      setError(result.error);
      return;
    }
    onUpdated(result.data);
  };

  return (
    <section aria-label="Lien de relais" className="space-y-2 rounded-lg border border-border p-3">
      <h4 className="text-sm font-semibold text-foreground">Lien de relais</h4>
      {url ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded bg-muted px-2 py-1 text-xs">
              {url}
            </code>
            <Button type="button" size="sm" variant="outline" onClick={() => void copy()}>
              {copied ? (
                <Check className="mr-1.5 h-4 w-4" aria-hidden="true" />
              ) : (
                <Copy className="mr-1.5 h-4 w-4" aria-hidden="true" />
              )}
              {copied ? "Copié" : "Copier le lien"}
            </Button>
          </div>
          {copyError && (
            <p role="alert" className="text-xs text-destructive">
              Copie impossible : sélectionnez le lien ci-dessus et copiez-le à la main.
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            {formatNumber(structure.relayVisits)} visite{structure.relayVisits > 1 ? "s" : ""} via
            ce lien.
          </p>
        </>
      ) : (
        <form onSubmit={defineSlug} className="space-y-2" aria-label="Définir le lien de relais">
          <p className="text-sm text-muted-foreground">
            Aucun lien de relais défini pour cette structure.
          </p>
          <Field
            label="Identifiant du lien"
            htmlFor={slugId}
            hint={`Lettres minuscules, chiffres et tirets. Donnera ${RELAY_BASE_URL}…`}
          >
            <Input
              id={slugId}
              value={slug}
              onChange={(event) => setSlug(event.target.value)}
              disabled={busy}
            />
          </Field>
          {error && <ErrorBox message={error} />}
          <Button
            type="submit"
            size="sm"
            disabled={busy || !/^[a-z0-9-]{2,60}$/.test(slug.trim().toLowerCase())}
          >
            Créer le lien
          </Button>
        </form>
      )}
    </section>
  );
}

function StructureBody({
  structure,
  onUpdated,
}: {
  structure: StructureDetail;
  onUpdated: (structure: StructureDetail) => void;
}) {
  const nextId = useId();
  const nextDateId = useId();
  const notesId = useId();
  const kindId = useId();
  const summaryId = useId();
  const doneId = useId();

  const nextFields = isoToParisFields(structure.nextActionAt);
  const [nextAction, setNextAction] = useState(structure.nextAction ?? "");
  const [nextDate, setNextDate] = useState(nextFields.date);
  const [notes, setNotes] = useState(structure.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const [actionKind, setActionKind] = useState<StructureActionKind>("note");
  const [summary, setSummary] = useState("");
  const [doneDate, setDoneDate] = useState(todayParis());
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  useEffect(() => {
    const fields = isoToParisFields(structure.nextActionAt);
    setNextAction(structure.nextAction ?? "");
    setNextDate(fields.date);
    setNotes(structure.notes ?? "");
  }, [structure]);

  const dirty =
    nextAction !== (structure.nextAction ?? "") ||
    nextDate !== nextFields.date ||
    notes !== (structure.notes ?? "");

  const save = async () => {
    setSaving(true);
    setSaveError(null);
    setSaved(false);
    const result = await commApi.patchStructure(structure.id, {
      nextAction: nextAction.trim() || null,
      nextActionAt: nextDate ? parisToIso(nextDate, "09:00") : null,
      notes: notes.trim() || null,
    });
    setSaving(false);
    if (!result.ok || !result.data) {
      setSaveError(result.error);
      return;
    }
    setSaved(true);
    onUpdated(result.data);
  };

  const addAction = async (event: React.FormEvent) => {
    event.preventDefault();
    const doneAt = parisToIso(doneDate, "12:00");
    if (!summary.trim() || !doneAt) return;
    setAdding(true);
    setAddError(null);
    const result = await commApi.addStructureAction(structure.id, {
      kind: actionKind,
      summary: summary.trim(),
      doneAt,
    });
    setAdding(false);
    if (!result.ok || !result.data) {
      setAddError(result.error);
      return;
    }
    setSummary("");
    onUpdated(result.data);
  };

  const participations = Object.entries(structure.participants).sort(([a], [b]) =>
    b.localeCompare(a)
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        <Badge variant="muted">{KIND_LABELS[structure.kind]}</Badge>
        {structure.priority && (
          <Badge variant="primary" className={PRIMARY_BADGE_CLASS}>
            Priorité {structure.priority}
          </Badge>
        )}
        <Badge variant="muted">{PIPELINE_LABELS[structure.pipelineStatus]}</Badge>
      </div>
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">Ville</dt>
          <dd>
            {structure.city ?? "—"}
            {structure.distanceKm !== null ? ` (${structure.distanceKm} km)` : ""}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Responsable</dt>
          <dd>{structure.ownerName ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">E-mail</dt>
          <dd className="break-all">{structure.email ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Téléphone</dt>
          <dd>{structure.phone ?? "—"}</dd>
        </div>
        {structure.styles && (
          <div className="col-span-2">
            <dt className="text-xs text-muted-foreground">Styles</dt>
            <dd>{structure.styles}</dd>
          </div>
        )}
        {structure.website && (
          <div className="col-span-2">
            <dt className="text-xs text-muted-foreground">Site</dt>
            <dd className="break-all">{structure.website}</dd>
          </div>
        )}
      </dl>

      <RelayBlock structure={structure} onUpdated={onUpdated} />

      <section aria-label="Participations" className="space-y-2">
        <h4 className="text-sm font-semibold text-foreground">Historique des participations</h4>
        {participations.length === 0 ? (
          <EmptyLine>Aucune participation enregistrée.</EmptyLine>
        ) : (
          <ul className="flex flex-wrap gap-2 text-sm">
            {participations.map(([year, count]) => (
              <li key={year} className="rounded-lg border border-border bg-muted px-3 py-1.5">
                <span className="font-semibold">{year}</span> : {count} personne
                {count > 1 ? "s" : ""}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Prochaine action" className="space-y-3">
        <h4 className="text-sm font-semibold text-foreground">Prochaine action</h4>
        <Field label="Quoi" htmlFor={nextId}>
          <Input
            id={nextId}
            value={nextAction}
            onChange={(event) => setNextAction(event.target.value)}
            disabled={saving}
          />
        </Field>
        <Field label="Pour le" htmlFor={nextDateId}>
          <Input
            id={nextDateId}
            type="date"
            value={nextDate}
            onChange={(event) => setNextDate(event.target.value)}
            disabled={saving}
          />
        </Field>
        <Field label="Notes" htmlFor={notesId}>
          <Textarea
            id={notesId}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            className="min-h-[80px]"
            disabled={saving}
          />
        </Field>
        <Button type="button" size="sm" disabled={!dirty || saving} onClick={() => void save()}>
          {saving ? "Enregistrement…" : "Enregistrer"}
        </Button>
        {saveError && <ErrorBox message={saveError} />}
        {saved && !dirty && <SuccessBox message="Fiche enregistrée." />}
      </section>

      <section aria-label="Actions CRM" className="space-y-3">
        <h4 className="text-sm font-semibold text-foreground">Actions CRM</h4>
        <form
          onSubmit={addAction}
          className="space-y-3 rounded-lg border border-border p-3"
          aria-label="Ajouter une action"
        >
          <div className="grid grid-cols-2 gap-3">
            <Field label="Type" htmlFor={kindId}>
              <NativeSelect
                id={kindId}
                value={actionKind}
                onChange={(event) => setActionKind(event.target.value as StructureActionKind)}
                disabled={adding}
              >
                {(Object.keys(ACTION_KIND_LABELS) as StructureActionKind[]).map((kind) => (
                  <option key={kind} value={kind}>
                    {ACTION_KIND_LABELS[kind]}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Date" htmlFor={doneId}>
              <Input
                id={doneId}
                type="date"
                value={doneDate}
                onChange={(event) => setDoneDate(event.target.value)}
                disabled={adding}
              />
            </Field>
          </div>
          <Field label="Résumé" htmlFor={summaryId}>
            <Textarea
              id={summaryId}
              value={summary}
              onChange={(event) => setSummary(event.target.value)}
              className="min-h-[70px]"
              disabled={adding}
            />
          </Field>
          {addError && <ErrorBox message={addError} />}
          <Button type="submit" size="sm" disabled={adding || !summary.trim() || !doneDate}>
            {adding ? "Ajout…" : "Ajouter l'action"}
          </Button>
        </form>
        {structure.actions.length === 0 ? (
          <EmptyLine>Aucune action enregistrée.</EmptyLine>
        ) : (
          <ul className="divide-y divide-border text-sm">
            {structure.actions.map((action) => (
              <li key={action.id} className="py-2">
                <p className="flex flex-wrap items-center gap-2">
                  <Badge variant="muted">{ACTION_KIND_LABELS[action.kind]}</Badge>
                  <span className="text-xs text-muted-foreground">
                    {formatDate(action.doneAt)}
                    {action.userName ? ` · ${action.userName}` : ""}
                  </span>
                </p>
                <p className="mt-1 whitespace-pre-wrap">{action.summary}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export function StructureSheet({
  structureId,
  onClose,
  onUpdated,
}: {
  structureId: number | null;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const { data, error, loading, reload, setData } = useLoad(
    async () =>
      structureId === null
        ? { ok: true as const, status: 200, data: null, error: null }
        : commApi.structure(structureId),
    `structure-${structureId ?? "none"}`
  );
  const current = structureId !== null && data && data.id === structureId ? data : null;

  return (
    <Sheet open={structureId !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="w-full max-w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader className="pr-8">
          <SheetTitle>{current ? current.name : "Fiche de la structure"}</SheetTitle>
          <SheetDescription>
            {current ? "Suivi de la relation et lien de relais." : "Chargement de la fiche…"}
          </SheetDescription>
        </SheetHeader>
        {loading && !current ? (
          <LoadingBlock label="Chargement de la fiche…" rows={3} />
        ) : error ? (
          <ErrorBox message={error} onRetry={reload} />
        ) : current ? (
          <StructureBody
            structure={current}
            onUpdated={(updated) => {
              setData(updated);
              onUpdated();
            }}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
