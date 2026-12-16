// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import mjml2html from "mjml";
import { describe, expect, it } from "vitest";
import { INVITATION_HTML } from "../emails/invitation-html";
import { buildInvitationEmail, formatChildrenFirstNames } from "../invitation-email";

const MJML_PATH = fileURLToPath(new URL("../emails/invitation.mjml", import.meta.url));
const LOGIN_URL = "https://amis-harmonie-sucy.fr/musician/verify?token=abc123";
const LOGIN_PAGE_URL = "https://amis-harmonie-sucy.fr/musician/login";

function input(overrides: Partial<Parameters<typeof buildInvitationEmail>[0]> = {}) {
  return {
    to: "lea@example.test",
    firstName: "Léa",
    isGuardian: false,
    childrenNames: null,
    loginUrl: LOGIN_URL,
    loginPageUrl: LOGIN_PAGE_URL,
    ...overrides,
  };
}

describe("e-mail d'invitation à l'espace musicien (MJML)", () => {
  it("le HTML généré est synchronisé avec invitation.mjml (npm run emails:build)", async () => {
    const { html, errors } = await mjml2html(readFileSync(MJML_PATH, "utf8"), {
      validationLevel: "strict",
    });
    expect(errors).toEqual([]);
    expect(html).toBe(INVITATION_HTML);
  });

  it("n'utilise que des emplacements connus", () => {
    const placeholders = new Set(
      [...INVITATION_HTML.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1])
    );
    expect([...placeholders].sort()).toEqual(
      [
        "benefits",
        "ctaUrl",
        "email",
        "greeting",
        "intro",
        "loginPageUrl",
        "preheader",
        "validity",
      ].sort()
    );
  });

  it("remplit tous les emplacements et met le lien de connexion dans le bouton et le texte", () => {
    const email = buildInvitationEmail(input());
    expect(email.to).toBe("lea@example.test");
    expect(email.subject).toBe("Votre espace musicien vous attend");
    expect(email.html).not.toMatch(/\{\{\w+\}\}/);
    expect(email.html).toContain(`href="${LOGIN_URL}"`);
    expect(email.html).toContain("Bonjour Léa,");
    expect(email.html).toContain("7 jours");
    expect(email.html).toContain(`href="${LOGIN_PAGE_URL}"`);
    expect(email.text).toContain(LOGIN_URL);
    expect(email.text).toContain("lea@example.test");
    expect(email.text).toContain("Compléter votre profil");
  });

  it("échappe les valeurs saisies (prénom, adresse)", () => {
    const email = buildInvitationEmail(
      input({ firstName: '<img src=x onerror="alert(1)">', to: "a&b@example.test" })
    );
    expect(email.html).not.toContain("<img src=x");
    expect(email.html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(email.html).toContain("a&amp;b@example.test");
  });

  it("ne relit pas une valeur injectée : « {{ctaUrl}} » dans un prénom reste du texte", () => {
    const email = buildInvitationEmail(input({ firstName: "{{ctaUrl}}" }));
    expect(email.html).toContain("Bonjour {{ctaUrl}},");
  });

  it("salue sans prénom quand le profil n'est pas rempli", () => {
    const email = buildInvitationEmail(input({ firstName: null }));
    expect(email.html).toContain("Bonjour,");
    expect(email.text.startsWith("Bonjour,")).toBe(true);
  });

  it("parle des enfants à un responsable légal", () => {
    const email = buildInvitationEmail(
      input({ isGuardian: true, firstName: "Marie", childrenNames: "Léa Dupont, Tom Petit" })
    );
    expect(email.subject).toBe("Votre accès à l'espace musicien de Léa et Tom");
    expect(email.html).toContain("pour suivre Léa et Tom à l&#39;Harmonie");
    expect(email.text).toContain("Compléter la fiche de Léa et Tom");
    expect(email.text).not.toContain("Compléter votre profil");
  });

  it("reste correct pour un responsable sans enfant relié", () => {
    const email = buildInvitationEmail(input({ isGuardian: true, childrenNames: null }));
    expect(email.subject).toBe("Votre accès à l'espace musicien");
    expect(email.text).toContain("pour suivre votre enfant");
    expect(email.text).toContain("Compléter la fiche de votre enfant");
  });
});

describe("formatChildrenFirstNames", () => {
  it.each([
    [null, ""],
    ["Léa Dupont", "Léa"],
    ["Léa Dupont, Tom Petit", "Léa et Tom"],
    ["Léa Dupont, Tom Petit, Zoé Martin", "Léa, Tom et Zoé"],
  ])("%s → %s", (names, expected) => {
    expect(formatChildrenFirstNames(names)).toBe(expected);
  });
});
