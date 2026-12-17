import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { SQLInputValue } from "node:sqlite";
import type { D1Database } from "@cloudflare/workers-types";
import { newToken } from "../tokens";

export const NOW = new Date("2027-01-15T12:00:00.000Z");
export const AT = NOW.toISOString();
export const SCHEDULE = "2027-01-15T10:00:00.000Z";
export const DEADLINE = "2027-01-16T12:00:00.000Z";
export const ONE_HOUR = 3_600_000;
export const migration = () => readFileSync("migrations/0022_add_communication.sql", "utf8");
export const realTrialMigration = () =>
  readFileSync("migrations/0023_require_real_communication_trials.sql", "utf8");

/** Adaptateur transactionnel : batch exécute tout sans intercaler une autre tâche. */
export function database(seedOperator = false, beforeRealTrials = false) {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync("migrations")
    .filter((name) => /^\d+_.+\.sql$/.test(name))
    .sort()) {
    if (beforeRealTrials && file.startsWith("0023")) continue;
    if (seedOperator && file.startsWith("0022"))
      sqlite.exec(
        "INSERT INTO users(email,role) VALUES ('maxime@amis-harmonie-sucy.fr','SUPER_ADMIN')"
      );
    sqlite.exec(readFileSync(`migrations/${file}`, "utf8"));
  }
  function statement(source: string, values: SQLInputValue[] = []) {
    let next = 0;
    const params: SQLInputValue[] = [];
    const sql = source.replace(/\?(\d*)/g, (_, numbered: string) => {
      const index = numbered ? Number(numbered) - 1 : next;
      next = Math.max(next, index + 1);
      params.push(values[index]);
      return "?";
    });
    function execute() {
      const prepared = sqlite.prepare(sql);
      const results = prepared.all(...params);
      const meta = sqlite
        .prepare("SELECT changes() AS changes, last_insert_rowid() AS last_row_id")
        .get();
      return { results, meta };
    }
    return {
      bind(...args: SQLInputValue[]) {
        return statement(source, args);
      },
      execute,
      async all() {
        return execute();
      },
      async run() {
        return execute();
      },
      async first(column?: string) {
        const row = sqlite.prepare(sql).get(...params);
        return (column ? row?.[column] : row) ?? null;
      },
    };
  }
  const db = {
    prepare: statement,
    async batch(statements: ReturnType<typeof statement>[]) {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map((stmt) => stmt.execute());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as D1Database;
  const exec = (sql: string, ...values: SQLInputValue[]) => sqlite.prepare(sql).run(...values);
  const get = (sql: string, ...values: SQLInputValue[]) => sqlite.prepare(sql).get(...values);
  const all = (sql: string, ...values: SQLInputValue[]) => sqlite.prepare(sql).all(...values);
  const count = (table: string) => Number(get(`SELECT count(*) AS n FROM ${table}`)?.n);
  /** `tracking = false` enregistre une opposition à la mesure d'ouverture (décision du 17/12/2026). */
  const contact = (email: string, tags: string[] = [], tracking = true) => {
    const id = Number(
      exec(
        `INSERT INTO comm_contacts (email_normalized,email_display,pref_token,created_at,updated_at)
      VALUES (?,?,?,?,?)`,
        email,
        email,
        newToken(),
        AT,
        AT
      ).lastInsertRowid
    );
    if (!tracking) exec("UPDATE comm_contacts SET open_tracking_opt_out_at=? WHERE id=?", AT, id);
    exec(
      "INSERT INTO comm_consents (contact_id,purpose,granted_at,created_at) VALUES (?,'newsletter',?,?)",
      id,
      AT,
      AT
    );
    for (const tag of tags) exec("INSERT INTO comm_contact_tags VALUES (?,?)", id, tag);
    return id;
  };
  const campaign = () =>
    Number(
      exec("INSERT INTO comm_campaigns(name,created_at,updated_at) VALUES ('Campagne',?,?)", AT, AT)
        .lastInsertRowid
    );
  const variant = (campaignId: number, priority = 1, segment = {}) =>
    Number(
      exec(
        `INSERT INTO comm_variants
    (campaign_id,name,template_key,subject,priority,segment_json,created_at,updated_at)
    VALUES (?,'Public','annonce',?,?,?, ?,?)`,
        campaignId,
        `Concert été ${priority}`,
        priority,
        JSON.stringify(segment),
        AT,
        AT
      ).lastInsertRowid
    );
  const wave = (campaignId: number, parentId: number | null = null) =>
    Number(
      exec(
        `INSERT INTO comm_waves
    (campaign_id,name,kind,parent_wave_id,scheduled_at,deadline_at,created_at,updated_at) VALUES (?,'Vague',?,?,?,?,?,?)`,
        campaignId,
        parentId === null ? "principale" : "relance",
        parentId,
        SCHEDULE,
        DEADLINE,
        AT,
        AT
      ).lastInsertRowid
    );
  const gmail = () => {
    exec("UPDATE comm_settings SET mode='on',last_purge_day='2027-01-15' WHERE id=1");
    exec(
      `INSERT INTO comm_gmail_credentials (id,account_email,refresh_token_enc,scope,connected_at)
    VALUES (1,'communication@amis-harmonie-sucy.fr','factice','https://www.googleapis.com/auth/gmail.send',?)`,
      AT
    );
  };
  const realTrial = (waveId: number) =>
    exec(
      `INSERT INTO comm_test_sends
    (wave_id,wave_version_id,frozen_hash,content_hash,recipient,status,transport,trial_id,created_at)
    SELECT w.id,v.id,w.frozen_hash,v.content_hash,'essai@example.test','accepted','gmail',?,?
    FROM comm_waves w JOIN comm_wave_versions v ON v.wave_id=w.id WHERE w.id=?`,
      newToken(),
      AT,
      waveId
    );
  return { db, sqlite, exec, get, all, count, contact, campaign, variant, wave, gmail, realTrial };
}
