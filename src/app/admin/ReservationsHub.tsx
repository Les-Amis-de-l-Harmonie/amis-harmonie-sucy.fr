"use client";

import { useCallback, useEffect, useState } from "react";
import { Landmark, Plus } from "lucide-react";
import { Button, buttonVariants } from "@/app/components/ui/button";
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
import { Skeleton } from "@/app/components/ui/skeleton";
import type { EventView } from "@/lib/reservations/model";
import { EventReservationsClient } from "./EventReservationsAdmin";
import { FIELD_CLASS, apiCall } from "./EventReservationsConfig";
import { ReservationsAdminClient } from "./ReservationsAdmin";

const EVENTS_API = "/api/admin/reservations/events";

interface EventsPayload {
  events: EventView[];
  helloassoForms: Array<{ formType: string; formSlug: string; title: string | null }>;
  helloassoConfigured: boolean;
  canManageHelloAsso: boolean;
}

function eventLabel(event: EventView): string {
  const date = event.startsAt
    ? new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", dateStyle: "medium" }).format(
        new Date(event.startsAt)
      )
    : null;
  return [event.title, date, event.archived ? "archivé" : null].filter(Boolean).join(" · ");
}

/**
 * Réservations de tous les événements : un sélecteur, puis l'écran de l'événement choisi.
 * Un événement gratuit avec formulaire sur le site garde son écran d'origine ; les autres
 * (payants, HelloAsso, saisies manuelles) utilisent l'écran générique.
 */
export function ReservationsHubClient() {
  const [payload, setPayload] = useState<EventsPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [slug, setSlug] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async (select?: string) => {
    const result = await apiCall<EventsPayload>(EVENTS_API);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    setPayload(result.data);
    setSlug((current) => {
      const wanted = select ?? current ?? new URLSearchParams(window.location.search).get("event");
      if (wanted && result.data.events.some((event) => event.slug === wanted)) return wanted;
      // Par défaut : le prochain événement à venir, sinon le plus récent.
      const now = Date.now();
      const upcoming = result.data.events
        .filter((event) => !event.archived && event.startsAt && Date.parse(event.startsAt) > now)
        .sort((a, b) => Date.parse(a.startsAt ?? "") - Date.parse(b.startsAt ?? ""))[0];
      return (upcoming ?? result.data.events[0])?.slug ?? null;
    });
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!slug) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("event") === slug) return;
    url.searchParams.set("event", slug);
    window.history.replaceState(null, "", url);
  }, [slug]);

  if (error && !payload) {
    return (
      <div
        role="alert"
        className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm"
      >
        {error}
        <Button variant="outline" size="sm" className="ml-3" onClick={() => void load()}>
          Réessayer
        </Button>
      </div>
    );
  }
  if (!payload) return <Skeleton className="h-10 w-full max-w-md" />;

  const event = payload.events.find((item) => item.slug === slug);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-2 print:hidden sm:flex-row sm:items-end sm:justify-between">
        <div className="w-full max-w-md">
          <Label htmlFor="reservations-hub-event">Événement</Label>
          <select
            id="reservations-hub-event"
            className={FIELD_CLASS}
            value={slug ?? ""}
            onChange={(e) => setSlug(e.target.value)}
          >
            {payload.events.map((item) => (
              <option key={item.slug} value={item.slug}>
                {eventLabel(item)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap gap-2">
          {payload.canManageHelloAsso ? (
            <a href="/admin/helloasso" className={buttonVariants({ variant: "outline" })}>
              <Landmark className="mr-2 h-4 w-4" aria-hidden="true" />
              HelloAsso et comptabilité
            </a>
          ) : null}
          <Button variant="outline" onClick={() => setCreating(true)}>
            <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
            Nouvel événement
          </Button>
        </div>
      </div>

      {!event ? (
        <p className="text-sm text-muted-foreground">Aucun événement de réservation.</p>
      ) : event.hasSiteForm ? (
        <ReservationsAdminClient />
      ) : (
        <EventReservationsClient
          key={event.slug}
          slug={event.slug}
          helloassoForms={payload.helloassoForms}
          helloassoConfigured={payload.helloassoConfigured}
          onEventChanged={() => void load()}
        />
      )}

      {creating ? (
        <NewEventDialog
          onClose={() => setCreating(false)}
          onCreated={(created) => {
            setCreating(false);
            void load(created);
          }}
        />
      ) : null}
    </div>
  );
}

function NewEventDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (slug: string) => void;
}) {
  const [title, setTitle] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [place, setPlace] = useState("");
  const [capacity, setCapacity] = useState("");
  const [kind, setKind] = useState("paid");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    const result = await apiCall<{ slug: string }>(EVENTS_API, "POST", {
      title,
      startsAt: startsAt ? new Date(startsAt).toISOString() : null,
      place: place.trim() || null,
      capacity: capacity.trim() ? Number(capacity) : null,
      kind,
    });
    setBusy(false);
    if (result.ok) onCreated(result.data.slug);
    else setError(Object.values(result.fields)[0] ?? result.error);
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Nouvel événement</DialogTitle>
          <DialogDescription>
            Tarifs et lien HelloAsso se règlent ensuite dans l'onglet Configuration.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div>
            <Label htmlFor="new-event-title">Nom</Label>
            <Input
              id="new-event-title"
              className="mt-1"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="new-event-date">Date et heure</Label>
              <Input
                id="new-event-date"
                type="datetime-local"
                className="mt-1"
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="new-event-capacity">Capacité (places)</Label>
              <Input
                id="new-event-capacity"
                type="number"
                min={1}
                className="mt-1"
                value={capacity}
                onChange={(e) => setCapacity(e.target.value)}
              />
            </div>
          </div>
          <div>
            <Label htmlFor="new-event-place">Lieu</Label>
            <Input
              id="new-event-place"
              className="mt-1"
              value={place}
              onChange={(e) => setPlace(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="new-event-kind">Type</Label>
            <select
              id="new-event-kind"
              className={FIELD_CLASS}
              value={kind}
              onChange={(e) => setKind(e.target.value)}
            >
              <option value="paid">Payant (tarifs)</option>
              <option value="free">Gratuit sur réservation</option>
            </select>
          </div>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Annuler
            </Button>
            <Button type="submit" disabled={busy}>
              Créer
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
