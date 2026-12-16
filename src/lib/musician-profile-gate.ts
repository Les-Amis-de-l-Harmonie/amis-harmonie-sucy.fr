import { env } from "cloudflare:workers";
import {
  isGuardianCoordinatesComplete,
  isMusicianProfileComplete,
  type ProfileWithInstruments,
} from "@/app/musician/profile-validation";
import type { UserKind } from "@/db/types";
import { EFFECTIVE_IMAGE_CONSENT_SQL } from "@/lib/image-consent";
import { resolvePrimaryFromRows } from "@/lib/instruments";

/**
 * Verrou de l'espace musicien (décision du 16/12/2026) : tant que le profil affiché n'est pas
 * complet, seule la page « Mon profil » est accessible. Calculé côté serveur à chaque page du
 * portail (`musicianAuthMiddleware` dans `src/worker.tsx`), avec la même règle que le formulaire
 * (`isMusicianProfileComplete`), à partir des mêmes données que GET /api/musician/profile.
 */

interface GateProfileRow {
  first_name: string | null;
  last_name: string | null;
  date_of_birth: string | null;
  phone: string | null;
  address_line1: string | null;
  postal_code: string | null;
  city: string | null;
  harmonie_start_date: string | null;
  is_conservatory_student: number | null;
  emergency_contact_first_name: string | null;
  emergency_contact_last_name: string | null;
  emergency_contact_phone: string | null;
  image_consent: 0 | 1 | null;
}

interface HarmonieInstrumentRow {
  instrument_name: string;
  is_primary: number;
}

export async function isEffectiveProfileComplete(
  effective: { id: number; kind: UserKind },
  delegated: boolean
): Promise<boolean> {
  if (effective.kind === "guardian" && !delegated) {
    const coordinates = await env.DB.prepare(
      "SELECT first_name, last_name FROM musician_profiles WHERE user_id = ?"
    )
      .bind(effective.id)
      .first<{ first_name: string | null; last_name: string | null }>();
    return isGuardianCoordinatesComplete(coordinates ?? {});
  }

  const profile = await env.DB.prepare(
    `SELECT p.first_name, p.last_name, p.date_of_birth, p.phone, p.address_line1, p.postal_code,
            p.city, p.harmonie_start_date, p.is_conservatory_student,
            p.emergency_contact_first_name, p.emergency_contact_last_name,
            p.emergency_contact_phone, ${EFFECTIVE_IMAGE_CONSENT_SQL} AS image_consent
     FROM musician_profiles p
     WHERE p.user_id = ?`
  )
    .bind(effective.id)
    .first<GateProfileRow>();
  if (!profile) return false;

  const [instruments, guardianLink] = await Promise.all([
    env.DB.prepare(
      "SELECT instrument_name, is_primary FROM harmonie_instruments WHERE user_id = ? ORDER BY instrument_name ASC"
    )
      .bind(effective.id)
      .all<HarmonieInstrumentRow>(),
    env.DB.prepare("SELECT 1 AS linked FROM guardian_links WHERE child_user_id = ? LIMIT 1")
      .bind(effective.id)
      .first<{ linked: number }>(),
  ]);
  const instrumentRows = instruments.results ?? [];

  const { image_consent: effectiveConsent, ...fields } = profile;
  const data: ProfileWithInstruments = {
    ...fields,
    // Comme GET /api/musician/profile : un profil jamais enregistré n'a pas encore répondu.
    is_conservatory_student: profile.first_name
      ? (profile.is_conservatory_student ?? undefined)
      : undefined,
    harmonieInstruments: instrumentRows.map((row) => row.instrument_name),
    primaryHarmonieInstrument: resolvePrimaryFromRows(instrumentRows),
    imageConsentDetail: {
      linked: Boolean(guardianLink),
      effective: effectiveConsent,
      mine: null,
      guardians: [],
    },
  };
  return isMusicianProfileComplete(data, delegated);
}
