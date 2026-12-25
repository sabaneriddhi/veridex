import type { Pool } from "pg";
import { loadImport, type SavedImport } from "./imports";

/** Enough for several full files, while keeping a public page quick. */
const MAX_RECORDS = 10_000;

/** The newest imports that count, and how many older ones were left out to stay under the limit. */
export async function loadForQuality(pool: Pool, maxRecords = MAX_RECORDS): Promise<{ imports: SavedImport[]; leftOut: number }> {
  const { rows } = await pool.query<{ id: string; row_count: number }>(
    "select id, row_count from imports where status = 'active' order by imported_at desc, id");
  let total = 0;
  const chosen = rows.filter(({ row_count }, i) => (total += row_count) <= maxRecords || i === 0);
  const loaded = await Promise.all(chosen.map(({ id }) => loadImport(pool, id)));
  return {
    // One may have been rolled back a moment ago.
    imports: loaded.filter((i): i is SavedImport => i !== null && i.rolledBack === null),
    leftOut: rows.length - chosen.length,
  };
}
