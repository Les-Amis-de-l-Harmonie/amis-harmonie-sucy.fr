"use client";

import { useEffect, useState } from "react";
import { Mail } from "lucide-react";
import { Button } from "@/app/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/app/components/ui/dialog";
import { INVITATION_VALIDITY_DAYS } from "@/lib/invitations/constants";
import { formatParisDateTime, getFullName, type UserWithProfile } from "./users-shared";

interface InviteUserDialogProps {
  /** Compte à inviter ; `null` ferme la fenêtre. */
  user: Partial<UserWithProfile> | null;
  onClose: () => void;
  /** Invitation partie : message à afficher dans la page. */
  onSent: (notice: string) => void;
}

/** Confirmation avant d'envoyer l'e-mail d'invitation à l'espace musicien. */
export function InviteUserDialog({ user, onClose, onSent }: InviteUserDialogProps) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    setSending(false);
  }, [user?.id]);

  const name = user ? getFullName(user) || user.email || "Ce compte" : "";

  const send = async () => {
    if (!user?.id) return;
    setSending(true);
    setError(null);
    try {
      const response = await fetch("/api/admin/invitations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user.id }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (response.ok) {
        onSent(`Invitation envoyée à ${name} (${user.email}).`);
      } else {
        setError(data.error || "L'invitation n'a pas pu être envoyée.");
      }
    } catch {
      setError("L'invitation n'a pas pu être envoyée. Vérifiez votre connexion.");
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={user !== null} onOpenChange={(open) => !open && !sending && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Inviter à l'espace musicien</DialogTitle>
          <DialogDescription>
            <strong className="text-foreground">{name}</strong> va recevoir un e-mail à l'adresse{" "}
            <strong className="text-foreground [overflow-wrap:anywhere]">{user?.email}</strong> avec
            un bouton pour se connecter directement, sans mot de passe. Ce bouton est valable{" "}
            {INVITATION_VALIDITY_DAYS} jours.
          </DialogDescription>
        </DialogHeader>

        {user && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg bg-muted/40 p-3 text-sm">
            <dt className="text-muted-foreground">Dernière connexion</dt>
            <dd>
              {user.last_login ? formatParisDateTime(user.last_login) : "Aucune pour l'instant"}
            </dd>
            <dt className="text-muted-foreground">Dernière invitation</dt>
            <dd>{user.last_invited_at ? formatParisDateTime(user.last_invited_at) : "Aucune"}</dd>
          </dl>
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
          <Button variant="outline" onClick={onClose} disabled={sending}>
            Annuler
          </Button>
          <Button onClick={send} disabled={sending}>
            <Mail className="w-4 h-4 mr-2" aria-hidden="true" />
            {sending ? "Envoi en cours..." : "Envoyer l'invitation"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
