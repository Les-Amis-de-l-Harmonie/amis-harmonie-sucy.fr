import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WaveDetail, WaveStatus } from "@/lib/communication/api-types";
import { CampaignValidation } from "../CampaignValidation";
import { campaign, json, mockApi, settings, totals, wave, writes } from "./helpers";

afterEach(() => {
  vi.unstubAllGlobals();
});

function summaryOf(detail: WaveDetail) {
  const {
    id,
    campaignId,
    campaignName,
    name,
    kind,
    status,
    scheduledAt,
    deadlineAt,
    recipients,
    parentWaveId,
    blockReason,
  } = detail;
  return {
    id,
    campaignId,
    campaignName,
    name,
    kind,
    status,
    scheduledAt,
    deadlineAt,
    recipients,
    parentWaveId,
    blockReason,
  };
}

function renderWave(detail: WaveDetail, routes: Record<string, unknown> = {}) {
  const onChange = vi.fn();
  const calls = mockApi({ [`GET /waves/${detail.id}`]: detail, ...routes });
  render(
    <CampaignValidation campaign={campaign({ waves_: [summaryOf(detail)] })} onChange={onChange} />
  );
  return { calls, onChange };
}

const buttonNames = () =>
  screen
    .getAllByRole("button")
    .map((button) => button.textContent ?? "")
    .filter(Boolean);

describe("CampaignValidation : actions selon le statut", () => {
  const expectations: [WaveStatus, string[], string[]][] = [
    ["draft", ["Geler la liste", "Annuler la vague"], ["Approuver", "Reprendre"]],
    ["frozen", ["Essai simulé (rien n'est envoyé)", "Dégeler", "Annuler la vague"], ["Approuver"]],
    ["tested", ["Approuver", "Essai simulé"], ["Reprendre", "Geler la liste"]],
    ["running", ["Pause", "Annuler la vague"], ["Approuver", "Reprendre"]],
    ["paused", ["Reprendre", "Annuler la vague"], ["Pause", "Approuver"]],
    ["done", [], ["Pause", "Approuver", "Annuler la vague"]],
  ];

  it.each(expectations)("statut %s", async (status, present, absent) => {
    renderWave(
      wave({
        status,
        frozenAt: status === "draft" ? null : "2027-03-01T10:00:00Z",
        frozenHash: "abcdef0123456789",
      })
    );
    await screen.findByText("Destinataires figés");
    const names = buttonNames();
    for (const label of present) expect(names.some((name) => name.includes(label))).toBe(true);
    for (const label of absent) expect(names.some((name) => name.includes(label))).toBe(false);
  });
});

describe("CampaignValidation : approbation", () => {
  const tested = wave({
    status: "tested",
    recipients: 80,
    frozenAt: "2027-03-01T10:00:00Z",
    frozenHash: "abcdef0123456789",
    testedAt: "2027-03-01T11:00:00Z",
    testedMatches: true,
    testedReal: true,
    versions: [
      {
        id: 11,
        variantId: 1,
        variantName: "Clubs",
        subject: "Sucy Dansant",
        senderName: "Les Amis",
        recipients: 80,
      },
    ],
  });

  it("montre l'empreinte courte, la version figée et l'essai réussi", async () => {
    renderWave(tested);

    expect(await screen.findByText("abcdef01")).toBeInTheDocument();
    expect(screen.getByText("Réel, reçu : même empreinte")).toBeInTheDocument();
    expect(screen.getByText("Clubs")).toBeInTheDocument();
  });

  it("avertit que l'approbation déclenche l'envoi réel, et n'envoie rien avant le oui", async () => {
    const user = userEvent.setup();
    const { calls } = renderWave(tested, {
      "POST /waves/7/approve": {
        wave: { ...tested, status: "approved" },
        message: "Vague approuvée.",
      },
    });

    await user.click(await screen.findByRole("button", { name: /Approuver/ }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent(
      "L'approbation déclenche l'envoi réel à l'heure prévue si le mode est Activé."
    );
    expect(dialog).toHaveTextContent("80 destinataires");
    expect(dialog).toHaveTextContent("abcdef012345");
    expect(dialog).not.toHaveTextContent("abcdef0123456");
    expect(writes(calls)).toHaveLength(0);

    await user.click(within(dialog).getByRole("button", { name: "Oui, approuver" }));
    await waitFor(() => expect(screen.getByText("Vague approuvée.")).toBeInTheDocument());
    // L'empreinte complète que l'opérateur a vue est renvoyée au serveur.
    expect(writes(calls)).toEqual([
      { method: "POST", path: "/waves/7/approve", body: { frozenHash: "abcdef0123456789" } },
    ]);
  });

  it("affiche l'erreur du serveur si l'approbation est refusée", async () => {
    const user = userEvent.setup();
    renderWave(tested, {
      "POST /waves/7/approve": () =>
        json({ error: "L'essai ne correspond plus au contenu figé." }, 409),
    });

    await user.click(await screen.findByRole("button", { name: /Approuver/ }));
    await user.click(await screen.findByRole("button", { name: "Oui, approuver" }));

    expect(
      await screen.findByText("L'essai ne correspond plus au contenu figé.")
    ).toBeInTheDocument();
  });

  it("bloque l'approbation tant qu'aucun essai réel n'a été reçu", async () => {
    const { calls } = renderWave({ ...tested, testedReal: false });

    const approve = await screen.findByRole("button", { name: /Approuver/ });
    expect(approve).toBeDisabled();
    expect(screen.getByTestId("approval-blocked")).toHaveTextContent(
      "Un essai réel doit avoir été reçu sur l'adresse d'essai. Connectez Gmail (Réglages), envoyez l'essai, vérifiez-le dans la boîte, puis approuvez."
    );
    expect(screen.getByText("Simulé : ne suffit pas")).toBeInTheDocument();
    expect(writes(calls)).toHaveLength(0);
  });

  it("n'affiche pas le message de blocage quand l'essai réel a été reçu", async () => {
    renderWave(tested);
    expect(await screen.findByRole("button", { name: /Approuver/ })).toBeEnabled();
    expect(screen.queryByTestId("approval-blocked")).toBeNull();
  });

  it("libelle l'essai « simulé » sans Gmail, « Envoyer l'essai » avec Gmail connecté", async () => {
    const frozen = wave({ status: "frozen", frozenAt: "2027-03-01T10:00:00Z", frozenHash: "abc" });
    renderWave(frozen);
    expect(
      await screen.findByRole("button", { name: "Essai simulé (rien n'est envoyé)" })
    ).toBeInTheDocument();
  });

  it("libelle l'essai « Envoyer l'essai » quand Gmail est connecté et le mode Essai actif", async () => {
    const frozen = wave({ status: "frozen", frozenAt: "2027-03-01T10:00:00Z", frozenHash: "abc" });
    renderWave(frozen, {
      "GET /settings": settings({
        mode: "test",
        effectiveMode: "test",
        gmail: {
          configured: true,
          connected: true,
          accountEmail: "communication@example.org",
          connectedAt: "2026-12-16T10:00:00Z",
          authFailedAt: null,
        },
      }),
    });
    expect(await screen.findByRole("button", { name: "Envoyer l'essai" })).toBeInTheDocument();
  });

  it("montre la vague parente d'une relance", async () => {
    const parent = wave({ id: 7, name: "Vague 1 : invitation" });
    const relance = wave({
      id: 8,
      name: "Vague 2 : relance",
      kind: "relance",
      parentWaveId: 7,
    });
    mockApi({ "GET /waves/7": parent, "GET /waves/8": relance });
    render(
      <CampaignValidation
        campaign={campaign({ waves_: [summaryOf(parent), summaryOf(relance)] })}
        onChange={vi.fn()}
      />
    );
    expect(await screen.findByText("Relance de « Vague 1 : invitation »")).toBeInTheDocument();
  });

  it("geler lance l'action sans confirmation et prévient la campagne", async () => {
    const user = userEvent.setup();
    const draft = wave({ status: "draft" });
    const { calls, onChange } = renderWave(draft, {
      "POST /waves/7/freeze": {
        wave: { ...draft, status: "frozen", recipients: 80 },
        message: "Liste figée : 80 destinataires.",
      },
    });

    await user.click(await screen.findByRole("button", { name: /Geler la liste/ }));

    expect(await screen.findByText("Liste figée : 80 destinataires.")).toBeInTheDocument();
    expect(writes(calls)[0].path).toBe("/waves/7/freeze");
    expect(onChange).toHaveBeenCalled();
  });
});

describe("CampaignValidation : lignes à trancher", () => {
  const blocked = wave({
    status: "blocked",
    blockReason: "Un envoi est incertain.",
    frozenAt: "2027-03-01T10:00:00Z",
    frozenHash: "abcdef0123456789",
    toResolve: [
      {
        sendId: 55,
        email: "personne@example.com",
        status: "uncertain",
        attemptedAt: "2027-03-02T09:05:00Z",
      },
    ],
  });

  it("propose « Trouvé dans Envoyés » et « Absent », et transmet le choix", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /waves/7": blocked,
      "POST /waves/7/resolve": {
        wave: { ...blocked, toResolve: [] },
        message: "Envoi marqué comme accepté.",
      },
    });
    render(
      <CampaignValidation
        campaign={campaign({ waves_: [summaryOf(blocked)] })}
        onChange={vi.fn()}
      />
    );

    const section = await screen.findByRole("region", { name: "Lignes à trancher" });
    expect(within(section).getByText("personne@example.com")).toBeInTheDocument();
    expect(within(section).getByText(/Incertain|À vérifier/)).toBeInTheDocument();
    await user.click(within(section).getByRole("button", { name: "Trouvé dans Envoyés" }));

    expect(await screen.findByText("Envoi marqué comme accepté.")).toBeInTheDocument();
    expect(writes(calls)[0]).toEqual({
      method: "POST",
      path: "/waves/7/resolve",
      body: { sendId: 55, outcome: "accepted" },
    });
    expect(screen.queryByRole("region", { name: "Lignes à trancher" })).toBeNull();
  });

  it("affiche le refus du serveur pour « Absent des Envoyés » trop tôt (409)", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /waves/7": blocked,
      "POST /waves/7/resolve": () =>
        json(
          { error: "Attendez 15 minutes après la tentative avant de conclure à une absence." },
          409
        ),
    });
    render(
      <CampaignValidation
        campaign={campaign({ waves_: [summaryOf(blocked)] })}
        onChange={vi.fn()}
      />
    );

    await user.click(await screen.findByRole("button", { name: "Absent des Envoyés" }));

    expect(await screen.findByText(/Attendez 15 minutes/)).toBeInTheDocument();
    expect(writes(calls)[0].body).toEqual({ sendId: 55, outcome: "pending" });
    // La ligne reste à trancher.
    expect(screen.getByRole("region", { name: "Lignes à trancher" })).toBeInTheDocument();
  });

  it("affiche la raison du blocage", async () => {
    renderWave(blocked);
    expect((await screen.findAllByText("Un envoi est incertain.")).length).toBeGreaterThan(0);
  });
});

describe("CampaignValidation : liste figée", () => {
  it("charge la liste figée page par page à la demande", async () => {
    const user = userEvent.setup();
    const frozen = wave({
      status: "frozen",
      recipients: 2,
      frozenAt: "2027-03-01T10:00:00Z",
      frozenHash: "abcdef0123456789",
      totals: totals({ planned: 2, pending: 2 }),
    });
    const calls = mockApi({
      "GET /waves/7": frozen,
      "GET /waves/7/recipients": {
        items: [
          { email: "a@example.com", variantName: "Clubs", status: "pending", excludedReason: null },
          {
            email: "b@example.com",
            variantName: "Clubs",
            status: "excluded",
            excludedReason: "Opposition",
          },
        ],
        total: 2,
        page: 1,
        pageSize: 50,
      },
    });
    render(
      <CampaignValidation campaign={campaign({ waves_: [summaryOf(frozen)] })} onChange={vi.fn()} />
    );

    await user.click(await screen.findByRole("button", { name: "Voir la liste figée" }));

    const panel = await screen.findByTestId("recipients-panel");
    expect(within(panel).getByText("a@example.com")).toBeInTheDocument();
    expect(within(panel).getByText("Opposition")).toBeInTheDocument();
    expect(calls.some((call) => call.path === "/waves/7/recipients?page=1")).toBe(true);
  });
});
