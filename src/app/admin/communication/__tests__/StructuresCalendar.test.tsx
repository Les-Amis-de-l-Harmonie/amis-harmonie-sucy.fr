import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StructureDetail, StructureSummary } from "@/lib/communication/api-types";
import { CalendarPage } from "../CalendarPage";
import { StructuresPage } from "../StructuresPage";
import { mockApi, writes } from "./helpers";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const structure: StructureSummary = {
  id: 4,
  name: "Club des Aînés",
  shortName: null,
  kind: "seniors",
  city: "Sucy-en-Brie",
  distanceKm: 2,
  priority: "A",
  pipelineStatus: "a_contacter",
  nextAction: "Appeler la présidente",
  nextActionAt: "2026-12-20",
  ownerName: "Maxime",
  email: "club@example.org",
  phone: null,
  relaySlug: "club-aines",
  relayVisits: 6,
  participants: { "2025": 12, "2026": 15 },
};

const detail: StructureDetail = {
  ...structure,
  styles: null,
  website: null,
  relayTargetUrl: null,
  notes: null,
  ownerUserId: null,
  actions: [
    {
      id: 1,
      kind: "appel",
      summary: "Premier échange, intéressés.",
      doneAt: "2026-11-30T10:00:00Z",
      userName: "Maxime",
    },
  ],
};

describe("StructuresPage", () => {
  it("liste les structures avec leur statut", async () => {
    mockApi({ "GET /structures": [structure] });
    render(<StructuresPage />);

    expect(await screen.findByText("Club des Aînés")).toBeInTheDocument();
    const row = screen.getByText("Club des Aînés").closest("tr") as HTMLElement;
    expect(within(row).getByText("À contacter")).toBeInTheDocument();
  });

  it("change le statut d'une structure depuis la vue pipeline, sans glisser-déposer", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /structures": [structure],
      "PATCH /structures/4": { ...detail, pipelineStatus: "contacte" },
    });
    render(<StructuresPage />);

    await screen.findByText("Club des Aînés");
    await user.click(screen.getByRole("tab", { name: "Pipeline" }));
    const pipeline = await screen.findByTestId("pipeline");
    expect(within(pipeline).getAllByRole("region")).toHaveLength(8);

    await user.selectOptions(
      within(pipeline).getByLabelText("Statut de Club des Aînés"),
      "contacte"
    );

    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]).toEqual({
      method: "PATCH",
      path: "/structures/4",
      body: { pipelineStatus: "contacte" },
    });
  });

  it("ouvre la fiche : lien de relais copiable, visites, participations et actions", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    mockApi({ "GET /structures": [structure], "GET /structures/4": detail });
    render(<StructuresPage />);

    await user.click(
      await screen.findByRole("button", { name: "Ouvrir la fiche de Club des Aînés" })
    );
    const sheet = await screen.findByRole("dialog");

    expect(
      await within(sheet).findByText("https://amis-harmonie-sucy.fr/r/club-aines")
    ).toBeInTheDocument();
    expect(within(sheet).getByText("6 visites via ce lien.")).toBeInTheDocument();
    expect(within(sheet).getByText(/15 personnes/)).toBeInTheDocument();
    expect(within(sheet).getByText("Premier échange, intéressés.")).toBeInTheDocument();

    await user.click(within(sheet).getByRole("button", { name: "Copier le lien" }));
    await waitFor(() => expect(within(sheet).getByText("Copié")).toBeInTheDocument());
    expect(writeText).toHaveBeenCalledWith("https://amis-harmonie-sucy.fr/r/club-aines");
  });

  it("ajoute une action CRM", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /structures": [structure],
      "GET /structures/4": detail,
      "POST /structures/4/actions": detail,
    });
    render(<StructuresPage />);

    await user.click(
      await screen.findByRole("button", { name: "Ouvrir la fiche de Club des Aînés" })
    );
    const sheet = await screen.findByRole("dialog");
    await user.type(
      await within(sheet).findByLabelText("Résumé"),
      "Mail envoyé avec le lien de relais"
    );
    await user.click(within(sheet).getByRole("button", { name: "Ajouter l'action" }));

    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0].body).toMatchObject({
      kind: "note",
      summary: "Mail envoyé avec le lien de relais",
    });
  });
});

describe("CalendarPage", () => {
  it("affiche les éléments cliquables du mois courant dans la grille", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-03-10T10:00:00Z"));
    const calls = mockApi({
      "GET /calendar": [
        {
          date: "2027-03-02T09:00:00Z",
          kind: "vague",
          title: "Vague 1",
          status: "approved",
          href: "/admin/communication/campagnes/3#validation",
        },
        {
          date: "2027-03-15T08:00:00Z",
          kind: "action_crm",
          title: "Relancer le Club",
          status: "a_contacter",
          href: "/admin/communication/structures#4",
        },
      ],
    });
    render(<CalendarPage />);

    const link = await screen.findByRole("link", { name: "Vague 1" });
    expect(link).toHaveAttribute("href", "/admin/communication/campagnes/3#validation");
    expect(screen.getByRole("link", { name: "Relancer le Club" })).toBeInTheDocument();
    expect(screen.getByRole("grid", { name: "mars 2027" })).toBeInTheDocument();
    expect(calls[0].path).toContain("/calendar?from=2027-02-28T23%3A00%3A00.000Z");
  });

  it("passe en liste et change de mois", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-03-10T10:00:00Z"));
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /calendar": [
        {
          date: "2027-03-02T09:00:00Z",
          kind: "vague",
          title: "Vague 1",
          status: "approved",
          href: "/x",
        },
      ],
    });
    render(<CalendarPage />);

    await screen.findByRole("link", { name: "Vague 1" });
    await user.click(screen.getByRole("tab", { name: "Liste" }));
    expect(screen.queryByRole("grid")).toBeNull();
    expect(screen.getByText("Vague")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Mois suivant" }));
    await waitFor(() => expect(calls.length).toBe(2));
    expect(screen.getByRole("heading", { name: "avril 2027" })).toBeInTheDocument();
    expect(await screen.findByText("Rien de prévu ce mois-ci.")).toBeInTheDocument();
  });
});
