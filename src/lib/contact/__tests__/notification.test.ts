// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import mjml2html from "mjml";
import { describe, expect, it } from "vitest";
import { CONTACT_NOTIFICATION_HTML } from "../emails/contact-notification-html";
import { buildContactNotificationEmail, formatReceivedAt } from "../notification";

const MJML_PATH = fileURLToPath(new URL("../emails/contact-notification.mjml", import.meta.url));
const RECEIVED_AT = new Date("2026-12-05T13:32:00Z");

function contact(overrides: Partial<Parameters<typeof buildContactNotificationEmail>[0]> = {}) {
  return {
    nom: "Dos Santos",
    prenom: "Emilie",
    email: "emilie@example.test",
    telephone: "",
    message: "Bonjour,\r\nJe suis saxophoniste.\r\nÀ bientôt",
    receivedAt: RECEIVED_AT,
    ...overrides,
  };
}

describe("copie e-mail du formulaire de contact (MJML)", () => {
  it("le HTML généré est synchronisé avec contact-notification.mjml (npm run emails:build)", async () => {
    const { html, errors } = await mjml2html(readFileSync(MJML_PATH, "utf8"), {
      validationLevel: "strict",
    });
    expect(errors).toEqual([]);
    expect(html).toBe(CONTACT_NOTIFICATION_HTML);
  });

  it("n'utilise que des emplacements connus, une seule fois chacun", () => {
    const placeholders = [...CONTACT_NOTIFICATION_HTML.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
    expect(placeholders.sort()).toEqual(
      [
        "preheader",
        "receivedAt",
        "senderName",
        "senderEmail",
        "senderPhone",
        "message",
        "replyHint",
      ].sort()
    );
  });
});

describe("buildContactNotificationEmail", () => {
  it("adresse la copie à contact@ et fait répondre à l'expéditeur", () => {
    const email = buildContactNotificationEmail(contact());

    expect(email.to).toBe("contact@amis-harmonie-sucy.fr");
    expect(email.replyTo).toBe("emilie@example.test");
    expect(email.subject).toBe("Formulaire de contact : Emilie Dos Santos");
    expect(email.text).toContain("le samedi 5 décembre 2026 à 14h32.");
    expect(email.text).toContain("De : Emilie Dos Santos");
    expect(email.text).toContain("Bonjour,\nJe suis saxophoniste.\nÀ bientôt");
    expect(email.text).toContain("https://amis-harmonie-sucy.fr/admin/contact");
    expect(email.html).toContain("Bonjour,<br />Je suis saxophoniste.<br />À bientôt");
    expect(email.html).toContain("la réponse partira directement à emilie@example.test.");
    expect(email.html).not.toMatch(/\{\{\w+\}\}/);
  });

  it("échappe le contenu et ne relit pas les emplacements injectés", () => {
    const email = buildContactNotificationEmail(
      contact({ prenom: "<b>Max</b>", message: "<script>alert(1)</script> {{replyHint}}" })
    );

    expect(email.html).not.toContain("<script");
    expect(email.html).not.toContain("<b>Max</b>");
    expect(email.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt; {{replyHint}}");
  });

  it("garde l'objet sur une ligne, même avec des retours à la ligne dans le nom", () => {
    const email = buildContactNotificationEmail(contact({ prenom: "Emilie\r\nBcc: x@y.z" }));

    expect(email.subject).toBe("Formulaire de contact : Emilie Bcc: x@y.z Dos Santos");
    expect(email.subject).not.toMatch(/[\r\n]/);
  });

  it("ne propose pas de réponse directe quand l'adresse est invalide", () => {
    const email = buildContactNotificationEmail(contact({ email: "pas-une-adresse" }));

    expect(email.replyTo).toBeUndefined();
    expect(email.text).toContain("ne semble pas valide");
  });

  it("indique « non indiqué » pour le téléphone absent", () => {
    const email = buildContactNotificationEmail(contact());

    expect(email.text).toContain("Téléphone : non indiqué");
    expect(email.html).toContain("non indiqué");
  });

  it("avec un téléphone seul : lien d'appel et invitation à rappeler", () => {
    const email = buildContactNotificationEmail(
      contact({ email: "", telephone: "+33 6 12 34 56 78" })
    );

    expect(email.replyTo).toBeUndefined();
    expect(email.text).toContain("E-mail : non indiqué");
    expect(email.text).toContain("Téléphone : +33 6 12 34 56 78");
    expect(email.text).toContain(
      "Pas d'adresse e-mail : pour répondre, appelez ou envoyez un SMS au +33 6 12 34 56 78."
    );
    expect(email.html).toContain('href="tel:+33612345678"');
  });

  it("n'injecte jamais de HTML par le numéro de téléphone", () => {
    const email = buildContactNotificationEmail(contact({ telephone: '06"><script>x</script>' }));

    expect(email.html).not.toContain("<script");
    expect(email.html).toContain('href="tel:06"');
  });

  it("formate l'heure de réception à l'heure de Paris", () => {
    expect(formatReceivedAt(new Date("2026-07-14T08:05:00Z"))).toBe(
      "mardi 14 juillet 2026 à 10h05"
    );
  });
});
