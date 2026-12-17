"use client";

import { useEffect, useId, useState } from "react";
import { Badge } from "@/app/components/ui/badge";
import { Input } from "@/app/components/ui/input";
import type { ContactSearchInput, ContactSummary } from "@/lib/communication/api-types";
import {
  CONSENT_STATE_LABELS,
  SUPPRESSION_LABELS,
  commApi,
  formatDate,
  formatNumber,
  fullName,
} from "./communication-client";
import {
  EmptyLine,
  ErrorBox,
  Field,
  LoadingBlock,
  NativeSelect,
  PageTitle,
  Pager,
  SubTabs,
  useLoad,
} from "./CommonParts";
import { ContactSheet } from "./ContactSheet";
import { SuppressionsPanel } from "./SuppressionsPanel";
import { SyncReservations } from "./SyncReservations";

type ContactsTab = "contacts" | "oppositions";

function ConsentBadge({ state }: { state: ContactSummary["newsletter"] }) {
  return (
    <Badge variant={state === "granted" ? "success" : state === "withdrawn" ? "warning" : "muted"}>
      {CONSENT_STATE_LABELS[state]}
    </Badge>
  );
}

function ContactsList() {
  const searchId = useId();
  const tagId = useId();
  const consentId = useId();
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [tag, setTag] = useState("");
  const [consent, setConsent] = useState("");
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<number | null>(null);
  const [knownTags, setKnownTags] = useState<string[]>([]);

  const { data, error, loading, reload } = useLoad(
    () =>
      commApi.contacts({
        q: debounced,
        tag,
        consent: (consent || undefined) as ContactSearchInput["consent"],
        page,
      }),
    `contacts-${debounced}-${tag}-${consent}-${page}`
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(query.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    // La liste des étiquettes est calculée sur tout le fichier : on la garde d'une page à l'autre.
    if (data && data.tags.length > 0) setKnownTags(data.tags.map((item) => item.tag));
  }, [data]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Field label="Rechercher" htmlFor={searchId} className="col-span-2 sm:col-span-1">
          <Input
            id={searchId}
            type="search"
            value={query}
            placeholder="Nom ou adresse"
            onChange={(event) => setQuery(event.target.value)}
          />
        </Field>
        <Field label="Étiquette" htmlFor={tagId}>
          <NativeSelect
            id={tagId}
            value={tag}
            onChange={(event) => {
              setTag(event.target.value);
              setPage(1);
            }}
          >
            <option value="">Toutes</option>
            {(data?.tags ?? knownTags.map((item) => ({ tag: item, count: 0 }))).map((item) => (
              <option key={item.tag} value={item.tag}>
                {item.tag}
                {item.count ? ` (${item.count})` : ""}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Consentement newsletter" htmlFor={consentId}>
          <NativeSelect
            id={consentId}
            value={consent}
            onChange={(event) => {
              setConsent(event.target.value);
              setPage(1);
            }}
          >
            <option value="">Tous</option>
            <option value="granted">Actif</option>
            <option value="withdrawn">Retiré</option>
            <option value="none">Aucun</option>
          </NativeSelect>
        </Field>
      </div>

      {loading && !data ? (
        <LoadingBlock label="Chargement des contacts…" />
      ) : error ? (
        <ErrorBox message={error} onRetry={reload} />
      ) : !data || data.items.length === 0 ? (
        <EmptyLine>Aucun contact ne correspond à ces filtres.</EmptyLine>
      ) : (
        <>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {formatNumber(data.total)} contact{data.total > 1 ? "s" : ""}
          </p>
          <div
            className="overflow-x-auto rounded-xl border border-border bg-card"
            aria-busy={loading}
          >
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="px-3 py-2 font-medium">Contact</th>
                  <th className="hidden px-3 py-2 font-medium md:table-cell">Étiquettes</th>
                  <th className="px-3 py-2 font-medium">Newsletter</th>
                  <th className="hidden px-3 py-2 font-medium sm:table-cell">Dernier contact</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((contact) => (
                  <tr
                    key={contact.id}
                    className="border-b border-border last:border-0 hover:bg-muted/50"
                  >
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        onClick={() => setOpenId(contact.id)}
                        className="block max-w-full text-left"
                        aria-label={`Ouvrir la fiche de ${fullName(contact) || contact.email}`}
                      >
                        <span className="block break-all font-medium text-foreground">
                          {fullName(contact) || contact.email}
                        </span>
                        {fullName(contact) && (
                          <span className="block break-all text-xs text-muted-foreground">
                            {contact.email}
                          </span>
                        )}
                      </button>
                    </td>
                    <td className="hidden px-3 py-2 md:table-cell">
                      <div className="flex flex-wrap gap-1">
                        {contact.tags.slice(0, 4).map((item) => (
                          <span
                            key={item}
                            className="rounded-full border border-border bg-muted px-2 py-0.5 text-xs"
                          >
                            {item}
                          </span>
                        ))}
                        {contact.tags.length > 4 && (
                          <span className="text-xs text-muted-foreground">
                            +{contact.tags.length - 4}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-1">
                        <ConsentBadge state={contact.newsletter} />
                        {contact.suppressed && (
                          <Badge variant="destructive">
                            {SUPPRESSION_LABELS[contact.suppressed]}
                          </Badge>
                        )}
                      </div>
                    </td>
                    <td className="hidden px-3 py-2 text-muted-foreground sm:table-cell">
                      {formatDate(contact.lastInteractionAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager
            page={page}
            pageSize={data.pageSize}
            total={data.total}
            onChange={setPage}
            disabled={loading}
          />
        </>
      )}

      <ContactSheet
        contactId={openId}
        allTags={knownTags}
        onClose={() => setOpenId(null)}
        onUpdated={reload}
      />
    </div>
  );
}

export function ContactsPage() {
  const [tab, setTab] = useState<ContactsTab>("contacts");
  const [refresh, setRefresh] = useState(0);

  return (
    <div className="space-y-5">
      <PageTitle
        title="Contacts"
        description="Les personnes qui peuvent recevoir des messages, avec la preuve de leur consentement."
      />
      <SyncReservations onDone={() => setRefresh((value) => value + 1)} />
      <SubTabs<ContactsTab>
        label="Contacts et oppositions"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "contacts", label: "Contacts" },
          { id: "oppositions", label: "Oppositions" },
        ]}
      />
      {tab === "contacts" ? <ContactsList key={refresh} /> : <SuppressionsPanel key={refresh} />}
    </div>
  );
}
