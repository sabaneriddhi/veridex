// Checks the local database connection. Prints variable names and a result, never a value.
import pg from "pg";

const NAMES = ["DATABASE_URL", "DATABASE_URL_UNPOOLED"];
for (const name of NAMES) console.log(`${name}: ${process.env[name] ? "set" : "missing"}`);

if (!process.env.DATABASE_URL) {
  console.error("\nNo DATABASE_URL found. Run: npx vercel env pull .env.local");
  process.exit(1);
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10_000 });
try {
  await client.connect();
  await client.query("select 1");
  console.log("\nConnected.");
} catch (error) {
  // The full message can include the host or user, so only the code is shown.
  console.error(`\nCould not connect (${error.code ?? "unknown error"}).`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
