import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TemplateInfo } from "@/lib/communication/api-types";
import { CampaignContent } from "../CampaignContent";
import { TemplatesPage } from "../TemplatesPage";
import { campaign, mockApi, settings, writes } from "./helpers";

afterEach(() => {
  vi.unstubAllGlobals();
});

const template: TemplateInfo = {
  key: "invitation-club",
  name: "Invitation — clubs",
  description: "Invitation au Sucy Dansant pour les clubs.",
  fields: [
    {
      key: "intro",
      label: "Texte d'introduction",
      kind: "multiline",
      maxLength: 400,
      defaultValue: "Bonjour à tous,",
    },
    {
      key: "date",
      label: "Date de l'événement",
      kind: "text",
      maxLength: 60,
      defaultValue: "samedi 20 mars 2027",
    },
  ],
  links: [
    {
      key: "billetterie",
      label: "Lien de la billetterie",
      defaultUrl: "https://example.org/billets",
    },
  ],
  defaultSubject: "Venez danser avec nous",
  defaultPreheader: "Le thé dansant de l'Harmonie",
};

const baseRoutes = {
  "GET /templates": [template],
  "GET /settings": settings(),
  "GET /contacts": {
    items: [],
    total: 0,
    page: 1,
    pageSize: 50,
    tags: [{ tag: "club", count: 10 }],
  },
  "POST /templates/preview": { html: "<p>Bonjour à tous,</p>", text: "Bonjour à tous," },
};

describe("CampaignContent", () => {
  it("invite à ajouter une première version", async () => {
    mockApi(baseRoutes);
    render(<CampaignContent campaign={campaign()} onChange={vi.fn()} />);

    expect(await screen.findByText(/Aucune version/)).toBeInTheDocument();
  });

  it("propose les champs du modèle, les liens et un aperçu sans aucun droit", async () => {
    const user = userEvent.setup();
    mockApi(baseRoutes);
    render(<CampaignContent campaign={campaign()} onChange={vi.fn()} />);

    await user.click(await screen.findByRole("button", { name: "Ajouter une version" }));

    expect(await screen.findByLabelText("Texte d'introduction")).toHaveValue("Bonjour à tous,");
    expect(screen.getByLabelText("Date de l'événement")).toHaveValue("samedi 20 mars 2027");
    expect(screen.getByLabelText("Lien de la billetterie")).toHaveValue(
      "https://example.org/billets"
    );
    expect(screen.getByLabelText("Objet")).toHaveValue("Venez danser avec nous");
    expect(screen.getByLabelText("Nom d'expéditeur")).toHaveValue(
      "Les Amis de l'Harmonie de Sucy-en-Brie"
    );

    const frame = await screen.findByTitle("Aperçu du message");
    await waitFor(() => expect(frame).toHaveAttribute("srcdoc", "<p>Bonjour à tous,</p>"));
    expect(frame).toHaveAttribute("sandbox", "");
  });

  it("bascule l'aperçu entre 600 et 375 px", async () => {
    const user = userEvent.setup();
    mockApi(baseRoutes);
    render(<CampaignContent campaign={campaign()} onChange={vi.fn()} />);

    await user.click(await screen.findByRole("button", { name: "Ajouter une version" }));
    const frame = await screen.findByTitle("Aperçu du message");
    expect(frame).toHaveStyle({ width: "600px" });
    await user.click(screen.getByRole("button", { name: /Téléphone/ }));
    expect(frame).toHaveStyle({ width: "375px" });
  });

  it("refuse un lien qui ne commence pas par http(s) et n'enregistre rien", async () => {
    const user = userEvent.setup();
    const calls = mockApi(baseRoutes);
    render(<CampaignContent campaign={campaign()} onChange={vi.fn()} />);

    await user.click(await screen.findByRole("button", { name: "Ajouter une version" }));
    await user.type(await screen.findByLabelText("Nom de la version"), "Clubs");
    const link = screen.getByLabelText("Lien de la billetterie");
    await user.clear(link);
    await user.type(link, "javascript:alert(1)");

    expect(screen.getByText("L'adresse doit commencer par https://")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Enregistrer la version" })).toBeDisabled();
    // L'aperçu est un POST de lecture : seules les vraies écritures comptent.
    expect(writes(calls).filter((call) => call.path !== "/templates/preview")).toHaveLength(0);
  });

  it("enregistre une nouvelle version avec ses champs, liens et segment", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const created = campaign({ variants: 1 });
    const calls = mockApi({ ...baseRoutes, "POST /campaigns/3/variants": created });
    render(<CampaignContent campaign={campaign()} onChange={onChange} />);

    await user.click(await screen.findByRole("button", { name: "Ajouter une version" }));
    await user.type(await screen.findByLabelText("Nom de la version"), "Clubs");
    await user.selectOptions(
      screen.getByLabelText("Ajouter une étiquette : Doit avoir toutes ces étiquettes"),
      "club"
    );
    await user.click(screen.getByRole("button", { name: "Enregistrer la version" }));

    await waitFor(() => expect(onChange).toHaveBeenCalledWith(created));
    expect(writes(calls)[0].body).toEqual({
      name: "Clubs",
      templateKey: "invitation-club",
      subject: "Venez danser avec nous",
      preheader: "Le thé dansant de l'Harmonie",
      fields: { intro: "Bonjour à tous,", date: "samedi 20 mars 2027" },
      links: { billetterie: "https://example.org/billets" },
      senderName: "Les Amis de l'Harmonie de Sucy-en-Brie",
      segment: { tagsAll: ["club"] },
      priority: 1,
    });
  });
});

describe("TemplatesPage", () => {
  it("affiche l'aperçu d'un modèle avec ses valeurs par défaut", async () => {
    const user = userEvent.setup();
    const calls = mockApi({ ...baseRoutes });
    render(<TemplatesPage />);

    await user.click(await screen.findByRole("button", { name: /Aperçu/ }));

    const frame = await screen.findByTitle("Aperçu du modèle Invitation — clubs");
    await waitFor(() => expect(frame).toHaveAttribute("srcdoc", "<p>Bonjour à tous,</p>"));
    expect(calls.find((call) => call.path === "/templates/preview")?.body).toEqual({
      templateKey: "invitation-club",
      preheader: "Le thé dansant de l'Harmonie",
      fields: { intro: "Bonjour à tous,", date: "samedi 20 mars 2027" },
      links: { billetterie: "https://example.org/billets" },
    });
  });
});
