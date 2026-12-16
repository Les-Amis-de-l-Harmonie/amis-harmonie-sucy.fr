// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { createD1Database } from "@/app/api/__tests__/d1-adapter";
import { isEffectiveProfileComplete } from "../musician-profile-gate";

const originalDb = env.DB;

const MEMBER = 1;
const CHILD = 2;
const GUARDIAN = 3;

describe("isEffectiveProfileComplete (verrou serveur de l'espace musicien)", () => {
  let database: DatabaseSync;

  function setProfile(userId: number, fields: Record<string, string | number | null>) {
    const columns = Object.keys(fields);
    database
      .prepare(
        `UPDATE musician_profiles SET ${columns.map((column) => `${column} = ?`).join(", ")} WHERE user_id = ?`
      )
      .run(...Object.values(fields), userId);
  }

  beforeEach(() => {
    database = new DatabaseSync(":memory:");
    database.exec("PRAGMA foreign_keys = ON;");
    for (const file of readdirSync("migrations")
      .filter((f) => f.endsWith(".sql"))
      .sort()) {
      database.exec(readFileSync(join("migrations", file), "utf8"));
    }
    const complete = `'Prénom', 'Nom', '1990-01-01', '06 00 00 00 00', '1 rue', '94370', 'Sucy',
      '2020-09-01', 0, 'Camille', 'Martin', '06 11 11 11 11'`;
    database.exec(`
      INSERT INTO users (id, email, role, kind) VALUES
        (${MEMBER}, 'lea@example.test', 'MUSICIAN', 'member'),
        (${CHILD}, 'sans-email+2@interne.amis-harmonie-sucy.fr', 'MUSICIAN', 'managed'),
        (${GUARDIAN}, 'marie@example.test', 'MUSICIAN', 'guardian');
      INSERT INTO musician_profiles (user_id, first_name, last_name, date_of_birth, phone,
        address_line1, postal_code, city, harmonie_start_date, is_conservatory_student,
        emergency_contact_first_name, emergency_contact_last_name, emergency_contact_phone,
        image_consent) VALUES
        (${MEMBER}, ${complete}, 1),
        (${CHILD}, ${complete}, NULL);
      INSERT INTO musician_profiles (user_id, first_name, last_name) VALUES (${GUARDIAN}, 'Marie', 'Petit');
      INSERT INTO harmonie_instruments (user_id, instrument_name) VALUES
        (${MEMBER}, 'Trompette'), (${CHILD}, 'Flûte');
      INSERT INTO guardian_links (guardian_user_id, child_user_id) VALUES (${GUARDIAN}, ${CHILD});
    `);
    Object.assign(env, { DB: createD1Database(database) });
  });

  afterEach(() => {
    database.close();
    Object.assign(env, { DB: originalDb });
  });

  it("ouvre l'espace d'un profil complet", async () => {
    expect(await isEffectiveProfileComplete({ id: MEMBER, kind: "member" }, false)).toBe(true);
  });

  it("verrouille un profil incomplet, jamais enregistré ou absent", async () => {
    setProfile(MEMBER, { emergency_contact_phone: null });
    expect(await isEffectiveProfileComplete({ id: MEMBER, kind: "member" }, false)).toBe(false);

    setProfile(MEMBER, { emergency_contact_phone: "06 11 11 11 11" });
    database.exec(`DELETE FROM harmonie_instruments WHERE user_id = ${MEMBER}`);
    expect(await isEffectiveProfileComplete({ id: MEMBER, kind: "member" }, false)).toBe(false);

    database.exec(`DELETE FROM musician_profiles WHERE user_id = ${MEMBER}`);
    expect(await isEffectiveProfileComplete({ id: MEMBER, kind: "member" }, false)).toBe(false);
  });

  it("n'exige pas le droit à l'image d'un enfant relié, sauf du responsable qui agit pour lui", async () => {
    expect(await isEffectiveProfileComplete({ id: CHILD, kind: "managed" }, false)).toBe(true);
    expect(await isEffectiveProfileComplete({ id: CHILD, kind: "managed" }, true)).toBe(false);

    database.exec(
      `INSERT INTO guardian_image_consents (child_user_id, guardian_user_id, consent) VALUES (${CHILD}, ${GUARDIAN}, 1)`
    );
    expect(await isEffectiveProfileComplete({ id: CHILD, kind: "managed" }, true)).toBe(true);
  });

  it("ne demande au responsable sur son propre compte que son prénom et son nom", async () => {
    expect(await isEffectiveProfileComplete({ id: GUARDIAN, kind: "guardian" }, false)).toBe(true);
    setProfile(GUARDIAN, { last_name: "" });
    expect(await isEffectiveProfileComplete({ id: GUARDIAN, kind: "guardian" }, false)).toBe(false);
  });
});
