"use client";

import { useId, useState } from "react";
import { Plus } from "lucide-react";
import { Badge } from "@/app/components/ui/badge";
import { Button } from "@/app/components/ui/button";
import { Card, CardContent } from "@/app/components/ui/card";
import { Input } from "@/app/components/ui/input";
import { Textarea } from "@/app/components/ui/textarea";
import { COMM_ROOT, commApi, formatDateTime, formatNumber } from "./communication-client";
import { EmptyLine, ErrorBox, Field, LoadingBlock, PageTitle, useLoad } from "./CommonParts";

function CreateCampaignForm({ onCancel }: { onCancel: () => void }) {
  const nameId = useId();
  const goalId = useId();
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    const result = await commApi.createCampaign({
      name: name.trim(),
      goalText: goal.trim() || undefined,
    });
    if (!result.ok || !result.data) {
      setBusy(false);
      setError(result.error);
      return;
    }
    window.location.assign(`${COMM_ROOT}/campagnes/${result.data.id}`);
  };

  return (
    <Card>
      <CardContent className="p-4">
        <form onSubmit={submit} className="space-y-4" aria-label="Nouvelle campagne">
          <Field
            label="Nom de la campagne"
            htmlFor={nameId}
            hint="Par exemple : Sucy Dansant 2027, invitations."
          >
            <Input
              id={nameId}
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={120}
              required
              disabled={busy}
            />
          </Field>
          <Field label="Objectif (facultatif)" htmlFor={goalId}>
            <Textarea
              id={goalId}
              value={goal}
              onChange={(event) => setGoal(event.target.value)}
              className="min-h-[80px]"
              maxLength={500}
              disabled={busy}
            />
          </Field>
          {error && <ErrorBox message={error} />}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || !name.trim()}>
              {busy ? "Création…" : "Créer la campagne"}
            </Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>
              Annuler
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export function CampaignsPage() {
  const { data, error, loading, reload } = useLoad(() => commApi.campaigns(), "campaigns");
  const [creating, setCreating] = useState(false);

  return (
    <div className="space-y-5">
      <PageTitle
        title="Campagnes"
        description="Une campagne regroupe des versions du message, un public et des vagues d'envoi."
        actions={
          !creating && (
            <Button type="button" onClick={() => setCreating(true)}>
              <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Nouvelle campagne
            </Button>
          )
        }
      />
      {creating && <CreateCampaignForm onCancel={() => setCreating(false)} />}

      {loading && !data ? (
        <LoadingBlock label="Chargement des campagnes…" />
      ) : error ? (
        <ErrorBox message={error} onRetry={reload} />
      ) : !data || data.length === 0 ? (
        <EmptyLine>
          Aucune campagne pour le moment. Créez la première avec le bouton ci-dessus.
        </EmptyLine>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {data.map((campaign) => (
            <li key={campaign.id}>
              <a
                href={`${COMM_ROOT}/campagnes/${campaign.id}`}
                className="block h-full rounded-xl border border-border bg-card p-4 shadow-sm transition-colors hover:bg-muted/50"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="font-semibold text-foreground">{campaign.name}</p>
                  <Badge variant={campaign.status === "active" ? "success" : "muted"}>
                    {campaign.status === "active" ? "Active" : "Archivée"}
                  </Badge>
                </div>
                {campaign.eventTitle && (
                  <p className="text-sm text-muted-foreground">Événement : {campaign.eventTitle}</p>
                )}
                {campaign.goalText && (
                  <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                    {campaign.goalText}
                  </p>
                )}
                <dl className="mt-3 grid grid-cols-4 gap-2 text-xs">
                  <div>
                    <dt className="text-muted-foreground">Versions</dt>
                    <dd className="text-base font-semibold tabular-nums">{campaign.variants}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Vagues</dt>
                    <dd className="text-base font-semibold tabular-nums">{campaign.waves}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Acceptés</dt>
                    <dd className="text-base font-semibold tabular-nums">
                      {formatNumber(campaign.totals.accepted)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Clics filtrés</dt>
                    <dd className="text-base font-semibold tabular-nums">
                      {formatNumber(campaign.clicksFiltered)}
                    </dd>
                  </div>
                </dl>
                <p className="mt-2 text-xs text-muted-foreground">
                  Modifiée le {formatDateTime(campaign.updatedAt)}
                </p>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
