"use client";

import type { ReactNode } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/app/components/ui/card";
import type { CommStats, SendTotals } from "@/lib/communication/api-types";
import { formatDateTime, formatNumber, percent } from "./communication-client";
import { EmptyLine, StatCard } from "./CommonParts";

/** Libellés honnêtes : on ne sait pas si un message a été « délivré » ni « lu ». */
export function TotalsGrid({ totals, extra }: { totals: SendTotals; extra?: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="totals-grid">
        <StatCard label="Prévus" value={formatNumber(totals.planned)} />
        <StatCard label="En attente" value={formatNumber(totals.pending)} />
        <StatCard label="Acceptés par Gmail" value={formatNumber(totals.accepted)} />
        <StatCard
          label="Refusés"
          value={formatNumber(totals.refused)}
          tone={totals.refused > 0 ? "warning" : undefined}
        />
        <StatCard label="Exclus" value={formatNumber(totals.excluded)} />
        <StatCard
          label="À vérifier"
          value={formatNumber(totals.uncertain)}
          tone={totals.uncertain > 0 ? "destructive" : undefined}
          hint={totals.uncertain > 0 ? "Résultat incertain : à trancher à la main." : undefined}
        />
        <StatCard label="Expirés" value={formatNumber(totals.expired)} />
        {extra}
      </div>
      <p className="text-xs text-muted-foreground">
        « Accepté par Gmail » veut dire que Gmail a pris le message en charge ; on ne sait pas
        s&apos;il est arrivé dans la boîte du destinataire.
      </p>
    </div>
  );
}

interface Series {
  key: string;
  label: string;
  color: string;
  values: (number | null)[];
}

/** Courbe quotidienne en SVG, sans dépendance. */
export function DailyChart({ daily }: { daily: CommStats["daily"] }) {
  if (daily.length === 0) return <EmptyLine>Aucune donnée quotidienne pour le moment.</EmptyLine>;

  const series: Series[] = [
    {
      key: "accepted",
      label: "Acceptés par Gmail",
      color: "#2563eb",
      values: daily.map((d) => d.accepted),
    },
    {
      key: "clicks",
      label: "Clics filtrés",
      color: "#16a34a",
      values: daily.map((d) => d.clicksFiltered),
    },
  ];
  if (daily.some((d) => d.opensDetected !== null)) {
    series.push({
      key: "opens",
      label: "Chargements détectés",
      color: "#d97706",
      values: daily.map((d) => d.opensDetected),
    });
  }

  const width = 600;
  const height = 200;
  const pad = { left: 36, right: 8, top: 10, bottom: 24 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const max = Math.max(1, ...series.flatMap((s) => s.values.map((v) => v ?? 0)));
  const x = (index: number) =>
    pad.left + (daily.length === 1 ? innerW / 2 : (index / (daily.length - 1)) * innerW);
  const y = (value: number) => pad.top + innerH - (value / max) * innerH;
  const ticks = [0, Math.round(max / 2), max];
  const description = series
    .map((s) => `${s.label} : ${s.values.map((v) => v ?? 0).join(", ")}`)
    .join(". ");

  return (
    <div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Courbe quotidienne du ${daily[0].day} au ${daily[daily.length - 1].day}. ${description}`}
        className="h-auto w-full"
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={y(tick)}
              y2={y(tick)}
              stroke="currentColor"
              strokeOpacity={0.12}
            />
            <text
              x={pad.left - 4}
              y={y(tick) + 3}
              textAnchor="end"
              fontSize={10}
              fill="currentColor"
              fillOpacity={0.6}
            >
              {tick}
            </text>
          </g>
        ))}
        {series.map((s) => {
          const points = s.values
            .map((value, index) => (value === null ? null : `${x(index)},${y(value)}`))
            .filter((point): point is string => point !== null)
            .join(" ");
          return (
            <g key={s.key}>
              <polyline points={points} fill="none" stroke={s.color} strokeWidth={2} />
              {s.values.map((value, index) =>
                value === null ? null : (
                  <circle key={index} cx={x(index)} cy={y(value)} r={2.5} fill={s.color} />
                )
              )}
            </g>
          );
        })}
        <text x={pad.left} y={height - 6} fontSize={10} fill="currentColor" fillOpacity={0.6}>
          {daily[0].day}
        </text>
        <text
          x={width - pad.right}
          y={height - 6}
          textAnchor="end"
          fontSize={10}
          fill="currentColor"
          fillOpacity={0.6}
        >
          {daily[daily.length - 1].day}
        </text>
      </svg>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {series.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5">
            <span
              className="inline-block h-2 w-4 rounded-full"
              style={{ backgroundColor: s.color }}
              aria-hidden="true"
            />
            {s.label}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Le serveur renvoie une ligne par lien de chaque version figée : un même lien (« YouTube »)
 * revient donc pour chaque version et chaque vague. On additionne par clé de lien.
 */
export function mergeLinks(links: CommStats["byLink"]): CommStats["byLink"] {
  const merged = new Map<string, CommStats["byLink"][number]>();
  for (const link of links) {
    const key = `${link.linkKey}|${link.label}`;
    const known = merged.get(key);
    if (known) {
      known.raw += link.raw;
      known.filtered += link.filtered;
    } else {
      merged.set(key, { ...link });
    }
  }
  return [...merged.values()];
}

export function StatsView({
  stats,
  showCampaign = false,
}: {
  stats: CommStats;
  /** Vrai quand aucune campagne n'est filtrée : deux campagnes peuvent avoir des versions homonymes. */
  showCampaign?: boolean;
}) {
  const links = mergeLinks(stats.byLink);
  return (
    <div className="space-y-5" data-testid="stats-view">
      <TotalsGrid
        totals={stats.totals}
        extra={
          <>
            <StatCard label="Désinscriptions" value={formatNumber(stats.unsubscribes)} />
            {stats.opensMeasurable !== null && (
              <StatCard
                label="Chargements détectés"
                value={formatNumber(
                  stats.byVariant.reduce((sum, v) => sum + (v.opensDetected ?? 0), 0)
                )}
                hint={`sur ${formatNumber(stats.opensMeasurable)} mesurables (images chargées, pas une lecture certaine)`}
              />
            )}
          </>
        }
      />

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Par version du message</CardTitle>
        </CardHeader>
        <CardContent>
          {stats.byVariant.length === 0 ? (
            <EmptyLine>Aucune version envoyée pour le moment.</EmptyLine>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-muted-foreground">
                    <th className="px-2 py-2 font-medium">Version</th>
                    <th className="px-2 py-2 text-right font-medium">Acceptés par Gmail</th>
                    <th className="px-2 py-2 text-right font-medium">Clics filtrés</th>
                    {stats.opensMeasurable !== null && (
                      <th className="px-2 py-2 text-right font-medium">Chargements détectés</th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {stats.byVariant.map((row) => (
                    <tr
                      key={`${row.campaignName}|${row.variantName}`}
                      className="border-b border-border last:border-0"
                    >
                      <td className="px-2 py-2 font-medium">
                        {row.variantName}
                        {showCampaign && (
                          <span className="block text-xs font-normal text-muted-foreground">
                            {row.campaignName}
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">
                        {formatNumber(row.totals.accepted)}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">
                        {formatNumber(row.clicksFiltered)}
                        {row.totals.accepted > 0 && (
                          <span className="ml-1 text-xs text-muted-foreground">
                            ({percent(row.clicksFiltered, row.totals.accepted)})
                          </span>
                        )}
                      </td>
                      {stats.opensMeasurable !== null && (
                        <td className="px-2 py-2 text-right tabular-nums">
                          {row.opensDetected === null ? "—" : formatNumber(row.opensDetected)}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Par lien</CardTitle>
        </CardHeader>
        <CardContent>
          {links.length === 0 ? (
            <EmptyLine>Aucun clic enregistré pour le moment.</EmptyLine>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-muted-foreground">
                    <th className="px-2 py-2 font-medium">Lien</th>
                    <th className="px-2 py-2 text-right font-medium">Clics bruts</th>
                    <th className="px-2 py-2 text-right font-medium">Clics filtrés</th>
                  </tr>
                </thead>
                <tbody>
                  {links.map((row) => (
                    <tr key={row.linkKey} className="border-b border-border last:border-0">
                      <td className="px-2 py-2">{row.label}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{formatNumber(row.raw)}</td>
                      <td className="px-2 py-2 text-right tabular-nums">
                        {formatNumber(row.filtered)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            Les clics filtrés écartent les robots et antivirus connus. Aucun clic n&apos;est
            rattaché à une personne.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Courbe quotidienne</CardTitle>
        </CardHeader>
        <CardContent>
          <DailyChart daily={stats.daily} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Liens de relais (structures)</CardTitle>
        </CardHeader>
        <CardContent>
          {stats.relays.length === 0 ? (
            <EmptyLine>Aucune visite via un lien de relais.</EmptyLine>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {stats.relays.map((relay) => (
                <li key={relay.structureId} className="flex items-center justify-between py-2">
                  <span>{relay.name}</span>
                  <span className="tabular-nums text-muted-foreground">
                    {formatNumber(relay.visits)} visite{relay.visits > 1 ? "s" : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        Chiffres calculés le {formatDateTime(stats.generatedAt)}.
      </p>
    </div>
  );
}
