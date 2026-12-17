import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminCommunicationPage } from "../../pages";
import { mockApi, overview } from "./helpers";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AdminCommunicationPage", () => {
  it("affiche « Accès réservé » sans aucun appel API pour un non-opérateur", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    render(
      <AdminCommunicationPage
        email="admin@example.org"
        role="SUPER_ADMIN"
        section="overview"
        isOperator={false}
      />
    );

    expect(await screen.findByText("Accès réservé")).toBeInTheDocument();
    expect(screen.queryByTestId("communication-shell")).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("affiche la coquille et la vue d'ensemble pour un opérateur", async () => {
    mockApi({ "GET /overview": overview() });
    render(
      <AdminCommunicationPage
        email="maxime@example.org"
        role="SUPER_ADMIN"
        section="overview"
        isOperator
      />
    );

    expect(await screen.findByTestId("communication-shell")).toBeInTheDocument();
    expect(await screen.findByTestId("mode-banner")).toBeInTheDocument();
  });

  it("propose les huit sections et marque la section courante", async () => {
    mockApi({ "GET /campaigns": [] });
    render(
      <AdminCommunicationPage
        email="maxime@example.org"
        role="SUPER_ADMIN"
        section="campagnes"
        isOperator
      />
    );

    const nav = await screen.findByRole("navigation", { name: "Sections de la communication" });
    const links = Array.from(nav.querySelectorAll("a"));
    expect(links.map((link) => link.textContent)).toEqual([
      "Vue d'ensemble",
      "Campagnes",
      "Calendrier",
      "Contacts",
      "Structures",
      "Modèles",
      "Statistiques",
      "Réglages",
    ]);
    expect(links.filter((link) => link.getAttribute("aria-current") === "page")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Campagnes" })).toHaveAttribute("aria-current", "page");
    expect(await screen.findByText(/Aucune campagne pour le moment/)).toBeInTheDocument();
  });

  it("la page d'une campagne garde l'onglet Campagnes actif", async () => {
    mockApi({
      "GET /campaigns/3": {
        id: 3,
        name: "Sucy Dansant 2027",
        eventId: null,
        eventTitle: null,
        goalText: null,
        status: "active",
        variants: 0,
        waves: 0,
        totals: {
          planned: 0,
          pending: 0,
          accepted: 0,
          refused: 0,
          excluded: 0,
          uncertain: 0,
          expired: 0,
        },
        clicksFiltered: 0,
        updatedAt: "2026-12-17T09:00:00Z",
        variants_: [],
        waves_: [],
        exclusions: 0,
      },
      "GET /templates": [],
      "GET /settings": {},
      "GET /contacts": { items: [], total: 0, page: 1, pageSize: 50, tags: [] },
    });
    render(
      <AdminCommunicationPage
        email="maxime@example.org"
        role="SUPER_ADMIN"
        section="campagne"
        id={3}
        isOperator
      />
    );

    expect(await screen.findByRole("heading", { name: "Sucy Dansant 2027" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Campagnes" })).toHaveAttribute("aria-current", "page");
  });
});
