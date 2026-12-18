"use client";

import { useState } from "react";
import { Download, Loader2, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/app/components/ui/badge";
import { Button } from "@/app/components/ui/button";
import { Card, CardContent } from "@/app/components/ui/card";
import { Input } from "@/app/components/ui/input";
import { Label } from "@/app/components/ui/label";
import type { EventView, RateView } from "@/lib/reservations/model";

const EVENTS_API = "/api/admin/reservations/events";

export const FIELD_CLASS =
  "mt-1 h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; fields: Record<string, string> };

/** Appel d'une API admin : renvoie toujours un message d'erreur lisible. */
export async function apiCall<T = { success: true }>(
  url: string,
  method: "GET" | "POST" | "PATCH" | "DELETE" = "GET",
  body?: unknown
): Promise<ApiResult<T>> {
  try {
    const response = await fetch(url, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json: unknown = await response.json().catch(() => null);
    if (response.ok && json !== null) return { ok: true, data: json as T };
    const payload = (json ?? {}) as { error?: unknown; fields?: unknown };
    return {
      ok: false,
      error:
        typeof payload.error === "string"
          ? payload.error
          : "Une erreur est survenue. Réessayez dans un instant.",
      fields:
        typeof payload.fields === "object" && payload.fields !== null
          ? (payload.fields as Record<string, string>)
          : {},
    };
  } catch {
    return { ok: false, error: "Connexion impossible. Vérifiez votre réseau.", fields: {} };
  }
}

/** « 12,50 » ou « 12.5 » → 1250 ; null si la saisie n'est pas un montant. */
export function eurosToCents(value: string): number | null {
  const clean = value.trim().replace(/\s|€/g, "").replace(",", ".");
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}

export function centsToInput(cents: number): string {
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2).replace(".", ",");
}

/** Date ISO → valeur d'un champ `datetime-local`, à l'heure de Paris. */
function toLocalInput(value: string | null): string {
  if (!value) return "";
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Paris",
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(value));
  return parts.replace(" ", "T");
}

export function EventConfigPanel({
  event,
  rates,
  helloassoForms,
  helloassoConfigured,
  onChanged,
}: {
  event: EventView;
  rates: RateView[];
  helloassoForms: Array<{ formType: string; formSlug: string; title: string | null }>;
  helloassoConfigured: boolean;
  onChanged: (message: string) => void;
}) {
  const [title, setTitle] = useState(event.title);
  const [startsAt, setStartsAt] = useState(toLocalInput(event.startsAt));
  const [place, setPlace] = useState(event.place ?? "");
  const [capacity, setCapacity] = useState(event.capacity === null ? "" : String(event.capacity));
  const [form, setForm] = useState(
    event.helloassoFormSlug ? `${event.helloassoFormType}/${event.helloassoFormSlug}` : ""
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newLabel, setNewLabel] = useState("");
  const [newPrice, setNewPrice] = useState("");
  const paid = event.kind === "paid";
  const slugQuery = `slug=${encodeURIComponent(event.slug)}`;
  const knownForm = helloassoForms.some((item) => `${item.formType}/${item.formSlug}` === form);

  async function run(call: Promise<ApiResult<unknown>>, message: string) {
    setBusy(true);
    setError(null);
    const result = await call;
    setBusy(false);
    if (result.ok) onChanged(message);
    else setError(result.error);
  }

  function saveEvent() {
    const [formType, ...rest] = form.split("/");
    const capacityNumber = capacity.trim() === "" ? null : Number(capacity);
    if (capacityNumber !== null && (!Number.isInteger(capacityNumber) || capacityNumber < 1)) {
      setError("La capacité doit être un nombre entier de places.");
      return;
    }
    void run(
      apiCall(`${EVENTS_API}?${slugQuery}`, "PATCH", {
        title,
        // Le champ est saisi à l'heure du navigateur, supposé en France.
        startsAt: startsAt ? new Date(startsAt).toISOString() : null,
        place: place.trim() || null,
        capacity: capacityNumber,
        helloassoFormType: form ? formType : null,
        helloassoFormSlug: form ? rest.join("/") : null,
      }),
      "Événement mis à jour."
    );
  }

  function saveRate(rate: RateView, patch: Record<string, unknown>) {
    void run(
      apiCall(`${EVENTS_API}?action=rate&id=${rate.id}`, "PATCH", patch),
      "Tarif mis à jour."
    );
  }

  function addRate() {
    const priceCents = paid ? eurosToCents(newPrice || "0") : 0;
    if (!newLabel.trim() || priceCents === null) {
      setError("Indiquez le nom du tarif et un prix valide.");
      return;
    }
    setNewLabel("");
    setNewPrice("");
    void run(
      apiCall(`${EVENTS_API}?action=rate&${slugQuery}`, "POST", { label: newLabel, priceCents }),
      "Tarif ajouté."
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-3 p-4">
          <h3 className="text-sm font-semibold text-foreground">Événement</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="event-title">Nom</Label>
              <Input
                id="event-title"
                className="mt-1"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="event-date">Date et heure</Label>
              <Input
                id="event-date"
                type="datetime-local"
                className="mt-1"
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="event-place">Lieu</Label>
              <Input
                id="event-place"
                className="mt-1"
                value={place}
                onChange={(e) => setPlace(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="event-capacity">Capacité (places)</Label>
              <Input
                id="event-capacity"
                type="number"
                min={1}
                className="mt-1"
                value={capacity}
                onChange={(e) => setCapacity(e.target.value)}
              />
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="event-form">Formulaire HelloAsso lié</Label>
              <select
                id="event-form"
                className={FIELD_CLASS}
                value={form}
                onChange={(e) => setForm(e.target.value)}
              >
                <option value="">Aucun (réservations manuelles seulement)</option>
                {form && !knownForm ? <option value={form}>{form}</option> : null}
                {helloassoForms.map((item) => (
                  <option
                    key={`${item.formType}/${item.formSlug}`}
                    value={`${item.formType}/${item.formSlug}`}
                  >
                    {item.title ?? item.formSlug} ({item.formType} · {item.formSlug})
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-muted-foreground">
                Chaque billet vendu sur ce formulaire devient une réservation. La liste des
                formulaires se remplit à la première synchronisation HelloAsso.
              </p>
            </div>
          </div>
          <Button onClick={saveEvent} disabled={busy}>
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            Enregistrer
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-foreground">Tarifs</h3>
            {event.helloassoFormSlug ? (
              <Button
                variant="outline"
                size="sm"
                disabled={busy || !helloassoConfigured}
                title={
                  helloassoConfigured ? undefined : "La clé API HelloAsso n'est pas configurée."
                }
                onClick={() => {
                  if (
                    !window.confirm(
                      "Importer les tarifs HelloAsso ? Le nom et le prix des tarifs déjà liés à HelloAsso seront remplacés par ceux du formulaire."
                    )
                  ) {
                    return;
                  }
                  void run(
                    apiCall(`${EVENTS_API}?action=import-rates&${slugQuery}`, "POST"),
                    "Tarifs importés depuis HelloAsso."
                  );
                }}
              >
                <Download className="mr-2 h-4 w-4" aria-hidden="true" />
                Importer les tarifs HelloAsso
              </Button>
            ) : null}
          </div>
          <ul className="divide-y divide-border">
            {rates.map((rate) => (
              <RateRow
                key={`${rate.id}-${rate.label}-${rate.priceCents}`}
                rate={rate}
                paid={paid}
                busy={busy}
                onSave={saveRate}
                onDelete={() =>
                  void run(
                    apiCall(`${EVENTS_API}?action=rate&id=${rate.id}`, "DELETE"),
                    "Tarif supprimé."
                  )
                }
              />
            ))}
          </ul>
          <div className="flex flex-wrap items-end gap-2 border-t border-border pt-3">
            <div className="min-w-40 flex-1">
              <Label htmlFor="rate-new-label">Nouveau tarif</Label>
              <Input
                id="rate-new-label"
                className="mt-1"
                placeholder="Adhérent de l'association"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
              />
            </div>
            {paid ? (
              <div className="w-28">
                <Label htmlFor="rate-new-price">Prix (€)</Label>
                <Input
                  id="rate-new-price"
                  className="mt-1"
                  inputMode="decimal"
                  value={newPrice}
                  onChange={(e) => setNewPrice(e.target.value)}
                />
              </div>
            ) : null}
            <Button variant="outline" onClick={addRate} disabled={busy}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
              Ajouter
            </Button>
          </div>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}

function RateRow({
  rate,
  paid,
  busy,
  onSave,
  onDelete,
}: {
  rate: RateView;
  paid: boolean;
  busy: boolean;
  onSave: (rate: RateView, patch: Record<string, unknown>) => void;
  onDelete: () => void;
}) {
  const [label, setLabel] = useState(rate.label);
  const [price, setPrice] = useState(centsToInput(rate.priceCents));
  const priceCents = eurosToCents(price);
  const dirty = label.trim() !== rate.label || (paid && priceCents !== rate.priceCents);
  return (
    <li className="flex flex-wrap items-center gap-2 py-2">
      <Input
        aria-label="Nom du tarif"
        className="min-w-40 flex-1"
        value={label}
        onChange={(e) => setLabel(e.target.value)}
      />
      {paid ? (
        <Input
          aria-label={`Prix du tarif ${rate.label} en euros`}
          className="w-24"
          inputMode="decimal"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
        />
      ) : null}
      {rate.helloassoTierId !== null ? <Badge variant="primary">HelloAsso</Badge> : null}
      {rate.needsReview ? <Badge variant="warning">À vérifier</Badge> : null}
      {!rate.active ? <Badge>Désactivé</Badge> : null}
      <label className="flex items-center gap-1 text-xs text-muted-foreground">
        <input
          type="checkbox"
          checked={rate.seats === 1}
          disabled={busy}
          onChange={(e) => onSave(rate, { seats: e.target.checked ? 1 : 0 })}
        />
        Compte une place
      </label>
      <Button
        size="sm"
        variant={dirty || rate.needsReview ? "default" : "outline"}
        disabled={busy || (!dirty && !rate.needsReview) || !label.trim() || priceCents === null}
        onClick={() => onSave(rate, { label, ...(paid ? { priceCents } : {}) })}
      >
        {rate.needsReview && !dirty ? "Valider" : "Enregistrer"}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={busy}
        onClick={() => onSave(rate, { active: !rate.active })}
      >
        {rate.active ? "Désactiver" : "Réactiver"}
      </Button>
      {rate.helloassoTierId === null ? (
        <Button
          size="icon"
          variant="ghost"
          aria-label={`Supprimer le tarif ${rate.label}`}
          disabled={busy}
          onClick={onDelete}
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </Button>
      ) : null}
    </li>
  );
}
