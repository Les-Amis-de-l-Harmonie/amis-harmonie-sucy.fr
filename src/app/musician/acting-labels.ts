import { useMusicianSession } from "./MusicianSession";
import type { ImageConsentDetail, PresenceAuthorizedBy } from "./musician-types";

/**
 * Textes du portail qui parlent à la première personne (« Mes prestations »,
 * « Votre progression »…). Quand un responsable agit pour un enfant, ils passent
 * à la troisième personne avec le prénom de l'enfant (« Prestations de Lila »).
 * Sans délégation, on renvoie exactement les textes d'origine.
 */
export interface ActingLabels {
  /** Prénom de l'enfant, `null` quand on agit pour soi. */
  name: string | null;
  navPrestations: string;
  navProfile: string;
  greeting: (firstName: string) => string;
  journeyTitle: string;
  prestationsUrgent: string;
  prestationsNext: string;
  ctaIndicatePresences: string;
  ctaSeePrestations: string;
  pageTitlePrestations: string;
  pagePendingCount: (count: number) => string;
  pageIndicateEach: string;
  pageNothingToAnswer: string;
  pageAllAnswered: string;
  pageAllAnsweredBanner: string;
  responsesHeading: string;
  /** Une phrase qui explique les boutons ✓ / ✕ de la liste (remplace la légende). */
  listHelp: string;
  /** Libellé de la ligne épinglée du tableau : « Vous » ou le prénom de l'enfant. */
  ownRowLabel: string;
  /** Nom accessible d'un bouton rapide ✓ / ✕ : « Présent le 22 novembre, Banquet à 11:30 ». */
  quickAnswer: (status: "present" | "absent", dayLabel: string, eventLabel: string) => string;
  quickSaved: string;
  quickChanged: string;
  toastAddNote: string;
  ownCommentIndicator: string;
  detailAnswerHeading: string;
  commentFieldLabel: string;
  tableHelp: string;
  currentRowBadge: string;
  viewAnswerCell: (eventLabel: string, status: string) => string;
  editAnswerCell: (eventLabel: string, status: string) => string;
  pageProfileTitle: string;
  pageProfileSubtitle: string;
  profilePhotoHint: string;
  profilePhotoPublic: string;
  clearAnswer: string;
  clearCommentWarning: string;
  editComment: string;
  commentSentWithAnswer: string;
  insuranceIntro: string;
  insuranceSaved: string;
  insuranceTitle: string;
  insuranceSaveButton: string;
  /** Verrou de l'espace tant que le profil n'est pas complet (navigation et page profil). */
  profileGateNav: string;
  profileGateTitle: string;
  profileGateText: string;
  profileUnlocked: string;
  myIdeasTab: string;
  myIdeasHeading: string;
  publicWallIntro: string;
  ideaResponseTitle: string;
  consentAllow: string;
  consentDeny: string;
  consentYourAnswer: string;
  consentOthersTitle: string;
  consentStatusTitle: string;
  consentStatus: (effective: ImageConsentDetail["effective"]) => string;
  consentRule: string;
  pageAuthorizationsPending: (count: number) => string;
  presenceLockedTitle: string;
  presenceLockedText: string;
  presenceLockedShort: string;
  presenceSheetButton: string;
  presenceDatesTitle: string;
  authTitle: string;
  authAuthorize: string;
  authWithdrawMine: string;
  authWithdrawOther: string;
  authMissing: string;
  authWaitingParents: string;
  authOutdated: string;
  authAuthorizedBy: (by: PresenceAuthorizedBy | null, dateLabel: string | null) => string;
  journey: {
    editProfile: string;
    completeProfile: string;
    seeMembership: string;
    insuranceAfterMembership: string;
    /** Adhésion et assurance sont facultatives : un mot sur ce qu'elles apportent. */
    membershipPitch: string;
    insurancePitch: string;
    optionalIntro: string;
    manageInstruments: string;
    allAnswersUpToDate: string;
    seePrestations: string;
  };
}

const PRESENCE_LOCKED_TITLE = "Les réponses se font encore dans le fichier des présences";
const PRESENCE_SHEET_BUTTON = "Ouvrir le fichier des présences";
const CONSENT_RULE =
  "Il suffit qu'un parent accepte ; si un parent refuse, la photo n'est pas utilisée.";
const TABLE_HELP =
  "Touchez une date pour voir le détail. Le chiffre d'un pupitre indique les présents sur le nombre de musiciens.";
const AUTH_OUTDATED =
  "Les informations ont changé depuis l'autorisation : vérifiez-les et confirmez à nouveau.";

function authAuthorizedBy(by: PresenceAuthorizedBy | null, dateLabel: string | null): string {
  const date = dateLabel ? ` le ${dateLabel}` : "";
  if (by?.byYou) return `Autorisé par vous${by.paper ? " (papier)" : ""}${date}`;
  if (by?.byAssociation) {
    return `Autorisé par l'association${by.paper ? " (papier)" : ""}${date}`;
  }
  const name = by?.name?.trim();
  if (!name) {
    return `${by?.paper ? "Autorisé par un responsable, sur papier" : "Autorisé"}${date}`;
  }
  const relation = by?.relation?.trim();
  return `Autorisé par ${name}${relation ? ` (${relation})` : ""}${by?.paper ? ", sur papier" : ""}${date}`;
}

export function getActingLabels(
  actingForName: string | null,
  delegated = Boolean(actingForName?.trim())
): ActingLabels {
  const name = actingForName?.trim() ? actingForName.trim() : null;
  if (!name && !delegated) {
    return {
      name: null,
      navPrestations: "Mes prestations",
      navProfile: "Mon profil",
      greeting: (firstName) => `Bonjour, ${firstName} !`,
      journeyTitle: "Votre progression",
      prestationsUrgent: "Une réponse est attendue de votre part.",
      prestationsNext: "Vos prochaines dates avec l'harmonie.",
      ctaIndicatePresences: "Indiquer mes présences",
      ctaSeePrestations: "Voir mes prestations",
      pageTitlePrestations: "Mes prestations",
      pagePendingCount: (count) =>
        `${count} prestation${count > 1 ? "s" : ""} en attente de votre réponse`,
      pageIndicateEach: "Indiquez votre présence pour chaque prestation",
      pageNothingToAnswer: "Aucune prestation ne nécessite votre réponse pour le moment.",
      pageAllAnswered: "Vous avez répondu pour toutes les prestations à venir",
      pageAllAnsweredBanner: "Vous avez répondu à toutes les prestations à venir.",
      responsesHeading: "Mes réponses",
      listHelp: "Touchez ✓ si vous venez, ✕ si vous ne venez pas.",
      ownRowLabel: "Vous",
      quickAnswer: (status, dayLabel, eventLabel) =>
        `${status === "present" ? "Présent" : "Absent"} le ${dayLabel}, ${eventLabel}`,
      quickSaved: "Réponse enregistrée",
      quickChanged: "Réponse modifiée",
      toastAddNote: "Ajouter un mot",
      ownCommentIndicator: "Vous avez laissé un commentaire",
      detailAnswerHeading: "Votre réponse",
      commentFieldLabel: "Votre commentaire (facultatif)",
      tableHelp: TABLE_HELP,
      currentRowBadge: "Vous",
      viewAnswerCell: (eventLabel, status) =>
        `Voir votre réponse pour ${eventLabel} (prestation passée), actuellement : ${status}`,
      editAnswerCell: (eventLabel, status) =>
        `Modifier votre réponse pour ${eventLabel}, actuellement : ${status}`,
      pageProfileTitle: "Mon Profil",
      pageProfileSubtitle: "Gérez vos informations personnelles",
      profilePhotoHint: "Cliquez sur l'image pour changer votre photo.",
      profilePhotoPublic:
        "Votre photo pourra être affichée sur le site internet pour le trombinoscope des musiciens.",
      clearAnswer: "Effacer ma réponse",
      clearCommentWarning: "Votre commentaire sera aussi supprimé.",
      editComment: "Modifier mon commentaire",
      commentSentWithAnswer: "Envoyé avec votre réponse",
      insuranceIntro:
        "Déclarez vos instruments si vous souhaitez qu'ils soient couverts par l'assurance de l'association.",
      insuranceSaved: "Vos instruments assurés ont été enregistrés.",
      insuranceTitle: "Mes instruments assurés",
      insuranceSaveButton: "Enregistrer mes instruments",
      profileGateNav: "Complétez votre profil pour débloquer les autres rubriques.",
      profileGateTitle: "Bienvenue dans votre espace musicien !",
      profileGateText:
        "Pour accéder à toutes les rubriques (prestations, boîte à idées, trombinoscope…), commencez par compléter votre profil, puis enregistrez-le.",
      profileUnlocked: "Votre profil est complet : tout votre espace est maintenant accessible.",
      myIdeasTab: "Mes idées",
      myIdeasHeading: "Mes idées soumises",
      publicWallIntro:
        "Soutenez vos idées préférées dès maintenant et participez à faire émerger les meilleures !",
      ideaResponseTitle: "Votre idée",
      consentAllow: "J'autorise l'utilisation de mon image",
      consentDeny: "Je n'autorise pas l'utilisation de mon image",
      consentYourAnswer: "Votre réponse",
      consentOthersTitle: "Réponses de vos parents",
      consentStatusTitle: "Situation actuelle",
      consentStatus: (effective) =>
        effective === 1
          ? "Droit à l'image accordé."
          : effective === 0
            ? "Droit à l'image refusé : votre photo n'est pas utilisée."
            : "Aucune réponse pour le moment.",
      consentRule: CONSENT_RULE,
      pageAuthorizationsPending: (count) =>
        `${count} autorisation${count > 1 ? "s" : ""} parentale${count > 1 ? "s" : ""} en attente`,
      presenceLockedTitle: PRESENCE_LOCKED_TITLE,
      presenceLockedText:
        "Cette page est en cours de finalisation. Pour l'instant, continuez à indiquer vos présences dans le fichier des présences.",
      presenceLockedShort:
        "Les présences s'indiquent encore dans le fichier des présences, pas sur le site.",
      presenceSheetButton: PRESENCE_SHEET_BUTTON,
      presenceDatesTitle: "Prochaines dates",
      authTitle: "Autorisation parentale",
      authAuthorize: "J'autorise à participer",
      authWithdrawMine: "Retirer mon autorisation",
      authWithdrawOther: "Retirer l'autorisation",
      authMissing: "Autorisation manquante",
      authWaitingParents: "En attente de l'autorisation de vos parents",
      authOutdated: AUTH_OUTDATED,
      authAuthorizedBy,
      journey: {
        editProfile: "Modifier mon profil",
        completeProfile: "Compléter mon profil",
        seeMembership: "Voir mon adhésion",
        insuranceAfterMembership:
          "Possible une fois adhérent : vos instruments couverts par l'association",
        membershipPitch: "Elle soutient l'association et vous permet d'assurer vos instruments.",
        insurancePitch: "Vos instruments peuvent être couverts par l'association.",
        optionalIntro:
          "Pour soutenir l'association et protéger vos instruments, si vous le souhaitez.",
        manageInstruments: "Gérer mes instruments",
        allAnswersUpToDate: "Toutes vos réponses sont à jour",
        seePrestations: "Voir mes prestations",
      },
    };
  }

  const subject = name ?? "ce musicien";
  return {
    name: subject,
    navPrestations: `Prestations de ${subject}`,
    navProfile: `Profil de ${subject}`,
    greeting: () => `Espace de ${subject}`,
    journeyTitle: `Progression de ${subject}`,
    prestationsUrgent: `Une réponse est attendue pour ${subject}.`,
    prestationsNext: `Les prochaines dates de ${subject} avec l'harmonie.`,
    ctaIndicatePresences: "Indiquer les présences",
    ctaSeePrestations: "Voir les prestations",
    pageTitlePrestations: `Prestations de ${subject}`,
    pagePendingCount: (count) =>
      `${count} prestation${count > 1 ? "s" : ""} en attente de réponse pour ${subject}`,
    pageIndicateEach: `Indiquez la présence de ${subject} pour chaque prestation`,
    pageNothingToAnswer: `Aucune prestation ne nécessite de réponse pour ${subject} pour le moment.`,
    pageAllAnswered: `Toutes les prestations à venir ont une réponse pour ${subject}`,
    pageAllAnsweredBanner: `Toutes les prestations à venir ont une réponse pour ${subject}.`,
    responsesHeading: `Réponses de ${subject}`,
    listHelp: `Touchez ✓ si ${subject} peut venir, ✕ si ${subject} ne peut pas venir.`,
    ownRowLabel: name ?? "Profil actif",
    quickAnswer: (status, dayLabel, eventLabel) =>
      `${status === "present" ? "Présent" : "Absent"} le ${dayLabel}, ${eventLabel}, pour ${subject}`,
    quickSaved: `Réponse enregistrée pour ${subject}`,
    quickChanged: `Réponse modifiée pour ${subject}`,
    toastAddNote: "Ajouter un mot",
    ownCommentIndicator: `Commentaire laissé pour ${subject}`,
    detailAnswerHeading: `Réponse de ${subject}`,
    commentFieldLabel: `Commentaire pour ${subject} (facultatif)`,
    tableHelp: TABLE_HELP,
    currentRowBadge: "Profil actif",
    viewAnswerCell: (eventLabel, status) =>
      `Voir la réponse de ${subject} pour ${eventLabel} (prestation passée), actuellement : ${status}`,
    editAnswerCell: (eventLabel, status) =>
      `Modifier la réponse de ${subject} pour ${eventLabel}, actuellement : ${status}`,
    pageProfileTitle: `Profil de ${subject}`,
    pageProfileSubtitle: `Gérez les informations de ${subject}`,
    profilePhotoHint: `Cliquez sur l'image pour changer la photo de ${subject}.`,
    profilePhotoPublic:
      "Cette photo pourra être affichée sur le site internet pour le trombinoscope des musiciens.",
    clearAnswer: "Effacer la réponse",
    clearCommentWarning: `Le commentaire pour ${subject} sera aussi supprimé.`,
    editComment: `Modifier le commentaire pour ${subject}`,
    commentSentWithAnswer: "Envoyé avec la réponse",
    insuranceIntro: `Déclarez les instruments de ${subject} si vous souhaitez qu'ils soient couverts par l'assurance de l'association.`,
    insuranceSaved: `Les instruments assurés de ${subject} ont été enregistrés.`,
    insuranceTitle: `Instruments assurés de ${subject}`,
    insuranceSaveButton: "Enregistrer les instruments",
    profileGateNav: `Complétez le profil de ${subject} pour débloquer les autres rubriques.`,
    profileGateTitle: `Bienvenue dans l'espace de ${subject} !`,
    profileGateText: `Pour accéder à toutes les rubriques de ${subject} (prestations, boîte à idées, trombinoscope…), commencez par compléter son profil, puis enregistrez-le.`,
    profileUnlocked: `Le profil de ${subject} est complet : tout son espace est maintenant accessible.`,
    myIdeasTab: `Idées de ${subject}`,
    myIdeasHeading: `Idées soumises par ${subject}`,
    publicWallIntro: "Les idées partagées par les musiciens de l'harmonie.",
    ideaResponseTitle: `Idée de ${subject}`,
    consentAllow: `J'autorise l'utilisation de l'image de ${name}`,
    consentDeny: `Je n'autorise pas l'utilisation de l'image de ${name}`,
    consentYourAnswer: "Votre réponse",
    consentOthersTitle: "Réponses des autres parents",
    consentStatusTitle: "Situation actuelle",
    consentStatus: (effective) =>
      effective === 1
        ? `Droit à l'image accordé pour ${name}.`
        : effective === 0
          ? `Droit à l'image refusé : la photo de ${name} n'est pas utilisée.`
          : `Aucune réponse pour le moment pour ${name}.`,
    consentRule: CONSENT_RULE,
    pageAuthorizationsPending: (count) =>
      `${count} autorisation${count > 1 ? "s" : ""} parentale${count > 1 ? "s" : ""} à donner pour ${name}`,
    presenceLockedTitle: PRESENCE_LOCKED_TITLE,
    presenceLockedText: `Cette page est en cours de finalisation. Pour l'instant, continuez à indiquer les présences de ${name} dans le fichier des présences.`,
    presenceLockedShort: `Les présences de ${name} s'indiquent encore dans le fichier des présences, pas sur le site.`,
    presenceSheetButton: PRESENCE_SHEET_BUTTON,
    presenceDatesTitle: "Prochaines dates",
    authTitle: "Autorisation parentale",
    authAuthorize: `J'autorise ${name} à participer`,
    authWithdrawMine: "Retirer mon autorisation",
    authWithdrawOther: "Retirer l'autorisation",
    authMissing: "Autorisation manquante",
    authWaitingParents: "En attente de l'autorisation de vos parents",
    authOutdated: AUTH_OUTDATED,
    authAuthorizedBy,
    journey: {
      editProfile: "Modifier le profil",
      completeProfile: "Compléter le profil",
      seeMembership: "Voir l'adhésion",
      insuranceAfterMembership: `Possible une fois adhérent : les instruments de ${subject} couverts par l'association`,
      membershipPitch: `Elle soutient l'association et permet d'assurer les instruments de ${subject}.`,
      insurancePitch: `Les instruments de ${subject} peuvent être couverts par l'association.`,
      optionalIntro: `Pour soutenir l'association et protéger les instruments de ${subject}, si vous le souhaitez.`,
      manageInstruments: "Gérer les instruments",
      allAnswersUpToDate: `Toutes les réponses de ${subject} sont à jour`,
      seePrestations: "Voir les prestations",
    },
  };
}

/** Textes adaptés au profil actif : troisième personne quand un responsable agit pour un enfant. */
export function useActingLabels(): ActingLabels {
  const { delegated, effective } = useMusicianSession();
  return getActingLabels(delegated ? (effective?.firstName ?? null) : null, delegated);
}
