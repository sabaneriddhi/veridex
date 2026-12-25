// Applies new files from migrations/ in order. Each runs once, in its own transaction.
// There is no "down": to undo something, write a new migration.
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

export const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "migrations");

const DESTRUCTIVE = /\b(drop\s+(table|column|schema|database|view|type|trigger|constraint)|truncate\s+(table\s+)?(?!on\b)\w+|delete\s+from|disable\s+trigger|on\s+delete\s+cascade)\b/i;

/** @param {string} sql @returns {string | null} the destructive statement found, if any */
export function findDestructive(sql) {
  const code = sql.replace(/--.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  return DESTRUCTIVE.exec(code)?.[0] ?? null;
}

/**
 * @param {import("pg").ClientBase} client
 * @param {string} [dir]
 * @returns {Promise<string[]>} names of the migrations applied
 */
export async function migrate(client, dir = MIGRATIONS_DIR) {
  const names = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  const files = await Promise.all(names.map(async (name) => {
    const sql = await readFile(path.join(dir, name), "utf8");
    const found = findDestructive(sql);
    if (found) throw new Error(`${name} contains "${found}". Destructive migrations are not allowed.`);
    return { name, sql, checksum: createHash("sha256").update(sql).digest("hex") };
  }));

  const applied = [];
  for (const { name, sql, checksum } of files) {
    await client.query("begin");
    try {
      // Held until commit, so two deployments cannot migrate at once.
      await client.query("set local lock_timeout = '30s'");
      await client.query("select pg_advisory_xact_lock(hashtext('veridex.migrations'))");
      await client.query(`create table if not exists schema_migrations (
        name text primary key, checksum text not null, applied_at timestamptz not null default now())`);
      const { rows } = await client.query("select checksum from schema_migrations where name = $1", [name]);
      if (rows.length > 0 && rows[0].checksum !== checksum) {
        throw new Error(`${name} was changed after it was applied. Add a new migration instead.`);
      }
      if (rows.length === 0) {
        await client.query(sql);
        await client.query("insert into schema_migrations (name, checksum) values ($1, $2)", [name, checksum]);
        applied.push(name);
      }
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    }
  }
  return applied;
}

async function main() {
  // Preview deployments may share the live database, so only production builds migrate it.
  if (process.env.VERCEL && process.env.VERCEL_ENV !== "production") {
    console.log("Not a production deployment: migrations skipped.");
    return;
  }
  const connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL_UNPOOLED and DATABASE_URL are both missing.");
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 15_000 });
  try {
    await client.connect();
    const applied = await migrate(client);
    console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Database is already up to date.");
  } finally {
    await client.end().catch(() => {});
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((error) => {
    // Connection and sign-in errors can name the host or user, so for those only the code is shown.
    const connecting = error.code && (!error.severity || /^(08|28|3D)/.test(error.code));
    const safe = connecting ? `could not connect (${error.code})` : error.message;
    console.error(`Migration failed: ${safe}`);
    process.exit(1);
  });
}
