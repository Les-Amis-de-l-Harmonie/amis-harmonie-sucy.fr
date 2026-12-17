"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Badge } from "@/app/components/ui/badge";
import { Button } from "@/app/components/ui/button";
import { cn } from "@/lib/utils";
import type { CalendarItem } from "@/lib/communication/api-types";
import {
  addDays,
  commApi,
  formatDateTime,
  isoToParisFields,
  PIPELINE_LABELS,
  WAVE_STATUS_LABELS,
  parisDayKey,
  parisToIso,
  todayParis,
} from "./communication-client";
import { EmptyLine, ErrorBox, LoadingBlock, PageTitle, SubTabs, useLoad } from "./CommonParts";

const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
const WEEKDAYS = ["lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."];

/** Jours (AAAA-MM-JJ) affichés pour un mois : de lundi à dimanche, semaines entières. */
export function monthGrid(year: number, month: number): string[] {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const lead = (first.getUTCDay() + 6) % 7; // lundi = 0
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const total = Math.ceil((lead + daysInMonth) / 7) * 7;
  const start = `${year}-${String(month).padStart(2, "0")}-01`;
  return Array.from({ length: total }, (_, index) => addDays(start, index - lead));
}

/** Le serveur renvoie le statut brut (`a_contacter`, `approved`) : on le traduit. */
function statusLabel(item: CalendarItem): string {
  const labels: Record<string, string> =
    item.kind === "vague" ? WAVE_STATUS_LABELS : PIPELINE_LABELS;
  return labels[item.status] ?? item.status;
}

function itemTone(item: CalendarItem): "primary" | "muted" {
  return item.kind === "vague" ? "primary" : "muted";
}

function CalendarEntry({ item }: { item: CalendarItem }) {
  return (
    <a
      href={item.href}
      className={cn(
        "block truncate rounded px-1.5 py-0.5 text-xs font-medium transition-colors",
        item.kind === "vague"
          ? "bg-primary/15 text-foreground hover:bg-primary/25"
          : "bg-muted text-foreground hover:bg-muted/70"
      )}
      title={`${item.title} — ${statusLabel(item)}`}
    >
      {item.title}
    </a>
  );
}

export function CalendarPage() {
  const today = todayParis();
  const [year, setYear] = useState(() => Number(today.slice(0, 4)));
  const [month, setMonth] = useState(() => Number(today.slice(5, 7)));
  const [view, setView] = useState<"mois" | "liste">(() =>
    typeof window !== "undefined" && window.innerWidth < 768 ? "liste" : "mois"
  );

  const days = useMemo(() => monthGrid(year, month), [year, month]);
  const from = parisToIso(days[0], "00:00") ?? "";
  const to = parisToIso(addDays(days[days.length - 1], 1), "00:00") ?? "";
  const { data, error, loading, reload } = useLoad(
    () => commApi.calendar(from, to),
    `calendar-${from}-${to}`
  );

  const byDay = useMemo(() => {
    const map = new Map<string, CalendarItem[]>();
    for (const item of data ?? []) {
      const key = parisDayKey(item.date);
      map.set(key, [...(map.get(key) ?? []), item]);
    }
    return map;
  }, [data]);

  const monthPrefix = `${year}-${String(month).padStart(2, "0")}`;
  const monthItems = (data ?? [])
    .filter((item) => parisDayKey(item.date).startsWith(monthPrefix))
    .sort((a, b) => a.date.localeCompare(b.date));

  const move = (delta: number) => {
    const index = year * 12 + (month - 1) + delta;
    setYear(Math.floor(index / 12));
    setMonth((index % 12) + 1);
  };

  return (
    <div className="space-y-5">
      <PageTitle
        title="Calendrier"
        description="Vagues d'envoi et actions prévues avec les structures."
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Mois précédent"
            onClick={() => move(-1)}
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </Button>
          <h3
            className="min-w-[10rem] text-center text-lg font-semibold capitalize text-foreground"
            aria-live="polite"
          >
            {MONTHS[month - 1]} {year}
          </h3>
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Mois suivant"
            onClick={() => move(1)}
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setYear(Number(today.slice(0, 4)));
              setMonth(Number(today.slice(5, 7)));
            }}
          >
            Aujourd&apos;hui
          </Button>
        </div>
        <SubTabs
          label="Affichage du calendrier"
          value={view}
          onChange={setView}
          tabs={[
            { id: "mois", label: "Mois" },
            { id: "liste", label: "Liste" },
          ]}
        />
      </div>

      {error ? (
        <ErrorBox message={error} onRetry={reload} />
      ) : loading && !data ? (
        <LoadingBlock label="Chargement du calendrier…" />
      ) : view === "mois" ? (
        <div className="overflow-x-auto" aria-busy={loading}>
          <div role="grid" aria-label={`${MONTHS[month - 1]} ${year}`} className="min-w-[640px]">
            <div
              role="row"
              className="grid grid-cols-7 border-b border-border text-xs font-medium text-muted-foreground"
            >
              {WEEKDAYS.map((weekday) => (
                <div key={weekday} role="columnheader" className="px-2 py-1.5">
                  {weekday}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 border-l border-border">
              {days.map((day) => {
                const items = byDay.get(day) ?? [];
                const inMonth = day.startsWith(monthPrefix);
                return (
                  <div
                    key={day}
                    role="gridcell"
                    aria-label={day}
                    className={cn(
                      "min-h-[84px] space-y-1 border-b border-r border-border p-1",
                      !inMonth && "bg-muted/40 text-muted-foreground",
                      day === today && "ring-2 ring-inset ring-primary"
                    )}
                  >
                    <p className="px-1 text-xs tabular-nums">{Number(day.slice(8, 10))}</p>
                    {items.map((item, index) => (
                      <CalendarEntry key={`${item.href}-${index}`} item={item} />
                    ))}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : monthItems.length === 0 ? (
        <EmptyLine>Rien de prévu ce mois-ci.</EmptyLine>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
          {monthItems.map((item, index) => (
            <li key={`${item.href}-${index}`}>
              <a
                href={item.href}
                className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm hover:bg-muted/50"
              >
                <span className="min-w-0">
                  <span className="block font-medium text-foreground">{item.title}</span>
                  <span className="block text-xs text-muted-foreground">
                    {isoToParisFields(item.date).time === "00:00"
                      ? formatDateTime(item.date).split(" à ")[0]
                      : formatDateTime(item.date)}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  <Badge variant={itemTone(item)}>
                    {item.kind === "vague" ? "Vague" : "Action CRM"}
                  </Badge>
                  <span className="text-xs text-muted-foreground">{statusLabel(item)}</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
