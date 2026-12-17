"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/app/components/ui/badge";
import { Button } from "@/app/components/ui/button";
import { Card, CardContent } from "@/app/components/ui/card";
import { Input } from "@/app/components/ui/input";
import { Textarea } from "@/app/components/ui/textarea";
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
  CampaignDetail,
  SegmentDefinition,
  TemplateInfo,
  Variant,
} from "@/lib/communication/api-types";
import { commApi } from "./communication-client";
import {
  EmptyLine,
  ErrorBox,
  Field,
  LoadingBlock,
  NativeSelect,
  PreviewFrame,
  TagPicker,
  WidthToggle,
  useLoad,
} from "./CommonParts";

const FALLBACK_SENDER = "Les Amis de l'Harmonie de Sucy-en-Brie";

type VariantDraft = Omit<Variant, "id">;

export function describeSegment(segment: SegmentDefinition): string {
  const parts: string[] = [];
  if (segment.tagsAll?.length) parts.push(`tous : ${segment.tagsAll.join(", ")}`);
  if (segment.tagsAny?.length) parts.push(`au moins un : ${segment.tagsAny.join(", ")}`);
  if (segment.tagsNone?.length) parts.push(`sans : ${segment.tagsNone.join(", ")}`);
  return parts.length === 0 ? "Tous les contacts éligibles" : parts.join(" · ");
}

function draftFromTemplate(
  template: TemplateInfo,
  base: Partial<VariantDraft>,
  senderName: string,
  keepValues: boolean
): VariantDraft {
  const fields: Record<string, string> = {};
  for (const field of template.fields) {
    fields[field.key] = (keepValues ? base.fields?.[field.key] : undefined) ?? field.defaultValue;
  }
  const links: Record<string, string> = {};
  for (const link of template.links) {
    links[link.key] = (keepValues ? base.links?.[link.key] : undefined) ?? link.defaultUrl;
  }
  return {
    name: base.name ?? "",
    templateKey: template.key,
    subject: keepValues && base.subject ? base.subject : template.defaultSubject,
    preheader:
      keepValues && base.preheader !== undefined ? base.preheader : template.defaultPreheader,
    fields,
    links,
    senderName: base.senderName || senderName,
    segment: base.segment ?? {},
    priority: base.priority ?? 1,
  };
}

function VariantEditor({
  campaign,
  variant,
  templates,
  tags,
  defaultSender,
  onSaved,
  onCancel,
}: {
  campaign: CampaignDetail;
  variant: Variant | null;
  templates: TemplateInfo[];
  tags: string[];
  defaultSender: string;
  onSaved: (campaign: CampaignDetail) => void;
  onCancel: () => void;
}) {
  const ids = {
    name: useId(),
    template: useId(),
    subject: useId(),
    preheader: useId(),
    sender: useId(),
    priority: useId(),
  };
  const fieldPrefix = useId();
  const [draft, setDraft] = useState<VariantDraft>(() => {
    const first = templates.find((t) => t.key === variant?.templateKey) ?? templates[0];
    return draftFromTemplate(
      first,
      variant ?? { priority: campaign.variants_.length + 1 },
      defaultSender,
      variant !== null
    );
  });
  const [pane, setPane] = useState<"edit" | "preview">("edit");
  const [width, setWidth] = useState<600 | 375>(600);
  const [html, setHtml] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const template = templates.find((t) => t.key === draft.templateKey) ?? templates[0];
  const fieldsKey = JSON.stringify([draft.templateKey, draft.preheader, draft.fields, draft.links]);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      setPreviewLoading(true);
      setPreviewError(null);
      void commApi
        .previewTemplate({
          templateKey: draft.templateKey,
          preheader: draft.preheader,
          fields: draft.fields,
          links: draft.links,
        })
        .then((result) => {
          if (cancelled) return;
          setPreviewLoading(false);
          if (result.ok && result.data) setHtml(result.data.html);
          else {
            setHtml(null);
            setPreviewError(result.error);
          }
        });
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // fieldsKey résume tout ce que l'aperçu utilise.
  }, [fieldsKey]);

  const update = (patch: Partial<VariantDraft>) =>
    setDraft((current) => ({ ...current, ...patch }));
  const updateSegment = (patch: Partial<SegmentDefinition>) =>
    update({ segment: { ...draft.segment, ...patch } });

  const changeTemplate = (key: string) => {
    const next = templates.find((t) => t.key === key);
    if (!next) return;
    setDraft((current) => draftFromTemplate(next, current, current.senderName, variant !== null));
  };

  const badLink = Object.entries(draft.links).find(
    ([, url]) => !/^https?:\/\/\S+$/.test(url.trim())
  );
  const invalid =
    !draft.name.trim() ||
    !draft.subject.trim() ||
    !draft.senderName.trim() ||
    !Number.isInteger(draft.priority) ||
    draft.priority < 1 ||
    badLink !== undefined;

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (invalid) return;
    setBusy(true);
    setError(null);
    const body: VariantDraft = {
      ...draft,
      name: draft.name.trim(),
      subject: draft.subject.trim(),
      senderName: draft.senderName.trim(),
      links: Object.fromEntries(Object.entries(draft.links).map(([k, v]) => [k, v.trim()])),
    };
    const result = variant
      ? await commApi.updateVariant(variant.id, body)
      : await commApi.createVariant(campaign.id, body);
    setBusy(false);
    if (!result.ok || !result.data) {
      setError(result.error);
      return;
    }
    onSaved(result.data);
  };

  return (
    <form
      onSubmit={save}
      aria-label={variant ? "Modifier la version" : "Nouvelle version"}
      className="space-y-4"
    >
      <div className="flex gap-2 lg:hidden" role="group" aria-label="Affichage">
        <Button
          type="button"
          size="sm"
          variant={pane === "edit" ? "default" : "outline"}
          aria-pressed={pane === "edit"}
          onClick={() => setPane("edit")}
        >
          Éditer
        </Button>
        <Button
          type="button"
          size="sm"
          variant={pane === "preview" ? "default" : "outline"}
          aria-pressed={pane === "preview"}
          onClick={() => setPane("preview")}
        >
          Aperçu
        </Button>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-2">
        <div className={cn("min-w-0 space-y-4", pane === "preview" && "hidden lg:block")}>
          <Field
            label="Nom de la version"
            htmlFor={ids.name}
            hint="Pour vous repérer, par exemple « Clubs partenaires »."
          >
            <Input
              id={ids.name}
              value={draft.name}
              onChange={(event) => update({ name: event.target.value })}
              disabled={busy}
              required
            />
          </Field>
          <Field label="Modèle" htmlFor={ids.template}>
            <NativeSelect
              id={ids.template}
              value={draft.templateKey}
              onChange={(event) => changeTemplate(event.target.value)}
              disabled={busy}
            >
              {templates.map((item) => (
                <option key={item.key} value={item.key}>
                  {item.name}
                </option>
              ))}
            </NativeSelect>
            {template && <p className="text-xs text-muted-foreground">{template.description}</p>}
          </Field>
          <Field label="Objet" htmlFor={ids.subject}>
            <Input
              id={ids.subject}
              value={draft.subject}
              onChange={(event) => update({ subject: event.target.value })}
              disabled={busy}
              required
            />
          </Field>
          <Field
            label="Pré-en-tête"
            htmlFor={ids.preheader}
            hint="Court texte affiché après l'objet dans la boîte de réception."
          >
            <Input
              id={ids.preheader}
              value={draft.preheader}
              onChange={(event) => update({ preheader: event.target.value })}
              disabled={busy}
            />
          </Field>

          {template?.fields.map((field) => {
            const fieldId = `${fieldPrefix}-${field.key}`;
            const value = draft.fields[field.key] ?? "";
            return (
              <Field
                key={field.key}
                label={field.label}
                htmlFor={fieldId}
                hint={`${value.length} / ${field.maxLength} caractères`}
              >
                {field.kind === "multiline" ? (
                  <Textarea
                    id={fieldId}
                    value={value}
                    maxLength={field.maxLength}
                    onChange={(event) =>
                      update({ fields: { ...draft.fields, [field.key]: event.target.value } })
                    }
                    className="min-h-[110px] resize-y"
                    disabled={busy}
                  />
                ) : (
                  <Input
                    id={fieldId}
                    value={value}
                    maxLength={field.maxLength}
                    onChange={(event) =>
                      update({ fields: { ...draft.fields, [field.key]: event.target.value } })
                    }
                    disabled={busy}
                  />
                )}
              </Field>
            );
          })}

          {template && template.links.length > 0 && (
            <fieldset className="space-y-3 rounded-lg border border-border p-3">
              <legend className="px-1 text-sm font-medium">Liens du message</legend>
              {template.links.map((link) => {
                const linkId = `${fieldPrefix}-link-${link.key}`;
                const value = draft.links[link.key] ?? "";
                const bad = !/^https?:\/\/\S+$/.test(value.trim());
                return (
                  <Field key={link.key} label={link.label} htmlFor={linkId}>
                    <Input
                      id={linkId}
                      type="url"
                      value={value}
                      aria-invalid={bad}
                      onChange={(event) =>
                        update({ links: { ...draft.links, [link.key]: event.target.value } })
                      }
                      disabled={busy}
                    />
                    {bad && (
                      <p className="text-xs text-destructive">
                        L&apos;adresse doit commencer par https://
                      </p>
                    )}
                  </Field>
                );
              })}
              <p className="text-xs text-muted-foreground">
                Chaque lien est remplacé au gel de la vague par un lien de suivi anonyme.
              </p>
            </fieldset>
          )}

          <Field label="Nom d'expéditeur" htmlFor={ids.sender}>
            <Input
              id={ids.sender}
              value={draft.senderName}
              onChange={(event) => update({ senderName: event.target.value })}
              disabled={busy}
              required
            />
          </Field>

          <fieldset className="space-y-3 rounded-lg border border-border p-3">
            <legend className="px-1 text-sm font-medium">Public de cette version</legend>
            <TagPicker
              label="Doit avoir toutes ces étiquettes"
              value={draft.segment.tagsAll ?? []}
              options={tags}
              onChange={(value) => updateSegment({ tagsAll: value })}
              disabled={busy}
            />
            <TagPicker
              label="Doit avoir au moins une de ces étiquettes"
              value={draft.segment.tagsAny ?? []}
              options={tags}
              onChange={(value) => updateSegment({ tagsAny: value })}
              disabled={busy}
            />
            <TagPicker
              label="Ne doit avoir aucune de ces étiquettes"
              value={draft.segment.tagsNone ?? []}
              options={tags}
              onChange={(value) => updateSegment({ tagsNone: value })}
              disabled={busy}
            />
            <Field
              label="Priorité"
              htmlFor={ids.priority}
              hint="Si un contact correspond à plusieurs versions, il reçoit celle dont le numéro est le plus petit."
            >
              <Input
                id={ids.priority}
                type="number"
                min={1}
                value={Number.isNaN(draft.priority) ? "" : draft.priority}
                onChange={(event) => update({ priority: event.target.valueAsNumber })}
                disabled={busy}
                className="w-28"
              />
            </Field>
          </fieldset>

          <p className="text-xs text-muted-foreground">
            Toute modification ramène les vagues déjà figées de cette campagne en brouillon.
          </p>
          {error && <ErrorBox message={error} />}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || invalid}>
              {busy ? "Enregistrement…" : "Enregistrer la version"}
            </Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>
              Annuler
            </Button>
          </div>
        </div>

        <div
          className={cn(
            "min-w-0 space-y-3 lg:sticky lg:top-4 lg:self-start",
            pane === "edit" && "hidden lg:block"
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium text-foreground">Aperçu</p>
            <WidthToggle width={width} onChange={setWidth} />
          </div>
          <p className="text-xs text-muted-foreground">
            Objet : <span className="font-medium text-foreground">{draft.subject || "—"}</span>
          </p>
          <PreviewFrame html={html} loading={previewLoading} error={previewError} width={width} />
        </div>
      </div>
    </form>
  );
}

export function CampaignContent({
  campaign,
  onChange,
}: {
  campaign: CampaignDetail;
  onChange: (campaign: CampaignDetail) => void;
}) {
  const templates = useLoad(() => commApi.templates(), "templates");
  const settings = useLoad(() => commApi.settings(), "settings");
  const contacts = useLoad(() => commApi.contacts({ page: 1 }), "contact-tags");
  const [editing, setEditing] = useState<Variant | "new" | null>(null);
  const [toDelete, setToDelete] = useState<Variant | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const tags = useMemo(() => (contacts.data?.tags ?? []).map((item) => item.tag), [contacts.data]);
  const templateName = (key: string) => templates.data?.find((t) => t.key === key)?.name ?? key;

  if (templates.loading && !templates.data) return <LoadingBlock label="Chargement des modèles…" />;
  if (templates.error && !templates.data) {
    return <ErrorBox message={templates.error} onRetry={templates.reload} />;
  }
  if (!templates.data || templates.data.length === 0) {
    return <EmptyLine>Aucun modèle disponible : impossible de créer une version.</EmptyLine>;
  }

  if (editing !== null) {
    return (
      <VariantEditor
        campaign={campaign}
        variant={editing === "new" ? null : editing}
        templates={templates.data}
        tags={tags}
        defaultSender={settings.data?.senderNameDefault ?? FALLBACK_SENDER}
        onSaved={(updated) => {
          onChange(updated);
          setEditing(null);
        }}
        onCancel={() => setEditing(null)}
      />
    );
  }

  const remove = async () => {
    if (!toDelete) return;
    setBusy(true);
    setDeleteError(null);
    const result = await commApi.deleteVariant(toDelete.id);
    setBusy(false);
    if (!result.ok || !result.data) {
      setDeleteError(result.error);
      return;
    }
    setToDelete(null);
    onChange(result.data);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Une version = un message pour un public. Chaque contact reçoit au plus une version.
        </p>
        <Button type="button" onClick={() => setEditing("new")}>
          <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
          Ajouter une version
        </Button>
      </div>

      {campaign.variants_.length === 0 ? (
        <EmptyLine>Aucune version. Ajoutez-en une pour écrire le message.</EmptyLine>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {[...campaign.variants_]
            .sort((a, b) => a.priority - b.priority)
            .map((variant) => (
              <li key={variant.id}>
                <Card className="h-full">
                  <CardContent className="space-y-2 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <p className="font-semibold text-foreground">{variant.name}</p>
                      <Badge variant="muted">Priorité {variant.priority}</Badge>
                    </div>
                    <p className="text-sm text-foreground">{variant.subject}</p>
                    <p className="text-xs text-muted-foreground">
                      Modèle : {templateName(variant.templateKey)} · Expéditeur :{" "}
                      {variant.senderName}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {describeSegment(variant.segment)}
                    </p>
                    <div className="flex gap-2 pt-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setEditing(variant)}
                      >
                        <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        Modifier
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setDeleteError(null);
                          setToDelete(variant);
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
            <AlertDialogTitle>Supprimer cette version ?</AlertDialogTitle>
            <AlertDialogDescription>
              « {toDelete?.name} » sera supprimée. Les vagues figées de la campagne repasseront en
              brouillon.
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
