"use client";

import { commApi } from "./communication-client";
import { EmptyLine, ErrorBox, LoadingBlock, useLoad } from "./CommonParts";
import { StatsView } from "./StatsView";

export function CampaignResults({ campaignId }: { campaignId: number }) {
  const { data, error, loading, reload } = useLoad(
    () => commApi.stats({ campaignId }),
    `campaign-stats-${campaignId}`
  );
  if (loading && !data) return <LoadingBlock label="Chargement des résultats…" />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return null;
  if (data.totals.planned === 0 && data.totals.accepted === 0) {
    return (
      <EmptyLine>
        Aucun envoi pour cette campagne : les résultats apparaîtront après le premier envoi.
      </EmptyLine>
    );
  }
  return <StatsView stats={data} />;
}
