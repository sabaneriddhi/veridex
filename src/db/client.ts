import { Pool } from "pg";

let pool: Pool | undefined;

/** One shared pool per server instance. Never import this from a client component. */
export function getPool(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set. See the README for setup.");
  if (!pool) {
    pool = new Pool({ connectionString, max: 5, connectionTimeoutMillis: 10_000 });
    // An idle connection dropping must not crash the server. Log the code only: messages can name the host.
    pool.on("error", (e: Error & { code?: string }) => console.error("Idle database connection lost", e.code ?? ""));
  }
  return pool;
}

export type DatabaseStatus = "ok" | "not configured" | "unreachable";

/** Reports whether the database answers, without revealing anything about it. */
export async function databaseStatus(): Promise<DatabaseStatus> {
  if (!process.env.DATABASE_URL) return "not configured";
  try {
    await getPool().query("select 1");
    return "ok";
  } catch (error) {
    console.error("Database check failed", (error as { code?: string }).code ?? "unknown");
    return "unreachable";
  }
}
