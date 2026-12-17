import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CampaignAudience } from "../CampaignAudience";
import { CampaignSchedule } from "../CampaignSchedule";
import { ContactsPage } from "../ContactsPage";
import { parseGmailReturn } from "../GmailBanners";
import { SettingsPage } from "../SettingsPage";
import { campaign, json, mockApi, settings, wave, writes } from "./helpers";

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

const contactList = {
  items: [
    {
      id: 1,
      email: "claire@example.test",
      firstName: "Claire",
      lastName: "Martin",
      tags: [],
      newsletter: "granted",
      tracking: "active",
      suppressed: null,
      source: null,
      lastInteractionAt: null,
    },
  ],
  total: 1,
  page: 1,
  pageSize: 50,
  tags: [{ tag: "club", count: 1 }],
};

const connectedGmail = {
  configured: true,
  connected: true,
  accountEmail: "communication@example.org",
  connectedAt: "2026-12-10T10:00:00Z",
  authFailedAt: null,
};

describe("recherche : jamais d'adresse dans l'URL", () => {
  it("cherche les contacts par POST /contacts/search, et ne met jamais q dans un GET", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /contacts": contactList,
      "POST /contacts/search": contactList,
    });
    render(<ContactsPage />);

    await screen.findByText("Claire Martin");
    await user.type(screen.getByLabelText("Rechercher"), "claire@example.test");

    await waitFor(() => expect(calls.some((call) => call.path === "/contacts/search")).toBe(true));
    const search = calls.find((call) => call.path === "/contacts/search");
    expect(search?.method).toBe("POST");
    expect(search?.body).toEqual({ q: "claire@example.test", page: 1 });
    for (const call of calls.filter((c) => c.method === "GET")) {
      expect(call.path).not.toMatch(/[?&]q=/);
    }
    expect(calls.some((call) => call.path.includes("claire%40"))).toBe(false);
  });

  it("garde le filtre d'étiquette dans le corps de la recherche", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /contacts": contactList,
      "POST /contacts/search": contactList,
    });
    render(<ContactsPage />);

    await screen.findByText("Claire Martin");
    await user.selectOptions(screen.getByLabelText("Étiquette"), "club");
    await user.type(screen.getByLabelText("Rechercher"), "martin");

    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    const post = calls.filter((call) => call.method === "POST").pop();
    expect(post?.body).toMatchObject({ q: "martin", tag: "club" });
  });

  it("cherche les oppositions par POST /suppressions/search", async () => {
    const user = userEvent.setup();
    const list = {
      items: [
        {
          email: "paul@example.test",
          reason: "unsubscribe",
          source: "m/u",
          note: null,
          createdAt: "2026-11-05T10:00:00Z",
        },
      ],
      total: 1,
      page: 1,
      pageSize: 50,
    };
    const calls = mockApi({
      "GET /contacts": contactList,
      "GET /suppressions": list,
      "POST /suppressions/search": list,
    });
    render(<ContactsPage />);

    await user.click(await screen.findByRole("tab", { name: "Oppositions" }));
    await screen.findByText("paul@example.test");
    await user.type(screen.getByLabelText("Rechercher une adresse"), "paul@example.test");

    await waitFor(() =>
      expect(calls.some((call) => call.path === "/suppressions/search")).toBe(true)
    );
    expect(calls.find((call) => call.path === "/suppressions/search")?.body).toEqual({
      q: "paul@example.test",
      page: 1,
    });
    for (const call of calls.filter((c) => c.method === "GET")) {
      expect(call.path).not.toMatch(/[?&]q=/);
    }
  });
});

describe("aperçu du public", () => {
  it("envoie le campaignId avec le segment", async () => {
    const calls = mockApi({
      "POST /segments/preview": {
        matched: 3,
        eligible: 2,
        excludedNoConsent: 0,
        excludedSuppressed: 0,
        sample: [],
      },
    });
    render(
      <CampaignAudience
        campaign={campaign({
          id: 3,
          variants_: [
            {
              id: 1,
              name: "Clubs",
              templateKey: "t",
              subject: "S",
              preheader: "",
              fields: {},
              links: {},
              senderName: "X",
              segment: { tagsAny: ["club"] },
              priority: 1,
            },
          ],
        })}
        onChange={vi.fn()}
      />
    );

    await screen.findByText("Éligibles");
    expect(calls.find((call) => call.path === "/segments/preview")?.body).toEqual({
      tagsAny: ["club"],
      campaignId: 3,
    });
  });
});

describe("relances", () => {
  const parent = wave({ id: 7, name: "Vague 1", status: "draft" });
  const relance = wave({
    id: 8,
    name: "Vague 2 : relance",
    kind: "relance",
    parentWaveId: 7,
    status: "draft",
  });
  const summaries = [parent, relance].map((item) => ({
    id: item.id,
    campaignId: item.campaignId,
    campaignName: item.campaignName,
    name: item.name,
    kind: item.kind,
    status: item.status,
    scheduledAt: item.scheduledAt,
    deadlineAt: item.deadlineAt,
    recipients: 0,
    parentWaveId: item.parentWaveId,
    blockReason: null,
  }));

  it("affiche la vague parente dans le planning", () => {
    render(<CampaignSchedule campaign={campaign({ waves_: summaries })} onChange={vi.fn()} />);
    expect(screen.getByText("Relance de « Vague 1 »")).toBeInTheDocument();
  });

  it("conserve la vague parente quand on modifie la relance", async () => {
    const user = userEvent.setup();
    const calls = mockApi({ "PUT /waves/8": relance });
    render(<CampaignSchedule campaign={campaign({ waves_: summaries })} onChange={vi.fn()} />);

    const item = screen.getByText("Vague 2 : relance").closest("li") as HTMLElement;
    await user.click(within(item).getByRole("button", { name: /Modifier/ }));
    expect(screen.getByLabelText("Vague principale à relancer")).toHaveValue("7");
    await user.click(screen.getByRole("button", { name: "Enregistrer la vague" }));

    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0].body).toMatchObject({ kind: "relance", parentWaveId: 7 });
  });
});

describe("Gmail : retour de Google et connexion à refaire", () => {
  const auditRoute = { "GET /audit": { items: [], total: 0 } };

  beforeEach(() => {
    window.history.replaceState(null, "", "/admin/communication/reglages");
  });

  it("traduit chaque code d'erreur", () => {
    expect(parseGmailReturn("?gmail=connecte")).toEqual({ kind: "connecte" });
    expect(parseGmailReturn("")).toBeNull();
    const message = (code: string) => {
      const result = parseGmailReturn(`?gmail=erreur&raison=${code}`);
      return result && result.kind === "erreur" ? result.message : "";
    };
    expect(message("refus")).toMatch(/refusé l'accès/);
    expect(message("etat_invalide")).toMatch(/expiré/);
    expect(message("compte_inattendu")).toBe(
      "Connectez-vous avec communication@amis-harmonie-sucy.fr"
    );
    expect(message("echange_impossible")).toMatch(/n'a pas pu valider/);
    expect(message("non_configure")).toBe(
      "Les identifiants Google ne sont pas encore installés sur le site."
    );
    expect(message("inconnu")).toMatch(/a échoué/);
  });

  it("affiche le bandeau vert au retour d'une connexion réussie, puis nettoie l'adresse", async () => {
    window.history.replaceState(null, "", "/admin/communication/reglages?gmail=connecte");
    mockApi({ "GET /settings": settings({ gmail: connectedGmail }), ...auditRoute });
    render(<SettingsPage />);

    const banner = await screen.findByTestId("gmail-return-banner");
    expect(banner).toHaveAttribute("role", "status");
    expect(banner).toHaveTextContent("Gmail est connecté");
    expect(window.location.search).toBe("");
  });

  it("n'affiche pas « connecté » si le serveur dit le contraire (adresse forgée)", async () => {
    window.history.replaceState(null, "", "/admin/communication/reglages?gmail=connecte");
    mockApi({ "GET /settings": settings(), ...auditRoute });
    render(<SettingsPage />);

    await screen.findByText("Réglages");
    expect(screen.queryByTestId("gmail-return-banner")).not.toBeInTheDocument();
  });

  it("ne lit pas un code de raison hérité de l'objet (constructor, __proto__)", () => {
    for (const code of ["constructor", "__proto__", "toString"]) {
      const result = parseGmailReturn(`?gmail=erreur&raison=${code}`);
      expect(result).toMatchObject({ kind: "erreur" });
      expect(result && "message" in result ? result.message : "").toMatch(/a échoué/);
    }
  });

  it("affiche le message en français d'un mauvais compte", async () => {
    window.history.replaceState(
      null,
      "",
      "/admin/communication/reglages?gmail=erreur&raison=compte_inattendu"
    );
    mockApi({ "GET /settings": settings(), ...auditRoute });
    render(<SettingsPage />);

    const banner = await screen.findByTestId("gmail-return-banner");
    expect(banner).toHaveAttribute("role", "alert");
    expect(banner).toHaveTextContent("Connectez-vous avec communication@amis-harmonie-sucy.fr");
  });

  it("affiche « Connexion Gmail à refaire » avec le lien Connecter", async () => {
    mockApi({
      "GET /settings": settings({
        gmail: { ...connectedGmail, authFailedAt: "2026-12-16T08:30:00Z" },
      }),
      ...auditRoute,
    });
    render(<SettingsPage />);

    const banner = await screen.findByTestId("gmail-auth-failed");
    expect(banner).toHaveTextContent("Connexion Gmail à refaire");
    expect(within(banner).getByRole("link", { name: "Connecter Gmail" })).toHaveAttribute(
      "href",
      "/api/admin/communication/gmail/connect"
    );
    // Le mode Activé reste impossible tant que la connexion n'est pas refaite.
    expect(screen.getByRole("radio", { name: /Activé/ })).toBeDisabled();
  });

  it("« Déconnecter Gmail » demande une confirmation avant d'appeler l'API", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /settings": settings({ gmail: connectedGmail }),
      "POST /gmail/disconnect": settings(),
      ...auditRoute,
    });
    render(<SettingsPage />);

    await user.click(await screen.findByRole("button", { name: "Déconnecter Gmail" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(writes(calls)).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Oui, déconnecter" }));

    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0].path).toBe("/gmail/disconnect");
    expect(await screen.findByText("Non connecté")).toBeInTheDocument();
  });

  it("une erreur de déconnexion s'affiche", async () => {
    const user = userEvent.setup();
    mockApi({
      "GET /settings": settings({ gmail: connectedGmail }),
      "POST /gmail/disconnect": () => json({ error: "Google ne répond pas." }, 502),
      ...auditRoute,
    });
    render(<SettingsPage />);

    await user.click(await screen.findByRole("button", { name: "Déconnecter Gmail" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Oui, déconnecter",
      })
    );
    expect(await screen.findByText("Google ne répond pas.")).toBeInTheDocument();
  });
});
