import { ExternalLink, Lock, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { LOCKED_NAV_HINT } from "@/app/musician/musician-nav-items";

interface MusicianSidebarNavItemProps {
  href: string;
  label: string;
  icon: LucideIcon;
  active: boolean;
  external?: boolean;
  /** Profil incomplet : la rubrique est visible mais pas accessible. */
  locked?: boolean;
  /** Démarche facultative : petite mention « Facultatif » après le libellé. */
  optional?: boolean;
}

/** Mention discrète, sans couleur d'alerte : informer sans décourager. */
export function OptionalTag() {
  return (
    <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium leading-4 text-muted-foreground">
      Facultatif
    </span>
  );
}

/**
 * Un lien de navigation de la sidebar desktop. État actif signalé par une
 * double redondance couleur + forme (fond teinté ET barre verticale), jamais
 * la seule teinte — voir la direction design §B1.
 *
 * Item externe (`external`) : jamais actif (voir `isNavItemActive`), affiche
 * une icône `ExternalLink` en fin de ligne comme affordance visible, en plus
 * de `target="_blank"`. La mention « nouvel onglet » ne passe plus par
 * `aria-label` — cela écraserait le nom accessible calculé à partir du
 * contenu — mais par un `<span className="sr-only">` ajouté après le
 * libellé visible, qui vient s'ajouter à ce nom au lieu de le remplacer.
 *
 * Item verrouillé (`locked`, profil incomplet) : rendu sans lien, atténué, avec un cadenas.
 */
export function MusicianSidebarNavItem({
  href,
  label,
  icon: Icon,
  active,
  external = false,
  locked = false,
  optional = false,
}: MusicianSidebarNavItemProps) {
  if (locked) {
    return (
      <span
        aria-disabled="true"
        title={LOCKED_NAV_HINT}
        className="flex h-11 cursor-not-allowed items-center gap-3 rounded-lg px-4 text-sm font-medium text-muted-foreground/60"
      >
        <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
        <span className="flex-1 truncate">
          {label}
          <span className="sr-only"> (verrouillé : {LOCKED_NAV_HINT.toLowerCase()})</span>
        </span>
        <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      </span>
    );
  }

  return (
    <a
      href={href}
      target={external ? "_blank" : undefined}
      rel={external ? "noopener noreferrer" : undefined}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex h-11 items-center gap-3 rounded-lg px-4 text-sm font-medium transition-colors",
        active
          ? "bg-primary/12 text-primary"
          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
      )}
    >
      {active && (
        <span aria-hidden="true" className="absolute left-0 h-6 w-1 rounded-full bg-primary" />
      )}
      <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
      <span className="flex-1 truncate">
        {label}
        {external && <span className="sr-only"> (s'ouvre dans un nouvel onglet)</span>}
      </span>
      {optional && <OptionalTag />}
      {external && <ExternalLink className="h-3.5 w-3.5 shrink-0 opacity-60" aria-hidden="true" />}
    </a>
  );
}
