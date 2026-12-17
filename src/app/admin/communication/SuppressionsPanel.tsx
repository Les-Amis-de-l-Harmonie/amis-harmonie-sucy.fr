"use client";

import { useEffect, useId, useState } from "react";
import { Trash2 } from "lucide-react";
import type { SuppressionList } from "@/lib/communication/api-types";
import { Badge } from "@/app/components/ui/badge";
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
import {
  SUPPRESSION_LABELS,
  commApi,
  formatDateTime,
  isPlausibleEmail,
} from "./communication-client";
import {
  EmptyLine,
  ErrorBox,
  Field,
  LoadingBlock,
  Pager,
  SuccessBox,
  useLoad,
} from "./CommonParts";

export function SuppressionsPanel() {
  const searchId = useId();
  const emailId = useId();
  const noteId = useId();
  const proofId = useId();
  const complaintId = useId();
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useLoad(
    () => commApi.suppressions({ q: debounced, page }),
    `suppressions-${debounced}-${page}`
  );

  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [toRemove, setToRemove] = useState<SuppressionList["items"][number] | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [proof, setProof] = useState("");
  const [confirmComplaint, setConfirmComplaint] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(query.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);

  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    const clean = email.trim().toLowerCase();
    if (!isPlausibleEmail(clean)) return;
    setAdding(true);
    setAddError(null);
    setMessage(null);
    const result = await commApi.addSuppression({
      email: clean,
      reason: "manual",
      source: "admin",
      note: note.trim() || undefined,
    });
    setAdding(false);
    if (!result.ok) {
      setAddError(result.error);
      return;
    }
    setEmail("");
    setNote("");
    setMessage("Opposition ajoutée : cette adresse ne recevra plus rien.");
    reload();
  };

  const remove = async () => {
    if (!toRemove || !proof.trim()) return;
    setRemoving(true);
    setRemoveError(null);
    const result = await commApi.removeSuppression(toRemove.email, proof.trim(), confirmComplaint);
    setRemoving(false);
    if (!result.ok) {
      setRemoveError(result.error);
      return;
    }
    setToRemove(null);
    setProof("");
    setConfirmComplaint(false);
    setMessage("Opposition retirée. L'opération est tracée dans le journal d'audit.");
    reload();
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Les adresses de cette liste ne reçoivent jamais rien, même avec un consentement. Un import
        ne la vide jamais ; seul un opérateur peut retirer une adresse, avec trace d&apos;audit.
      </p>

      <Card>
        <CardContent className="p-4">
          <form
            onSubmit={add}
            className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
            aria-label="Ajouter une opposition"
          >
            <Field label="Adresse à bloquer" htmlFor={emailId}>
              <Input
                id={emailId}
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                disabled={adding}
              />
            </Field>
            <Field label="Note (facultatif)" htmlFor={noteId}>
              <Input
                id={noteId}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                disabled={adding}
              />
            </Field>
            <Button type="submit" disabled={adding || !isPlausibleEmail(email)}>
              {adding ? "Ajout…" : "Ajouter"}
            </Button>
          </form>
          {addError && (
            <div className="mt-3">
              <ErrorBox message={addError} />
            </div>
          )}
        </CardContent>
      </Card>
      {message && <SuccessBox message={message} />}

      <Field label="Rechercher une adresse" htmlFor={searchId}>
        <Input
          id={searchId}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </Field>

      {loading && !data ? (
        <LoadingBlock label="Chargement des oppositions…" rows={2} />
      ) : error ? (
        <ErrorBox message={error} onRetry={reload} />
      ) : !data || data.items.length === 0 ? (
        <EmptyLine>
          {debounced ? "Aucune opposition ne correspond." : "Aucune opposition enregistrée."}
        </EmptyLine>
      ) : (
        <>
          <ul className="divide-y divide-border rounded-xl border border-border bg-card">
            {data.items.map((item) => (
              <li
                key={item.email}
                className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"
              >
                <span className="min-w-0">
                  <span className="font-medium text-foreground">{item.email}</span>
                  <span className="block text-xs text-muted-foreground">
                    {item.source ?? ""}
                    {item.createdAt ? ` · ${formatDateTime(item.createdAt)}` : ""}
                    {item.note ? ` · ${item.note}` : ""}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  <Badge variant="destructive">
                    {SUPPRESSION_LABELS[item.reason] ?? item.reason}
                  </Badge>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={`Retirer l'opposition de ${item.email}`}
                    onClick={() => {
                      setRemoveError(null);
                      setProof("");
                      setConfirmComplaint(false);
                      setToRemove(item);
                    }}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </span>
              </li>
            ))}
          </ul>
          <Pager
            page={page}
            pageSize={data.pageSize}
            total={data.total}
            onChange={setPage}
            disabled={loading}
          />
        </>
      )}

      <AlertDialog
        open={toRemove !== null}
        onOpenChange={(open) => !removing && !open && setToRemove(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Retirer cette opposition ?</AlertDialogTitle>
            <AlertDialogDescription>
              {toRemove?.email} pourra de nouveau recevoir des messages si elle a un consentement «
              newsletter » actif. Retirez-la seulement si la personne en a fait la demande.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Field label="Preuve de la demande (obligatoire)" htmlFor={proofId}>
            <Input
              id={proofId}
              value={proof}
              maxLength={500}
              onChange={(event) => setProof(event.target.value)}
              disabled={removing}
            />
          </Field>
          {toRemove?.reason === "complaint" && (
            <label htmlFor={complaintId} className="flex items-start gap-2 text-sm">
              <input
                id={complaintId}
                type="checkbox"
                checked={confirmComplaint}
                onChange={(event) => setConfirmComplaint(event.target.checked)}
                disabled={removing}
                className="mt-1"
              />
              <span>
                Cette opposition vient d&apos;une plainte : je confirme que la personne a clairement
                demandé à être de nouveau contactée.
              </span>
            </label>
          )}
          {removeError && <ErrorBox message={removeError} />}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removing}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              disabled={
                removing || !proof.trim() || (toRemove?.reason === "complaint" && !confirmComplaint)
              }
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(event) => {
                event.preventDefault();
                void remove();
              }}
            >
              {removing ? "Retrait…" : "Oui, retirer l'opposition"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
