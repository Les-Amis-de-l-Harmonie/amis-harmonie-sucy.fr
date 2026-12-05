import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Contact } from "../Contact";
import { CONTACT_MESSAGES } from "@/lib/contact/fields";

vi.mock("@/app/components/ScrollReveal", () => ({
  ScrollReveal: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

async function fillRequired(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Nom"), "Dupont");
  await user.type(screen.getByLabelText("Prénom"), "Camille");
  await user.type(screen.getByLabelText("Votre Message"), "Bonjour");
}

describe("Contact", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("demande un e-mail ou un téléphone sans envoyer le formulaire", async () => {
    const user = userEvent.setup();
    render(<Contact />);
    await fillRequired(user);

    await user.click(screen.getByRole("button", { name: "Envoyer mon message" }));

    expect(screen.getByRole("alert")).toHaveTextContent(CONTACT_MESSAGES.missingMeans);
    expect(screen.getByLabelText("E-mail")).toHaveFocus();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("signale un téléphone invalide avant l'envoi", async () => {
    const user = userEvent.setup();
    render(<Contact />);
    await fillRequired(user);
    await user.type(screen.getByLabelText("Téléphone"), "12 34");

    await user.click(screen.getByRole("button", { name: "Envoyer mon message" }));

    expect(screen.getByRole("alert")).toHaveTextContent(CONTACT_MESSAGES.invalidPhone);
    expect(screen.getByLabelText("Téléphone")).toHaveFocus();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("envoie le formulaire avec un téléphone seul", async () => {
    const user = userEvent.setup();
    render(<Contact />);
    await fillRequired(user);
    await user.type(screen.getByLabelText("Téléphone"), "06 12 34 56 78");

    await user.click(screen.getByRole("button", { name: "Envoyer mon message" }));

    await waitFor(() => expect(screen.getByText(/Merci pour votre message/)).toBeInTheDocument());
    const body = fetchMock.mock.calls[0]?.[1]?.body as FormData;
    expect(body.get("telephone")).toBe("06 12 34 56 78");
    expect(body.get("email")).toBe("");
  });

  it("affiche l'erreur renvoyée par le serveur à côté des champs", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: CONTACT_MESSAGES.invalidEmail }), { status: 400 })
    );
    const user = userEvent.setup();
    render(<Contact />);
    await fillRequired(user);
    await user.type(screen.getByLabelText("E-mail"), "camille@example.test");

    await user.click(screen.getByRole("button", { name: "Envoyer mon message" }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(CONTACT_MESSAGES.invalidEmail)
    );
  });
});
