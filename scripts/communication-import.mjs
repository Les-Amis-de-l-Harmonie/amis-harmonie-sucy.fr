import { Buffer } from "node:buffer";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, URL, URLSearchParams } from "node:url";
import { parseArgs } from "node:util";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const configPath = join(root, "wrangler.jsonc");
const maxSize = 1_048_576;

async function loadImporter() {
  // Charge exactement les fonctions du Worker. Le seul module spécifique au Worker sert au logger.
  const result = await build({
    absWorkingDir: root,
    entryPoints: ["src/app/api/admin/communication/imports.ts"],
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    logLevel: "silent",
    define: { "import.meta.env.DEV": "false" },
    plugins: [
      {
        name: "bindings-fournis-par-le-cli",
        setup(context) {
          context.onResolve({ filter: /^cloudflare:workers$/ }, () => ({
            path: "bindings",
            namespace: "communication-cli",
          }));
          context.onLoad({ filter: /^bindings$/, namespace: "communication-cli" }, () => ({
            contents: "export const env = {};",
          }));
        },
      },
    ],
  });
  return import(
    `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`
  );
}

async function connect(remote) {
  process.env.WRANGLER_LOG = "none";
  process.env.WRANGLER_SEND_METRICS = "false";
  const { getPlatformProxy, unstable_readConfig } = await import("wrangler");
  if (!remote)
    return getPlatformProxy({
      configPath,
      remoteBindings: false,
      envFiles: [],
      persist: { path: join(root, ".wrangler/state/v3") },
    });
  // Wrangler 4.54 : remoteBindings autorise le proxy mais chaque liaison distante doit être déclarée remote:true.
  const config = unstable_readConfig({ config: configPath });
  const database = config.d1_databases.find(
    (d) => d.binding === "DB" && d.database_name === "amis-harmonie-db"
  );
  if (!database?.database_id || !config.account_id) throw new Error("Liaison D1 introuvable.");
  const dir = await mkdtemp(join(tmpdir(), "communication-import-"));
  const path = join(dir, "wrangler.json");
  try {
    await writeFile(
      path,
      JSON.stringify({
        name: config.name,
        account_id: config.account_id,
        compatibility_date: config.compatibility_date,
        d1_databases: [
          {
            binding: "DB",
            database_name: database.database_name,
            database_id: database.database_id,
            remote: true,
          },
        ],
      }),
      { mode: 0o600 }
    );
    const connection = await getPlatformProxy({
      configPath: path,
      remoteBindings: true,
      envFiles: [],
      persist: false,
    });
    return {
      env: connection.env,
      async dispose() {
        try {
          await connection.dispose();
        } finally {
          await rm(dir, { recursive: true });
        }
      },
    };
  } catch (error) {
    await rm(dir, { recursive: true });
    throw error;
  }
}

function addReports(reports, dryRun, target) {
  const result = {
    target,
    dryRun,
    contactsCreated: 0,
    contactsUpdated: 0,
    consentsAdded: 0,
    suppressionsAdded: 0,
    structuresCreated: 0,
    structuresUpdated: 0,
    skipped: [],
  };
  const countKeys = [
    "contactsCreated",
    "contactsUpdated",
    "consentsAdded",
    "suppressionsAdded",
    "structuresCreated",
    "structuresUpdated",
  ];
  for (const report of reports) {
    for (const key of countKeys) result[key] += report[key];
    result.skipped.push(...report.skipped);
  }
  return result;
}

async function main() {
  const { values } = parseArgs({
    options: {
      file: { type: "string" },
      "sync-reservations": { type: "boolean" },
      "dry-run": { type: "boolean" },
      apply: { type: "boolean" },
      remote: { type: "boolean" },
    },
  });
  if ((!values.file && !values["sync-reservations"]) || (values.apply && values["dry-run"]))
    return null;
  const dryRun = !values.apply;
  const query = new URLSearchParams({ dryRun: dryRun ? "1" : "0" });
  const path = values.file && resolve(values.file);
  let payload;
  if (path) {
    const details = await stat(path);
    if (!details.isFile() || details.size > maxSize) throw new Error("Fichier non valide.");
    payload = await readFile(path);
  }
  const importer = await loadImporter();
  const connection = await connect(Boolean(values.remote));
  try {
    const reports = [];
    const context = (action, body) => {
      const now = new Date();
      return {
        db: connection.env.DB,
        userId: null,
        query,
        now,
        at: now.toISOString(),
        request: new globalThis.Request(
          `http://localhost/api/admin/communication/${action}?${query}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body,
          }
        ),
      };
    };
    if (payload) reports.push(await importer.importCommunication(context("import", payload)));
    if (values["sync-reservations"])
      reports.push(await importer.syncReservations(context("sync-reservations")));
    return addReports(reports, dryRun, values.remote ? "remote" : "local");
  } finally {
    await connection.dispose();
  }
}

try {
  const report = await main();
  if (!report) {
    process.stderr.write(
      "Usage : node scripts/communication-import.mjs [--file payload.json] [--sync-reservations] [--dry-run | --apply] [--remote]\n"
    );
    process.exitCode = 2;
  } else process.stdout.write(`${JSON.stringify(report)}\n`);
} catch {
  // Ne jamais afficher les données d'entrée, les secrets de liaison ou une erreur D1 brute.
  process.stderr.write(
    "Import Communication impossible : vérifiez les arguments, le fichier et la liaison D1 migrée.\n"
  );
  process.exitCode = 1;
}
