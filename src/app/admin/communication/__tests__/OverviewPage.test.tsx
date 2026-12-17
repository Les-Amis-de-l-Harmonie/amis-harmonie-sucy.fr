import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OverviewPage } from "../OverviewPage";
import { json, mockApi, overview, settings, writes } from "./helpers";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("OverviewPage", () => {
  it("annonce le mode Désactivé sans ambiguïté", async () => {
    mockApi({ "GET /overview": overview() });
    render(<OverviewPage />);

    const banner = await screen.findByTestId("mode-banner");
    expect(banner).toHaveAttribute("data-mode", "off");
    expect(banner).toHaveTextContent("Désactivé : aucun e-mail ne part");
  });

  it("signale quand le mode effectif diffère du mode choisi", async () => {
    mockApi({ "GET /overview": overview({ mode: "on", effectiveMode: "off" }) });
    render(<OverviewPage />);

    const banner = await screen.findByTestId("mode-banner");
    expect(banner).toHaveTextContent("Mode choisi : Activé. Mode réellement appliqué : Désactivé");
  });

  it("affiche les compteurs honnêtes, sans « délivré » ni « lu »", async () => {
    mockApi({ "GET /overview": overview() });
    render(<OverviewPage />);

    await screen.findByTestId("mode-banner");
    expect(screen.getByText("Acceptés par Gmail")).toBeInTheDocument();
    expect(screen.getByText("Clics filtrés")).toBeInTheDocument();
    expect(screen.queryByText(/délivr/i)).toBeNull();
    expect(screen.queryByText(/\blus?\b/i)).toBeNull();
  });

  it("n'affiche pas les ouvertures quand le pixel est désactivé (null)", async () => {
    mockApi({ "GET /overview": overview({ opens: null }) });
    render(<OverviewPage />);

    await screen.findByTestId("mode-banner");
    expect(screen.queryByText("Chargements détectés")).toBeNull();
  });

  it("affiche les chargements détectés avec leur dénominateur", async () => {
    mockApi({ "GET /overview": overview({ opens: { detected: 12, measurable: 40 } }) });
    render(<OverviewPage />);

    await screen.findByText("Chargements détectés");
    expect(screen.getByText("sur 40 mesurables")).toBeInTheDocument();
  });

  it("liste les vagues à décider, les alertes et les actions CRM dues", async () => {
    mockApi({
      "GET /overview": overview({
        nextWaves: [
          {
            id: 7,
            campaignId: 3,
            campaignName: "Sucy Dansant 2027",
            name: "Vague 1",
            kind: "principale",
            status: "tested",
            scheduledAt: "2027-03-02T09:00:00Z",
            deadlineAt: null,
            recipients: 80,
            parentWaveId: null,
            blockReason: null,
          },
        ],
        alerts: [
          {
            level: "warning",
            message: "Gmail est déconnecté.",
            href: "/admin/communication/reglages",
          },
        ],
        structuresDue: [
          {
            id: 4,
            name: "Club des Aînés",
            shortName: null,
            kind: "seniors",
            city: null,
            distanceKm: null,
            priority: "A",
            pipelineStatus: "a_contacter",
            nextAction: "Relancer par e-mail",
            nextActionAt: "2026-12-20",
            ownerName: null,
            email: null,
            phone: null,
            relaySlug: null,
            relayVisits: 0,
            participants: {},
          },
        ],
      }),
    });
    render(<OverviewPage />);

    expect(await screen.findByText("Vague 1")).toBeInTheDocument();
    expect(screen.getByText("Testée")).toBeInTheDocument();
    expect(screen.getByText("80 destinataires")).toBeInTheDocument();
    expect(screen.getByText("Gmail est déconnecté.")).toBeInTheDocument();
    expect(screen.getByText("Relancer par e-mail")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Vague 1/ })).toHaveAttribute(
      "href",
      "/admin/communication/campagnes/3#validation"
    );
  });

  it("montre une erreur avec un bouton Réessayer", async () => {
    const calls = mockApi({ "GET /overview": () => json({ error: "Accès refusé." }, 403) });
    render(<OverviewPage />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Accès refusé.");
    expect(calls.filter((call) => call.path === "/overview")).toHaveLength(1);
  });

  it("affiche le bandeau rouge « Connexion Gmail à refaire » avec le lien Connecter", async () => {
    mockApi({
      "GET /overview": overview(),
      "GET /settings": settings({
        gmail: {
          configured: true,
          connected: true,
          accountEmail: "communication@example.org",
          connectedAt: "2026-12-10T10:00:00Z",
          authFailedAt: "2026-12-16T08:30:00Z",
        },
      }),
    });
    render(<OverviewPage />);

    const banner = await screen.findByTestId("gmail-auth-failed");
    expect(banner).toHaveTextContent("Connexion Gmail à refaire");
    expect(within(banner).getByRole("link", { name: "Connecter Gmail" })).toHaveAttribute(
      "href",
      "/api/admin/communication/gmail/connect"
    );
  });

  it("n'affiche pas ce bandeau quand la connexion est saine", async () => {
    mockApi({ "GET /overview": overview(), "GET /settings": settings() });
    render(<OverviewPage />);
    await screen.findByTestId("mode-banner");
    expect(screen.queryByTestId("gmail-auth-failed")).toBeNull();
  });

  it("l'arrêt d'urgence demande une confirmation, puis appelle /stop", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /overview": overview({ mode: "on", effectiveMode: "on" }),
      "POST /stop": { pausedWaves: 2 },
    });
    render(<OverviewPage />);

    await screen.findByTestId("mode-banner");
    await user.click(screen.getByRole("button", { name: "Arrêt d'urgence" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(writes(calls)).toHaveLength(0);

    await user.click(within(dialog).getByRole("button", { name: "Oui, tout arrêter" }));

    await waitFor(() => expect(screen.getByText(/2 vagues mises en pause/)).toBeInTheDocument());
    expect(writes(calls)).toEqual([{ method: "POST", path: "/stop", body: undefined }]);
  });

  it("annuler l'arrêt d'urgence n'appelle rien", async () => {
    const user = userEvent.setup();
    const calls = mockApi({ "GET /overview": overview() });
    render(<OverviewPage />);

    await screen.findByTestId("mode-banner");
    await user.click(screen.getByRole("button", { name: "Arrêt d'urgence" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Annuler" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(writes(calls)).toHaveLength(0);
  });
});
