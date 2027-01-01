/**
 * Installs this recipe in a Sowel instance without GitHub. Run from Sowel's folder
 * (/app in its container): node /tmp/summer-comfort/local/install.cjs
 * Then restart Sowel. The database is saved first.
 */
const { cpSync, existsSync, mkdirSync, readFileSync, rmSync } = require("node:fs");
const { join, resolve } = require("node:path");

async function main() {
  const app = process.cwd();
  const from = resolve(__dirname, "..");
  const dbPath = resolve(app, process.env.SQLITE_PATH || "data/sowel.db");
  if (!existsSync(join(app, "migrations")) || !existsSync(dbPath)) {
    throw new Error(`Ce dossier n'est pas celui de Sowel, ou sa base est absente : ${app}`);
  }
  const manifest = readFileSync(join(from, "manifest.json"), "utf8");
  const { id, version, sowelVersion } = JSON.parse(manifest);
  const current = JSON.parse(readFileSync(join(app, "package.json"), "utf8")).version;
  const numbers = (v) => v.replace(/^\D+/, "").split(".").map((n) => parseInt(n, 10));
  const [a, b] = [numbers(current), numbers(sowelVersion)];
  const gap = [0, 1, 2].map((i) => a[i] - b[i]).find((d) => d !== 0) ?? 0;
  if (gap < 0) throw new Error(`Sowel ${current} est trop ancien : il faut ${sowelVersion}`);

  const Database = require(require.resolve("better-sqlite3", { paths: [app] }));
  const db = new Database(dbPath);
  db.pragma("busy_timeout = 10000");
  const backup = `${dbPath}.avant-${id}-${Date.now()}`;
  await db.backup(backup);
  console.log(`Base sauvegardée : ${backup}`);

  const target = join(app, "plugins", id);
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  for (const name of ["manifest.json", "package.json", "dist"]) {
    cpSync(join(from, name), join(target, name), { recursive: true });
  }
  db.prepare(
    `INSERT INTO plugins (id, version, enabled, installed_at, manifest, type, source)
     VALUES (?, ?, 1, ?, ?, 'recipe', 'personal')
     ON CONFLICT(id) DO UPDATE SET version = excluded.version, manifest = excluded.manifest`,
  ).run(id, version, new Date().toISOString(), manifest);
  db.close();
  console.log(`Recette ${id} ${version} installée. Redémarrez Sowel.`);
}

main().catch((err) => {
  console.error(`Échec : ${err.message}`);
  process.exit(1);
});
