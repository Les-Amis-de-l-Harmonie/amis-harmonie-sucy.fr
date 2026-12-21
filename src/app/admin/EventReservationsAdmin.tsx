"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  DoorOpen,
  Download,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { Badge } from "@/app/components/ui/badge";
import { Button, buttonVariants } from "@/app/components/ui/button";
import { Card, CardContent } from "@/app/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/app/components/ui/dialog";
import { EmptyState } from "@/app/components/ui/empty-state";
import { Input } from "@/app/components/ui/input";
import { Label } from "@/app/components/ui/label";
import { Skeleton } from "@/app/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/app/components/ui/table";
import { Textarea } from "@/app/components/ui/textarea";
import { CHECKIN_PAGE } from "@/lib/free-events/checkins";
import {
  LEDGER_CATEGORIES,
  ORIGIN_LABELS,
  PAYMENT_MEANS_LABELS,
  STATUS_LABELS,
  formatEuros,
  personName,
  statusLabel,
  unitDiscountCents,
} from "@/lib/reservations/model";
import type {
  Dashboard,
  EventView,
  LedgerEntryView,
  LedgerKind,
  RateView,
  ReservationView,
  StatusLabel,
} from "@/lib/reservations/model";
import { cn } from "@/lib/utils";
import {
  EventConfigPanel,
  FIELD_CLASS,
  apiCall,
  eurosToCents,
  centsToInput,
} from "./EventReservationsConfig";

const API = "/api/admin/reservations";
const EVENTS_API = "/api/admin/reservations/events";

interface Overview {
  event: EventView;
  eventOver: boolean;
  rates: RateView[];
  reservations: ReservationView[];
  ledger: LedgerEntryView[];
  walkIns: number;
  dashboard: Dashboard;
  helloasso: { linked: boolean; syncOn: boolean; lastSuccessAt: string | null };
}

type Tab = "dashboard" | "list" | "requesters" | "groups" | "ledger" | "config";

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "dashboard", label: "Tableau de bord" },
  { id: "list", label: "Réservations" },
  { id: "requesters", label: "Par demandeur" },
  { id: "groups", label: "Par table" },
  { id: "ledger", label: "Bilan" },
  { id: "config", label: "Configuration" },
];

const STATUS_BADGE: Record<
  StatusLabel,
  "success" | "warning" | "destructive" | "muted" | "primary"
> = {
  Payé: "success",
  "Non payé": "warning",
  "À confirmer": "warning",
  Offert: "primary",
  Réservé: "success",
  Absent: "muted",
  Annulé: "destructive",
  "Annulé (payé)": "destructive",
};

function formatDate(value: string | null): string {
  if (!value) return "";
  const time = Date.parse(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
  if (Number.isNaN(time)) return "";
  return new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(time);
}

function minutesAgo(value: string | null): number | null {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : Math.max(0, Math.round((Date.now() - time) / 60_000));
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
        <p className="mt-1 text-2xl font-bold tabular-nums text-foreground">{value}</p>
        {hint ? <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p> : null}
      </CardContent>
    </Card>
  );
}

function Lines({
  title,
  rows,
}: {
  title: string;
  rows: Array<{ label: string; left: string; right?: string }>;
}) {
  return (
    <Card>
      <CardContent className="p-4">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        {rows.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">Aucune donnée pour l'instant.</p>
        ) : (
          <dl className="mt-2 divide-y divide-border text-sm">
            {rows.map((row) => (
              <div key={row.label} className="flex items-baseline justify-between gap-3 py-1.5">
                <dt className="min-w-0 truncate text-foreground">{row.label}</dt>
                <dd className="shrink-0 tabular-nums text-muted-foreground">
                  {row.left}
                  {row.right ? (
                    <span className="ml-3 font-medium text-foreground">{row.right}</span>
                  ) : null}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </CardContent>
    </Card>
  );
}

function places(count: number): string {
  return `${count} place${count > 1 ? "s" : ""}`;
}

function DashboardTab({ data }: { data: Overview }) {
  const d = data.dashboard;
  const sync = minutesAgo(data.helloasso.lastSuccessAt);
  return (
    <div className="space-y-4">
      {data.helloasso.linked ? (
        <p
          className={cn(
            "rounded-lg border px-4 py-2 text-sm",
            !data.helloasso.syncOn || sync === null || sync > 60
              ? "border-warning/40 bg-warning/10"
              : "border-border bg-muted/40 text-muted-foreground"
          )}
        >
          {!data.helloasso.syncOn
            ? "La synchronisation HelloAsso est désactivée : les réservations en ligne ne sont pas à jour."
            : sync === null
              ? "Les réservations en ligne n'ont pas encore été lues depuis HelloAsso."
              : `Réservations en ligne lues depuis HelloAsso il y a ${sync} min.${sync > 60 ? " La synchronisation semble en retard." : ""}`}
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Places réservées"
          value={
            d.capacity === null ? String(d.reservedPlaces) : `${d.reservedPlaces} / ${d.capacity}`
          }
          hint={d.pendingPlaces > 0 ? `dont ${d.pendingPlaces} à confirmer` : undefined}
        />
        <Stat
          label="Places restantes"
          value={d.remainingPlaces === null ? "-" : String(d.remainingPlaces)}
          hint={d.fillRate === null ? undefined : `Remplissage ${d.fillRate} %`}
        />
        <Stat
          label="Encaissé"
          value={formatEuros(d.paidCents)}
          hint={
            d.dueCents > 0 ? `Reste à encaisser ${formatEuros(d.dueCents)}` : "Rien à encaisser"
          }
        />
        <Stat label="Prix moyen" value={formatEuros(d.averagePriceCents)} hint="par personne" />
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <Lines
          title="Par tarif"
          rows={d.byRate.map((line) => ({
            label: line.label,
            left:
              line.discountedPlaces > 0
                ? `${places(line.places)}, dont ${line.discountedPlaces} à prix réduit (-${formatEuros(line.discountCents)})`
                : places(line.places),
            right: formatEuros(line.amountCents),
          }))}
        />
        <Lines
          title="Par statut"
          rows={d.byStatus.map((line) => ({
            label: line.label,
            left: `${line.reservations} réservation${line.reservations > 1 ? "s" : ""}`,
            right: places(line.places),
          }))}
        />
        {d.discountedPlaces > 0 ? (
          <Lines
            title="Réductions et codes promo"
            rows={[
              ...d.byDiscountCode.map((line) => ({
                label: line.code ? `Code ${line.code}` : "Réduction sans code",
                left: `${line.places} billet${line.places > 1 ? "s" : ""}`,
                right: `-${formatEuros(line.discountCents)}`,
              })),
              {
                label: "Total des réductions",
                left: `${d.discountedPlaces} billet${d.discountedPlaces > 1 ? "s" : ""}`,
                right: `-${formatEuros(d.discountCents)}`,
              },
            ]}
          />
        ) : null}
        <Lines
          title="Entrées encaissées"
          rows={[
            {
              label: PAYMENT_MEANS_LABELS.helloasso,
              left: "",
              right: formatEuros(d.paidByMeans.helloasso),
            },
            { label: PAYMENT_MEANS_LABELS.card, left: "", right: formatEuros(d.paidByMeans.card) },
            { label: PAYMENT_MEANS_LABELS.cash, left: "", right: formatEuros(d.paidByMeans.cash) },
            {
              label: PAYMENT_MEANS_LABELS.check,
              left: "",
              right: formatEuros(d.paidByMeans.check),
            },
          ]}
        />
        <Lines
          title="Résultat"
          rows={[
            { label: "Entrées encaissées", left: "", right: formatEuros(d.paidCents) },
            { label: "Autres recettes", left: "", right: formatEuros(d.otherIncomeCents) },
            { label: "Dépenses", left: "", right: formatEuros(d.expenseCents) },
            { label: "Résultat", left: "", right: formatEuros(d.resultCents) },
            {
              label: "Seuil de rentabilité",
              left: "",
              right:
                d.breakEvenPlaces === null
                  ? "-"
                  : `${d.breakEvenPlaces} entrée${d.breakEvenPlaces > 1 ? "s" : ""} au prix moyen`,
            },
            {
              label: "Pointés à l'entrée",
              left: "",
              right: `${d.checkedIn}${data.walkIns > 0 ? ` + ${data.walkIns} sans réservation` : ""}`,
            },
          ]}
        />
      </div>
    </div>
  );
}

interface PersonRow {
  key: number;
  lastName: string;
  firstName: string;
  rateId: string;
  price: string;
}

interface Companion {
  id: number;
  lastName: string | null;
  firstName: string | null;
  rateLabel: string | null;
  unitPriceCents: number;
  partySize: number;
  status: string;
  paymentStatus: string;
}

interface FormState {
  id: number | null;
  /** Ajout d'une personne au groupe de cette réservation, et nom du demandeur du groupe. */
  joinReservationId: number | null;
  joinName: string | null;
  bookingId: string | null;
  /** Autres personnes de la réservation (ajout seulement). */
  people: PersonRow[];
  initialPriceCents: number | null;
  discountCode: string | null;
  origin: ReservationView["origin"];
  statusLocked: boolean;
  lastName: string;
  firstName: string;
  requesterName: string;
  email: string;
  phone: string;
  partnerAssociation: string;
  danceClub: string;
  groupLabel: string;
  comment: string;
  rateId: string;
  price: string;
  partySize: string;
  status: string;
  paymentStatus: string;
  paymentMeans: string;
}

function emptyForm(rates: RateView[], paid: boolean): FormState {
  const rate = rates.find((item) => item.active && item.seats === 1) ?? rates[0];
  return {
    id: null,
    joinReservationId: null,
    joinName: null,
    bookingId: null,
    people: [],
    initialPriceCents: null,
    discountCode: null,
    origin: "admin",
    statusLocked: false,
    lastName: "",
    firstName: "",
    requesterName: "",
    email: "",
    phone: "",
    partnerAssociation: "",
    danceClub: "",
    groupLabel: "",
    comment: "",
    rateId: rate ? String(rate.id) : "",
    price: rate ? centsToInput(rate.priceCents) : "0",
    partySize: "1",
    status: "active",
    paymentStatus: paid ? (rate && rate.priceCents === 0 ? "offered" : "unpaid") : "none",
    paymentMeans: "",
  };
}

function formFrom(reservation: ReservationView): FormState {
  return {
    id: reservation.id,
    joinReservationId: null,
    joinName: null,
    bookingId: reservation.bookingId,
    people: [],
    initialPriceCents: reservation.initialPriceCents,
    discountCode: reservation.discountCode,
    origin: reservation.origin,
    statusLocked: reservation.statusLocked,
    lastName: reservation.lastName ?? "",
    firstName: reservation.firstName ?? "",
    requesterName: reservation.requesterName ?? "",
    email: reservation.email ?? "",
    phone: reservation.phone ?? "",
    partnerAssociation: reservation.partnerAssociation ?? "",
    danceClub: reservation.danceClub ?? "",
    groupLabel: reservation.groupLabel ?? "",
    comment: reservation.comment ?? "",
    rateId: reservation.rateId === null ? "" : String(reservation.rateId),
    price: centsToInput(reservation.unitPriceCents),
    partySize: String(reservation.partySize),
    status: reservation.status,
    paymentStatus: reservation.paymentStatus,
    paymentMeans:
      reservation.paymentMeans && reservation.paymentMeans !== "helloasso"
        ? reservation.paymentMeans
        : "",
  };
}

function personLabel(form: Pick<FormState, "firstName" | "lastName">): string {
  return [form.firstName.trim(), form.lastName.trim()].filter(Boolean).join(" ");
}

interface OrderDetail {
  id: number;
  order_date: string | null;
  total_cents: number;
  items: number;
  payments: Array<{
    id: number;
    amount_cents: number;
    payment_date: string | null;
    state: string | null;
    payment_means: string | null;
    cash_out_state: string | null;
    receipt_url: string | null;
  }>;
  refunds: Array<{ id: number; amount_cents: number; status: string | null }>;
}

function ReservationDialog({
  data,
  form,
  onClose,
  onSaved,
  onJoin,
}: {
  data: Overview;
  form: FormState;
  onClose: () => void;
  onSaved: (message: string) => void;
  /** Ouvre l'ajout d'une personne au groupe de la réservation affichée. */
  onJoin: (form: FormState) => void;
}) {
  const [state, setState] = useState(form);
  const [companions, setCompanions] = useState<Companion[]>([]);
  const nextKey = useRef(1);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const paid = data.event.kind === "paid";
  const fromHelloAsso = state.origin === "helloasso";
  const creating = state.id === null;
  const joining = state.joinReservationId !== null;
  const formPrice = eurosToCents(state.price) ?? 0;
  const formDiscount =
    state.initialPriceCents === null ? 0 : Math.max(0, state.initialPriceCents - formPrice);
  const set = (key: keyof FormState, value: string) =>
    setState((current) => ({ ...current, [key]: value }));
  const setPerson = (key: number, patch: Partial<PersonRow>) =>
    setState((current) => ({
      ...current,
      people: current.people.map((person) =>
        person.key === key ? { ...person, ...patch } : person
      ),
    }));

  useEffect(() => {
    if (state.id === null) return;
    let cancelled = false;
    void apiCall<{ order: OrderDetail | null; companions?: Companion[] }>(
      `${API}?action=detail&eventSlug=${encodeURIComponent(data.event.slug)}&id=${state.id}`
    ).then((result) => {
      if (cancelled || !result.ok) return;
      setOrder(result.data.order);
      setCompanions(result.data.companions ?? []);
    });
    return () => {
      cancelled = true;
    };
  }, [state.id, data.event.slug]);

  async function submit(extra?: Record<string, unknown>) {
    setSaving(true);
    setError(null);
    setErrors({});
    const text = (value: string) => value.trim() || null;
    const body: Record<string, unknown> = fromHelloAsso
      ? (extra ?? {
          groupLabel: text(state.groupLabel),
          comment: text(state.comment),
          ...(state.status !== form.status ? { status: state.status } : {}),
          ...(state.paymentStatus !== form.paymentStatus
            ? { paymentStatus: state.paymentStatus }
            : {}),
        })
      : {
          eventSlug: data.event.slug,
          lastName: state.lastName,
          firstName: text(state.firstName),
          ...(creating ? {} : { requesterName: text(state.requesterName) }),
          email: text(state.email),
          phone: text(state.phone),
          partnerAssociation: text(state.partnerAssociation),
          danceClub: text(state.danceClub),
          groupLabel: text(state.groupLabel),
          comment: text(state.comment),
          rateId: Number(state.rateId),
          unitPriceCents: eurosToCents(state.price) ?? -1,
          ...(creating
            ? {
                people: state.people.map((person) => ({
                  lastName: person.lastName,
                  firstName: text(person.firstName),
                  rateId: Number(person.rateId),
                  unitPriceCents: eurosToCents(person.price) ?? -1,
                })),
                ...(joining ? { joinReservationId: state.joinReservationId } : {}),
              }
            : { partySize: Number(state.partySize) }),
          status: state.status,
          ...(paid
            ? {
                paymentStatus: state.paymentStatus,
                paymentMeans: state.paymentStatus === "paid" ? state.paymentMeans || null : null,
              }
            : {}),
        };
    const result = await apiCall(
      state.id === null ? API : `${API}?id=${state.id}`,
      state.id === null ? "POST" : "PATCH",
      body
    );
    setSaving(false);
    if (!result.ok) {
      setError(result.error);
      setErrors(result.fields);
      return;
    }
    const count = state.people.length + 1;
    onSaved(
      !creating
        ? "Réservation mise à jour."
        : joining
          ? "Personne ajoutée au groupe."
          : count > 1
            ? `${count} réservations ajoutées, une par personne.`
            : "Réservation ajoutée."
    );
  }

  const field = (key: keyof FormState, label: string, props: Record<string, unknown> = {}) => (
    <div>
      <Label htmlFor={`resa-${key}`}>{label}</Label>
      <Input
        id={`resa-${key}`}
        value={state[key] as string}
        onChange={(event) => set(key, event.target.value)}
        disabled={fromHelloAsso && key !== "groupLabel"}
        aria-invalid={errors[key] ? true : undefined}
        className="mt-1"
        {...props}
      />
      {errors[key] ? <p className="mt-1 text-xs text-destructive">{errors[key]}</p> : null}
    </div>
  );

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {joining
              ? "Ajouter une personne au groupe"
              : creating
                ? "Ajouter une réservation"
                : "Modifier la réservation"}
          </DialogTitle>
          <DialogDescription>
            {fromHelloAsso
              ? "Cette réservation vient de HelloAsso : le participant, le tarif et le prix y sont gérés. Vous pouvez changer la table, le commentaire et le statut."
              : joining
                ? `Cette personne rejoint la réservation au nom de ${state.joinName ?? "ce groupe"}. Aucun e-mail n'est envoyé.`
                : creating
                  ? "Réservation prise par téléphone ou sur place : la personne principale, puis les autres personnes qui viennent avec elle. Aucun e-mail n'est envoyé."
                  : "Réservation prise par téléphone ou sur place. Aucun e-mail n'est envoyé."}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            {field("lastName", "Nom", { required: true })}
            {field("firstName", "Prénom")}
            {creating ? null : field("requesterName", "Demandeur (si différent)")}
            {field("phone", "Téléphone", { type: "tel" })}
            {field("email", "E-mail", { type: "email" })}
            {field("groupLabel", "Table ou groupe", { placeholder: "Table 3" })}
            {paid ? field("partnerAssociation", "Association partenaire") : null}
            {paid ? field("danceClub", "Club de danse") : null}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <Label htmlFor="resa-rate">Tarif</Label>
              <select
                id="resa-rate"
                className={FIELD_CLASS}
                value={state.rateId}
                disabled={fromHelloAsso}
                onChange={(event) => {
                  const rate = data.rates.find((item) => String(item.id) === event.target.value);
                  setState((current) => ({
                    ...current,
                    rateId: event.target.value,
                    price: rate ? centsToInput(rate.priceCents) : current.price,
                    paymentStatus: !paid
                      ? "none"
                      : rate && rate.priceCents === 0
                        ? "offered"
                        : current.paymentStatus === "offered"
                          ? "unpaid"
                          : current.paymentStatus,
                  }));
                }}
              >
                {data.rates
                  .filter((rate) => rate.active || String(rate.id) === state.rateId)
                  .map((rate) => (
                    <option key={rate.id} value={rate.id}>
                      {rate.label}
                      {paid ? ` - ${formatEuros(rate.priceCents)}` : ""}
                    </option>
                  ))}
              </select>
              {errors.rateId ? (
                <p className="mt-1 text-xs text-destructive">{errors.rateId}</p>
              ) : null}
            </div>
            {paid ? field("price", "Prix par personne (€)", { inputMode: "decimal" }) : null}
            {!creating && Number(form.partySize) > 1
              ? field("partySize", "Nombre de personnes", { type: "number", min: 1, max: 50 })
              : null}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <Label htmlFor="resa-status">Réservation</Label>
              <select
                id="resa-status"
                className={FIELD_CLASS}
                value={state.status}
                onChange={(event) => set("status", event.target.value)}
              >
                <option value="active">Confirmée</option>
                <option value="pending">À confirmer</option>
                <option value="cancelled">Annulée</option>
              </select>
            </div>
            {paid ? (
              <div>
                <Label htmlFor="resa-payment">Paiement</Label>
                <select
                  id="resa-payment"
                  className={FIELD_CLASS}
                  value={state.paymentStatus}
                  onChange={(event) => set("paymentStatus", event.target.value)}
                >
                  <option value="paid">Payé</option>
                  {fromHelloAsso ? null : <option value="unpaid">Non payé</option>}
                  <option value="offered">Offert</option>
                  <option value="refunded">Remboursé</option>
                </select>
                {errors.paymentStatus ? (
                  <p className="mt-1 text-xs text-destructive">{errors.paymentStatus}</p>
                ) : null}
              </div>
            ) : null}
            {paid && !fromHelloAsso && state.paymentStatus === "paid" ? (
              <div>
                <Label htmlFor="resa-means">Moyen de paiement</Label>
                <select
                  id="resa-means"
                  className={FIELD_CLASS}
                  value={state.paymentMeans}
                  onChange={(event) => set("paymentMeans", event.target.value)}
                >
                  <option value="">Choisir…</option>
                  <option value="card">CB sur place</option>
                  <option value="cash">Espèces</option>
                  <option value="check">Chèque</option>
                </select>
                {errors.paymentMeans ? (
                  <p className="mt-1 text-xs text-destructive">{errors.paymentMeans}</p>
                ) : null}
              </div>
            ) : null}
          </div>
          {creating && !joining ? (
            <fieldset className="space-y-2 rounded-lg border border-border p-3">
              <legend className="px-1 text-sm font-medium text-foreground">
                Autres personnes de la réservation
              </legend>
              {state.people.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Une seule personne pour l'instant. Chaque personne ajoutée a sa propre place, au
                  nom du demandeur {personLabel(state) || "principal"}.
                </p>
              ) : null}
              {state.people.map((person, index) => (
                <div
                  key={person.key}
                  className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_1.2fr_5rem_auto]"
                >
                  <div>
                    <Label htmlFor={`resa-person-${person.key}-last`}>Nom</Label>
                    <Input
                      id={`resa-person-${person.key}-last`}
                      className="mt-1"
                      required
                      value={person.lastName}
                      onChange={(event) => setPerson(person.key, { lastName: event.target.value })}
                    />
                  </div>
                  <div>
                    <Label htmlFor={`resa-person-${person.key}-first`}>Prénom</Label>
                    <Input
                      id={`resa-person-${person.key}-first`}
                      className="mt-1"
                      value={person.firstName}
                      onChange={(event) => setPerson(person.key, { firstName: event.target.value })}
                    />
                  </div>
                  <div>
                    <Label htmlFor={`resa-person-${person.key}-rate`}>Tarif</Label>
                    <select
                      id={`resa-person-${person.key}-rate`}
                      className={FIELD_CLASS}
                      value={person.rateId}
                      onChange={(event) => {
                        const rate = data.rates.find(
                          (item) => String(item.id) === event.target.value
                        );
                        setPerson(person.key, {
                          rateId: event.target.value,
                          ...(rate ? { price: centsToInput(rate.priceCents) } : {}),
                        });
                      }}
                    >
                      {data.rates
                        .filter((rate) => rate.active || String(rate.id) === person.rateId)
                        .map((rate) => (
                          <option key={rate.id} value={rate.id}>
                            {rate.label}
                            {paid ? ` - ${formatEuros(rate.priceCents)}` : ""}
                          </option>
                        ))}
                    </select>
                  </div>
                  {paid ? (
                    <div>
                      <Label htmlFor={`resa-person-${person.key}-price`}>Prix (€)</Label>
                      <Input
                        id={`resa-person-${person.key}-price`}
                        className="mt-1"
                        inputMode="decimal"
                        value={person.price}
                        onChange={(event) => setPerson(person.key, { price: event.target.value })}
                      />
                    </div>
                  ) : (
                    <span />
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Retirer la personne ${index + 2}`}
                    onClick={() =>
                      setState((current) => ({
                        ...current,
                        people: current.people.filter((item) => item.key !== person.key),
                      }))
                    }
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
              ))}
              {errors.people ? <p className="text-xs text-destructive">{errors.people}</p> : null}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={state.people.length >= 30}
                  onClick={() =>
                    setState((current) => ({
                      ...current,
                      people: [
                        ...current.people,
                        {
                          key: nextKey.current++,
                          lastName: "",
                          firstName: "",
                          rateId: current.rateId,
                          price: current.price,
                        },
                      ],
                    }))
                  }
                >
                  <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
                  Ajouter une personne
                </Button>
                <span className="text-sm text-muted-foreground">
                  {state.people.length + 1} personne{state.people.length > 0 ? "s" : ""}
                  {paid
                    ? ` · ${formatEuros(
                        formPrice +
                          state.people.reduce(
                            (sum, person) => sum + (eurosToCents(person.price) ?? 0),
                            0
                          )
                      )}`
                    : ""}
                </span>
              </div>
            </fieldset>
          ) : null}

          {!creating && (companions.length > 0 || !fromHelloAsso) ? (
            <div className="rounded-lg border border-border p-3 text-sm">
              <p className="font-medium text-foreground">
                {fromHelloAsso ? "Même commande HelloAsso" : "Même réservation"}
                {state.requesterName ? ` · au nom de ${state.requesterName}` : ""}
              </p>
              {companions.length === 0 ? (
                <p className="mt-1 text-muted-foreground">Cette personne est seule.</p>
              ) : (
                <ul className="mt-1 space-y-0.5 text-muted-foreground">
                  {companions.map((companion) => (
                    <li key={companion.id}>
                      {personName(companion)}
                      {companion.partySize > 1 ? ` (${companion.partySize})` : ""}
                      {companion.rateLabel ? ` · ${companion.rateLabel}` : ""}
                      {paid ? ` · ${formatEuros(companion.unitPriceCents)}` : ""}
                      {companion.status === "cancelled" ? " · annulée" : ""}
                    </li>
                  ))}
                </ul>
              )}
              {!fromHelloAsso && state.id !== null ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-2"
                  onClick={() =>
                    onJoin({
                      ...emptyForm(data.rates, paid),
                      joinReservationId: state.id,
                      joinName: form.requesterName || personLabel(form) || null,
                      rateId: form.rateId || emptyForm(data.rates, paid).rateId,
                      price: form.price,
                      partnerAssociation: form.partnerAssociation,
                      danceClub: form.danceClub,
                      groupLabel: form.groupLabel,
                      status: form.status === "cancelled" ? "active" : form.status,
                      paymentStatus: form.paymentStatus,
                      paymentMeans: form.paymentMeans,
                    })
                  }
                >
                  <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
                  Ajouter une personne à cette réservation
                </Button>
              ) : null}
            </div>
          ) : null}

          <div>
            <Label htmlFor="resa-comment">Commentaire</Label>
            <Textarea
              id="resa-comment"
              className="mt-1"
              rows={2}
              value={state.comment}
              onChange={(event) => set("comment", event.target.value)}
            />
          </div>

          {fromHelloAsso ? (
            <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
              <p className="font-medium text-foreground">Commande HelloAsso</p>
              {formDiscount > 0 || state.discountCode ? (
                <p className="mt-1 text-foreground">
                  Prix initial {formatEuros(state.initialPriceCents ?? formPrice)} · réduction{" "}
                  {formatEuros(formDiscount)} · payé {formatEuros(formPrice)}
                  {state.discountCode ? (
                    <>
                      {" "}
                      · code promo <span className="font-semibold">{state.discountCode}</span>
                    </>
                  ) : (
                    " · code promo non communiqué par HelloAsso"
                  )}
                </p>
              ) : null}
              {order ? (
                <ul className="mt-1 space-y-0.5 text-muted-foreground">
                  <li>
                    Commande n°{order.id} du {formatDate(order.order_date)} · {order.items} article
                    {order.items > 1 ? "s" : ""} · {formatEuros(order.total_cents)}
                  </li>
                  {order.payments.map((payment) => (
                    <li key={payment.id}>
                      Paiement {formatEuros(payment.amount_cents)} ·{" "}
                      {payment.state ?? "état inconnu"}
                      {payment.cash_out_state ? ` · versement : ${payment.cash_out_state}` : ""}
                    </li>
                  ))}
                  {order.refunds.map((refund) => (
                    <li key={refund.id}>
                      Remboursement {formatEuros(refund.amount_cents)} · {refund.status ?? ""}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-muted-foreground">Chargement du détail…</p>
              )}
              {state.statusLocked ? (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                    <Lock className="h-3 w-3" aria-hidden="true" />
                    Statut fixé à la main : la synchronisation ne le change plus.
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={saving}
                    onClick={() => void submit({ followHelloAsso: true })}
                  >
                    Revenir au statut HelloAsso
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}

          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Annuler
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              Enregistrer
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ListTab({
  data,
  onEdit,
  onDelete,
}: {
  data: Overview;
  onEdit: (reservation: ReservationView) => void;
  onDelete: (reservation: ReservationView) => void;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [rate, setRate] = useState("");
  const [origin, setOrigin] = useState("");
  const [group, setGroup] = useState("");
  const context = useMemo(
    () => ({
      eventOver: data.eventOver,
      checkinUsed: data.reservations.some((reservation) => reservation.checkedIn > 0),
    }),
    [data]
  );
  const groups = useMemo(
    () =>
      [...new Set(data.reservations.map((r) => r.groupLabel).filter((g): g is string => !!g))].sort(
        (a, b) => a.localeCompare(b, "fr", { numeric: true })
      ),
    [data.reservations]
  );
  const rows = useMemo(() => {
    const needle = query.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
    return data.reservations.filter((reservation) => {
      if (status && statusLabel(reservation, context) !== status) return false;
      if (rate && reservation.rateLabel !== rate) return false;
      if (origin && reservation.origin !== origin) return false;
      if (group && reservation.groupLabel !== group) return false;
      if (!needle) return true;
      const haystack = [
        reservation.lastName,
        reservation.firstName,
        reservation.requesterName,
        reservation.discountCode,
        reservation.email,
        reservation.phone,
        reservation.partnerAssociation,
        reservation.danceClub,
        reservation.groupLabel,
        reservation.comment,
      ]
        .filter(Boolean)
        .join(" ")
        .normalize("NFD")
        .replace(/\p{M}/gu, "")
        .toLowerCase();
      return needle.split(/\s+/).every((token) => haystack.includes(token));
    });
  }, [data.reservations, query, status, rate, origin, group, context]);
  const shownPlaces = rows.reduce((sum, row) => sum + row.partySize, 0);
  const rateLabels = [...new Set(data.reservations.map((r) => r.rateLabel).filter(Boolean))];

  return (
    <div className="space-y-3">
      <div className="grid gap-2 print:hidden sm:grid-cols-2 lg:grid-cols-5">
        <div className="relative lg:col-span-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            aria-label="Rechercher une réservation"
            placeholder="Rechercher…"
            className="pl-9"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <select
          aria-label="Statut"
          className={FIELD_CLASS_INLINE}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">Tous les statuts</option>
          {STATUS_LABELS.map((label) => (
            <option key={label} value={label}>
              {label}
            </option>
          ))}
        </select>
        <select
          aria-label="Tarif"
          className={FIELD_CLASS_INLINE}
          value={rate}
          onChange={(e) => setRate(e.target.value)}
        >
          <option value="">Tous les tarifs</option>
          {rateLabels.map((label) => (
            <option key={label} value={label ?? ""}>
              {label}
            </option>
          ))}
        </select>
        <select
          aria-label="Origine"
          className={FIELD_CLASS_INLINE}
          value={origin}
          onChange={(e) => setOrigin(e.target.value)}
        >
          <option value="">Toutes les origines</option>
          <option value="helloasso">HelloAsso</option>
          <option value="admin">Saisie manuelle</option>
        </select>
        <select
          aria-label="Table"
          className={FIELD_CLASS_INLINE}
          value={group}
          onChange={(e) => setGroup(e.target.value)}
        >
          <option value="">Toutes les tables</option>
          {groups.map((label) => (
            <option key={label} value={label}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <p className="text-sm text-muted-foreground">
        {rows.length} réservation{rows.length > 1 ? "s" : ""} · {places(shownPlaces)}
      </p>
      {rows.length === 0 ? (
        <EmptyState
          title="Aucune réservation"
          description={
            data.reservations.length === 0
              ? "Les réservations HelloAsso et les saisies manuelles apparaîtront ici."
              : "Aucune réservation ne correspond à ces filtres."
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Statut</TableHead>
                <TableHead>Personne</TableHead>
                <TableHead>Tarif</TableHead>
                <TableHead className="text-right">Places</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead>Contact</TableHead>
                <TableHead>Table</TableHead>
                <TableHead className="print:hidden">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((reservation) => {
                const label = statusLabel(reservation, context);
                return (
                  <TableRow key={reservation.id}>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                      {formatDate(reservation.reservedAt ?? reservation.createdAt)}
                    </TableCell>
                    <TableCell>
                      <Badge variant={STATUS_BADGE[label]}>{label}</Badge>
                      {reservation.statusLocked ? (
                        <Lock
                          className="ml-1 inline h-3 w-3 text-muted-foreground"
                          aria-label="Statut fixé à la main"
                        />
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <span className="font-medium text-foreground">{personName(reservation)}</span>
                      {reservation.requesterName &&
                      reservation.requesterName !==
                        [reservation.firstName, reservation.lastName].filter(Boolean).join(" ") ? (
                        <span className="block text-xs text-muted-foreground">
                          Demandeur : {reservation.requesterName}
                        </span>
                      ) : null}
                      <span className="block text-xs text-muted-foreground">
                        {ORIGIN_LABELS[reservation.origin]}
                        {reservation.paymentMeans && reservation.origin !== "helloasso"
                          ? ` · ${PAYMENT_MEANS_LABELS[reservation.paymentMeans]}`
                          : ""}
                      </span>
                    </TableCell>
                    <TableCell className="text-sm">
                      {reservation.rateLabel ?? "-"}
                      <span className="block text-xs text-muted-foreground">
                        {formatEuros(reservation.unitPriceCents)}
                        {unitDiscountCents(reservation) > 0 &&
                        reservation.initialPriceCents !== null
                          ? ` au lieu de ${formatEuros(reservation.initialPriceCents)}`
                          : ""}
                      </span>
                      {reservation.discountCode ? (
                        <Badge variant="primary" className="mt-0.5">
                          Code {reservation.discountCode}
                        </Badge>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {reservation.partySize}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatEuros(reservation.unitPriceCents * reservation.partySize)}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {reservation.email ? (
                        <span className="block">{reservation.email}</span>
                      ) : null}
                      {reservation.phone ? (
                        <span className="block">{reservation.phone}</span>
                      ) : null}
                      {reservation.partnerAssociation ? (
                        <span className="block">{reservation.partnerAssociation}</span>
                      ) : null}
                      {reservation.danceClub ? (
                        <span className="block">{reservation.danceClub}</span>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-sm">
                      {reservation.groupLabel ?? ""}
                      {reservation.comment ? (
                        <span className="block max-w-48 text-xs text-muted-foreground">
                          {reservation.comment}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right print:hidden">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Modifier la réservation de ${personName(reservation)}`}
                        onClick={() => onEdit(reservation)}
                      >
                        <Pencil className="h-4 w-4" aria-hidden="true" />
                      </Button>
                      {reservation.origin === "helloasso" ? null : (
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Supprimer la réservation de ${personName(reservation)}`}
                          onClick={() => onDelete(reservation)}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

const FIELD_CLASS_INLINE =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function RequestersTab({ data }: { data: Overview }) {
  const rows = data.dashboard.byRequester;
  if (rows.length === 0) return <EmptyState title="Aucun demandeur pour l'instant" />;
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Demandeur</TableHead>
            <TableHead className="text-right">Places</TableHead>
            <TableHead className="text-right">Payé</TableHead>
            <TableHead className="text-right">À payer</TableHead>
            <TableHead className="text-right">En ligne</TableHead>
            <TableHead className="text-right">CB</TableHead>
            <TableHead className="text-right">Espèces</TableHead>
            <TableHead className="text-right">Chèque</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.name}>
              <TableCell className="font-medium">{row.name}</TableCell>
              <TableCell className="text-right tabular-nums">{row.places}</TableCell>
              <TableCell className="text-right tabular-nums">
                {formatEuros(row.paidCents)}
              </TableCell>
              <TableCell
                className={cn(
                  "text-right tabular-nums",
                  row.dueCents > 0 && "font-semibold text-warning"
                )}
              >
                {formatEuros(row.dueCents)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {formatEuros(row.byMeans.helloasso)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {formatEuros(row.byMeans.card)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {formatEuros(row.byMeans.cash)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {formatEuros(row.byMeans.check)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function GroupsTab({ data }: { data: Overview }) {
  const groups = data.dashboard.byGroup;
  const placed = groups.reduce((sum, group) => sum + group.places, 0);
  const unplaced = data.dashboard.reservedPlaces - placed;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {groups.length} table{groups.length > 1 ? "s" : ""} · {places(placed)} placée
        {placed > 1 ? "s" : ""}
        {unplaced > 0 ? ` · ${places(unplaced)} sans table` : ""}. La table se saisit dans chaque
        réservation (champ « Table ou groupe »).
      </p>
      {groups.length === 0 ? (
        <EmptyState title="Aucune table attribuée" />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {groups.map((group) => (
            <Card key={group.label}>
              <CardContent className="p-4">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="font-semibold text-foreground">{group.label}</h3>
                  <span className="text-sm tabular-nums text-muted-foreground">
                    {places(group.places)}
                  </span>
                </div>
                <ul className="mt-2 space-y-0.5 text-sm text-muted-foreground">
                  {group.people.map((person, index) => (
                    <li key={`${person}-${index}`}>{person}</li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

function LedgerTab({ data, onChanged }: { data: Overview; onChanged: (message: string) => void }) {
  const d = data.dashboard;
  const [kind, setKind] = useState<LedgerKind>("expense");
  const [category, setCategory] = useState(LEDGER_CATEGORIES.expense[0] ?? "");
  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function add() {
    const amountCents = eurosToCents(amount);
    if (!label.trim() || amountCents === null) {
      setError("Indiquez un libellé et un montant.");
      return;
    }
    setBusy(true);
    const result = await apiCall(
      `${EVENTS_API}?action=ledger&slug=${encodeURIComponent(data.event.slug)}`,
      "POST",
      { kind, category, label, amountCents }
    );
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setLabel("");
    setAmount("");
    setError(null);
    onChanged("Ligne ajoutée au bilan.");
  }

  async function remove(entry: LedgerEntryView) {
    if (!window.confirm(`Supprimer la ligne « ${entry.label} » ?`)) return;
    const result = await apiCall(`${EVENTS_API}?action=ledger&id=${entry.id}`, "DELETE");
    onChanged(result.ok ? "Ligne supprimée." : result.error);
  }

  const section = (title: string, entryKind: LedgerKind, fixed: Array<[string, number]>) => {
    const entries = data.ledger.filter((entry) => entry.kind === entryKind);
    const total =
      fixed.reduce((sum, [, cents]) => sum + cents, 0) +
      entries.reduce((sum, entry) => sum + entry.amountCents, 0);
    return (
      <Card>
        <CardContent className="p-4">
          <div className="flex items-baseline justify-between">
            <h3 className="text-sm font-semibold text-foreground">{title}</h3>
            <span className="font-semibold tabular-nums">{formatEuros(total)}</span>
          </div>
          <ul className="mt-2 divide-y divide-border text-sm">
            {fixed.map(([name, cents]) => (
              <li key={name} className="flex justify-between gap-3 py-1.5">
                <span>{name}</span>
                <span className="tabular-nums">{formatEuros(cents)}</span>
              </li>
            ))}
            {entries.map((entry) => (
              <li key={entry.id} className="flex items-center justify-between gap-3 py-1.5">
                <span className="min-w-0">
                  {entry.label}
                  <span className="ml-2 text-xs text-muted-foreground">{entry.category}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1 tabular-nums">
                  {formatEuros(entry.amountCents)}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 print:hidden"
                    aria-label={`Supprimer ${entry.label}`}
                    onClick={() => void remove(entry)}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 lg:grid-cols-2">
        {section("Recettes", "income", [
          ["Entrées en ligne (HelloAsso)", d.paidByMeans.helloasso],
          ["Entrées CB sur place", d.paidByMeans.card],
          ["Entrées espèces", d.paidByMeans.cash],
          ["Entrées chèques", d.paidByMeans.check],
        ])}
        {section("Dépenses", "expense", [])}
      </div>
      <Card>
        <CardContent className="flex flex-wrap items-baseline justify-between gap-2 p-4">
          <span className="font-semibold text-foreground">Résultat</span>
          <span
            className={cn(
              "text-xl font-bold tabular-nums",
              d.resultCents < 0 ? "text-destructive" : "text-success"
            )}
          >
            {formatEuros(d.resultCents)}
          </span>
          <span className="w-full text-xs text-muted-foreground">
            Encaissé à ce jour, hors {formatEuros(d.dueCents)} restant à encaisser. Le pourboire
            laissé à HelloAsso par les acheteurs n'est pas une recette.
          </span>
        </CardContent>
      </Card>
      <Card className="print:hidden">
        <CardContent className="p-4">
          <h3 className="text-sm font-semibold text-foreground">Ajouter une ligne</h3>
          <div className="mt-2 grid gap-2 sm:grid-cols-5">
            <select
              aria-label="Type de ligne"
              className={FIELD_CLASS_INLINE}
              value={kind}
              onChange={(event) => {
                const next = event.target.value === "income" ? "income" : "expense";
                setKind(next);
                setCategory(LEDGER_CATEGORIES[next][0] ?? "");
              }}
            >
              <option value="expense">Dépense</option>
              <option value="income">Recette</option>
            </select>
            <select
              aria-label="Catégorie"
              className={FIELD_CLASS_INLINE}
              value={category}
              onChange={(event) => setCategory(event.target.value)}
            >
              {LEDGER_CATEGORIES[kind].map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
            <Input
              aria-label="Libellé"
              placeholder="Libellé"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
            />
            <Input
              aria-label="Montant en euros"
              placeholder="Montant (€)"
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
            <Button onClick={() => void add()} disabled={busy}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
              Ajouter
            </Button>
          </div>
          {error ? <p className="mt-2 text-sm text-destructive">{error}</p> : null}
        </CardContent>
      </Card>
    </div>
  );
}

export function EventReservationsClient({
  slug,
  helloassoForms,
  helloassoConfigured,
  onEventChanged,
}: {
  slug: string;
  helloassoForms: Array<{ formType: string; formSlug: string; title: string | null }>;
  helloassoConfigured: boolean;
  onEventChanged: () => void;
}) {
  const [data, setData] = useState<Overview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("dashboard");
  const [form, setForm] = useState<FormState | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await apiCall<Overview>(`${API}?eventSlug=${encodeURIComponent(slug)}`);
    if (result.ok) {
      setData(result.data);
      setLoadError(null);
    } else {
      setLoadError(result.error);
    }
  }, [slug]);

  useEffect(() => {
    setData(null);
    void load();
  }, [load]);

  const changed = useCallback(
    (message: string) => {
      setNotice(message);
      void load();
    },
    [load]
  );

  async function remove(reservation: ReservationView) {
    if (!window.confirm(`Supprimer la réservation de ${personName(reservation)} ?`)) return;
    const result = await apiCall(`${API}?id=${reservation.id}`, "DELETE");
    changed(result.ok ? "Réservation supprimée." : result.error);
  }

  if (loadError && !data) {
    return (
      <div
        role="alert"
        className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm"
      >
        {loadError}
        <Button variant="outline" size="sm" className="ml-3" onClick={() => void load()}>
          Réessayer
        </Button>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Chargement des réservations">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  const exportHref = (type: string) =>
    `${API}?action=export&type=${type}&eventSlug=${encodeURIComponent(slug)}`;
  const reviewRates = data.rates.filter((rate) => rate.needsReview).length;

  return (
    <div className="space-y-5">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-foreground sm:text-3xl">{data.event.title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {[
              data.event.startsAt
                ? new Intl.DateTimeFormat("fr-FR", {
                    timeZone: "Europe/Paris",
                    dateStyle: "full",
                    timeStyle: "short",
                  }).format(new Date(data.event.startsAt))
                : null,
              data.event.place,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <a
            href={`${CHECKIN_PAGE}?eventSlug=${encodeURIComponent(slug)}`}
            className={cn(buttonVariants({ variant: "outline" }))}
          >
            <DoorOpen className="mr-2 h-4 w-4" aria-hidden="true" />
            Mode accueil
          </a>
          <Button variant="outline" onClick={() => window.print()}>
            <Printer className="mr-2 h-4 w-4" aria-hidden="true" />
            Imprimer
          </Button>
          <Button onClick={() => setForm(emptyForm(data.rates, data.event.kind === "paid"))}>
            <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
            Ajouter une réservation
          </Button>
        </div>
      </header>

      <div aria-live="polite" role="status">
        {notice ? (
          <p className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-4 py-2 text-sm">
            {notice}
            <button type="button" className="text-xs underline" onClick={() => setNotice(null)}>
              Fermer
            </button>
          </p>
        ) : null}
      </div>

      {reviewRates > 0 ? (
        <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-4 py-2 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          {reviewRates} tarif{reviewRates > 1 ? "s" : ""} créé{reviewRates > 1 ? "s" : ""}{" "}
          automatiquement depuis HelloAsso : vérifiez-le{reviewRates > 1 ? "s" : ""} dans l'onglet
          Configuration.
        </p>
      ) : null}

      <nav className="flex flex-wrap gap-1 border-b border-border print:hidden" aria-label="Vues">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            aria-current={tab === item.id ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm font-medium",
              tab === item.id
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            {item.label}
          </button>
        ))}
        <span className="ml-auto flex items-center gap-1 pb-1">
          <Button variant="ghost" size="sm" onClick={() => void load()}>
            <RefreshCw className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
            Actualiser
          </Button>
          <a
            href={exportHref("reservations")}
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            <Download className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
            Réservations (CSV)
          </a>
          <a
            href={exportHref("bilan")}
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            <Download className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
            Bilan (CSV)
          </a>
        </span>
      </nav>

      {tab === "dashboard" ? <DashboardTab data={data} /> : null}
      {tab === "list" ? (
        <ListTab
          data={data}
          onEdit={(r) => setForm(formFrom(r))}
          onDelete={(r) => void remove(r)}
        />
      ) : null}
      {tab === "requesters" ? <RequestersTab data={data} /> : null}
      {tab === "groups" ? <GroupsTab data={data} /> : null}
      {tab === "ledger" ? <LedgerTab data={data} onChanged={changed} /> : null}
      {tab === "config" ? (
        <EventConfigPanel
          event={data.event}
          rates={data.rates}
          helloassoForms={helloassoForms}
          helloassoConfigured={helloassoConfigured}
          onChanged={(message) => {
            changed(message);
            onEventChanged();
          }}
        />
      ) : null}

      {form ? (
        <ReservationDialog
          key={`${form.id ?? "new"}-${form.joinReservationId ?? "solo"}`}
          data={data}
          form={form}
          onClose={() => setForm(null)}
          onJoin={setForm}
          onSaved={(message) => {
            setForm(null);
            changed(message);
          }}
        />
      ) : null}
    </div>
  );
}
