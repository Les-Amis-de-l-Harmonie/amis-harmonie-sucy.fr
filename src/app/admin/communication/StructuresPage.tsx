"use client";

import { useEffect, useId, useState } from "react";
import { Plus } from "lucide-react";
import { Badge } from "@/app/components/ui/badge";
import { Button } from "@/app/components/ui/button";
import { Card, CardContent } from "@/app/components/ui/card";
import { Input } from "@/app/components/ui/input";
import type {
  PipelineStatus,
  StructureKind,
  StructurePriority,
  StructureSummary,
} from "@/lib/communication/api-types";
import {
  KIND_LABELS,
  PIPELINE_LABELS,
  PIPELINE_ORDER,
  STRUCTURE_KINDS,
  STRUCTURE_PRIORITIES,
  commApi,
  formatDate,
} from "./communication-client";
import {
  EmptyLine,
  ErrorBox,
  Field,
  LoadingBlock,
  NativeSelect,
  PageTitle,
  PRIMARY_BADGE_CLASS,
  SubTabs,
  useLoad,
} from "./CommonParts";
import { StructureSheet } from "./StructureSheet";

type View = "liste" | "pipeline";

function CreateStructureForm({
  onCreated,
  onCancel,
}: {
  onCreated: (id: number) => void;
  onCancel: () => void;
}) {
  const nameId = useId();
  const kindId = useId();
  const cityId = useId();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<StructureKind>("club");
  const [city, setCity] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    const result = await commApi.createStructure({
      name: name.trim(),
      kind,
      city: city.trim() || null,
    });
    setBusy(false);
    if (!result.ok || !result.data) {
      setError(result.error);
      return;
    }
    onCreated(result.data.id);
  };

  return (
    <Card>
      <CardContent className="p-4">
        <form onSubmit={submit} className="space-y-3" aria-label="Nouvelle structure">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Nom" htmlFor={nameId}>
              <Input
                id={nameId}
                value={name}
                onChange={(event) => setName(event.target.value)}
                disabled={busy}
                required
              />
            </Field>
            <Field label="Type" htmlFor={kindId}>
              <NativeSelect
                id={kindId}
                value={kind}
                onChange={(event) => setKind(event.target.value as StructureKind)}
                disabled={busy}
              >
                {STRUCTURE_KINDS.map((item) => (
                  <option key={item} value={item}>
                    {KIND_LABELS[item]}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Ville" htmlFor={cityId}>
              <Input
                id={cityId}
                value={city}
                onChange={(event) => setCity(event.target.value)}
                disabled={busy}
              />
            </Field>
          </div>
          {error && <ErrorBox message={error} />}
          <div className="flex gap-2">
            <Button type="submit" disabled={busy || !name.trim()}>
              {busy ? "Création…" : "Créer la structure"}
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

function StatusSelect({
  structure,
  disabled,
  onChange,
}: {
  structure: StructureSummary;
  disabled: boolean;
  onChange: (status: PipelineStatus) => void;
}) {
  return (
    <NativeSelect
      aria-label={`Statut de ${structure.name}`}
      value={structure.pipelineStatus}
      disabled={disabled}
      className="h-8 py-0 text-xs"
      onChange={(event) => onChange(event.target.value as PipelineStatus)}
    >
      {PIPELINE_ORDER.map((status) => (
        <option key={status} value={status}>
          {PIPELINE_LABELS[status]}
        </option>
      ))}
    </NativeSelect>
  );
}

function PriorityBadge({ priority }: { priority: StructurePriority | null }) {
  if (!priority) return null;
  return (
    <Badge
      variant={priority === "A" ? "primary" : "muted"}
      className={priority === "A" ? PRIMARY_BADGE_CLASS : undefined}
    >
      {priority}
    </Badge>
  );
}

export function StructuresPage() {
  const searchId = useId();
  const kindId = useId();
  const priorityId = useId();
  const statusId = useId();
  const [view, setView] = useState<View>("liste");
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [kind, setKind] = useState("");
  const [priority, setPriority] = useState("");
  const [status, setStatus] = useState("");
  const [openId, setOpenId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);

  const { data, error, loading, reload } = useLoad(
    () => commApi.structures({ kind, priority, status, q: debounced }),
    `structures-${kind}-${priority}-${status}-${debounced}`
  );

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    // Un lien « …/structures#12 » ouvre directement la fiche.
    const fromHash = Number(window.location.hash.replace("#", ""));
    if (Number.isInteger(fromHash) && fromHash > 0) setOpenId(fromHash);
  }, []);

  const move = async (structure: StructureSummary, next: PipelineStatus) => {
    if (next === structure.pipelineStatus) return;
    setBusyId(structure.id);
    setMoveError(null);
    const result = await commApi.patchStructure(structure.id, { pipelineStatus: next });
    setBusyId(null);
    if (!result.ok) {
      setMoveError(result.error);
      return;
    }
    reload();
  };

  const items = data ?? [];

  return (
    <div className="space-y-5">
      <PageTitle
        title="Structures"
        description="Clubs, partenaires et associations à qui nous demandons un relais. Elles ne reçoivent rien du moteur d'envoi : les échanges sont notés ici."
        actions={
          !creating && (
            <Button type="button" onClick={() => setCreating(true)}>
              <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Nouvelle structure
            </Button>
          )
        }
      />
      {creating && (
        <CreateStructureForm
          onCancel={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            reload();
            setOpenId(id);
          }}
        />
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Field label="Rechercher" htmlFor={searchId} className="col-span-2 lg:col-span-1">
          <Input
            id={searchId}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </Field>
        <Field label="Type" htmlFor={kindId}>
          <NativeSelect id={kindId} value={kind} onChange={(event) => setKind(event.target.value)}>
            <option value="">Tous</option>
            {STRUCTURE_KINDS.map((item) => (
              <option key={item} value={item}>
                {KIND_LABELS[item]}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Priorité" htmlFor={priorityId}>
          <NativeSelect
            id={priorityId}
            value={priority}
            onChange={(event) => setPriority(event.target.value)}
          >
            <option value="">Toutes</option>
            {STRUCTURE_PRIORITIES.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Statut" htmlFor={statusId}>
          <NativeSelect
            id={statusId}
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">Tous</option>
            {PIPELINE_ORDER.map((item) => (
              <option key={item} value={item}>
                {PIPELINE_LABELS[item]}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>

      <SubTabs<View>
        label="Affichage des structures"
        value={view}
        onChange={setView}
        tabs={[
          { id: "liste", label: "Liste" },
          { id: "pipeline", label: "Pipeline" },
        ]}
      />
      {moveError && <ErrorBox message={moveError} />}

      {loading && !data ? (
        <LoadingBlock label="Chargement des structures…" />
      ) : error ? (
        <ErrorBox message={error} onRetry={reload} />
      ) : items.length === 0 ? (
        <EmptyLine>Aucune structure ne correspond à ces filtres.</EmptyLine>
      ) : view === "liste" ? (
        <div
          className="overflow-x-auto rounded-xl border border-border bg-card"
          aria-busy={loading}
        >
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th className="px-3 py-2 font-medium">Structure</th>
                <th className="hidden px-3 py-2 font-medium sm:table-cell">Type</th>
                <th className="px-3 py-2 font-medium">Statut</th>
                <th className="hidden px-3 py-2 font-medium md:table-cell">Prochaine action</th>
              </tr>
            </thead>
            <tbody>
              {items.map((structure) => (
                <tr
                  key={structure.id}
                  className="border-b border-border last:border-0 hover:bg-muted/50"
                >
                  <td className="px-3 py-2">
                    <button
                      type="button"
                      className="flex items-center gap-2 text-left"
                      onClick={() => setOpenId(structure.id)}
                      aria-label={`Ouvrir la fiche de ${structure.name}`}
                    >
                      <PriorityBadge priority={structure.priority} />
                      <span>
                        <span className="block font-medium text-foreground">{structure.name}</span>
                        <span className="block text-xs text-muted-foreground">
                          {structure.city ?? ""}
                          {structure.distanceKm !== null ? ` · ${structure.distanceKm} km` : ""}
                        </span>
                      </span>
                    </button>
                  </td>
                  <td className="hidden px-3 py-2 sm:table-cell">{KIND_LABELS[structure.kind]}</td>
                  <td className="px-3 py-2">
                    <Badge variant="muted">{PIPELINE_LABELS[structure.pipelineStatus]}</Badge>
                  </td>
                  <td className="hidden px-3 py-2 md:table-cell">
                    {structure.nextAction ? (
                      <>
                        {structure.nextAction}
                        <span className="block text-xs text-muted-foreground">
                          {formatDate(structure.nextActionAt)}
                        </span>
                      </>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div
          className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0"
          data-testid="pipeline"
        >
          {PIPELINE_ORDER.map((column) => {
            const columnItems = items.filter((structure) => structure.pipelineStatus === column);
            return (
              <section
                key={column}
                aria-label={PIPELINE_LABELS[column]}
                className="w-64 shrink-0 space-y-2 rounded-xl bg-muted/50 p-2"
              >
                <h3 className="flex items-center justify-between px-1 text-sm font-semibold text-foreground">
                  {PIPELINE_LABELS[column]}
                  <span className="text-xs font-normal text-muted-foreground">
                    {columnItems.length}
                  </span>
                </h3>
                {columnItems.length === 0 ? (
                  <p className="px-1 py-3 text-xs text-muted-foreground">Aucune structure.</p>
                ) : (
                  columnItems.map((structure) => (
                    <Card key={structure.id}>
                      <CardContent className="space-y-2 p-3">
                        <button
                          type="button"
                          className="block w-full text-left"
                          onClick={() => setOpenId(structure.id)}
                        >
                          <span className="flex items-center gap-2">
                            <PriorityBadge priority={structure.priority} />
                            <span className="text-sm font-medium text-foreground">
                              {structure.name}
                            </span>
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {KIND_LABELS[structure.kind]}
                            {structure.city ? ` · ${structure.city}` : ""}
                          </span>
                          {structure.nextAction && (
                            <span className="mt-1 block text-xs text-foreground">
                              {structure.nextAction} ({formatDate(structure.nextActionAt)})
                            </span>
                          )}
                        </button>
                        <StatusSelect
                          structure={structure}
                          disabled={busyId !== null}
                          onChange={(next) => void move(structure, next)}
                        />
                      </CardContent>
                    </Card>
                  ))
                )}
              </section>
            );
          })}
        </div>
      )}

      <StructureSheet structureId={openId} onClose={() => setOpenId(null)} onUpdated={reload} />
    </div>
  );
}
