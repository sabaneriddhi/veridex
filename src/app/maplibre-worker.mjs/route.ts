import { readFile } from "node:fs/promises";
import path from "node:path";

/** The map library draws in a background worker, which has to be a file of its own. Read once, at build time. */
export const dynamic = "force-static";

export async function GET() {
  const script = await readFile(path.join(process.cwd(), "node_modules", "maplibre-gl", "dist", "maplibre-gl-worker.mjs"), "utf8");
  return new Response(script, { headers: { "Content-Type": "text/javascript; charset=utf-8" } });
}
