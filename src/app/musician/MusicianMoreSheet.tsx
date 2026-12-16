"use client";

import { useState } from "react";
import { ExternalLink, Globe, Lock, LogOut, MoreHorizontal } from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/app/components/ui/sheet";
import { ThemeToggle } from "@/app/components/ThemeToggle";
import { useActingLabels } from "@/app/musician/acting-labels";
import { MusicianUserSummary } from "@/app/musician/MusicianUserSummary";
import { useMusicianSession } from "@/app/musician/MusicianSession";
import { OptionalTag } from "@/app/musician/MusicianSidebarNavItem";
import {
  getNavItemLabel,
  isNavItemActive,
  isNavItemLocked,
  LOCKED_NAV_HINT,
  MUSICIAN_OVERFLOW_ITEMS,
  type MusicianNavItem,
} from "@/app/musician/musician-nav-items";
import {
  MUSICIAN_TAB_ACTIVE_CLASSNAME,
  MUSICIAN_TAB_CLASSNAME,
  MUSICIAN_TAB_IDLE_CLASSNAME,
} from "@/app/musician/musician-tab-styles";
import { cn } from "@/lib/utils";

interface MusicianMoreSheetProps {
  pathname: string;
  firstName: string;
  lastName: string;
  avatar?: string | null;
}

/**
 * Dernier "onglet" de la barre basse mobile : ouvre un panneau glissant depuis le
 * bas listant les sections de consultation ponctuelle définies dans
 * `MUSICIAN_OVERFLOW_ITEMS`, plus le site public, le thème et la déconnexion. C'est
 * l'équivalent mobile du bas de sidebar desktop, sous une présentation différente.
 *
 * Même distinction interne/externe qu'en sidebar desktop (libellé « Hors du
 * portail ») : Assurance et Trombinoscope restent dans le portail, Adhésion
 * et Partitions en sortent.
 */
export function MusicianMoreSheet({
  pathname,
  firstName,
  lastName,
  avatar,
}: MusicianMoreSheetProps) {
  const [open, setOpen] = useState(false);
  const labels = useActingLabels();
  const { profileComplete } = useMusicianSession();
  const lockedRow = (item: MusicianNavItem) => (
    <span
      key={item.href}
      aria-disabled="true"
      title={LOCKED_NAV_HINT}
      className="flex h-12 cursor-not-allowed items-center gap-3 rounded-lg px-3 text-sm font-medium text-muted-foreground/60"
    >
      <item.icon className="h-5 w-5 shrink-0" aria-hidden="true" />
      <span className="flex-1 truncate">
        {getNavItemLabel(item, labels)}
        <span className="sr-only"> (verrouillé : {LOCKED_NAV_HINT.toLowerCase()})</span>
      </span>
      <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
    </span>
  );
  const tabActive = MUSICIAN_OVERFLOW_ITEMS.some((item) => isNavItemActive(item, pathname));
  const internalOverflowItems = MUSICIAN_OVERFLOW_ITEMS.filter((item) => !item.external);
  const externalOverflowItems = MUSICIAN_OVERFLOW_ITEMS.filter((item) => item.external);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      {/* Pas d'aria-current ici : ce bouton ouvre un panneau, ce n'est pas un
          lien vers la page courante — seul le style "actif" est conservé,
          pour signaler qu'une des pages qu'il contient est ouverte. */}
      <SheetTrigger
        className={cn(
          MUSICIAN_TAB_CLASSNAME,
          tabActive || open ? MUSICIAN_TAB_ACTIVE_CLASSNAME : MUSICIAN_TAB_IDLE_CLASSNAME
        )}
      >
        <MoreHorizontal className="h-[22px] w-[22px]" aria-hidden="true" />
        <span>Plus</span>
      </SheetTrigger>

      {/* aria-describedby={undefined} : ce panneau n'a pas de description,
          seulement un titre (sr-only ci-dessous) — sans ça Radix émet un
          avertissement console "Missing Description" à chaque ouverture. */}
      <SheetContent side="bottom" aria-describedby={undefined} className="overflow-y-auto">
        <SheetHeader>
          <SheetTitle className="sr-only">Plus de sections</SheetTitle>
          <MusicianUserSummary
            firstName={firstName}
            lastName={lastName}
            avatar={avatar}
            size="sm"
          />
        </SheetHeader>

        <nav aria-label="Sections supplémentaires" className="space-y-1">
          {!profileComplete && (
            <p className="mb-2 flex gap-2 rounded-lg bg-primary/10 px-3 py-2.5 text-xs font-medium leading-5 text-foreground">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
              {labels.profileGateNav}
            </p>
          )}
          {internalOverflowItems.map((item) => {
            if (isNavItemLocked(item, profileComplete)) return lockedRow(item);
            const active = isNavItemActive(item, pathname);
            return (
              <a
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                onClick={() => setOpen(false)}
                className={cn(
                  "flex h-12 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors",
                  active ? "bg-primary/12 text-primary" : "text-foreground hover:bg-muted/60"
                )}
              >
                <item.icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span className="flex-1 truncate">{getNavItemLabel(item, labels)}</span>
                {item.optional && <OptionalTag />}
              </a>
            );
          })}

          {externalOverflowItems.length > 0 && (
            <p className="mt-3 border-t border-border px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground/70">
              Hors du portail
            </p>
          )}

          {externalOverflowItems.map((item) =>
            isNavItemLocked(item, profileComplete) ? (
              lockedRow(item)
            ) : (
              <a
                key={item.href}
                href={item.href}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setOpen(false)}
                className="flex h-12 items-center gap-3 rounded-lg px-3 text-sm font-medium text-foreground transition-colors hover:bg-muted/60"
              >
                <item.icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span className="flex-1 truncate">
                  {item.label}
                  <span className="sr-only"> (s'ouvre dans un nouvel onglet)</span>
                </span>
                {item.optional && <OptionalTag />}
                <ExternalLink className="h-3.5 w-3.5 shrink-0 opacity-60" aria-hidden="true" />
              </a>
            )
          )}

          <a
            href="/"
            className="flex h-12 items-center gap-3 rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
          >
            <Globe className="h-5 w-5 shrink-0" aria-hidden="true" />
            Voir le site public
          </a>
        </nav>

        <div className="flex items-center gap-2 border-t border-border pt-4">
          <ThemeToggle />
          <form action="/musician/logout" method="post" className="flex-1">
            <button
              type="submit"
              className="flex h-11 w-full items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium text-destructive transition-colors hover:bg-destructive/10 cursor-pointer"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              Déconnexion
            </button>
          </form>
        </div>

        {/* Réserve la zone de sécurité tactile (encoche / barre gestuelle) sur un
            élément dédié plutôt que sur le conteneur : évite tout conflit de
            spécificité avec le `p-6` déjà posé par SheetContent. */}
        <div className="pb-safe" aria-hidden="true" />
      </SheetContent>
    </Sheet>
  );
}
