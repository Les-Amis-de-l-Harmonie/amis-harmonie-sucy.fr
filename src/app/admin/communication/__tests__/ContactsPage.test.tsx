import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ContactDetail, ContactList } from "@/lib/communication/api-types";
import { ContactsPage } from "../ContactsPage";
import { mockApi, writes } from "./helpers";

afterEach(() => {
  vi.unstubAllGlobals();
});

const list: ContactList = {
  items: [
    {
      id: 1,
      email: "claire@example.com",
      firstName: "Claire",
      lastName: "Martin",
      tags: ["the_dansant", "adherent_2026_2027"],
      newsletter: "granted",
      tracking: "active",
      suppressed: null,
      source: "reservation",
      lastInteractionAt: "2026-11-02T10:00:00Z",
    },
    {
      id: 2,
      email: "paul@example.com",
      firstName: null,
      lastName: null,
      tags: [],
      newsletter: "withdrawn",
      tracking: "active",
      suppressed: "unsubscribe",
      source: null,
      lastInteractionAt: null,
    },
  ],
  total: 2,
  page: 1,
  pageSize: 50,
  tags: [
    { tag: "the_dansant", count: 1 },
    { tag: "adherent_2026_2027", count: 1 },
  ],
};

const detail: ContactDetail = {
  ...list.items[0],
  notes: null,
  consents: [
    {
      purpose: "newsletter",
      grantedAt: "2026-10-01T10:00:00Z",
      withdrawnAt: null,
      source: "formulaire de réservation",
      proof: "Case cochée le 1er octobre 2026",
      textVersion: "v1",
    },
  ],
  sends: [],
};

describe("ContactsPage", () => {
  it("liste les contacts avec leur consentement et leur opposition", async () => {
    mockApi({ "GET /contacts": list });
    render(<ContactsPage />);

    expect(await screen.findByText("Claire Martin")).toBeInTheDocument();
    expect(screen.getByText("Consentement actif")).toBeInTheDocument();
    expect(screen.getByText("Désinscription")).toBeInTheDocument();
    expect(screen.getByText("2 contacts")).toBeInTheDocument();
  });

  it("filtre par étiquette et le dit au serveur", async () => {
    const user = userEvent.setup();
    const calls = mockApi({ "GET /contacts": list });
    render(<ContactsPage />);

    await screen.findByText("Claire Martin");
    await user.selectOptions(screen.getByLabelText("Étiquette"), "the_dansant");

    await waitFor(() =>
      expect(calls.some((call) => call.path.includes("tag=the_dansant"))).toBe(true)
    );
  });

  it("indique quand aucun contact ne correspond", async () => {
    mockApi({ "GET /contacts": { ...list, items: [], total: 0 } });
    render(<ContactsPage />);

    expect(
      await screen.findByText("Aucun contact ne correspond à ces filtres.")
    ).toBeInTheDocument();
  });

  it("ouvre la fiche avec la preuve du consentement", async () => {
    const user = userEvent.setup();
    mockApi({ "GET /contacts": list, "GET /contacts/1": detail });
    render(<ContactsPage />);

    await user.click(
      await screen.findByRole("button", { name: "Ouvrir la fiche de Claire Martin" })
    );

    const sheet = await screen.findByRole("dialog");
    expect(await within(sheet).findByText(/Case cochée le 1er octobre 2026/)).toBeInTheDocument();
    expect(within(sheet).getByText(/formulaire de réservation/)).toBeInTheDocument();
  });

  it("exige une preuve avant d'ajouter ou de retirer un consentement", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /contacts": list,
      "GET /contacts/1": detail,
      "POST /contacts/1/consent": { ...detail, tracking: "active" },
    });
    render(<ContactsPage />);

    await user.click(
      await screen.findByRole("button", { name: "Ouvrir la fiche de Claire Martin" })
    );
    const sheet = await screen.findByRole("dialog");
    const submit = await within(sheet).findByRole("button", { name: "Ajouter le consentement" });
    expect(submit).toBeDisabled();

    await user.selectOptions(within(sheet).getByLabelText("Finalité"), "tracking");
    await user.type(
      within(sheet).getByLabelText("Preuve (obligatoire)"),
      "Demande orale au concert du 12 décembre"
    );
    expect(submit).toBeEnabled();
    await user.click(submit);

    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]).toEqual({
      method: "POST",
      path: "/contacts/1/consent",
      body: {
        purpose: "tracking",
        action: "grant",
        proof: "Demande orale au concert du 12 décembre",
      },
    });
  });
});

describe("Synchronisation des réservations", () => {
  const report = {
    dryRun: true,
    contactsCreated: 3,
    contactsUpdated: 1,
    consentsAdded: 4,
    suppressionsAdded: 1,
    structuresCreated: 0,
    structuresUpdated: 0,
    skipped: [{ line: 8, reason: "Adresse invalide" }],
  };

  it("fait d'abord une simulation, et n'écrit qu'après confirmation", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /contacts": list,
      "POST /sync-reservations": (call: { path: string }) =>
        call.path.includes("dryRun=1") ? report : { ...report, dryRun: false },
    });
    render(<ContactsPage />);

    await screen.findByText("Claire Martin");
    await user.click(screen.getByRole("button", { name: "Synchroniser les réservations du site" }));

    const dialog = await screen.findByRole("alertdialog");
    expect(await within(dialog).findByTestId("import-report")).toHaveTextContent("Contacts créés3");
    expect(calls.filter((call) => call.method === "POST").map((call) => call.path)).toEqual([
      "/sync-reservations?dryRun=1",
    ]);

    await user.click(within(dialog).getByRole("button", { name: "Oui, appliquer" }));

    await waitFor(() => expect(screen.getByText("Synchronisation terminée.")).toBeInTheDocument());
    expect(calls.filter((call) => call.method === "POST").map((call) => call.path)).toEqual([
      "/sync-reservations?dryRun=1",
      "/sync-reservations",
    ]);
  });
});

describe("Oppositions", () => {
  const suppressions = {
    items: [
      {
        email: "paul@example.com",
        reason: "unsubscribe",
        source: "m/u",
        createdAt: "2026-11-05T10:00:00Z",
      },
    ],
    total: 1,
    page: 1,
    pageSize: 50,
  };

  it("retire une opposition seulement après confirmation", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /contacts": list,
      "GET /suppressions": suppressions,
      "POST /suppressions/remove": { ok: true },
    });
    render(<ContactsPage />);

    await user.click(await screen.findByRole("tab", { name: "Oppositions" }));
    await user.click(
      await screen.findByRole("button", { name: "Retirer l'opposition de paul@example.com" })
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(writes(calls)).toHaveLength(0);
    const confirm = within(dialog).getByRole("button", { name: "Oui, retirer l'opposition" });
    expect(confirm).toBeDisabled();
    await user.type(
      within(dialog).getByLabelText("Preuve de la demande (obligatoire)"),
      "Demande par courrier du 12/12"
    );
    await user.click(confirm);

    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]).toMatchObject({
      path: "/suppressions/remove",
      method: "POST",
      body: { email: "paul@example.com", proof: "Demande par courrier du 12/12" },
    });
  });

  it("ajoute une opposition manuelle", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /contacts": list,
      "GET /suppressions": suppressions,
      "POST /suppressions": { ok: true },
    });
    render(<ContactsPage />);

    await user.click(await screen.findByRole("tab", { name: "Oppositions" }));
    await user.type(await screen.findByLabelText("Adresse à bloquer"), "Refus@Example.com");
    await user.click(screen.getByRole("button", { name: "Ajouter" }));

    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0].body).toMatchObject({ email: "refus@example.com", reason: "manual" });
  });
});
