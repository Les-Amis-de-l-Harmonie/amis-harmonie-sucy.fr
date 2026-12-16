"use client";

import { useId, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronRight, Circle, CircleDashed } from "lucide-react";
import { Progress } from "@/app/components/ui/progress";
import { Skeleton } from "@/app/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useActingLabels } from "./acting-labels";
import { useMusicianSession } from "./MusicianSession";
import { buildProfileJourney, type JourneyStep } from "./profile-journey";
import type { ProfileWithExtras, UpcomingEvent } from "./musician-types";

interface JourneyModuleProps {
  loading: boolean;
  profile: ProfileWithExtras | null;
  planningUrgent: boolean;
  urgentEvent: UpcomingEvent | null;
  pendingCount: number;
}

function StepCard({ step, index }: { step: JourneyStep; index: number }) {
  const done = step.status === "done";
  // Démarche facultative pas encore faite : ton neutre et accueillant, jamais l'orange
  // « à faire » de l'essentiel, pour ne pas la faire passer pour une obligation.
  const invitation = step.optional && !done;
  return (
    <a
      href={step.href}
      className={cn(
        "group flex h-full min-h-[8rem] flex-col gap-2 rounded-lg border p-4 transition-colors",
        done
          ? "border-success/30 bg-success/5 hover:bg-success/10"
          : invitation
            ? "border-border bg-card hover:bg-muted/50"
            : "border-warning/30 bg-warning/5 hover:bg-warning/10"
      )}
    >
      <div className="flex items-center gap-2">
        {done ? (
          <CheckCircle2 className="h-5 w-5 shrink-0 text-success" aria-hidden="true" />
        ) : invitation ? (
          <CircleDashed className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        ) : (
          <Circle className="h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
        )}
        <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {step.optional ? "Facultatif" : `Étape ${index + 1}`}
        </span>
      </div>
      <p className="font-semibold text-foreground">{step.title}</p>
      <p className="flex-1 text-sm text-muted-foreground">{step.detail}</p>
      <span
        className={cn(
          "inline-flex items-center gap-1 text-sm font-medium",
          done
            ? "text-success"
            : invitation
              ? "text-foreground underline-offset-4 group-hover:underline"
              : "text-warning"
        )}
      >
        {step.cta}
        <ChevronRight
          className="h-4 w-4 transition-transform group-hover:translate-x-0.5 motion-reduce:group-hover:translate-x-0"
          aria-hidden="true"
        />
      </span>
    </a>
  );
}

function StepsGrid({ steps }: { steps: JourneyStep[] }) {
  return (
    <ol className="grid grid-cols-2 gap-3">
      {steps.map((step, index) => (
        <li key={step.key}>
          <StepCard step={step} index={index} />
        </li>
      ))}
    </ol>
  );
}

/**
 * Parcours de l'accueil en deux groupes : « L'essentiel » (profil, prestations), seul compté
 * dans la progression, puis « Facultatif » (adhésion, assurance des instruments), présenté
 * à part avec ce qu'il apporte, sans couleur d'alerte. Chaque étape reste cliquable.
 */
export function JourneyModule({
  loading,
  profile,
  planningUrgent,
  urgentEvent,
  pendingCount,
}: JourneyModuleProps) {
  const labels = useActingLabels();
  const { presenceLocked } = useMusicianSession();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsId = useId();

  if (loading) {
    return (
      <div className="rounded-xl border border-border bg-card p-5 sm:p-6" aria-hidden="true">
        <Skeleton className="mb-1 h-5 w-48" />
        <Skeleton className="mb-4 h-4 w-64" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-32 rounded-lg" />
          ))}
        </div>
      </div>
    );
  }

  // Réponses en ligne fermées (bêta) : l'étape « Prestations » n'a rien à faire faire sur
  // le site, elle ne doit ni compter « à faire » ni renvoyer vers une page où l'on ne
  // peut pas répondre. Le module des prestations, dessous, porte le renvoi vers le fichier.
  const steps = buildProfileJourney(
    profile,
    planningUrgent,
    urgentEvent,
    pendingCount,
    labels.journey
  ).filter((step) => !(presenceLocked && step.key === "presence"));
  const essentials = steps.filter((step) => !step.optional);
  const optionals = steps.filter((step) => step.optional);
  const doneCount = essentials.filter((step) => step.status === "done").length;
  const essentialsDone = doneCount === essentials.length;
  const optionalPending = optionals.some((step) => step.status !== "done");

  const optionalGroup = optionals.length > 0 && (
    <div aria-labelledby="journey-optional-heading" role="group" className="space-y-3">
      <div>
        <h3
          id="journey-optional-heading"
          className="text-sm font-semibold uppercase tracking-wide text-muted-foreground"
        >
          Facultatif
        </h3>
        <p className="text-sm text-muted-foreground">{labels.journey.optionalIntro}</p>
      </div>
      <StepsGrid steps={optionals} />
    </div>
  );

  // L'essentiel est en ordre : une bande de confirmation très fine (détail repliable). Les
  // démarches facultatives restent visibles tant qu'il en reste une, sans insistance.
  if (essentialsDone) {
    return (
      <section aria-labelledby="journey-heading" className="space-y-4">
        <div className="rounded-lg border border-success/20 bg-success/5">
          <h2 id="journey-heading" className="sr-only">
            {labels.journeyTitle}
          </h2>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2.5">
            <p className="flex items-center gap-2 text-sm font-medium text-success">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              {optionalPending ? "L'essentiel est en ordre" : "Tout est en ordre"}
            </p>
            <button
              type="button"
              onClick={() => setDetailsOpen((open) => !open)}
              aria-expanded={detailsOpen}
              aria-controls={detailsId}
              className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-success/80 transition-colors hover:text-success"
            >
              {detailsOpen ? "Masquer le détail" : "Voir le détail"}
              <ChevronDown
                className={cn("h-3.5 w-3.5 transition-transform", detailsOpen && "rotate-180")}
                aria-hidden="true"
              />
            </button>
          </div>
          {detailsOpen && (
            <div id={detailsId} className="border-t border-success/20 px-4 pb-4 pt-3">
              <StepsGrid steps={optionalPending ? essentials : steps} />
            </div>
          )}
        </div>
        {optionalPending && (
          <div className="rounded-xl border border-border bg-card p-5 sm:p-6">{optionalGroup}</div>
        )}
      </section>
    );
  }

  return (
    <section
      aria-labelledby="journey-heading"
      className="rounded-xl border border-border bg-card p-5 sm:p-6"
    >
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="journey-heading" className="font-heading text-lg font-bold text-foreground">
            {labels.journeyTitle}
          </h2>
          <p className="text-sm text-muted-foreground">
            {`${doneCount} étape${doneCount > 1 ? "s" : ""} sur ${essentials.length} en ordre.`}
          </p>
        </div>
        <Progress
          value={doneCount}
          max={essentials.length}
          aria-label={`Progression du parcours, ${doneCount} étape${
            doneCount > 1 ? "s" : ""
          } sur ${essentials.length}`}
          className="w-full max-w-[12rem] sm:w-40"
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-3">
          <div>
            <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              L&apos;essentiel
            </h3>
            <p className="text-sm text-muted-foreground">Ce qui est attendu de chaque musicien.</p>
          </div>
          <StepsGrid steps={essentials} />
        </div>
        {optionalGroup}
      </div>
    </section>
  );
}
