"use client";

import { useEffect, useId, useState } from "react";
import { AlertTriangle, Trash2 } from "lucide-react";
import { Button } from "@/app/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/app/components/ui/dialog";
import { Input } from "@/app/components/ui/input";
import { Label } from "@/app/components/ui/label";
import type { UserDeletionImpact } from "@/app/api/admin/user-deletion";
import { getFullName, type UserWithProfile } from "./users-shared";

/** Mot à taper pour confirmer : une suppression ne se fait jamais sur un simple clic. */
export const DELETE_CONFIRMATION_WORD = "SUPPRIMER";

interface DeleteUserDialogProps {
  /** Compte à supprimer ; `null` ferme la fenêtre. */
  user: Partial<UserWithProfile> | null;
  onClose: () => void;
  /** Compte supprimé : message à afficher dans la page. */
  onDeleted: (notice: string) => void;
}

function plural(count: number, singular: string, pluralForm: string): string {
  return `${count} ${count > 1 ? pluralForm : singular}`;
}

/** Ce qui disparaît avec le compte, en phrases courtes (seulement ce qui existe). */
export function describeImpact(impact: UserDeletionImpact): string[] {
  const lines = ["sa fiche, ses instruments et ses connexions en cours"];
  if (impact.presences > 0) {
    lines.push(plural(impact.presences, "réponse de présence", "réponses de présence"));
  }
  if (impact.ideas > 0) {
    lines.push(`${plural(impact.ideas, "idée", "idées")} de la boîte à idées`);
  }
  if (impact.authorizations > 0) {
    lines.push(plural(impact.authorizations, "autorisation parentale", "autorisations parentales"));
  }
  if (impact.insuredInstruments > 0) {
    lines.push(plural(impact.insuredInstruments, "instrument assuré", "instruments assurés"));
  }
  if (impact.guardians.length > 0) {
    lines.push(`le lien avec ${impact.guardians.join(", ")}`);
  }
  if (impact.children.length > 0) {
    lines.push(`le lien avec ${impact.children.map((child) => child.name).join(", ")}`);
  }
  return lines;
}

/** Confirmation renforcée avant la suppression définitive d'un compte. */
export function DeleteUserDialog({ user, onClose, onDeleted }: DeleteUserDialogProps) {
  const inputId = useId();
  const [impact, setImpact] = useState<UserDeletionImpact | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setImpact(null);
    setLoadError(null);
    setConfirmation("");
    setError(null);
    setDeleting(false);
    if (!user?.id) return;
    let cancelled = false;
    fetch(`/api/admin/user-deletion?id=${user.id}`)
      .then(async (response) => {
        const data = (await response.json().catch(() => ({}))) as UserDeletionImpact & {
          error?: string;
        };
        if (cancelled) return;
        if (response.ok) setImpact(data);
        else setLoadError(data.error || "Impossible de préparer la suppression.");
      })
      .catch(() => {
        if (!cancelled) setLoadError("Impossible de préparer la suppression.");
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const name = user ? getFullName(user) || user.email || "Ce compte" : "";
  const confirmed = confirmation.trim().toUpperCase() === DELETE_CONFIRMATION_WORD;
  const orphans = impact?.children.filter((child) => child.orphaned) ?? [];

  const remove = async () => {
    if (!user?.id || !confirmed) return;
    setDeleting(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/user-deletion?id=${user.id}`, { method: "DELETE" });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (response.ok) {
        onDeleted(`Le compte de ${name} a été supprimé définitivement.`);
      } else {
        setError(data.error || "Le compte n'a pas pu être supprimé.");
      }
    } catch {
      setError("Le compte n'a pas pu être supprimé. Vérifiez votre connexion.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Dialog open={user !== null} onOpenChange={(open) => !open && !deleting && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Supprimer définitivement ce compte ?</DialogTitle>
          <DialogDescription>
            Le compte de <strong className="text-foreground">{name}</strong>
            {impact?.email && (
              <>
                {" "}
                (<span className="[overflow-wrap:anywhere]">{impact.email}</span>)
              </>
            )}{" "}
            sera effacé avec toutes ses données. Cette action est irréversible.
          </DialogDescription>
        </DialogHeader>

        {loadError && (
          <p
            role="alert"
            className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
          >
            {loadError}
          </p>
        )}

        {!impact && !loadError && (
          <p className="text-sm text-muted-foreground">Recherche des données liées…</p>
        )}

        {impact && (
          <div className="grid gap-3 text-sm">
            <div className="rounded-lg bg-muted/40 p-3">
              <p className="font-medium text-foreground">Seront aussi supprimés :</p>
              <ul
                className="mt-1 list-disc pl-5 text-muted-foreground"
                data-testid="deletion-impact"
              >
                {describeImpact(impact).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>

            {orphans.length > 0 && (
              <p
                className="flex gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-200"
                data-testid="deletion-orphans"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {orphans.map((child) => child.name).join(", ")}{" "}
                  {orphans.length > 1 ? "n'ont" : "n'a"} pas d'e-mail et{" "}
                  {orphans.length > 1 ? "n'auront" : "n'aura"} plus aucun responsable : plus
                  personne ne pourra ouvrir {orphans.length > 1 ? "leur" : "son"} espace.
                </span>
              </p>
            )}

            <p className="text-muted-foreground">
              Pour seulement bloquer l'accès en gardant l'historique, passez plutôt le compte en «
              Inactif » (bouton Modifier).
            </p>

            <div className="grid gap-2">
              <Label htmlFor={inputId}>
                Pour confirmer, tapez <strong>{DELETE_CONFIRMATION_WORD}</strong>
              </Label>
              <Input
                id={inputId}
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
                autoComplete="off"
                disabled={deleting}
              />
            </div>
          </div>
        )}

        {error && (
          <p
            role="alert"
            className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
          >
            {error}
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={deleting}>
            Annuler
          </Button>
          <Button
            variant="destructive"
            onClick={remove}
            disabled={!impact || !confirmed || deleting}
          >
            <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />
            {deleting ? "Suppression..." : "Supprimer définitivement"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
