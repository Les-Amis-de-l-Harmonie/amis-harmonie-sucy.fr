"use client";

import { useEffect, useId, useState } from "react";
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
import type { ConsentPurpose, ContactDetail } from "@/lib/communication/api-types";
import {
  CONSENT_STATE_LABELS,
  PURPOSE_LABELS,
  SEND_STATUS_LABELS,
  SUPPRESSION_LABELS,
  commApi,
  formatDateTime,
  fullName,
} from "./communication-client";
import {
  EmptyLine,
  ErrorBox,
  Field,
  LoadingBlock,
  NativeSelect,
  SuccessBox,
  TagPicker,
  useLoad,
} from "./CommonParts";

function ConsentForm({
  contact,
  onUpdated,
}: {
  contact: ContactDetail;
  onUpdated: (contact: ContactDetail) => void;
}) {
  const purposeId = useId();
  const actionId = useId();
  const proofId = useId();
  const [purpose, setPurpose] = useState<ConsentPurpose>("newsletter");
  const [action, setAction] = useState<"grant" | "withdraw">("grant");
  const [proof, setProof] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (proof.trim().length < 3) return;
    setBusy(true);
    setError(null);
    const result = await commApi.setConsent(contact.id, { purpose, action, proof: proof.trim() });
    setBusy(false);
    if (!result.ok || !result.data) {
      setError(result.error);
      return;
    }
    setProof("");
    onUpdated(result.data);
  };

  return (
    <form
      onSubmit={submit}
      className="space-y-3 rounded-lg border border-border p-3"
      aria-label="Modifier un consentement"
    >
      <p className="text-sm font-medium text-foreground">Ajouter ou retirer un consentement</p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Finalité" htmlFor={purposeId}>
          <NativeSelect
            id={purposeId}
            value={purpose}
            onChange={(event) => setPurpose(event.target.value as ConsentPurpose)}
            disabled={busy}
          >
            <option value="newsletter">Newsletter</option>
            <option value="tracking">Mesure d&apos;ouverture (Retirer = opposition)</option>
          </NativeSelect>
        </Field>
        <Field label="Action" htmlFor={actionId}>
          <NativeSelect
            id={actionId}
            value={action}
            onChange={(event) => setAction(event.target.value as "grant" | "withdraw")}
            disabled={busy}
          >
            <option value="grant">Ajouter</option>
            <option value="withdraw">Retirer</option>
          </NativeSelect>
        </Field>
      </div>
      <Field
        label="Preuve (obligatoire)"
        htmlFor={proofId}
        hint="D'où vient ce choix : formulaire, e-mail reçu le…, demande orale à l'événement…"
      >
        <Input
          id={proofId}
          value={proof}
          onChange={(event) => setProof(event.target.value)}
          disabled={busy}
          required
        />
      </Field>
      {error && <ErrorBox message={error} />}
      <Button type="submit" size="sm" disabled={busy || proof.trim().length < 3}>
        {busy
          ? "Enregistrement…"
          : action === "grant"
            ? "Ajouter le consentement"
            : "Retirer le consentement"}
      </Button>
    </form>
  );
}

function ContactBody({
  contact,
  allTags,
  onUpdated,
}: {
  contact: ContactDetail;
  allTags: string[];
  onUpdated: (contact: ContactDetail) => void;
}) {
  const notesId = useId();
  const [notes, setNotes] = useState(contact.notes ?? "");
  const [tags, setTags] = useState(contact.tags);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setNotes(contact.notes ?? "");
    setTags(contact.tags);
  }, [contact]);

  const dirty =
    notes !== (contact.notes ?? "") || JSON.stringify(tags) !== JSON.stringify(contact.tags);

  const save = async () => {
    setBusy(true);
    setError(null);
    setSaved(false);
    const result = await commApi.patchContact(contact.id, { notes: notes.trim() || null, tags });
    setBusy(false);
    if (!result.ok || !result.data) {
      setError(result.error);
      return;
    }
    setSaved(true);
    onUpdated(result.data);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        <Badge variant={contact.newsletter === "granted" ? "success" : "muted"}>
          Newsletter : {CONSENT_STATE_LABELS[contact.newsletter].toLowerCase()}
        </Badge>
        <Badge variant={contact.tracking === "active" ? "success" : "muted"}>
          Mesure d&apos;ouverture :{" "}
          {contact.tracking === "active" ? "active" : "refusée par la personne"}
        </Badge>
        {contact.suppressed && (
          <Badge variant="destructive">Opposition : {SUPPRESSION_LABELS[contact.suppressed]}</Badge>
        )}
      </div>
      {contact.suppressed && (
        <p className="text-xs text-muted-foreground">
          Cette adresse est sur la liste d&apos;opposition : elle ne reçoit rien, quel que soit son
          consentement. Elle se retire depuis l&apos;onglet Oppositions.
        </p>
      )}
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">Source</dt>
          <dd>{contact.source ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Dernier contact</dt>
          <dd>{formatDateTime(contact.lastInteractionAt)}</dd>
        </div>
      </dl>

      <section className="space-y-3">
        <TagPicker
          label="Étiquettes"
          value={tags}
          options={allTags}
          onChange={setTags}
          allowNew
          disabled={busy}
        />
        <Field label="Notes" htmlFor={notesId}>
          <Textarea
            id={notesId}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            className="min-h-[80px]"
            disabled={busy}
          />
        </Field>
        <Button type="button" size="sm" disabled={!dirty || busy} onClick={() => void save()}>
          {busy ? "Enregistrement…" : "Enregistrer les étiquettes et notes"}
        </Button>
        {error && <ErrorBox message={error} />}
        {saved && !dirty && <SuccessBox message="Fiche enregistrée." />}
      </section>

      <section className="space-y-2" aria-label="Consentements">
        <h4 className="text-sm font-semibold text-foreground">Consentements</h4>
        {contact.consents.length === 0 ? (
          <EmptyLine>Aucun consentement enregistré.</EmptyLine>
        ) : (
          <ul className="space-y-2">
            {contact.consents.map((consent, index) => (
              <li key={index} className="rounded-lg border border-border p-3 text-sm">
                <p className="flex flex-wrap items-center gap-2 font-medium">
                  {PURPOSE_LABELS[consent.purpose]}
                  {consent.withdrawnAt ? (
                    <Badge variant="muted">Retiré le {formatDateTime(consent.withdrawnAt)}</Badge>
                  ) : (
                    <Badge variant="success">Actif</Badge>
                  )}
                </p>
                <p className="text-xs text-muted-foreground">
                  Donné le {formatDateTime(consent.grantedAt)} · Source : {consent.source ?? "—"}
                  {consent.textVersion ? ` · Texte : ${consent.textVersion}` : ""}
                </p>
                <p className="mt-1 text-xs">
                  <span className="text-muted-foreground">Preuve : </span>
                  {consent.proof ?? "—"}
                </p>
              </li>
            ))}
          </ul>
        )}
        <ConsentForm contact={contact} onUpdated={onUpdated} />
      </section>

      <section className="space-y-2" aria-label="Envois">
        <h4 className="text-sm font-semibold text-foreground">Envois</h4>
        {contact.sends.length === 0 ? (
          <EmptyLine>Aucun envoi pour ce contact.</EmptyLine>
        ) : (
          <ul className="divide-y divide-border text-sm">
            {contact.sends.map((send, index) => (
              <li key={index} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  {send.campaignName}
                  <span className="block text-xs text-muted-foreground">{send.waveName}</span>
                </span>
                <span className="text-right text-xs text-muted-foreground">
                  {SEND_STATUS_LABELS[send.status]}
                  <span className="block">{formatDateTime(send.at)}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export function ContactSheet({
  contactId,
  allTags,
  onClose,
  onUpdated,
}: {
  contactId: number | null;
  allTags: string[];
  onClose: () => void;
  onUpdated: () => void;
}) {
  const { data, error, loading, reload, setData } = useLoad(
    async () =>
      contactId === null
        ? { ok: true as const, status: 200, data: null, error: null }
        : commApi.contact(contactId),
    `contact-${contactId ?? "none"}`
  );
  const current = contactId !== null && data && data.id === contactId ? data : null;

  return (
    <Sheet open={contactId !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="w-full max-w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader className="pr-8">
          <SheetTitle>
            {current ? fullName(current) || current.email : "Fiche du contact"}
          </SheetTitle>
          <SheetDescription>{current ? current.email : "Chargement de la fiche…"}</SheetDescription>
        </SheetHeader>
        {loading && !current ? (
          <LoadingBlock label="Chargement de la fiche…" rows={3} />
        ) : error ? (
          <ErrorBox message={error} onRetry={reload} />
        ) : current ? (
          <ContactBody
            contact={current}
            allTags={allTags}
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
