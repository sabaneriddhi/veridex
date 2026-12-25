import { readFile } from "node:fs/promises";
import path from "node:path";

/** The challenge's messy file, read once at build time so there is a single copy in the repo. */
export const dynamic = "force-static";

export async function GET() {
  const csv = await readFile(path.join(process.cwd(), "data", "messy-properties.csv"), "utf8");
  return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8" } });
}
