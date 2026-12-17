// @vitest-environment node
import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import mjml2html from "mjml";
import { describe, expect, it } from "vitest";
import { templateRegistry } from "..";
import { ANNONCE_HTML } from "../mjml/annonce-html";
import { SUCY_DANSANT_2027_ADHERENTS_HTML } from "../mjml/sucy-dansant-2027-adherents-html";
import { SUCY_DANSANT_2027_CLUBS_HTML } from "../mjml/sucy-dansant-2027-clubs-html";
import { SUCY_DANSANT_2027_MERCI_HTML } from "../mjml/sucy-dansant-2027-merci-html";
import { SUCY_DANSANT_2027_MERCI_INSCRITS_HTML } from "../mjml/sucy-dansant-2027-merci-inscrits-html";
import { SUCY_DANSANT_2027_PARTENAIRES_HTML } from "../mjml/sucy-dansant-2027-partenaires-html";
import { SUCY_DANSANT_2027_PUBLIC_HTML } from "../mjml/sucy-dansant-2027-public-html";
import { MARKER_OPEN_PIXEL, MARKER_PREFERENCES, MARKER_UNSUBSCRIBE, linkMarker } from "../types";

const { getTemplate, listTemplates, renderTemplate } = templateRegistry;
const versions = {
  "sucy-dansant-2027-merci": SUCY_DANSANT_2027_MERCI_HTML,
  "sucy-dansant-2027-merci-inscrits": SUCY_DANSANT_2027_MERCI_INSCRITS_HTML,
  "sucy-dansant-2027-adherents": SUCY_DANSANT_2027_ADHERENTS_HTML,
  "sucy-dansant-2027-clubs": SUCY_DANSANT_2027_CLUBS_HTML,
  "sucy-dansant-2027-partenaires": SUCY_DANSANT_2027_PARTENAIRES_HTML,
  "sucy-dansant-2027-public": SUCY_DANSANT_2027_PUBLIC_HTML,
  annonce: ANNONCE_HTML,
};

describe("registre des modèles de campagne", () => {
  it("liste les sept modèles sans exposer les métadonnées internes à la modification", () => {
    expect(listTemplates().map(({ key }) => key)).toEqual(Object.keys(versions));
    const annonce = getTemplate("annonce");
    expect(annonce?.fields).toHaveLength(9);
    annonce?.fields.pop();
    expect(getTemplate("annonce")?.fields).toHaveLength(9);
    expect(getTemplate("modele-inconnu")).toBeNull();
    expect(() => renderTemplate("modele-inconnu", { preheader: "Test", fields: {} })).toThrow(
      "Modèle d’e-mail inconnu"
    );
  });

  it.each(Object.entries(versions))(
    "synchronise le modèle MJML %s avec le HTML généré",
    async (key, expected) => {
      const source = readFileSync(new URL(`../mjml/${key}.mjml`, import.meta.url), "utf8");
      const { html, errors } = await mjml2html(source, { validationLevel: "strict" });
      expect(errors).toEqual([]);
      expect(html).toBe(expected);
      expect(getTemplate(key)?.defaultSubject).toBe(
        source.match(/<mj-title>(.*?)<\/mj-title>/)?.[1].replaceAll("&#160;", "\u00a0")
      );
    }
  );

  it.each(Object.keys(versions))(
    "rend %s en HTML et texte, sans dépasser 100 000 octets",
    (key) => {
      const info = getTemplate(key)!;
      const { html, text, linkKeys } = renderTemplate(key, {
        preheader: "Un aperçu fictif <&>",
        fields: {},
      });
      expect(html).toContain("Un aperçu fictif &lt;&amp;&gt;");
      expect(html).not.toMatch(/\{\{(?:field|if|end):/);
      expect(html).not.toContain("répondez simplement « Stop »");
      expect(text).not.toContain("répondez simplement « Stop »");
      expect(html).toContain(`href="${MARKER_UNSUBSCRIBE}"`);
      expect(html).toContain(`href="${MARKER_PREFERENCES}"`);
      expect(text).toContain(`Se désinscrire : ${MARKER_UNSUBSCRIBE}`);
      expect(text).toContain(`Gérer mes préférences : ${MARKER_PREFERENCES}`);
      expect(html).toContain(`${MARKER_OPEN_PIXEL}</body>`);
      expect(html.split(MARKER_OPEN_PIXEL)).toHaveLength(2);
      expect(text).not.toContain(MARKER_OPEN_PIXEL);
      expect(Buffer.byteLength(html, "utf8")).toBeLessThan(100_000);
      expect(linkKeys).toEqual(info.links.map(({ key: linkKey }) => linkKey));
      for (const link of info.links) {
        expect(html).toContain(`href="${linkMarker(link.key)}"`);
        expect(text).toContain(` : ${linkMarker(link.key)}`);
        expect(link.defaultUrl).toMatch(/^https:\/\//);
      }
      expect(html.slice(html.indexOf("<body"))).not.toMatch(/href="https?:\/\//);
      if (key !== "annonce") {
        expect(info.fields).toEqual([]);
        expect(html).toContain('href="mailto:');
        expect(html).toContain('href="tel:');
        expect(html).toContain('src="https://');
      }
    }
  );
});

describe("modèle annonce", () => {
  it("échappe les champs et transforme les lignes vides en paragraphes", () => {
    const { html, text } = renderTemplate("annonce", {
      preheader: "Test",
      fields: {
        titre: "Une <script>fête</script>",
        corps: "Premier paragraphe.\r\nLigne suivante.\r\n \r\nDeuxième & dernier paragraphe.",
        image_url: "https://example.test/illustration.png?a=1&b=2",
        image_alt: 'Un dessin "fictif" <bleu>',
        bouton_libelle: "Voir le programme fictif",
      },
    });
    expect(html).toContain("Une &lt;script&gt;fête&lt;/script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain('alt="Un dessin &quot;fictif&quot; &lt;bleu&gt;"');
    expect(html).toContain('src="https://example.test/illustration.png?a=1&amp;b=2"');
    expect(html).toContain("Premier paragraphe.<br />Ligne suivante.</p><p");
    expect(html).toContain("Deuxième &amp; dernier paragraphe.</p>");
    expect(text).toContain(
      "Premier paragraphe.\nLigne suivante.\n\nDeuxième & dernier paragraphe."
    );
    expect(text).toContain("Voir le programme fictif : {{link:bouton}}");
  });

  it.each([
    "http://example.test/image.png",
    "//example.test/image.png",
    "javascript:void(0)",
    "https://",
  ])("refuse l’adresse d’image invalide ou non HTTPS %s", (image_url) => {
    expect(() => renderTemplate("annonce", { preheader: "Test", fields: { image_url } })).toThrow(
      "adresse HTTPS valide"
    );
  });

  it("omet les blocs facultatifs vides et ne déclare pas de lien de bouton absent", () => {
    const { html, text, linkKeys } = renderTemplate("annonce", {
      preheader: "",
      fields: { bouton_libelle: " ", image_url: "", image_alt: "Illustration fictive" },
    });
    expect(linkKeys).toEqual([]);
    expect(html).not.toMatch(/<img\b|\{\{link:bouton\}\}/);
    expect(text).not.toMatch(/Illustration fictive|\{\{link:bouton\}\}/);
  });

  it("refuse les champs requis vides, trop longs ou contenant un marqueur réservé", () => {
    expect(() => renderTemplate("annonce", { preheader: "Test", fields: { titre: " " } })).toThrow(
      "« Titre » est obligatoire"
    );
    expect(() =>
      renderTemplate("annonce", { preheader: "Test", fields: { corps: "a".repeat(4001) } })
    ).toThrow("4000 caractères");
    expect(() =>
      renderTemplate("annonce", { preheader: "Test", fields: { corps: "{{preferences_url}}" } })
    ).toThrow("marqueur réservé");
  });

  it("reste sous 100 000 octets même avec de nombreux paragraphes à échapper", () => {
    const { html } = renderTemplate("annonce", {
      preheader: "Test",
      fields: { corps: "<\n\n".repeat(1333) },
    });
    expect(Buffer.byteLength(html, "utf8")).toBeLessThan(100_000);
  });
});
