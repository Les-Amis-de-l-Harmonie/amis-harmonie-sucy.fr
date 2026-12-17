"use client";

import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Badge } from "@/app/components/ui/badge";
import type { CampaignDetail } from "@/lib/communication/api-types";
import { COMM_ROOT, commApi } from "./communication-client";
import { ErrorBox, LoadingBlock, PageTitle, SubTabs, useLoad } from "./CommonParts";
import { CampaignContent } from "./CampaignContent";
import { CampaignAudience } from "./CampaignAudience";
import { CampaignSchedule } from "./CampaignSchedule";
import { CampaignValidation } from "./CampaignValidation";
import { CampaignResults } from "./CampaignResults";

type CampaignTab = "contenu" | "public" | "planning" | "validation" | "resultats";

const TAB_IDS: CampaignTab[] = ["contenu", "public", "planning", "validation", "resultats"];

function tabFromHash(): CampaignTab {
  if (typeof window === "undefined") return "contenu";
  const hash = window.location.hash.replace("#", "");
  return (TAB_IDS as string[]).includes(hash) ? (hash as CampaignTab) : "contenu";
}

export function CampaignPage({ campaignId }: { campaignId: number }) {
  const { data, error, loading, reload, setData } = useLoad(
    () => commApi.campaign(campaignId),
    `campaign-${campaignId}`
  );
  const [tab, setTab] = useState<CampaignTab>(tabFromHash);

  useEffect(() => {
    const onHash = () => setTab(tabFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const changeTab = (next: CampaignTab) => {
    setTab(next);
    window.history.replaceState(null, "", `#${next}`);
  };

  if (loading && !data) return <LoadingBlock label="Chargement de la campagne…" />;
  if (error && !data) {
    return (
      <div className="space-y-3">
        <a href={`${COMM_ROOT}/campagnes`} className="text-sm text-primary underline">
          Retour aux campagnes
        </a>
        <ErrorBox message={error} onRetry={reload} />
      </div>
    );
  }
  if (!data) return null;

  const replace = (campaign: CampaignDetail) => setData(campaign);

  return (
    <div className="space-y-5">
      <a
        href={`${COMM_ROOT}/campagnes`}
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Toutes les campagnes
      </a>
      <PageTitle
        title={data.name}
        description={data.goalText ?? undefined}
        actions={
          <Badge variant={data.status === "active" ? "success" : "muted"}>
            {data.status === "active" ? "Active" : "Archivée"}
          </Badge>
        }
      />

      <SubTabs<CampaignTab>
        label="Sections de la campagne"
        value={tab}
        onChange={changeTab}
        tabs={[
          { id: "contenu", label: "Contenu" },
          { id: "public", label: "Public" },
          { id: "planning", label: "Planning" },
          { id: "validation", label: "Validation" },
          { id: "resultats", label: "Résultats" },
        ]}
      />

      {tab === "contenu" && <CampaignContent campaign={data} onChange={replace} />}
      {tab === "public" && <CampaignAudience campaign={data} onChange={reload} />}
      {tab === "planning" && <CampaignSchedule campaign={data} onChange={reload} />}
      {tab === "validation" && <CampaignValidation campaign={data} onChange={reload} />}
      {tab === "resultats" && <CampaignResults campaignId={campaignId} />}
    </div>
  );
}
