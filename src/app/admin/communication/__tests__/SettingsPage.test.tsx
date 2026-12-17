import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsPage } from "../SettingsPage";
import { json, mockApi, settings, writes } from "./helpers";

afterEach(() => {
  vi.unstubAllGlobals();
});

const auditRoute = { "GET /audit": { items: [], total: 0 } };

describe("SettingsPage", () => {
  it("désactive le mode Activé tant que Gmail n'est pas connecté", async () => {
    mockApi({ "GET /settings": settings(), ...auditRoute });
    render(<SettingsPage />);

    expect(await screen.findByRole("radio", { name: /Désactivé/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: /Activé/ })).toBeDisabled();
    expect(screen.getByRole("radio", { name: /Essai/ })).toBeEnabled();
    expect(screen.getByText(/connectez d'abord Gmail/)).toBeInTheDocument();
  });

  it("propose « Connecter Gmail » comme un lien vers l'API", async () => {
    mockApi({ "GET /settings": settings(), ...auditRoute });
    render(<SettingsPage />);

    const link = await screen.findByRole("link", { name: "Connecter Gmail" });
    expect(link).toHaveAttribute("href", "/api/admin/communication/gmail/connect");
  });

  it("autorise Activé quand Gmail est connecté, après confirmation", async () => {
    const user = userEvent.setup();
    const connected = settings({
      gmail: {
        configured: true,
        connected: true,
        accountEmail: "communication@example.org",
        connectedAt: "2026-12-16T10:00:00Z",
        authFailedAt: null,
      },
    });
    const calls = mockApi({
      "GET /settings": connected,
      "PUT /settings": (call: { body: unknown }) => ({
        ...connected,
        ...(call.body as object),
        effectiveMode: "on",
      }),
      ...auditRoute,
    });
    render(<SettingsPage />);

    await user.click(await screen.findByRole("radio", { name: /Activé/ }));
    expect(writes(calls)).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(writes(calls)).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Oui, activer les envois" }));

    await waitFor(() => expect(screen.getByText("Réglages enregistrés.")).toBeInTheDocument());
    const put = writes(calls)[0];
    expect(put.method).toBe("PUT");
    expect(put.body).toMatchObject({ mode: "on", dailyCap: 100, batchSize: 10 });
  });

  it("avertit qu'un consentement spécifique est requis pour le pixel d'ouverture", async () => {
    const user = userEvent.setup();
    mockApi({ "GET /settings": settings(), ...auditRoute });
    render(<SettingsPage />);

    const checkbox = await screen.findByRole("checkbox", { name: /pixel d'ouverture/ });
    expect(checkbox).not.toBeChecked();
    expect(screen.queryByText(/consentement spécifique est requis/)).toBeNull();
    await user.click(checkbox);
    expect(screen.getByText(/consentement spécifique est requis/)).toBeInTheDocument();
  });

  it("refuse d'enregistrer une fenêtre horaire à l'envers", async () => {
    const user = userEvent.setup();
    mockApi({ "GET /settings": settings(), ...auditRoute });
    render(<SettingsPage />);

    const end = await screen.findByLabelText("Fenêtre : fin");
    await user.clear(end);
    await user.type(end, "08:00");
    expect(screen.getByText("La fin de la fenêtre doit être après le début.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
  });

  it("affiche l'erreur du serveur à l'enregistrement", async () => {
    const user = userEvent.setup();
    mockApi({
      "GET /settings": settings(),
      "PUT /settings": () => json({ error: "Plafond trop élevé." }, 400),
      ...auditRoute,
    });
    render(<SettingsPage />);

    const cap = await screen.findByLabelText("Plafond sur 24 h glissantes");
    await user.clear(cap);
    await user.type(cap, "9999");
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));

    expect(await screen.findByText("Plafond trop élevé.")).toBeInTheDocument();
  });

  it("affiche le journal d'audit", async () => {
    mockApi({
      "GET /settings": settings(),
      "GET /audit": {
        items: [
          {
            id: 1,
            at: "2026-12-16T10:00:00Z",
            userName: "Maxime",
            action: "Gmail connecté",
            entity: "gmail",
            entityId: null,
            detail: null,
          },
        ],
        total: 1,
      },
    });
    render(<SettingsPage />);

    expect(await screen.findByText("Gmail connecté")).toBeInTheDocument();
    expect(screen.getByText("Maxime")).toBeInTheDocument();
  });
});
