import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MusicianBottomTabBar } from "../MusicianBottomTabBar";
import { MusicianProfileClient } from "../MusicianProfile";
import { MusicianSidebar } from "../MusicianSidebar";
import { useMusicianSession } from "../MusicianSession";
import {
  isGuardianCoordinatesComplete,
  isMusicianProfileComplete,
  type ProfileWithInstruments,
} from "../profile-validation";
import { GUARDIAN_SELF, LEA, SELF, withSession } from "./session-fixtures";

function completeProfile(overrides: Partial<ProfileWithInstruments> = {}): ProfileWithInstruments {
  return {
    first_name: "Claire",
    last_name: "Martin",
    date_of_birth: "1990-01-15",
    phone: "06 00 00 00 00",
    address_line1: "1 rue de l'Harmonie",
    postal_code: "94370",
    city: "Sucy-en-Brie",
    harmonie_start_date: "2020-09-01",
    is_conservatory_student: 0,
    emergency_contact_first_name: "Camille",
    emergency_contact_last_name: "Martin",
    emergency_contact_phone: "06 11 11 11 11",
    image_consent: 1,
    harmonieInstruments: ["Trompette"],
    primaryHarmonieInstrument: "Trompette",
    imageConsentDetail: { linked: false, effective: 1, mine: null, guardians: [] },
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("règle du verrou : isMusicianProfileComplete", () => {
  it("accepte un profil complet et refuse un champ obligatoire manquant", () => {
    expect(isMusicianProfileComplete(completeProfile(), false)).toBe(true);
    expect(isMusicianProfileComplete(completeProfile({ phone: "" }), false)).toBe(false);
    expect(isMusicianProfileComplete(completeProfile({ harmonieInstruments: [] }), false)).toBe(
      false
    );
    expect(
      isMusicianProfileComplete(completeProfile({ is_conservatory_student: undefined }), false)
    ).toBe(false);
  });

  it("exige le droit à l'image d'un musicien non relié", () => {
    const profile = completeProfile({
      image_consent: undefined,
      imageConsentDetail: { linked: false, effective: null, mine: null, guardians: [] },
    });
    expect(isMusicianProfileComplete(profile, false)).toBe(false);
  });

  it("ne l'exige pas d'un musicien relié qui se connecte lui-même", () => {
    const profile = completeProfile({
      imageConsentLocked: true,
      imageConsentDetail: { linked: true, effective: null, mine: null, guardians: [] },
    });
    expect(isMusicianProfileComplete(profile, false)).toBe(true);
  });

  it("l'exige du responsable seulement si personne n'a encore répondu pour l'enfant", () => {
    const unanswered = completeProfile({
      image_consent: undefined,
      imageConsentDetail: { linked: true, effective: null, mine: null, guardians: [] },
    });
    expect(isMusicianProfileComplete(unanswered, true)).toBe(false);

    // Réponse d'un autre parent : le profil est complet même si « mine » est vide.
    const answered = completeProfile({
      image_consent: undefined,
      imageConsentDetail: { linked: true, effective: 0, mine: null, guardians: [] },
    });
    expect(isMusicianProfileComplete(answered, true)).toBe(true);
  });

  it("ne demande au responsable sur son compte que son prénom et son nom", () => {
    expect(isGuardianCoordinatesComplete({ first_name: "Marie", last_name: "Petit" })).toBe(true);
    expect(isGuardianCoordinatesComplete({ first_name: "Marie", last_name: " " })).toBe(false);
    expect(isGuardianCoordinatesComplete({})).toBe(false);
  });
});

describe("navigation verrouillée tant que le profil est incomplet", () => {
  it("la barre latérale ne laisse que « Mon profil » accessible", () => {
    render(
      withSession(
        { profiles: [SELF], profileIncomplete: true },
        <MusicianSidebar pathname="/musician/profile" firstName="Claire" lastName="Martin" />
      )
    );
    const nav = screen.getByRole("navigation", { name: "Sections de l'espace musicien" });
    expect(
      within(nav)
        .getAllByRole("link")
        .map((link) => link.textContent)
    ).toEqual(["Mon profil"]);
    expect(within(nav).getByText("Complétez votre profil pour débloquer les autres rubriques."));
    const locked = nav.querySelectorAll('[aria-disabled="true"]');
    expect(locked).toHaveLength(7);
    expect(within(nav).getByText("Mes prestations").closest("a")).toBeNull();
  });

  it("parle de l'enfant quand un responsable agit pour lui", () => {
    render(
      withSession(
        {
          profiles: [GUARDIAN_SELF, LEA],
          userId: LEA.userId,
          delegated: true,
          profileIncomplete: true,
        },
        <MusicianSidebar pathname="/musician/profile" firstName="Léa" lastName="Martin" />
      )
    );
    expect(
      screen.getByText("Complétez le profil de Léa pour débloquer les autres rubriques.")
    ).toBeInTheDocument();
  });

  it("les onglets mobiles sont verrouillés, sans lien", () => {
    render(
      withSession(
        { profiles: [SELF], profileIncomplete: true },
        <MusicianBottomTabBar pathname="/musician/profile" firstName="Claire" lastName="Martin" />
      )
    );
    const nav = screen.getByRole("navigation", { name: "Navigation mobile" });
    expect(within(nav).queryAllByRole("link")).toHaveLength(0);
    expect(nav.querySelectorAll('[aria-disabled="true"]')).toHaveLength(3);
  });

  it("profil complet : tout est accessible, adhésion et assurance marquées « Facultatif »", () => {
    render(
      withSession(
        { profiles: [SELF] },
        <MusicianSidebar pathname="/musician/" firstName="Claire" lastName="Martin" />
      )
    );
    const nav = screen.getByRole("navigation", { name: "Sections de l'espace musicien" });
    expect(nav.querySelectorAll('[aria-disabled="true"]')).toHaveLength(0);
    expect(within(nav).getByRole("link", { name: /Assurance/ })).toHaveTextContent("Facultatif");
    expect(within(nav).getByRole("link", { name: /Adhésion/ })).toHaveTextContent("Facultatif");
    expect(within(nav).getByRole("link", { name: /Trombinoscope/ })).not.toHaveTextContent(
      "Facultatif"
    );
  });
});

describe("page profil verrouillée", () => {
  let profileResponses: ProfileWithInstruments[];

  function SessionProbe() {
    const { profileComplete } = useMusicianSession();
    return <p data-testid="session-state">{profileComplete ? "ouvert" : "verrouillé"}</p>;
  }

  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: string | URL | Request, init?: Parameters<typeof fetch>[1]) => {
        if (init?.method === "PUT") return jsonResponse({ success: true });
        const next = profileResponses.length > 1 ? profileResponses.shift() : profileResponses[0];
        return jsonResponse(next);
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("accueille avec un bandeau, puis déverrouille dès l'enregistrement d'un profil complet", async () => {
    const user = userEvent.setup();
    profileResponses = [completeProfile({ phone: "" }), completeProfile()];
    render(
      withSession(
        { profiles: [SELF], profileIncomplete: true },
        <>
          <MusicianProfileClient userId={SELF.userId} />
          <SessionProbe />
        </>
      )
    );

    expect(await screen.findByTestId("profile-gate")).toHaveTextContent(
      "Bienvenue dans votre espace musicien !"
    );
    expect(screen.getByTestId("session-state")).toHaveTextContent("verrouillé");

    await user.type(document.getElementById("phone") as HTMLElement, "06 00 00 00 00");
    await user.click(screen.getAllByRole("button", { name: /Enregistrer/ })[0]);

    expect(
      await screen.findByText(
        "Votre profil est complet : tout votre espace est maintenant accessible."
      )
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Aller à l'accueil/ })).toHaveAttribute(
      "href",
      "/musician/"
    );
    expect(screen.getByTestId("session-state")).toHaveTextContent("ouvert");
    expect(screen.queryByTestId("profile-gate")).not.toBeInTheDocument();
  });

  it("ne montre pas de bandeau quand le profil est déjà complet", async () => {
    profileResponses = [completeProfile()];
    render(withSession({ profiles: [SELF] }, <MusicianProfileClient userId={SELF.userId} />));
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: /Enregistrer/ })).toBeTruthy()
    );
    expect(screen.queryByTestId("profile-gate")).not.toBeInTheDocument();
  });
});
