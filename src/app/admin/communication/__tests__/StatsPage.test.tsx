import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StatsPage } from "../StatsPage";
import { StatsView } from "../StatsView";
import { campaign, mockApi, stats, totals, wave } from "./helpers";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("StatsView", () => {
  it("emploie des libellés honnêtes", () => {
    render(<StatsView stats={stats()} />);

    expect(screen.getAllByText("Acceptés par Gmail").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Clics filtrés").length).toBeGreaterThan(0);
    expect(screen.queryByText(/délivr/i)).toBeNull();
    expect(screen.queryByText(/\blus?\b/i)).toBeNull();
  });

  it("affiche les clics bruts et filtrés par lien", () => {
    render(<StatsView stats={stats()} />);

    const row = screen.getByText("Billetterie").closest("tr");
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByText("30")).toBeInTheDocument();
    expect(within(row as HTMLElement).getByText("18")).toBeInTheDocument();
  });

  it("cache les chargements détectés tant que le pixel n'est pas mesurable", () => {
    render(<StatsView stats={stats({ opensMeasurable: null })} />);
    expect(screen.queryByText(/Chargements détectés/)).toBeNull();
  });

  it("indique le dénominateur des chargements détectés", () => {
    render(
      <StatsView
        stats={stats({
          opensMeasurable: 40,
          byVariant: [
            {
              variantName: "Clubs",
              campaignName: "Sucy Dansant 2027",
              totals: totals({ accepted: 50 }),
              clicksFiltered: 12,
              opensDetected: 9,
            },
          ],
        })}
      />
    );
    expect(screen.getByText(/sur 40 mesurables/)).toBeInTheDocument();
  });

  it("dessine la courbe quotidienne en SVG décrit pour les lecteurs d'écran", () => {
    render(<StatsView stats={stats()} />);

    const chart = screen.getByRole("img", {
      name: /Courbe quotidienne du 2027-03-02 au 2027-03-03/,
    });
    expect(chart.tagName.toLowerCase()).toBe("svg");
    expect(chart.querySelectorAll("polyline").length).toBe(2);
  });

  it("affiche la campagne à côté de la version quand aucune campagne n'est filtrée", () => {
    render(<StatsView stats={stats()} showCampaign />);
    const row = screen.getByText("Clubs").closest("tr") as HTMLElement;
    expect(within(row).getByText("Sucy Dansant 2027")).toBeInTheDocument();
  });

  it("n'affiche pas la campagne quand une campagne est choisie", () => {
    render(<StatsView stats={stats()} />);
    expect(screen.queryByText("Sucy Dansant 2027")).toBeNull();
  });

  it("liste les visites par lien de relais", () => {
    render(<StatsView stats={stats()} />);
    expect(screen.getByText("Club des Aînés")).toBeInTheDocument();
    expect(screen.getByText("6 visites")).toBeInTheDocument();
  });
});

describe("StatsPage", () => {
  it("recharge les chiffres quand on choisit une campagne puis une vague", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /campaigns": [{ ...campaign(), variants: 1, waves: 1 }],
      "GET /campaigns/3": campaign({
        waves_: [{ ...wave(), recipients: 10 }],
      }),
      "GET /stats": stats(),
    });
    render(<StatsPage />);

    await screen.findByTestId("stats-view");
    await user.selectOptions(screen.getByLabelText("Campagne"), "3");
    await screen.findByRole("option", { name: "Vague 1" });
    await user.selectOptions(screen.getByLabelText("Vague"), "7");

    const statsCalls = calls
      .filter((call) => call.path.startsWith("/stats"))
      .map((call) => call.path);
    expect(statsCalls).toContain("/stats");
    expect(statsCalls).toContain("/stats?campaignId=3");
    expect(statsCalls).toContain("/stats?campaignId=3&waveId=7");
  });
});
