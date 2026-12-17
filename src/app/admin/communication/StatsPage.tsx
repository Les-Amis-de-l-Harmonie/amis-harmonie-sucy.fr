"use client";

import { useId, useState } from "react";
import { Card, CardContent } from "@/app/components/ui/card";
import { commApi } from "./communication-client";
import {
  EmptyLine,
  ErrorBox,
  Field,
  LoadingBlock,
  NativeSelect,
  PageTitle,
  useLoad,
} from "./CommonParts";
import { StatsView } from "./StatsView";

export function StatsPage() {
  const campaignSelectId = useId();
  const waveSelectId = useId();
  const [campaignId, setCampaignId] = useState<number | null>(null);
  const [waveId, setWaveId] = useState<number | null>(null);

  const campaigns = useLoad(() => commApi.campaigns(), "campaigns");
  const campaign = useLoad(
    async () =>
      campaignId === null
        ? { ok: true, status: 200, data: null, error: null }
        : commApi.campaign(campaignId),
    `campaign-${campaignId ?? "none"}`
  );
  const stats = useLoad(
    () =>
      commApi.stats({
        campaignId: campaignId ?? undefined,
        waveId: waveId ?? undefined,
      }),
    `stats-${campaignId ?? "all"}-${waveId ?? "all"}`
  );

  const waves = campaignId === null ? [] : (campaign.data?.waves_ ?? []);

  return (
    <div className="space-y-5">
      <PageTitle
        title="Statistiques"
        description="Les chiffres décrivent ce que Gmail a accepté et ce qui a été cliqué. Ils ne disent pas ce qui a été lu."
      />

      <Card>
        <CardContent className="grid gap-4 p-4 sm:grid-cols-2">
          <Field label="Campagne" htmlFor={campaignSelectId}>
            <NativeSelect
              id={campaignSelectId}
              value={campaignId ?? ""}
              disabled={campaigns.loading}
              onChange={(event) => {
                setCampaignId(event.target.value ? Number(event.target.value) : null);
                setWaveId(null);
              }}
            >
              <option value="">Toutes les campagnes</option>
              {(campaigns.data ?? []).map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Vague" htmlFor={waveSelectId}>
            <NativeSelect
              id={waveSelectId}
              value={waveId ?? ""}
              disabled={campaignId === null || campaign.loading}
              onChange={(event) =>
                setWaveId(event.target.value ? Number(event.target.value) : null)
              }
            >
              <option value="">Toutes les vagues</option>
              {waves.map((wave) => (
                <option key={wave.id} value={wave.id}>
                  {wave.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          {campaigns.error && (
            <div className="sm:col-span-2">
              <ErrorBox message={campaigns.error} onRetry={campaigns.reload} />
            </div>
          )}
          {campaign.error && (
            <div className="sm:col-span-2">
              <ErrorBox message={campaign.error} onRetry={campaign.reload} />
            </div>
          )}
        </CardContent>
      </Card>

      {stats.loading && !stats.data ? (
        <LoadingBlock label="Chargement des statistiques…" />
      ) : stats.error ? (
        <ErrorBox message={stats.error} onRetry={stats.reload} />
      ) : stats.data ? (
        stats.data.totals.planned === 0 && stats.data.totals.accepted === 0 ? (
          <EmptyLine>Aucun envoi pour cette sélection.</EmptyLine>
        ) : (
          <StatsView stats={stats.data} showCampaign={campaignId === null} />
        )
      ) : null}
    </div>
  );
}
