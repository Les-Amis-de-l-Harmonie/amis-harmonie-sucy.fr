import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UsersAdminClient } from "../UsersAdmin";
import type { UserWithProfile } from "../users-shared";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function account(overrides: Partial<UserWithProfile> = {}): UserWithProfile {
  return {
    id: 1,
    email: "lea@example.com",
    role: "MUSICIAN",
    kind: "member",
    is_active: 1,
    first_name: "Léa",
    last_name: "Dupont",
    ...overrides,
  };
}

const users: UserWithProfile[] = [
  account({
    id: 1,
    guardian_names: "Marie Dupont",
    date_of_birth: "1990-03-02",
    image_consent: 1,
    image_consent_managed: true,
  }),
  account({
    id: 2,
    email: "marie@example.com",
    kind: "guardian",
    first_name: "Marie",
    last_name: "Dupont",
    children_names: "Léa Dupont",
  }),
  account({
    id: 3,
    email: null,
    kind: "managed",
    first_name: "Tom",
    last_name: "Petit",
    guardian_names: "Marie Dupont",
    date_of_birth: "2015-06-01",
  }),
  account({
    id: 4,
    email: "paul@example.com",
    first_name: "Paul",
    last_name: "Durand",
    children_names: "Tom Petit, Léa Dupont",
  }),
];

interface Call {
  url: string;
  method: string;
  body: unknown;
}

function mockApi() {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: Parameters<typeof fetch>[1]) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      if (url.startsWith("/api/admin/guardians")) {
        return jsonResponse({
          guardians: [
            {
              linkId: 5,
              userId: 2,
              firstName: "Marie",
              lastName: "Dupont",
              email: "marie@example.com",
              kind: "guardian",
              relation: "mère",
              isActive: true,
            },
          ],
          children: [],
        });
      }
      if (method === "GET") return jsonResponse(users);
      return jsonResponse({ success: true });
    })
  );
  return calls;
}

function row(name: string): HTMLElement {
  const cell = screen.getAllByText(name)[0];
  const tr = cell.closest("tr");
  if (!tr) throw new Error(`Ligne introuvable pour ${name}`);
  return tr;
}

describe("UsersAdminClient", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe("liste", () => {
    it("signale quand la liste ne peut pas être chargée", async () => {
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ error: "Session expirée." }, 401));
      render(
        <UsersAdminClient currentUserRole="SUPER_ADMIN" currentUserEmail="root@example.com" />
      );

      expect(await screen.findByRole("status")).toHaveTextContent(
        "La liste des utilisateurs n'a pas pu être actualisée. Rechargez la page."
      );
    });

    it("affiche badges, responsables et compte sans e-mail sans planter", async () => {
      mockApi();
      render(
        <UsersAdminClient currentUserRole="SUPER_ADMIN" currentUserEmail="root@example.com" />
      );

      await screen.findByText("Tom Petit");

      const guardianRow = within(row("Marie Dupont"));
      expect(guardianRow.getByText("Responsable")).toBeTruthy();
      expect(guardianRow.getByText("Responsable de Léa Dupont")).toBeTruthy();

      const managedRow = within(row("Tom Petit"));
      expect(managedRow.getByText("Géré")).toBeTruthy();
      expect(managedRow.getByText("Pas d'e-mail")).toBeTruthy();
      expect(managedRow.getByText("Responsable : Marie Dupont")).toBeTruthy();
    });

    it("indique les enfants d'un parent même si son compte est un compte musicien", async () => {
      mockApi();
      render(
        <UsersAdminClient currentUserRole="SUPER_ADMIN" currentUserEmail="root@example.com" />
      );
      await screen.findByText("Tom Petit");

      expect(
        within(row("Paul Durand")).getByText("Responsable de Tom Petit, Léa Dupont")
      ).toBeTruthy();
    });

    it("signale un majeur dont le responsable est encore lié, et seulement lui", async () => {
      mockApi();
      render(
        <UsersAdminClient currentUserRole="SUPER_ADMIN" currentUserEmail="root@example.com" />
      );

      await screen.findByText("Tom Petit");

      expect(screen.getAllByText("Majeur, responsable encore lié")).toHaveLength(1);
      expect(within(row("Léa Dupont")).getByText("Majeur, responsable encore lié")).toBeTruthy();
    });

    it("retrouve un compte par le nom de son responsable", async () => {
      const user = userEvent.setup();
      mockApi();
      render(
        <UsersAdminClient currentUserRole="SUPER_ADMIN" currentUserEmail="root@example.com" />
      );
      await screen.findByText("Tom Petit");

      await user.type(screen.getByPlaceholderText(/Rechercher/), "paul");

      expect(screen.queryByText("Tom Petit")).toBeNull();
      expect(screen.getByText("Paul Durand")).toBeTruthy();
    });
  });

  describe("lien direct depuis la page Familles", () => {
    afterEach(() => {
      window.history.replaceState(null, "", "/");
    });

    it("ouvre la fiche de l'utilisateur demandé avec ?user=ID", async () => {
      window.history.replaceState(null, "", "/admin/users?user=3");
      mockApi();
      render(
        <UsersAdminClient currentUserRole="SUPER_ADMIN" currentUserEmail="root@example.com" />
      );

      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByText("Pas de connexion, géré par", { exact: false })).toBeTruthy();
      expect(within(dialog).getByText("Petit")).toBeTruthy();
    });

    it("n'ouvre rien si l'identifiant est inconnu", async () => {
      window.history.replaceState(null, "", "/admin/users?user=99999");
      mockApi();
      render(
        <UsersAdminClient currentUserRole="SUPER_ADMIN" currentUserEmail="root@example.com" />
      );
      await screen.findByText("Tom Petit");

      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  describe("droit à l'image d'un musicien relié", () => {
    it("rend le champ en lecture seule, avec la valeur effective et l'explication", async () => {
      const user = userEvent.setup();
      mockApi();
      render(
        <UsersAdminClient currentUserRole="SUPER_ADMIN" currentUserEmail="root@example.com" />
      );
      await screen.findByText("Tom Petit");

      await user.click(screen.getByRole("button", { name: "Modifier Léa Dupont" }));
      const dialog = await screen.findByRole("dialog");

      const note = within(dialog).getByTestId("image-consent-managed");
      expect(within(note).getByText("Autorisé")).toBeTruthy();
      expect(within(note).getByText(/Un refus d'un responsable\s+l'emporte/)).toBeTruthy();
      expect(within(dialog).queryByLabelText("J'autorise l'utilisation de mon image")).toBeNull();
      expect(
        within(dialog).queryByLabelText("Je n'autorise pas l'utilisation de mon image")
      ).toBeNull();
    });

    it("garde le choix modifiable pour un musicien sans responsable", async () => {
      const user = userEvent.setup();
      mockApi();
      render(
        <UsersAdminClient currentUserRole="SUPER_ADMIN" currentUserEmail="root@example.com" />
      );
      await screen.findByText("Tom Petit");

      await user.click(screen.getByRole("button", { name: "Modifier Paul Durand" }));
      const dialog = await screen.findByRole("dialog");

      expect(within(dialog).queryByTestId("image-consent-managed")).toBeNull();
      expect(within(dialog).getByLabelText("J'autorise l'utilisation de mon image")).toBeTruthy();
    });

    it("affiche aussi la valeur effective et la règle dans la fiche en lecture", async () => {
      const user = userEvent.setup();
      mockApi();
      render(<UsersAdminClient currentUserRole="ADMIN" currentUserEmail="admin@example.com" />);
      await screen.findByText("Tom Petit");

      await user.click(screen.getByRole("button", { name: "Voir la fiche de Léa Dupont" }));
      const dialog = await screen.findByRole("dialog");

      expect(within(dialog).getByTestId("image-consent-managed")).toBeTruthy();
    });
  });

  describe("permissions", () => {
    it("cache la création d'utilisateur à un administrateur", async () => {
      mockApi();
      render(<UsersAdminClient currentUserRole="ADMIN" currentUserEmail="admin@example.com" />);
      await screen.findByText("Tom Petit");

      expect(screen.queryByRole("button", { name: /Nouvel utilisateur/ })).toBeNull();
    });

    it("n'offre pas le transfert d'adresse à un administrateur dans la fiche", async () => {
      const user = userEvent.setup();
      mockApi();
      render(<UsersAdminClient currentUserRole="ADMIN" currentUserEmail="admin@example.com" />);
      await screen.findByText("Tom Petit");

      await user.click(within(row("Léa Dupont")).getByText("lea@example.com"));
      const dialog = await screen.findByRole("dialog");

      expect(await within(dialog).findByText("Marie Dupont")).toBeTruthy();
      expect(within(dialog).getByRole("button", { name: /Lier un compte existant/ })).toBeTruthy();
      expect(within(dialog).queryByRole("button", { name: /Transférer l'adresse/ })).toBeNull();
      expect(within(dialog).queryByRole("button", { name: /Créer un responsable/ })).toBeNull();
    });
  });

  describe("fiche d'un compte géré", () => {
    it("remplace l'e-mail par « géré par … » et propose un accès personnel au super-admin", async () => {
      const user = userEvent.setup();
      mockApi();
      render(
        <UsersAdminClient currentUserRole="SUPER_ADMIN" currentUserEmail="root@example.com" />
      );
      await screen.findByText("Tom Petit");

      await user.click(within(row("Tom Petit")).getByText("Pas d'e-mail"));
      const dialog = await screen.findByRole("dialog");

      expect(within(dialog).getByText(/Pas de connexion, géré par/)).toBeTruthy();
      expect(
        within(dialog).getByRole("button", { name: "Donner un accès personnel" })
      ).toBeTruthy();
    });
  });

  // Saisies au clavier dans un gros formulaire : délai élargi pour la suite complète en parallèle.
  describe("création", { timeout: 20_000 }, () => {
    it("crée un musicien sans e-mail : pas de champ e-mail, noEmail envoyé", async () => {
      const user = userEvent.setup();
      const calls = mockApi();
      render(
        <UsersAdminClient currentUserRole="SUPER_ADMIN" currentUserEmail="root@example.com" />
      );
      await screen.findByText("Tom Petit");

      await user.click(screen.getByRole("button", { name: /Nouvel utilisateur/ }));
      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByLabelText("Email *")).toBeTruthy();

      await user.click(within(dialog).getByRole("radio", { name: /Musicien sans e-mail/ }));
      expect(within(dialog).queryByLabelText("Email *")).toBeNull();
      expect(within(dialog).getByText(/Pas d'adresse e-mail/)).toBeTruthy();

      await user.type(within(dialog).getByPlaceholderText("Jean"), "Zoé");
      await user.click(within(dialog).getByRole("button", { name: "Enregistrer" }));

      await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
      const post = calls.find((call) => call.method === "POST");
      expect(post?.url).toBe("/api/admin/users");
      expect(post?.body).toMatchObject({ noEmail: true, kind: "member", role: "MUSICIAN" });
      expect(post?.body).not.toHaveProperty("email");
      expect(await screen.findByRole("status")).toBeTruthy();
    });

    it("crée un responsable légal : e-mail obligatoire, pas de champs de musicien", async () => {
      const user = userEvent.setup();
      const calls = mockApi();
      render(
        <UsersAdminClient currentUserRole="SUPER_ADMIN" currentUserEmail="root@example.com" />
      );
      await screen.findByText("Tom Petit");

      await user.click(screen.getByRole("button", { name: /Nouvel utilisateur/ }));
      const dialog = await screen.findByRole("dialog");
      await user.click(within(dialog).getByRole("radio", { name: /Responsable légal/ }));

      expect(within(dialog).queryByText("Adresse postale")).toBeNull();
      expect(within(dialog).queryByText("Adhésion 2026-2027")).toBeNull();
      expect(within(dialog).getByRole("button", { name: "Enregistrer" })).toHaveProperty(
        "disabled",
        true
      );

      await user.type(within(dialog).getByLabelText("Email *"), "parent@example.com");
      await user.click(within(dialog).getByRole("button", { name: "Enregistrer" }));

      await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
      expect(calls.find((call) => call.method === "POST")?.body).toMatchObject({
        kind: "guardian",
        role: "MUSICIAN",
        email: "parent@example.com",
      });
    });
  });

  describe("suppression définitive", () => {
    const impact = {
      name: "Marie Dupont",
      email: "marie@example.com",
      role: "MUSICIAN",
      kind: "guardian",
      presences: 0,
      ideas: 2,
      authorizations: 0,
      insuredInstruments: 0,
      guardians: [],
      children: [
        { name: "Léa Dupont", orphaned: false },
        { name: "Tom Petit", orphaned: true },
      ],
    };

    function mockDeletionApi() {
      const calls = mockApi();
      const baseFetch = vi.mocked(fetch).getMockImplementation();
      vi.mocked(fetch).mockImplementation(async (input, init) => {
        const url = String(input);
        if (url.startsWith("/api/admin/user-deletion")) {
          const method = init?.method ?? "GET";
          calls.push({ url, method, body: undefined });
          return method === "DELETE" ? jsonResponse({ success: true }) : jsonResponse(impact);
        }
        if (!baseFetch) throw new Error("fetch non simulé");
        return baseFetch(input, init);
      });
      return calls;
    }

    async function openSheet(name: string) {
      const user = userEvent.setup();
      await screen.findByText("Tom Petit");
      await user.click(within(row(name)).getByRole("button", { name: /Voir la fiche/ }));
      return user;
    }

    it("n'est proposée qu'aux super-administrateurs, jamais sur son propre compte", async () => {
      mockDeletionApi();
      const { unmount } = render(
        <UsersAdminClient currentUserRole="ADMIN" currentUserEmail="admin@example.com" />
      );
      await openSheet("Marie Dupont");
      expect(screen.queryByRole("button", { name: /Supprimer le compte/ })).toBeNull();
      unmount();

      render(
        <UsersAdminClient currentUserRole="SUPER_ADMIN" currentUserEmail="marie@example.com" />
      );
      await openSheet("Marie Dupont");
      expect(screen.queryByRole("button", { name: /Supprimer le compte/ })).toBeNull();
    });

    it("montre ce qui sera effacé et exige de taper SUPPRIMER avant d'agir", async () => {
      const calls = mockDeletionApi();
      render(
        <UsersAdminClient currentUserRole="SUPER_ADMIN" currentUserEmail="root@example.com" />
      );
      const user = await openSheet("Marie Dupont");
      await user.click(screen.getByRole("button", { name: /Supprimer le compte/ }));

      const dialog = await screen.findByRole("dialog");
      const list = await within(dialog).findByTestId("deletion-impact");
      expect(list).toHaveTextContent("2 idées de la boîte à idées");
      expect(list).toHaveTextContent("le lien avec Léa Dupont, Tom Petit");
      expect(within(dialog).getByTestId("deletion-orphans")).toHaveTextContent(
        "Tom Petit n'a pas d'e-mail et n'aura plus aucun responsable"
      );

      const confirm = within(dialog).getByRole("button", { name: /Supprimer définitivement/ });
      expect(confirm).toHaveProperty("disabled", true);
      await user.type(within(dialog).getByLabelText(/Pour confirmer/), "supprimer");
      expect(confirm).toHaveProperty("disabled", false);
      expect(calls.some((call) => call.method === "DELETE")).toBe(false);

      await user.click(confirm);
      await waitFor(() =>
        expect(calls.find((call) => call.method === "DELETE")?.url).toBe(
          "/api/admin/user-deletion?id=2"
        )
      );
      expect(
        await screen.findByText("Le compte de Marie Dupont a été supprimé définitivement.")
      ).toBeTruthy();
    });

    it("affiche le refus du serveur sans fermer la fenêtre", async () => {
      mockDeletionApi();
      const baseFetch = vi.mocked(fetch).getMockImplementation();
      vi.mocked(fetch).mockImplementation(async (input, init) => {
        if (String(input).startsWith("/api/admin/user-deletion") && init?.method === "DELETE") {
          return jsonResponse(
            { error: "Impossible de supprimer le dernier super-administrateur." },
            400
          );
        }
        if (!baseFetch) throw new Error("fetch non simulé");
        return baseFetch(input, init);
      });
      render(
        <UsersAdminClient currentUserRole="SUPER_ADMIN" currentUserEmail="root@example.com" />
      );
      const user = await openSheet("Marie Dupont");
      await user.click(screen.getByRole("button", { name: /Supprimer le compte/ }));
      const dialog = await screen.findByRole("dialog");
      await within(dialog).findByTestId("deletion-impact");
      await user.type(within(dialog).getByLabelText(/Pour confirmer/), "SUPPRIMER");
      await user.click(within(dialog).getByRole("button", { name: /Supprimer définitivement/ }));

      expect(await within(dialog).findByRole("alert")).toHaveTextContent(
        "Impossible de supprimer le dernier super-administrateur."
      );
    });
  });

  describe("invitation à l'espace musicien", () => {
    it("propose l'invitation aux comptes avec e-mail, jamais au compte géré", async () => {
      mockApi();
      render(<UsersAdminClient currentUserRole="ADMIN" currentUserEmail="admin@example.com" />);
      await screen.findByText("Tom Petit");

      expect(
        within(row("Léa Dupont")).getByRole("button", { name: /^Inviter Léa Dupont/ })
      ).toBeTruthy();
      expect(
        within(row("Marie Dupont")).getByRole("button", { name: /^Inviter Marie Dupont/ })
      ).toBeTruthy();
      expect(within(row("Tom Petit")).queryByRole("button", { name: /^Inviter/ })).toBeNull();
    });

    it("demande confirmation, envoie l'invitation puis l'annonce", async () => {
      const user = userEvent.setup();
      const calls = mockApi();
      render(<UsersAdminClient currentUserRole="ADMIN" currentUserEmail="admin@example.com" />);
      await screen.findByText("Tom Petit");

      await user.click(within(row("Paul Durand")).getByRole("button", { name: /^Inviter/ }));
      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByText("paul@example.com")).toBeTruthy();
      expect(calls.some((call) => call.url === "/api/admin/invitations")).toBe(false);

      await user.click(within(dialog).getByRole("button", { name: /Envoyer l'invitation/ }));

      await waitFor(() =>
        expect(calls.find((call) => call.url === "/api/admin/invitations")).toMatchObject({
          method: "POST",
          body: { userId: 4 },
        })
      );
      expect(
        await screen.findByText("Invitation envoyée à Paul Durand (paul@example.com).")
      ).toBeTruthy();
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    });

    it("affiche le refus du serveur dans la fenêtre", async () => {
      const user = userEvent.setup();
      mockApi();
      const baseFetch = vi.mocked(fetch).getMockImplementation();
      vi.mocked(fetch).mockImplementation(async (input, init) => {
        if (String(input) === "/api/admin/invitations") {
          return jsonResponse({ error: "Une invitation vient d'être envoyée à ce compte." }, 429);
        }
        if (!baseFetch) throw new Error("fetch non simulé");
        return baseFetch(input, init);
      });
      render(<UsersAdminClient currentUserRole="ADMIN" currentUserEmail="admin@example.com" />);
      await screen.findByText("Tom Petit");

      await user.click(within(row("Léa Dupont")).getByRole("button", { name: /^Inviter/ }));
      const dialog = await screen.findByRole("dialog");
      await user.click(within(dialog).getByRole("button", { name: /Envoyer l'invitation/ }));

      expect(await within(dialog).findByRole("alert")).toHaveTextContent(
        "Une invitation vient d'être envoyée à ce compte."
      );
    });

    it("se lance aussi depuis la fiche, avec la date de la dernière invitation", async () => {
      const user = userEvent.setup();
      const calls = mockApi();
      const baseFetch = vi.mocked(fetch).getMockImplementation();
      vi.mocked(fetch).mockImplementation(async (input, init) => {
        if (String(input) === "/api/admin/users" && (init?.method ?? "GET") === "GET") {
          calls.push({ url: "/api/admin/users", method: "GET", body: undefined });
          return jsonResponse(
            users.map((u) => (u.id === 1 ? { ...u, last_invited_at: "2026-12-01 09:30:00" } : u))
          );
        }
        if (!baseFetch) throw new Error("fetch non simulé");
        return baseFetch(input, init);
      });
      render(<UsersAdminClient currentUserRole="ADMIN" currentUserEmail="admin@example.com" />);
      await screen.findByText("Tom Petit");

      await user.click(within(row("Léa Dupont")).getByRole("button", { name: /Voir la fiche/ }));
      const block = await screen.findByTestId("invitation-block");
      expect(block).toHaveTextContent("Invitation envoyée le 01/12/2026");
      await user.click(within(block).getByRole("button", { name: /Renvoyer une invitation/ }));

      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByText("Inviter à l'espace musicien")).toBeTruthy();
    });
  });

  describe("changement de sa propre adresse", { timeout: 20_000 }, () => {
    const open = async (email: string, currentEmail = "paul@example.com") => {
      const user = userEvent.setup();
      const calls = mockApi();
      render(<UsersAdminClient currentUserRole="SUPER_ADMIN" currentUserEmail={currentEmail} />);
      await screen.findByText("Paul Durand");
      await user.click(screen.getByRole("button", { name: "Modifier Paul Durand" }));
      const dialog = await screen.findByRole("dialog");
      const field = within(dialog).getByLabelText("Email *");
      await user.clear(field);
      await user.type(field, email);
      await user.click(within(dialog).getByRole("button", { name: "Enregistrer" }));
      return { user, calls };
    };
    const puts = (calls: Call[]) => calls.filter((call) => call.method === "PUT");

    it("demande confirmation, n'envoie rien avant le oui, et annule sans écrire", async () => {
      const { user, calls } = await open("paul.nouveau@example.com");
      const confirmation = await screen.findByRole("alertdialog");
      expect(confirmation).toHaveTextContent(
        "Vous serez déconnecté ; si vous êtes opérateur Communication, ce droit sera retiré."
      );
      expect(puts(calls)).toHaveLength(0);
      await user.click(within(confirmation).getByRole("button", { name: "Annuler" }));
      expect(puts(calls)).toHaveLength(0);
    });

    it("envoie la modification après confirmation", async () => {
      const { user, calls } = await open("paul.nouveau@example.com");
      const confirmation = await screen.findByRole("alertdialog");
      await user.click(within(confirmation).getByRole("button", { name: "Changer mon adresse" }));
      await waitFor(() => expect(puts(calls)).toHaveLength(1));
      expect(puts(calls)[0].body).toMatchObject({ email: "paul.nouveau@example.com" });
    });

    it("n'en demande pas pour une adresse qui ne diffère que par la casse, ni pour le compte d'un autre", async () => {
      const same = await open("  PAUL@example.com ");
      await waitFor(() => expect(puts(same.calls)).toHaveLength(1));
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    it("n'en demande pas quand on modifie le compte d'un autre", async () => {
      const { calls } = await open("paul.nouveau@example.com", "root@example.com");
      await waitFor(() => expect(puts(calls)).toHaveLength(1));
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
  });
});
