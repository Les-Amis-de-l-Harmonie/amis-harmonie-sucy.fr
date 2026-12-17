"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { Button } from "@/app/components/ui/button";
import type { CommSettings } from "@/lib/communication/api-types";
import { COMM_BASE, formatDateTime } from "./communication-client";

/** Messages affichés au retour de Google (`?gmail=erreur&raison=<code>`). */
export const GMAIL_ERROR_MESSAGES: Record<string, string> = {
  refus: "Vous avez refusé l'accès à Google : Gmail n'est pas connecté.",
  etat_invalide:
    "La demande de connexion a expiré ou n'est pas valide. Cliquez de nouveau sur « Connecter Gmail ».",
  compte_inattendu: "Connectez-vous avec communication@amis-harmonie-sucy.fr",
  echange_impossible:
    "Google n'a pas pu valider la connexion. Réessayez dans un instant ; si cela continue, prévenez l'équipe technique.",
  non_configure: "Les identifiants Google ne sont pas encore installés sur le site.",
};

export type GmailReturn = { kind: "connecte" } | { kind: "erreur"; message: string } | null;

/** Lit `?gmail=` dans une chaîne de requête. `null` si le paramètre est absent. */
export function parseGmailReturn(search: string): GmailReturn {
  const params = new URLSearchParams(search);
  const state = params.get("gmail");
  if (state === "connecte") return { kind: "connecte" };
  if (state === "erreur") {
    const code = params.get("raison") ?? "";
    return {
      kind: "erreur",
      message:
        (Object.hasOwn(GMAIL_ERROR_MESSAGES, code) ? GMAIL_ERROR_MESSAGES[code] : undefined) ??
        "La connexion Gmail a échoué. Réessayez ; si cela continue, prévenez l'équipe technique.",
    };
  }
  return null;
}

/**
 * Lit le retour de Google une seule fois, puis retire les paramètres de l'adresse pour qu'un
 * rechargement n'affiche pas de nouveau le bandeau.
 */
export function useGmailReturn(): [GmailReturn, () => void] {
  const [result, setResult] = useState<GmailReturn>(null);
  useEffect(() => {
    const parsed = parseGmailReturn(window.location.search);
    if (!parsed) return;
    setResult(parsed);
    const url = new URL(window.location.href);
    url.searchParams.delete("gmail");
    url.searchParams.delete("raison");
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }, []);
  return [result, () => setResult(null)];
}

export function GmailReturnBanner({
  result,
  onClose,
  connected,
}: {
  result: GmailReturn;
  onClose: () => void;
  /** État réel relu auprès du serveur : l'adresse seule ne prouve rien (`?gmail=connecte` forgeable). */
  connected: boolean;
}) {
  if (!result) return null;
  if (result.kind === "connecte" && !connected) return null;
  const ok = result.kind === "connecte";
  return (
    <div
      role={ok ? "status" : "alert"}
      data-testid="gmail-return-banner"
      className={
        ok
          ? "flex items-start gap-3 rounded-lg border border-emerald-400 bg-emerald-50 p-3 text-sm text-emerald-900 dark:border-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-100"
          : "flex items-start gap-3 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900 dark:border-red-800 dark:bg-red-900/20 dark:text-red-100"
      }
    >
      {ok ? (
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      ) : (
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      )}
      <span className="min-w-0 flex-1">
        {ok ? "Gmail est connecté. Vous pouvez maintenant envoyer un essai réel." : result.message}
      </span>
      <button type="button" onClick={onClose} className="shrink-0 underline">
        Fermer
      </button>
    </div>
  );
}

/** Bandeau rouge quand Google a refusé le jeton (401 / invalid_grant) : il faut se reconnecter. */
export function GmailAuthFailedBanner({ gmail }: { gmail: CommSettings["gmail"] }) {
  if (!gmail.authFailedAt) return null;
  return (
    <div
      role="alert"
      data-testid="gmail-auth-failed"
      className="flex flex-wrap items-center gap-3 rounded-xl border-2 border-red-400 bg-red-50 p-4 text-red-950 dark:border-red-700 dark:bg-red-900/20 dark:text-red-100"
    >
      <AlertTriangle className="h-6 w-6 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1 basis-56">
        <p className="font-bold">Connexion Gmail à refaire</p>
        <p className="text-sm">
          Google a refusé l&apos;accès le {formatDateTime(gmail.authFailedAt)}. Les envois sont
          arrêtés (mode appliqué : Désactivé) tant que la boîte n&apos;est pas reconnectée.
        </p>
      </div>
      <Button asChild>
        <a href={`${COMM_BASE}/gmail/connect`}>Connecter Gmail</a>
      </Button>
    </div>
  );
}
