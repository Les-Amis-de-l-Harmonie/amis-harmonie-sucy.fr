"use client";

import { useId, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/app/components/ui/card";
import { Button } from "@/app/components/ui/button";
import { Textarea } from "@/app/components/ui/textarea";
import { Input } from "@/app/components/ui/input";
import type { CampaignDetail, Variant } from "@/lib/communication/api-types";
import { commApi, formatNumber, isPlausibleEmail } from "./communication-client";
import { EmptyLine, ErrorBox, Field, LoadingBlock, SuccessBox, useLoad } from "./CommonParts";
import { describeSegment } from "./CampaignContent";

function VariantAudience({ variant, campaignId }: { variant: Variant; campaignId: number }) {
  const { data, error, loading, reload } = useLoad(
    () => commApi.segmentPreview(variant.segment, campaignId),
    `segment-${campaignId}-${variant.id}-${JSON.stringify(variant.segment)}`
  );
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{variant.name}</CardTitle>
        <p className="text-xs text-muted-foreground">{describeSegment(variant.segment)}</p>
      </CardHeader>
      <CardContent className="space-y-3">
        {loading && !data ? (
          <LoadingBlock label="Calcul du public…" rows={1} />
        ) : error ? (
          <ErrorBox message={error} onRetry={reload} />
        ) : data ? (
          <>
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <div>
                <dt className="text-xs text-muted-foreground">Correspondent</dt>
                <dd className="text-xl font-bold tabular-nums">{formatNumber(data.matched)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Éligibles</dt>
                <dd className="text-xl font-bold tabular-nums text-success">
                  {formatNumber(data.eligible)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Exclus : sans consentement</dt>
                <dd className="text-xl font-bold tabular-nums">
                  {formatNumber(data.excludedNoConsent)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Exclus : opposition</dt>
                <dd className="text-xl font-bold tabular-nums">
                  {formatNumber(data.excludedSuppressed)}
                </dd>
              </div>
            </dl>
            {data.sample.length > 0 && (
              <div>
                <p className="mb-1 text-xs font-medium text-muted-foreground">
                  Exemples ({data.sample.length} sur {formatNumber(data.eligible)})
                </p>
                <ul className="flex flex-wrap gap-1.5 text-xs">
                  {data.sample.map((person) => (
                    <li
                      key={person.email}
                      className="rounded-full border border-border bg-muted px-2.5 py-0.5"
                    >
                      {person.firstName ? `${person.firstName} · ` : ""}
                      {person.email}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}

function ExclusionsForm({
  campaign,
  onChange,
}: {
  campaign: CampaignDetail;
  onChange: () => void;
}) {
  const textId = useId();
  const reasonId = useId();
  const [text, setText] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const emails = text
    .split(/[\s,;]+/)
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  const invalid = emails.filter((email) => !isPlausibleEmail(email));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (emails.length === 0 || invalid.length > 0 || !reason.trim()) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    const result = await commApi.addExclusions(campaign.id, {
      emails: Array.from(new Set(emails)),
      reason: reason.trim(),
    });
    setBusy(false);
    if (!result.ok || !result.data) {
      setError(result.error);
      return;
    }
    const n = result.data.added;
    setMessage(`${n} exclusion${n > 1 ? "s" : ""} ajoutée${n > 1 ? "s" : ""}.`);
    setText("");
    onChange();
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Exclusions de cette campagne</CardTitle>
        <p className="text-sm text-muted-foreground">
          {campaign.exclusions} adresse{campaign.exclusions > 1 ? "s" : ""} exclue
          {campaign.exclusions > 1 ? "s" : ""}. Une exclusion ne fait que retirer des destinataires,
          par exemple les personnes qui ont déjà réservé.
        </p>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-3" aria-label="Ajouter des exclusions">
          <Field
            label="Adresses à exclure"
            htmlFor={textId}
            hint="Une par ligne, ou séparées par des virgules."
          >
            <Textarea
              id={textId}
              value={text}
              onChange={(event) => setText(event.target.value)}
              className="min-h-[90px]"
              disabled={busy}
            />
            {invalid.length > 0 && (
              <p className="text-xs text-destructive">
                {invalid.length} adresse{invalid.length > 1 ? "s" : ""} invalide
                {invalid.length > 1 ? "s" : ""}.
              </p>
            )}
          </Field>
          <Field label="Motif" htmlFor={reasonId}>
            <Input
              id={reasonId}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Déjà réservé"
              disabled={busy}
            />
          </Field>
          {error && <ErrorBox message={error} />}
          {message && <SuccessBox message={message} />}
          <Button
            type="submit"
            disabled={busy || emails.length === 0 || invalid.length > 0 || !reason.trim()}
          >
            {busy ? "Ajout…" : "Ajouter les exclusions"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

export function CampaignAudience({
  campaign,
  onChange,
}: {
  campaign: CampaignDetail;
  onChange: () => void;
}) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Seuls les contacts avec un consentement « newsletter » actif et sans opposition sont
        éligibles. Un contact qui correspond à plusieurs versions ne reçoit que celle de plus petite
        priorité.
      </p>
      {campaign.variants_.length === 0 ? (
        <EmptyLine>Ajoutez d&apos;abord une version dans l&apos;onglet Contenu.</EmptyLine>
      ) : (
        <div className="space-y-3">
          {campaign.variants_.map((variant) => (
            <VariantAudience key={variant.id} variant={variant} campaignId={campaign.id} />
          ))}
        </div>
      )}
      <ExclusionsForm campaign={campaign} onChange={onChange} />
    </div>
  );
}
