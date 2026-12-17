import { env } from "cloudflare:workers";
import { verifySession } from "@/app/api/auth";
import {
  isAdmin,
  isReservedEmail,
  isSuperAdmin,
  isUserKind,
  MANAGED_EMAIL_DOMAIN,
  type UserKind,
} from "@/db/types";
import { checkAdminAuth } from "@/app/api/admin-crud";

import { logger } from "@/lib/logger";
import { accessRevocation, revokeAccessStatements } from "@/lib/communication/revocation";
import { resolvePrimaryFromRows, validateHarmonieInstruments } from "@/lib/instruments";
import { EFFECTIVE_IMAGE_CONSENT_SQL, IMAGE_CONSENT_MANAGED_SQL } from "@/lib/image-consent";
interface UserInstrument {
  instrument_name: string;
  start_date?: string | null;
  level?: string | null;
}

interface UserIdRow {
  id: number;
}

interface UserInstrumentRow {
  user_id: number;
  instrument_name: string;
  start_date: string | null;
  level: string | null;
}

interface HarmonieInstrumentRow {
  user_id: number;
  instrument_name: string;
  is_primary: number;
}

export interface UserWithProfile {
  id: number;
  email: string | null;
  role: string;
  kind: UserKind;
  is_active?: number;
  first_name?: string;
  last_name?: string;
  avatar?: string;
  date_of_birth?: string;
  phone?: string;
  address_line1?: string;
  address_line2?: string;
  postal_code?: string;
  city?: string;
  harmonie_start_date?: string;
  is_conservatory_student?: number;
  music_theory_level?: string;
  emergency_contact_last_name?: string;
  emergency_contact_first_name?: string;
  emergency_contact_email?: string;
  emergency_contact_phone?: string;
  image_consent?: number | null;
  image_consent_managed?: boolean;
  adhesion_2026_2027?: number;
  instruments?: UserInstrument[];
  harmonieInstruments?: string[];
  primaryHarmonieInstrument?: string | null;
  guardian_names?: string | null;
  children_names?: string | null;
  last_login?: string | null;
  /** Dernière invitation envoyée depuis l'admin (notification_log), en UTC SQLite. */
  last_invited_at?: string | null;
  created_at?: string;
  /** `true` creates a managed account with a generated internal address; never provide that address. */
  noEmail?: boolean;
}

type UserWithProfileRow = Omit<UserWithProfile, "image_consent_managed"> & {
  image_consent_managed: number;
};

const userProfileSelect = `
  SELECT u.id,
         CASE WHEN u.kind = 'managed' THEN NULL ELSE u.email END AS email,
         u.role, u.kind, u.is_active, u.last_login, u.created_at,
         (SELECT MAX(nl.sent_at) FROM notification_log nl
          WHERE nl.kind = 'invitation' AND nl.recipient_user_id = u.id AND nl.status = 'sent') AS last_invited_at,
         (SELECT GROUP_CONCAT(NULLIF(TRIM(COALESCE(gp.first_name, '') || ' ' || COALESCE(gp.last_name, '')), ''), ', ')
          FROM guardian_links gl JOIN users gu ON gu.id = gl.guardian_user_id
          LEFT JOIN musician_profiles gp ON gp.user_id = gu.id WHERE gl.child_user_id = u.id) AS guardian_names,
         (SELECT GROUP_CONCAT(NULLIF(TRIM(COALESCE(cp.first_name, '') || ' ' || COALESCE(cp.last_name, '')), ''), ', ')
          FROM guardian_links gl JOIN users cu ON cu.id = gl.child_user_id
          LEFT JOIN musician_profiles cp ON cp.user_id = cu.id WHERE gl.guardian_user_id = u.id) AS children_names,
         p.first_name, p.last_name, p.avatar, p.date_of_birth, p.phone,
         p.address_line1, p.address_line2, p.postal_code, p.city,
         p.harmonie_start_date, p.is_conservatory_student, p.music_theory_level,
         p.emergency_contact_last_name, p.emergency_contact_first_name,
          p.emergency_contact_email, p.emergency_contact_phone,
          ${EFFECTIVE_IMAGE_CONSENT_SQL} AS image_consent,
          ${IMAGE_CONSENT_MANAGED_SQL} AS image_consent_managed,
          p.adhesion_2026_2027
  FROM users u LEFT JOIN musician_profiles p ON u.id = p.user_id`;

export async function handleUsersApi(request: Request): Promise<Response> {
  const url = new URL(request.url);
  // Un identifiant doit être un entier décimal strict : SQLite convertirait « 10e-1 » en 1.
  const rawId = url.searchParams.get("id");
  const parsedId = rawId === null ? null : Number(rawId);
  if (
    rawId !== null &&
    (!/^\d+$/.test(rawId) || !Number.isSafeInteger(parsedId) || (parsedId ?? 0) <= 0)
  ) {
    return new Response(JSON.stringify({ error: "Identifiant invalide" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
  const id = parsedId;
  let actorIsSuperAdmin = false;
  let actorId: number | null = null;

  if (request.method !== "GET") {
    const user = await verifySession(request, "admin");
    if (!user || !isAdmin(user.role)) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }
    actorIsSuperAdmin = isSuperAdmin(user.role);
    actorId = user.id;

    if (request.method === "POST" && !isSuperAdmin(user.role)) {
      return new Response(JSON.stringify({ error: "Super admin required" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      });
    }

    if ((request.method === "PUT" || request.method === "DELETE") && !isSuperAdmin(user.role)) {
      if (id === null || id !== user.id) {
        return new Response(
          JSON.stringify({ error: "Vous ne pouvez modifier que votre propre profil" }),
          {
            status: 403,
            headers: { "Content-Type": "application/json" },
          }
        );
      }
    }
  } else {
    const authError = await checkAdminAuth(request);
    if (authError) return authError;
  }

  try {
    if (request.method === "GET") {
      if (id) {
        const user = await env.DB.prepare(`${userProfileSelect} WHERE u.id = ?`)
          .bind(id)
          .first<UserWithProfileRow>();
        if (!user) {
          return new Response(JSON.stringify({ error: "Utilisateur introuvable" }), {
            status: 404,
            headers: { "Content-Type": "application/json" },
          });
        }

        const instruments = await env.DB.prepare(
          "SELECT instrument_name, start_date, level FROM musician_instruments WHERE user_id = ? ORDER BY sort_order ASC"
        )
          .bind(id)
          .all<UserInstrument>();

        const harmonieInstruments = await env.DB.prepare(
          "SELECT user_id, instrument_name, is_primary FROM harmonie_instruments WHERE user_id = ? ORDER BY instrument_name ASC"
        )
          .bind(id)
          .all<HarmonieInstrumentRow>();
        const harmonieInstrumentRows = harmonieInstruments.results || [];

        return new Response(
          JSON.stringify({
            ...user,
            kind: user.kind ?? "member",
            email: user.kind === "managed" ? null : user.email,
            image_consent_managed: user.image_consent_managed === 1,
            instruments: instruments.results || [],
            harmonieInstruments: harmonieInstrumentRows.map((i) => i.instrument_name),
            primaryHarmonieInstrument: resolvePrimaryFromRows(harmonieInstrumentRows),
          }),
          {
            headers: { "Content-Type": "application/json" },
          }
        );
      }
      const users = await env.DB.prepare(
        `${userProfileSelect} ORDER BY u.created_at DESC`
      ).all<UserWithProfileRow>();

      const allInstruments = await env.DB.prepare(
        "SELECT user_id, instrument_name, start_date, level FROM musician_instruments ORDER BY sort_order ASC"
      ).all<UserInstrumentRow>();
      const allHarmonieInstruments = await env.DB.prepare(
        "SELECT user_id, instrument_name, is_primary FROM harmonie_instruments ORDER BY instrument_name ASC"
      ).all<HarmonieInstrumentRow>();

      const instrumentsByUser = new Map<
        number,
        { instrument_name: string; start_date?: string | null; level?: string | null }[]
      >();
      for (const row of allInstruments.results || []) {
        const uid = row.user_id;
        if (!instrumentsByUser.has(uid)) instrumentsByUser.set(uid, []);
        instrumentsByUser.get(uid)!.push({
          instrument_name: row.instrument_name,
          start_date: row.start_date,
          level: row.level,
        });
      }

      const harmonieByUser = new Map<number, HarmonieInstrumentRow[]>();
      for (const row of allHarmonieInstruments.results || []) {
        const uid = row.user_id;
        if (!harmonieByUser.has(uid)) harmonieByUser.set(uid, []);
        harmonieByUser.get(uid)!.push(row);
      }

      const usersWithInstruments = (users.results || []).map((u) => {
        return {
          ...u,
          kind: u.kind ?? "member",
          email: u.kind === "managed" ? null : u.email,
          image_consent_managed: u.image_consent_managed === 1,
          instruments: instrumentsByUser.get(u.id as number) || [],
          harmonieInstruments: (harmonieByUser.get(u.id as number) || []).map(
            (instrument) => instrument.instrument_name
          ),
          primaryHarmonieInstrument: resolvePrimaryFromRows(
            harmonieByUser.get(u.id as number) || []
          ),
        };
      });

      return new Response(JSON.stringify(usersWithInstruments), {
        headers: { "Content-Type": "application/json" },
      });
    }

    if (request.method === "POST") {
      const data = (await request.json()) as UserWithProfile;
      if (data.kind !== undefined && (!isUserKind(data.kind) || data.kind === "managed")) {
        return new Response(
          JSON.stringify({ error: "Le type de compte demandé n'est pas valide." }),
          {
            status: 400,
            headers: { "Content-Type": "application/json" },
          }
        );
      }
      if (data.noEmail === true && data.kind === "guardian") {
        return new Response(
          JSON.stringify({ error: "Un compte responsable doit disposer d'une adresse e-mail." }),
          {
            status: 400,
            headers: { "Content-Type": "application/json" },
          }
        );
      }
      const kind: UserKind = data.noEmail === true ? "managed" : (data.kind ?? "member");
      const email =
        kind === "managed"
          ? `sans-email+${crypto.randomUUID()}@${MANAGED_EMAIL_DOMAIN}`
          : typeof data.email === "string"
            ? data.email.trim().toLowerCase()
            : "";
      if (!email) {
        return new Response(JSON.stringify({ error: "L'adresse e-mail est obligatoire." }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (kind !== "managed" && isReservedEmail(email)) {
        return new Response(
          JSON.stringify({ error: "Cette adresse e-mail est réservée aux comptes gérés." }),
          {
            status: 400,
            headers: { "Content-Type": "application/json" },
          }
        );
      }
      const harmonieData = validateHarmonieInstruments(
        data.harmonieInstruments,
        data.primaryHarmonieInstrument
      );
      if (typeof harmonieData === "string") {
        return new Response(JSON.stringify({ error: harmonieData }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }

      const existing = await env.DB.prepare("SELECT id FROM users WHERE email = ?")
        .bind(email)
        .first<UserIdRow>();
      if (existing) {
        return new Response(
          JSON.stringify({ error: "Un utilisateur avec cet email existe déjà" }),
          {
            status: 400,
            headers: { "Content-Type": "application/json" },
          }
        );
      }

      const statements = [
        env.DB.prepare("INSERT INTO users (email, role, kind, is_active) VALUES (?, ?, ?, ?)").bind(
          email,
          kind === "member" ? data.role || "MUSICIAN" : "MUSICIAN",
          kind,
          data.is_active !== 0 ? 1 : 0
        ),
        env.DB.prepare(
          `
          INSERT INTO musician_profiles (user_id, first_name, last_name, avatar, date_of_birth, phone,
            address_line1, address_line2, postal_code, city,
            harmonie_start_date, is_conservatory_student, music_theory_level,
            emergency_contact_last_name, emergency_contact_first_name, emergency_contact_email, emergency_contact_phone, image_consent, adhesion_2026_2027)
          VALUES ((SELECT last_insert_rowid()), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `
        ).bind(
          data.first_name || null,
          data.last_name || null,
          data.avatar || null,
          data.date_of_birth || null,
          data.phone || null,
          data.address_line1 || null,
          data.address_line2 || null,
          data.postal_code || null,
          data.city || null,
          data.harmonie_start_date || null,
          data.is_conservatory_student ? 1 : 0,
          data.music_theory_level || null,
          data.emergency_contact_last_name || null,
          data.emergency_contact_first_name || null,
          data.emergency_contact_email || null,
          data.emergency_contact_phone || null,
          data.image_consent == null ? null : data.image_consent ? 1 : 0,
          data.adhesion_2026_2027 ? 1 : 0
        ),
      ];

      if (data.instruments) {
        for (let i = 0; i < data.instruments.length; i++) {
          const inst = data.instruments[i];
          if (inst.instrument_name?.trim()) {
            statements.push(
              env.DB.prepare(
                `
                INSERT INTO musician_instruments (user_id, instrument_name, start_date, level, sort_order)
                VALUES ((SELECT last_insert_rowid()), ?, ?, ?, ?)
              `
              ).bind(inst.instrument_name.trim(), inst.start_date || null, inst.level || null, i)
            );
          }
        }
      }

      if (harmonieData !== null) {
        for (const instrumentName of harmonieData.instruments) {
          statements.push(
            env.DB.prepare(
              "INSERT INTO harmonie_instruments (user_id, instrument_name, is_primary) VALUES ((SELECT id FROM users WHERE email = ?), ?, ?)"
            ).bind(email, instrumentName, instrumentName === harmonieData.primary ? 1 : 0)
          );
        }
      }

      const results = await env.DB.batch(statements);
      const userId = results[0].meta.last_row_id;

      return new Response(JSON.stringify({ success: true, id: userId }), {
        headers: { "Content-Type": "application/json" },
      });
    }

    if (request.method === "PUT") {
      if (id === null) {
        return new Response(JSON.stringify({ error: "ID required" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      const data = (await request.json()) as UserWithProfile;
      const currentUser = await env.DB.prepare(
        `SELECT kind, role, is_active, email,
                EXISTS (SELECT 1 FROM guardian_links gl WHERE gl.child_user_id = users.id)
                  AS imageConsentManaged
         FROM users WHERE id = ?`
      )
        .bind(id)
        .first<{
          kind: string;
          role: string;
          is_active: number;
          email: string;
          imageConsentManaged: number;
        }>();
      if (!currentUser) {
        return new Response(JSON.stringify({ error: "Utilisateur introuvable" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }
      const isManaged = currentUser.kind === "managed";
      const role =
        currentUser.kind !== "member"
          ? "MUSICIAN"
          : actorIsSuperAdmin
            ? data.role
            : currentUser.role;
      const isActive = actorIsSuperAdmin ? (data.is_active !== 0 ? 1 : 0) : currentUser.is_active;
      const email = isManaged
        ? null
        : typeof data.email === "string"
          ? data.email.trim().toLowerCase()
          : "";
      if (!isManaged && !email) {
        return new Response(JSON.stringify({ error: "L'adresse e-mail est obligatoire." }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (!isManaged && isReservedEmail(email ?? "")) {
        return new Response(
          JSON.stringify({ error: "Cette adresse e-mail est réservée aux comptes gérés." }),
          {
            status: 400,
            headers: { "Content-Type": "application/json" },
          }
        );
      }
      const harmonieData = validateHarmonieInstruments(
        data.harmonieInstruments,
        data.primaryHarmonieInstrument
      );
      if (typeof harmonieData === "string") {
        return new Response(JSON.stringify({ error: harmonieData }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (!isManaged) {
        const existing = await env.DB.prepare("SELECT id FROM users WHERE email = ? AND id != ?")
          .bind(email ?? "", id)
          .first<UserIdRow>();
        if (existing) {
          return new Response(
            JSON.stringify({ error: "Un autre utilisateur avec cet email existe déjà" }),
            {
              status: 400,
              headers: { "Content-Type": "application/json" },
            }
          );
        }
      }

      // Comparaison après normalisation : enregistrer une fiche sans toucher l'adresse n'est pas un
      // changement (même si l'ancienne adresse a été saisie avec des majuscules).
      const emailChanged =
        !isManaged && email !== null && email !== (currentUser.email ?? "").trim().toLowerCase();
      // Rôle quitté, compte désactivé ou adresse changée : le droit d'opérateur Communication et les
      // sessions partent dans le même batch que la modification, quelle que soit la voie ensuite.
      const revocation = accessRevocation({
        oldRole: currentUser.role,
        newRole: role,
        oldActive: currentUser.is_active === 1,
        newActive: isActive === 1,
        emailChanged,
      });
      const statements = [
        isManaged
          ? env.DB.prepare("UPDATE users SET role = ?, is_active = ? WHERE id = ?").bind(
              role,
              isActive,
              id
            )
          : env.DB.prepare("UPDATE users SET email = ?, role = ?, is_active = ? WHERE id = ?").bind(
              email ?? "",
              role,
              isActive,
              id
            ),
        ...(emailChanged
          ? [
              env.DB.prepare("DELETE FROM auth_tokens WHERE email IN (?, ?)").bind(
                currentUser.email,
                email
              ),
            ]
          : []),
        ...revokeAccessStatements(env.DB, {
          userId: id,
          actorId,
          at: new Date().toISOString(),
          ...revocation,
        }),
      ];
      if (statements.length === 1) await statements[0].run();
      else await env.DB.batch(statements);

      const existingProfile = await env.DB.prepare(
        "SELECT id FROM musician_profiles WHERE user_id = ?"
      )
        .bind(id)
        .first<UserIdRow>();
      if (existingProfile) {
        await env.DB.prepare(
          `
          UPDATE musician_profiles
          SET first_name = ?, last_name = ?, avatar = ?, date_of_birth = ?, phone = ?,
              address_line1 = ?, address_line2 = ?, postal_code = ?, city = ?,
              harmonie_start_date = ?, is_conservatory_student = ?, music_theory_level = ?,
              emergency_contact_last_name = ?, emergency_contact_first_name = ?,
              emergency_contact_email = ?, emergency_contact_phone = ?,
              image_consent = CASE WHEN ? = 1 THEN image_consent ELSE ? END,
              adhesion_2026_2027 = ?,
              updated_at = CURRENT_TIMESTAMP
          WHERE user_id = ?
        `
        )
          .bind(
            data.first_name || null,
            data.last_name || null,
            data.avatar || null,
            data.date_of_birth || null,
            data.phone || null,
            data.address_line1 || null,
            data.address_line2 || null,
            data.postal_code || null,
            data.city || null,
            data.harmonie_start_date || null,
            data.is_conservatory_student ? 1 : 0,
            data.music_theory_level || null,
            data.emergency_contact_last_name || null,
            data.emergency_contact_first_name || null,
            data.emergency_contact_email || null,
            data.emergency_contact_phone || null,
            currentUser.imageConsentManaged,
            data.image_consent == null ? null : data.image_consent ? 1 : 0,
            data.adhesion_2026_2027 ? 1 : 0,
            id
          )
          .run();
      } else {
        await env.DB.prepare(
          `
          INSERT INTO musician_profiles (user_id, first_name, last_name, avatar, date_of_birth, phone,
            address_line1, address_line2, postal_code, city,
            harmonie_start_date, is_conservatory_student, music_theory_level,
            emergency_contact_last_name, emergency_contact_first_name, emergency_contact_email, emergency_contact_phone, image_consent, adhesion_2026_2027)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `
        )
          .bind(
            id,
            data.first_name || null,
            data.last_name || null,
            data.avatar || null,
            data.date_of_birth || null,
            data.phone || null,
            data.address_line1 || null,
            data.address_line2 || null,
            data.postal_code || null,
            data.city || null,
            data.harmonie_start_date || null,
            data.is_conservatory_student ? 1 : 0,
            data.music_theory_level || null,
            data.emergency_contact_last_name || null,
            data.emergency_contact_first_name || null,
            data.emergency_contact_email || null,
            data.emergency_contact_phone || null,
            currentUser.imageConsentManaged
              ? null
              : data.image_consent == null
                ? null
                : data.image_consent
                  ? 1
                  : 0,
            data.adhesion_2026_2027 ? 1 : 0
          )
          .run();
      }

      await env.DB.prepare("DELETE FROM musician_instruments WHERE user_id = ?").bind(id).run();
      if (data.instruments) {
        for (let i = 0; i < data.instruments.length; i++) {
          const inst = data.instruments[i];
          if (inst.instrument_name?.trim()) {
            await env.DB.prepare(
              `
              INSERT INTO musician_instruments (user_id, instrument_name, start_date, level, sort_order)
              VALUES (?, ?, ?, ?, ?)
            `
            )
              .bind(id, inst.instrument_name.trim(), inst.start_date || null, inst.level || null, i)
              .run();
          }
        }
      }

      if (harmonieData !== null) {
        await env.DB.prepare("DELETE FROM harmonie_instruments WHERE user_id = ?").bind(id).run();
        for (const instrumentName of harmonieData.instruments) {
          await env.DB.prepare(
            "INSERT INTO harmonie_instruments (user_id, instrument_name, is_primary) VALUES (?, ?, ?)"
          )
            .bind(id, instrumentName, instrumentName === harmonieData.primary ? 1 : 0)
            .run();
        }
      }

      return new Response(JSON.stringify({ success: true }), {
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    logger.error("Users API error:", error);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}
