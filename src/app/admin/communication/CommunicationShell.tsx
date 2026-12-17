"use client";

import {
  CalendarDays,
  FileText,
  LayoutDashboard,
  Megaphone,
  Settings,
  Sparkles,
  Users,
  Building2,
  BarChart3,
} from "lucide-react";
import type { ComponentType } from "react";
import { cn } from "@/lib/utils";
import { HIDDEN_SCROLLBAR, useRevealActive } from "./CommonParts";
import type { CommSection } from "@/lib/communication/api-types";
import { COMM_ROOT } from "./communication-client";
import { OverviewPage } from "./OverviewPage";
import { CampaignsPage } from "./CampaignsPage";
import { CampaignPage } from "./CampaignPage";
import { CalendarPage } from "./CalendarPage";
import { ContactsPage } from "./ContactsPage";
import { StructuresPage } from "./StructuresPage";
import { TemplatesPage } from "./TemplatesPage";
import { StatsPage } from "./StatsPage";
import { SettingsPage } from "./SettingsPage";

interface TabDef {
  section: CommSection;
  href: string;
  label: string;
  icon: ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;
}

export const COMM_TABS: TabDef[] = [
  { section: "overview", href: COMM_ROOT, label: "Vue d'ensemble", icon: LayoutDashboard },
  { section: "campagnes", href: `${COMM_ROOT}/campagnes`, label: "Campagnes", icon: Megaphone },
  {
    section: "calendrier",
    href: `${COMM_ROOT}/calendrier`,
    label: "Calendrier",
    icon: CalendarDays,
  },
  { section: "contacts", href: `${COMM_ROOT}/contacts`, label: "Contacts", icon: Users },
  { section: "structures", href: `${COMM_ROOT}/structures`, label: "Structures", icon: Building2 },
  { section: "modeles", href: `${COMM_ROOT}/modeles`, label: "Modèles", icon: FileText },
  {
    section: "statistiques",
    href: `${COMM_ROOT}/statistiques`,
    label: "Statistiques",
    icon: BarChart3,
  },
  { section: "reglages", href: `${COMM_ROOT}/reglages`, label: "Réglages", icon: Settings },
];

/** La page « Campagne » est un enfant de l'onglet « Campagnes ». */
function activeTab(section: CommSection): CommSection {
  return section === "campagne" ? "campagnes" : section;
}

function SectionBody({ section, id }: { section: CommSection; id?: number }) {
  switch (section) {
    case "overview":
      return <OverviewPage />;
    case "campagnes":
      return <CampaignsPage />;
    case "campagne":
      return id ? <CampaignPage campaignId={id} /> : <CampaignsPage />;
    case "calendrier":
      return <CalendarPage />;
    case "contacts":
      return <ContactsPage />;
    case "structures":
      return <StructuresPage />;
    case "modeles":
      return <TemplatesPage />;
    case "statistiques":
      return <StatsPage />;
    case "reglages":
      return <SettingsPage />;
  }
}

export function CommunicationShell({ section, id }: { section: CommSection; id?: number }) {
  const current = activeTab(section);
  const navRef = useRevealActive<HTMLElement>(current);
  return (
    <div className="space-y-5" data-testid="communication-shell">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-primary-dark">
          <Sparkles className="h-5 w-5 text-white" aria-hidden="true" />
        </div>
        <div>
          <h1 className="text-2xl font-bold leading-tight text-foreground sm:text-3xl">
            Communication
          </h1>
          <p className="text-sm text-muted-foreground">
            Campagnes, contacts et structures de l&apos;association.
          </p>
        </div>
      </div>

      <nav
        ref={navRef}
        aria-label="Sections de la communication"
        className={cn("-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0", HIDDEN_SCROLLBAR)}
      >
        <ul className="flex min-w-max gap-1 border-b border-border">
          {COMM_TABS.map((tab) => {
            const active = tab.section === current;
            return (
              <li key={tab.section}>
                <a
                  href={tab.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "-mb-px flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-medium whitespace-nowrap transition-colors",
                    active
                      ? "border-primary text-foreground"
                      : "border-transparent text-muted-foreground hover:text-foreground"
                  )}
                >
                  <tab.icon className="h-4 w-4" aria-hidden="true" />
                  {tab.label}
                </a>
              </li>
            );
          })}
        </ul>
      </nav>

      <SectionBody section={section} id={id} />
    </div>
  );
}
