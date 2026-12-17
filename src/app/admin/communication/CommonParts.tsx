"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { Badge } from "@/app/components/ui/badge";
import { Button } from "@/app/components/ui/button";
import { Card, CardContent } from "@/app/components/ui/card";
import { Skeleton } from "@/app/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { WaveStatus } from "@/lib/communication/api-types";
import { WAVE_STATUS_LABELS, WAVE_STATUS_TONES, type ApiResult } from "./communication-client";

// --- Chargement d'une ressource ---------------------------------------------------------

export interface Loaded<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
  setData: (value: T | null) => void;
}

/**
 * Charge une ressource au montage et à chaque changement de `key`. `fetcher` est lu à
 * travers une référence : pas besoin de le mémoïser côté appelant.
 */
export function useLoad<T>(fetcher: () => Promise<ApiResult<T>>, key: string): Loaded<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const fetcherRef = useRef(fetcher);
  useEffect(() => {
    fetcherRef.current = fetcher;
  });

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    void fetcherRef.current().then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setData(result.data);
      } else {
        setError(result.error ?? "Une erreur est survenue. Réessayez dans un instant.");
      }
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [key, tick]);

  const reload = useCallback(() => setTick((value) => value + 1), []);
  return { data, error, loading, reload, setData };
}

// --- Éléments d'affichage ------------------------------------------------------------------

export function PageTitle({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-2xl font-bold text-foreground">{title}</h2>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 rounded-md bg-red-50 p-3 text-sm text-red-600 dark:bg-red-900/20 dark:text-red-400"
    >
      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">{message}</span>
      {onRetry && (
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          Réessayer
        </Button>
      )}
    </div>
  );
}

export function SuccessBox({ message }: { message: string }) {
  return (
    <div
      role="status"
      className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-300"
    >
      {message}
    </div>
  );
}

export function LoadingBlock({
  label = "Chargement…",
  rows = 3,
}: {
  label?: string;
  rows?: number;
}) {
  return (
    <div role="status" aria-label={label} className="space-y-3">
      {Array.from({ length: rows }).map((_, index) => (
        <Skeleton key={index} variant="card" className="h-16 w-full" />
      ))}
      <span className="sr-only">{label}</span>
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn("h-4 w-4 animate-spin", className)} aria-hidden="true" />;
}

export function EmptyLine({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-lg border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}

/** Le ton « primary » du système de design est pâle en thème clair : on renforce le texte. */
export const PRIMARY_BADGE_CLASS = "bg-primary/25 text-foreground";

export function WaveStatusBadge({ status }: { status: WaveStatus }) {
  const tone = WAVE_STATUS_TONES[status];
  return (
    <Badge variant={tone} className={tone === "primary" ? PRIMARY_BADGE_CLASS : undefined}>
      {WAVE_STATUS_LABELS[status]}
    </Badge>
  );
}

export function StatCard({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: "warning" | "destructive";
}) {
  return (
    <Card className="min-w-0">
      <CardContent className="p-3 sm:p-4">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p
          className={cn(
            "mt-1 text-xl font-bold tabular-nums text-foreground sm:text-2xl",
            tone === "warning" && "text-warning",
            tone === "destructive" && "text-destructive"
          )}
        >
          {value}
        </p>
        {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      </CardContent>
    </Card>
  );
}

/** Pagination simple : le serveur fixe la taille de page. */
export function Pager({
  page,
  pageSize,
  total,
  onChange,
  disabled,
}: {
  page: number;
  pageSize: number;
  total: number;
  onChange: (page: number) => void;
  disabled?: boolean;
}) {
  const pages = Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
  if (pages <= 1) return null;
  return (
    <nav aria-label="Pagination" className="flex items-center justify-between gap-3 pt-3 text-sm">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled || page <= 1}
        onClick={() => onChange(page - 1)}
      >
        <ChevronLeft className="mr-1 h-4 w-4" aria-hidden="true" />
        Précédent
      </Button>
      <span className="tabular-nums text-muted-foreground">
        Page {page} sur {pages}
      </span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled || page >= pages}
        onClick={() => onChange(page + 1)}
      >
        Suivant
        <ChevronRight className="ml-1 h-4 w-4" aria-hidden="true" />
      </Button>
    </nav>
  );
}

// --- Champs de formulaire (natifs : fiables au clavier et au tactile) ------------------------

const CONTROL_CLASS =
  "flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground transition-colors placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent disabled:cursor-not-allowed disabled:opacity-50";

export function NativeSelect({
  className,
  children,
  ...props
}: React.ComponentPropsWithoutRef<"select">) {
  return (
    <select className={cn(CONTROL_CLASS, className)} {...props}>
      {children}
    </select>
  );
}

export function Field({
  label,
  htmlFor,
  hint,
  children,
  className,
}: {
  label: string;
  htmlFor: string;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <label htmlFor={htmlFor} className="block text-sm font-medium text-foreground">
        {label}
      </label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Onglets secondaires (dans une page) : boutons, pas des liens. */
/** Barre de défilement masquée : les onglets restent glissables au doigt ou à la molette. */
export const HIDDEN_SCROLLBAR = "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden";

/** Fait défiler une barre d'onglets pour que l'onglet actif soit visible (utile sur mobile). */
export function useRevealActive<T extends HTMLElement>(dependency: unknown) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const active = ref.current?.querySelector<HTMLElement>(
      '[aria-selected="true"],[aria-current="page"]'
    );
    // `scrollIntoView` peut manquer dans certains environnements de test.
    active?.scrollIntoView?.({ block: "nearest", inline: "center" });
  }, [dependency]);
  return ref;
}

/** Onglets secondaires (dans une page) : boutons, pas des liens. */
export function SubTabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
}: {
  tabs: { id: T; label: string; badge?: ReactNode }[];
  value: T;
  onChange: (id: T) => void;
  label: string;
}) {
  const ref = useRevealActive<HTMLDivElement>(value);
  return (
    <div
      ref={ref}
      role="tablist"
      aria-label={label}
      className={cn("flex gap-1 overflow-x-auto border-b border-border", HIDDEN_SCROLLBAR)}
    >
      {tabs.map((tab) => {
        const active = tab.id === value;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.id)}
            className={cn(
              "-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium transition-colors",
              active
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            {tab.label}
            {tab.badge}
          </button>
        );
      })}
    </div>
  );
}

/** Bascule 600 px / 375 px. */
export function WidthToggle({
  width,
  onChange,
}: {
  width: 600 | 375;
  onChange: (width: 600 | 375) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Largeur de l'aperçu"
      className="inline-flex max-w-full flex-wrap rounded-md border border-input"
    >
      {([600, 375] as const).map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={width === value}
          onClick={() => onChange(value)}
          className={cn(
            "px-3 py-1 text-xs font-medium first:rounded-l-md last:rounded-r-md",
            width === value
              ? "bg-primary text-primary-foreground"
              : "bg-background text-muted-foreground"
          )}
        >
          <span className="hidden sm:inline">
            {value === 600 ? "Ordinateur · " : "Téléphone · "}
          </span>
          {value} px
        </button>
      ))}
    </div>
  );
}

/** Hauteur de lecture de l'aperçu, avant réduction. */
const PREVIEW_HEIGHT = 640;

/** Réduction proportionnelle pour que l'aperçu tienne dans sa colonne (1 si la place suffit). */
function useFitScale(width: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const measure = () => {
      const available = ref.current?.clientWidth ?? 0;
      setScale(available > 0 ? Math.min(1, available / width) : 1);
    };
    measure();
    // Le volet d'aperçu est masqué (largeur 0) tant qu'on édite sur mobile : on mesure de
    // nouveau dès qu'il apparaît ou que la colonne change de taille.
    const Observer = window.ResizeObserver;
    const observer = Observer ? new Observer(measure) : null;
    if (observer && ref.current) observer.observe(ref.current);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [width]);
  return { ref, scale };
}

/** Aperçu d'un e-mail : iframe sans aucun droit (pas de scripts, pas de formulaires). */
export function PreviewFrame({
  html,
  loading,
  error,
  width,
  title = "Aperçu du message",
}: {
  html: string | null;
  loading?: boolean;
  error?: string | null;
  width: 600 | 375;
  title?: string;
}) {
  const { ref, scale } = useFitScale(width);
  return (
    <div className="min-w-0 max-w-full overflow-hidden rounded-lg border border-border bg-muted/40 p-2">
      <div ref={ref} className="w-full min-w-0">
        {error ? (
          <ErrorBox message={error} />
        ) : html === null && !loading ? (
          <p className="p-8 text-center text-sm text-muted-foreground">
            Aucun aperçu pour le moment.
          </p>
        ) : (
          <div
            className="relative mx-auto overflow-hidden rounded bg-white"
            style={{ width: width * scale, height: PREVIEW_HEIGHT * scale }}
          >
            {loading && (
              <div className="absolute right-2 top-2 z-10 rounded-full bg-card p-1 shadow">
                <Spinner />
              </div>
            )}
            <iframe
              title={title}
              sandbox=""
              srcDoc={html ?? ""}
              className="block border-0 bg-white"
              style={{
                width,
                height: PREVIEW_HEIGHT,
                transform: `scale(${scale})`,
                transformOrigin: "top left",
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}

/** Choix d'étiquettes : pastilles retirables + liste des étiquettes connues (+ saisie libre). */
export function TagPicker({
  label,
  value,
  options,
  onChange,
  allowNew = false,
  disabled,
}: {
  label: string;
  value: string[];
  options: string[];
  onChange: (tags: string[]) => void;
  allowNew?: boolean;
  disabled?: boolean;
}) {
  const [custom, setCustom] = useState("");
  const available = options.filter((tag) => !value.includes(tag));
  const add = (tag: string) => {
    const clean = tag.trim().toLowerCase();
    if (!clean || value.includes(clean)) return;
    onChange([...value, clean]);
  };
  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="text-sm font-medium text-foreground">{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {value.length === 0 && <span className="text-xs text-muted-foreground">Aucune</span>}
        {value.map((tag) => (
          <span
            key={tag}
            className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2.5 py-0.5 text-xs"
          >
            {tag}
            <button
              type="button"
              aria-label={`Retirer l'étiquette ${tag}`}
              className="text-muted-foreground hover:text-foreground"
              onClick={() => onChange(value.filter((item) => item !== tag))}
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        {available.length > 0 && (
          <NativeSelect
            aria-label={`Ajouter une étiquette : ${label}`}
            className="h-9 w-auto min-w-[10rem]"
            value=""
            onChange={(event) => add(event.target.value)}
          >
            <option value="">Ajouter une étiquette…</option>
            {available.map((tag) => (
              <option key={tag} value={tag}>
                {tag}
              </option>
            ))}
          </NativeSelect>
        )}
        {allowNew && (
          <div className="flex gap-2">
            <input
              aria-label={`Nouvelle étiquette : ${label}`}
              value={custom}
              onChange={(event) => setCustom(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  add(custom);
                  setCustom("");
                }
              }}
              placeholder="Nouvelle étiquette"
              className={cn(CONTROL_CLASS, "h-9 w-44")}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!custom.trim()}
              onClick={() => {
                add(custom);
                setCustom("");
              }}
            >
              Ajouter
            </Button>
          </div>
        )}
      </div>
    </fieldset>
  );
}
