import type { TemplateInfo } from "../api-types";
import { FOOTER_TEXT } from "./footer";
import { SUCY_DANSANT_2027_ADHERENTS_HTML } from "./mjml/sucy-dansant-2027-adherents-html";
import { SUCY_DANSANT_2027_CLUBS_HTML } from "./mjml/sucy-dansant-2027-clubs-html";
import { SUCY_DANSANT_2027_MERCI_HTML } from "./mjml/sucy-dansant-2027-merci-html";
import { SUCY_DANSANT_2027_MERCI_INSCRITS_HTML } from "./mjml/sucy-dansant-2027-merci-inscrits-html";
import { SUCY_DANSANT_2027_PARTENAIRES_HTML } from "./mjml/sucy-dansant-2027-partenaires-html";
import { SUCY_DANSANT_2027_PUBLIC_HTML } from "./mjml/sucy-dansant-2027-public-html";
import { linkMarker } from "./types";

const site = "https://amis-harmonie-sucy.fr";
const eventUrl = `${site}/sucy-dansant-2027`;
const links: TemplateInfo["links"] = [
  { key: "affiche", label: "Affiche cliquable", defaultUrl: eventUrl },
  {
    key: "reserver",
    label: "Je réserve ma place",
    defaultUrl:
      "https://www.helloasso.com/associations/les-amis-de-l-harmonie/evenements/the-dansant-2027-sucy-en-brie",
  },
  { key: "page_evenement", label: "Tout savoir sur Sucy Dansant", defaultUrl: eventUrl },
  {
    key: "video_2026",
    label: "Vidéo du Thé Dansant 2026",
    defaultUrl: "https://www.youtube.com/watch?v=8s0ZlxZ2RVM",
  },
  {
    key: "site_signature",
    label: "Site de l’association (signature)",
    defaultUrl: "https://www.amis-harmonie-sucy.fr",
  },
  {
    key: "youtube",
    label: "YouTube",
    defaultUrl: "https://www.youtube.com/@HarmonieMunicipaledeSucy",
  },
  {
    key: "instagram",
    label: "Instagram",
    defaultUrl: "https://www.instagram.com/harmoniemunicipaledesucy/",
  },
  {
    key: "facebook",
    label: "Facebook",
    defaultUrl: "https://www.facebook.com/HarmonieMunicipaleDeSucy/",
  },
  { key: "site", label: "Site de l’association (pied de page)", defaultUrl: site },
];

interface Variant {
  key: string;
  audience: string;
  html: string;
  subject: string;
  preheader: string;
  heading: string;
  lead: string;
  paragraphs: [string, string];
  callout: string;
  closing: string;
  introduction?: string;
}

const variants: Variant[] = [
  {
    key: "merci",
    audience: "Remerciements Rencontre d’Harmonies",
    html: SUCY_DANSANT_2027_MERCI_HTML,
    subject: "Un mois après la Rencontre, merci\u00a0! Rendez-vous sur la piste le 31 janvier",
    preheader: "Du final à 80 musiciens au prochain rendez-vous de l’Harmonie à Sucy.",
    introduction: `Rencontre d’Harmonies · samedi 14 novembre 2026
Merci d’être venus !

Chères amies, chers amis,

Un mois déjà depuis la Rencontre d’Harmonies du 14 novembre ! De ma place parmi les saxophones, je garde surtout le souvenir du final : 80 musiciens réunis sur scène et, en face de nous, une salle presque pleine.

Au nom des musiciens de Sucy et de Villecresnes, des élèves du conservatoire et des bénévoles, merci pour votre accueil et vos applaudissements. Ils ont fait de ce samedi un très beau souvenir pour nous tous.`,
    heading: "Même salle, cette fois on danse !",
    lead: "Dimanche 31 janvier, on vous laisse la piste.",
    paragraphs: [
      "En novembre, vous étiez dans le public. Le 31 janvier, nous aimerions vous retrouver à l’Espace Jean-Marie Poirier pour Sucy Dansant, le nouveau nom de notre thé dansant.",
      "Nous serons 40 musiciens sur scène. Sur la piste, les deux danseurs de ProviDanse vous montreront les pas. Et si vous venez sans partenaire, les taxi-danseurs seront là pour vous inviter.",
    ],
    callout: "Qui vous accompagnait au concert ? Proposez-lui une danse !",
    closing: "Encore merci pour vos applaudissements !",
  },
  {
    key: "merci-inscrits",
    audience: "Remerciements Rencontre d’Harmonies (inscrits)",
    html: SUCY_DANSANT_2027_MERCI_INSCRITS_HTML,
    subject: "Merci pour votre inscription à la Rencontre ! Rendez-vous sur la piste le 31 janvier",
    preheader: "Du final à 80 musiciens au prochain rendez-vous de l’Harmonie à Sucy.",
    introduction: `Rencontre d’Harmonies · samedi 14 novembre 2026
Merci de votre inscription !

Chères amies, chers amis,

Un mois déjà depuis la Rencontre d’Harmonies du 14 novembre ! Merci de vous y être inscrits. De ma place parmi les saxophones, je garde surtout le souvenir du final : 80 musiciens réunis sur scène et, en face de nous, une salle presque pleine.

Au nom des musiciens de Sucy et de Villecresnes, des élèves du conservatoire et des bénévoles, merci pour votre intérêt. Que vous ayez pu venir ou non ce jour-là, nous serions heureux de vous retrouver très bientôt.`,
    heading: "Même salle, cette fois on danse !",
    lead: "Dimanche 31 janvier, on vous laisse la piste.",
    paragraphs: [
      "Le 31 janvier, nous aimerions vous accueillir à l’Espace Jean-Marie Poirier pour Sucy Dansant, le nouveau nom de notre thé dansant.",
      "Nous serons 40 musiciens sur scène. Sur la piste, les deux danseurs de ProviDanse vous montreront les pas. Et si vous venez sans partenaire, les taxi-danseurs seront là pour vous inviter.",
    ],
    callout: "En famille ou entre amis, entrez dans la danse !",
    closing: "Au plaisir de vous retrouver sur la piste !",
  },
  {
    key: "adherents",
    audience: "Adhérents",
    html: SUCY_DANSANT_2027_ADHERENTS_HTML,
    subject: "Sucy Dansant\u00a0: retrouvons-nous le 31 janvier entre Amis de l’Harmonie",
    preheader: "Une occasion de se revoir, avec un tarif à 15\u00a0€ pour les adhérents 2026-2027.",
    heading: "Entre Amis de l’Harmonie",
    lead: "Et si on se retrouvait ailleurs que dans les rangs du public ?",
    paragraphs: [
      "Vous faites ou avez fait partie des Amis de l’Harmonie. Merci pour les coups de main, les encouragements et le soutien que vous nous avez apportés au fil des saisons.",
      "Le 31 janvier, j’aimerais vous retrouver à notre thé dansant. Nous serons 40 à jouer pour vous et le duo ProviDanse guidera les danses en ligne. À la pause, on aura le temps de bavarder autour d’une pâtisserie !",
    ],
    callout: "Adhésion 2026-2027 à jour ? Votre place est à 15 €.",
    closing: "Au plaisir de vous revoir, quelle que soit votre saison d’adhésion !",
  },
  {
    key: "clubs",
    audience: "Clubs de danse",
    html: SUCY_DANSANT_2027_CLUBS_HTML,
    subject: "Sucy Dansant\u00a0: plus de danses en ligne pour votre club le 31 janvier",
    preheader: "Madison, kuduro et bachata avec ProviDanse et l’orchestre. Tarif club\u00a0: 20 €.",
    heading: "Votre club sur la piste",
    lead: "Cette année, on fait plus de place aux danses en ligne !",
    paragraphs: [
      "Vous connaissez déjà notre thé dansant. Pour cette édition, le duo de danseurs et DJ ProviDanse rejoint les 40 musiciens de l’Harmonie. Entre deux rocks, retrouvez votre groupe pour un madison ou essayez une nouvelle chorégraphie de kuduro.",
      "ProviDanse annonce chaque danse et montre les pas. Vous pouvez aussi venir sans partenaire : les taxi-danseurs vous inviteront sur la piste.",
    ],
    callout: "Danseurs en club : 20 € la place",
    closing: "Passez le mot à votre groupe de cours !",
  },
  {
    key: "partenaires",
    audience: "Associations partenaires",
    html: SUCY_DANSANT_2027_PARTENAIRES_HTML,
    subject: "Une sortie avec votre association\u00a0: Sucy Dansant le 31 janvier à 20\u00a0€",
    preheader: "Invitez les amis de votre association à danser ou à partager la pause gourmande.",
    heading: "Un dimanche entre amis",
    lead: "À qui allez-vous proposer de revenir avec vous ?",
    paragraphs: [
      "Lors d’une précédente édition du thé dansant, vous étiez des nôtres grâce à l’une de nos associations partenaires. Cette année, pourquoi ne pas en faire une sortie à plusieurs ?",
      "Les 40 musiciens de l’Harmonie joueront en direct. ProviDanse montrera les pas pour que même ceux qui n’ont jamais essayé le madison puissent rejoindre la ligne. On se retrouvera ensuite autour d’un verre de pétillant et d’une pâtisserie.",
    ],
    callout: "Adhérents des associations partenaires : 20 € la place",
    closing: "Au plaisir d’accueillir votre association !",
  },
  {
    key: "public",
    audience: "Grand public",
    html: SUCY_DANSANT_2027_PUBLIC_HTML,
    subject: "Le 31 janvier à Sucy, venez danser avec 40 musiciens\u00a0!",
    preheader: "Pas besoin de connaître les pas ni de venir à deux. ProviDanse vous guide.",
    heading: "On danse à Sucy ?",
    lead: "Vous connaissez l’air du madison, mais pas les pas ?",
    paragraphs: [
      "Le dimanche 31 janvier, venez les essayer avec nous ! Notre thé dansant devient Sucy Dansant. Sur scène, les 40 musiciens de l’Harmonie Municipale de Sucy-en-Brie jouent en direct. Sur la piste, le duo ProviDanse vous montre les premiers pas.",
      "Pas besoin de venir à deux : rejoignez une danse en ligne ou laissez-vous inviter par les taxi-danseurs. Et entre deux morceaux, retrouvez vos amis autour de la pause gourmande.",
    ],
    callout: "En solo, en couple ou entre amis, entrez dans la danse !",
    closing: "À bientôt sur la piste !",
  },
];

const practical = `Infos pratiques
Quand : dimanche 31 janvier 2027, de 14h à 18h (ouverture des portes à 13h30)
Où : Espace Jean-Marie Poirier, 1 esplanade du 18 Juin 1940, 94370 Sucy-en-Brie
Inclus : pause gourmande offerte (pétillant, pâtisserie et fruit)
Et aussi : tombola culturelle, avec des places de spectacles à gagner

Tarifs
Tarif classique : 25 €
Adhérent Les Amis de l’Harmonie (adhésion 2026-2027) : 15 €
Danseur en club* : 20 €
Adhérent d’une association partenaire* (Club Montaleau, Confrérie des Coteaux, SLA, Kifékoi?) : 20 €
Enfant (moins de 18 ans) : 10 €
* Un justificatif pourra vous être demandé.`;

const linkLine = (key: string): string => {
  const link = links.find((item) => item.key === key);
  if (!link) throw new Error(`Lien inconnu dans le modèle Sucy Dansant : ${key}.`);
  return `${link.label} : ${linkMarker(key)}`;
};

const signature = `Pour toute l’équipe des Amis de l’Harmonie,
Maxime Leduc, président
Les Amis de l’Harmonie de Sucy-en-Brie · 14 rue du Clos de Pacy, 94370 Sucy-en-Brie
Téléphone : 07 83 51 17 41 · contact@amis-harmonie-sucy.fr
${["site_signature", "youtube", "instagram", "facebook", "site"].map(linkLine).join("\n")}`;

export const sucyDansant2027 = variants.map((variant) => {
  const info: TemplateInfo = {
    key: `sucy-dansant-2027-${variant.key}`,
    name: `Sucy Dansant 2027 — ${variant.audience}`,
    description: `Invitation à Sucy Dansant 2027 · ${variant.audience}. Texte figé.`,
    fields: [],
    links,
    defaultSubject: variant.subject,
    defaultPreheader: variant.preheader,
  };
  const text = [
    "Les Amis de l’Harmonie de Sucy-en-Brie",
    variant.introduction,
    `Sucy Dansant · Dimanche 31 janvier 2027\n${variant.heading}\n${variant.lead}`,
    linkLine("affiche"),
    ...variant.paragraphs,
    "Danses en ligne · Bachata · Kuduro · Madison · Salsa · Rock · Pop · Disco · Tango · Country",
    variant.callout,
    practical,
    `${linkLine("reserver")}\nBilletterie en ligne sur HelloAsso, ou par téléphone au 07 83 51 17 41.`,
    ["page_evenement", "video_2026"].map(linkLine).join("\n"),
    `${variant.closing}\n${signature}`,
    FOOTER_TEXT,
  ]
    .filter(Boolean)
    .join("\n\n");
  return { info, text, html: variant.html };
});
