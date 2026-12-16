import { getActingLabels, type ActingLabels } from "./acting-labels";
import { PROFILE_SECTIONS, validateProfile } from "./profile-validation";
import type { ProfileWithExtras, UpcomingEvent } from "./musician-types";

export type JourneyStepStatus = "done" | "todo";

export interface JourneyStep {
  key: "profile" | "adhesion" | "assurance" | "presence";
  title: string;
  status: JourneyStepStatus;
  /** Détail chiffré ou concret — jamais un simple booléen (voir la direction Phase 2b). */
  detail: string;
  href: string;
  cta: string;
  /**
   * Démarche facultative (adhésion, assurance) : présentée à part, sans couleur d'alerte, et
   * jamais comptée dans la progression ni exigée pour « Tout est en ordre ».
   */
  optional: boolean;
}

export interface ProfileCompletionSummary {
  completedSections: number;
  totalSections: number;
  /** `true` quand aucun champ obligatoire ne manque (mêmes règles que le formulaire). */
  isComplete: boolean;
  /** `null` uniquement quand `isComplete` est vrai. */
  firstIncompleteSectionId: string | null;
}

/**
 * Réutilise telle quelle la validation du formulaire de profil
 * (`profile-validation.ts`, hors périmètre de cette phase) plutôt que de
 * dupliquer une règle de complétion distincte : le chiffre affiché à
 * l'accueil ("X sections sur 6") est donc toujours exact vis-à-vis de ce que
 * le formulaire exigera réellement à l'enregistrement.
 *
 * `{}` en second argument de `validateProfile` : aucune erreur de format en
 * temps réel à faire remonter ici, seulement les champs obligatoires
 * manquants — l'accueil n'édite aucun champ.
 */
export function summarizeProfileCompletion(
  profile: ProfileWithExtras | null
): ProfileCompletionSummary {
  const safeProfile = profile ?? {};
  const errors = validateProfile(
    safeProfile,
    {},
    {
      imageConsentLocked: safeProfile.imageConsentLocked,
    }
  );
  const requiredSections = PROFILE_SECTIONS.filter((section) => section.id !== "photo");
  const sectionsWithErrors = new Set(errors.map((error) => error.sectionId));
  const completedSections = requiredSections.filter(
    (section) => !sectionsWithErrors.has(section.id)
  ).length;

  return {
    completedSections,
    totalSections: requiredSections.length,
    isComplete: errors.length === 0,
    // Première section incomplète dans l'ordre d'**affichage** du formulaire, et
    // non dans l'ordre où `validateProfile` empile ses erreurs : celui-ci place
    // `image-consent` avant `emergency-contact`, alors que le formulaire les
    // montre dans l'ordre inverse. Sans cela, l'ancre pouvait sauter une section
    // manquante située plus haut dans la page.
    firstIncompleteSectionId:
      requiredSections.find((section) => sectionsWithErrors.has(section.id))?.id ?? null,
  };
}

/**
 * Construit le parcours de l'accueil : d'abord l'essentiel (profil, réponses de présence), puis
 * les démarches facultatives (adhésion, assurance des instruments), présentées comme telles
 * (décision du 16/12/2026 : ni obligatoires ni découragées). Chaque `href` reste cliquable.
 */
export function buildProfileJourney(
  profile: ProfileWithExtras | null,
  planningUrgent: boolean,
  urgentEvent: UpcomingEvent | null,
  pendingCount: number,
  labels: ActingLabels["journey"] = getActingLabels(null).journey
): JourneyStep[] {
  const completion = summarizeProfileCompletion(profile);
  const isMember = profile?.adhesion_2026_2027 === 1;
  const insuranceComplete = Boolean(profile?.insurance_complete);
  const insuredCount = profile?.insuranceInstruments?.length ?? 0;
  const hasPendingPresence = pendingCount > 0;

  const profileHref = completion.firstIncompleteSectionId
    ? `/musician/profile#${completion.firstIncompleteSectionId}`
    : "/musician/profile";

  return [
    {
      key: "profile",
      title: "Profil",
      status: completion.isComplete ? "done" : "todo",
      detail: `${completion.completedSections} section${completion.completedSections > 1 ? "s" : ""} sur ${completion.totalSections}`,
      href: profileHref,
      cta: completion.isComplete ? labels.editProfile : labels.completeProfile,
      optional: false,
    },
    {
      key: "presence",
      // « Prestations » et non « Réponses de présence » : la navigation, la page
      // /musician/disponibilites et ce module doivent employer le même mot pour
      // désigner la même chose.
      title: "Prestations",
      status: hasPendingPresence ? "todo" : "done",
      detail:
        planningUrgent && urgentEvent
          ? `En attente : ${urgentEvent.title}`
          : hasPendingPresence
            ? `${pendingCount} prestation${pendingCount > 1 ? "s" : ""} sans réponse`
            : labels.allAnswersUpToDate,
      href: "/musician/disponibilites",
      cta: hasPendingPresence ? "Répondre maintenant" : labels.seePrestations,
      optional: false,
    },
    {
      key: "adhesion",
      title: "Adhésion",
      status: isMember ? "done" : "todo",
      detail: isMember ? "Adhérent 2026-2027" : labels.membershipPitch,
      href: "/adhesion",
      cta: isMember ? labels.seeMembership : "Adhérer pour 2026-2027",
      optional: true,
    },
    {
      key: "assurance",
      title: "Assurance des instruments",
      status: isMember && insuranceComplete ? "done" : "todo",
      detail: !isMember
        ? labels.insuranceAfterMembership
        : insuranceComplete
          ? `${insuredCount} instrument${insuredCount > 1 ? "s" : ""} assuré${insuredCount > 1 ? "s" : ""}`
          : labels.insurancePitch,
      href: "/musician/assurance",
      cta: !isMember
        ? "En savoir plus"
        : insuranceComplete
          ? labels.manageInstruments
          : "Déclarer un instrument",
      optional: true,
    },
  ];
}
