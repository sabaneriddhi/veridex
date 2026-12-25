import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { analyzeCsv, assemblePreview } from "@/engine/analyze";
import { homeKey } from "@/engine/match";
import { parseCsv } from "@/engine/parse";
import { FIELDS, type Field, type Issue, type IssueCode, type Outcome, type Preview, type PreviewRecord, type RecordStatus } from "@/engine/types";

export type NewImport = {
  filename: string;
  /** The file exactly as uploaded. */
  bytes: Uint8Array;
  text: string;
  importedBy: string;
  today: string;
};

/**
 * Analyzes a file and saves all of it, or nothing. If the same file is already saved,
 * returns that import instead. Throws ImportError if the file is unreadable.
 */
export async function saveImport(pool: Pool, file: NewImport): Promise<{ id: string; created: boolean }> {
  const { headers, rows } = parseCsv(file.text);
  const { records, notices } = analyzeCsv(file.text, file.today);
  const hash = createHash("sha256").update(file.bytes).digest("hex");

  const sources = rows.map(({ row, cells }) => ({ row, cells }));
  const normalized = records.map((r) => ({
    ...r.clean, row: r.row, record_status: r.status, external_id: r.recordId, is_copy: isCopy(r), home_key: homeKey(r.clean),
  }));
  const issues = records.flatMap((r) => r.issues.map((i) => ({ ...i, row: r.row }))).map((i, seq) => ({ ...i, seq }));
  // Always in the same order, so two imports saving the same homes cannot block each other.
  const homes = [...new Set(normalized.flatMap((r) => r.home_key ?? []))].sort();

  const db = await pool.connect();
  let failure: Error | undefined;
  try {
    await db.query("begin");
    const { rows: [added] } = await db.query<{ id: string }>(
      `insert into imports (filename, original_file, content_sha256, headers, row_count, notices, analyzed_on, imported_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (content_sha256) where status = 'active' do nothing returning id`,
      [file.filename, Buffer.from(file.bytes), hash, JSON.stringify(headers), rows.length, JSON.stringify(notices), file.today, file.importedBy],
    );
    if (!added) {
      const { rows: [existing] } = await db.query<{ id: string }>(
        "select id from imports where content_sha256 = $1 and status = 'active'", [hash]);
      await db.query("rollback");
      if (!existing) throw new Error("The earlier copy of this file was rolled back during the import.");
      return { id: existing.id, created: false };
    }
    const { id } = added;
    await db.query(
      `insert into source_records (import_id, row_number, cells)
       select $1, r.row, r.cells from jsonb_to_recordset($2) as r(row int, cells jsonb) order by r.row`,
      [id, JSON.stringify(sources)],
    );
    await db.query("insert into homes (match_key) select unnest($1::text[]) on conflict (match_key) do nothing", [homes]);
    await db.query(
      `insert into normalized_records (source_record_id, home_id, external_id, status, is_exact_copy,
         address, city, state, zip, property_type, beds, baths, sqft, year_built, lot_sqft, list_price, arv_estimate,
         repair_estimate, rent_estimate_monthly, days_listed, listing_status, source, listed_date)
       select s.id, h.id, r.external_id, r.record_status, r.is_copy,
         r.address, r.city, r.state, r.zip, r.property_type, r.beds, r.baths, r.sqft, r.year_built, r.lot_sqft, r.list_price, r.arv_estimate,
         r.repair_estimate, r.rent_estimate_monthly, r.days_listed, r.status, r.source, r.listed_date
       from jsonb_to_recordset($2) as r(row int, external_id text, record_status text, is_copy boolean, home_key text,
         address text, city text, state text, zip text, property_type text, beds numeric, baths numeric, sqft numeric,
         year_built int, lot_sqft numeric, list_price numeric, arv_estimate numeric, repair_estimate numeric,
         rent_estimate_monthly numeric, days_listed numeric, status text, source text, listed_date date)
       join source_records s on s.import_id = $1 and s.row_number = r.row
       left join homes h on h.match_key = r.home_key
       order by r.row`,
      [id, JSON.stringify(normalized)],
    );
    await db.query(
      `insert into issues (normalized_record_id, code, outcome, field, original_value, new_value, reason)
       select n.id, i.code, i.outcome, i.field, i.original, i.value, i.reason
       from jsonb_to_recordset($2) as i(seq int, row int, code text, outcome text, field text, original text, value text, reason text)
       join source_records s on s.import_id = $1 and s.row_number = i.row
       join normalized_records n on n.source_record_id = s.id
       order by i.seq`,
      [id, JSON.stringify(issues)],
    );
    await db.query("commit");
    return { id, created: true };
  } catch (error) {
    failure = error as Error;
    await db.query("rollback").catch(() => {});
    throw error;
  } finally {
    db.release(failure); // After a failure the connection is closed rather than reused.
  }
}

const isCopy = (r: PreviewRecord) => r.issues.some((i) => i.code === "duplicate_row");

export type SavedImport = { id: string; filename: string; importedBy: string; importedAt: Date; preview: Preview };

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Reads a saved import as it was stored. The rules are not run again. Null if there is none. */
export async function loadImport(pool: Pool, id: string): Promise<SavedImport | null> {
  if (!UUID.test(id)) return null;
  const { rows: [file] } = await pool.query(
    "select filename, notices, imported_by, imported_at from imports where id = $1", [id]);
  if (!file) return null;

  const [{ rows }, { rows: issueRows }] = await Promise.all([
    pool.query(
      `select s.row_number, s.cells, n.*, n.listed_date::text as listed_date
       from source_records s join normalized_records n on n.source_record_id = s.id
       where s.import_id = $1 order by s.row_number`, [id]),
    pool.query(
      `select i.* from issues i
       join normalized_records n on n.id = i.normalized_record_id
       join source_records s on s.id = n.source_record_id
       where s.import_id = $1 order by i.id`, [id]),
  ]);

  const issuesOf = new Map<string, Issue[]>();
  for (const i of issueRows) {
    const issue: Issue = {
      code: i.code as IssueCode, outcome: i.outcome as Outcome, field: i.field as Issue["field"],
      original: i.original_value, value: i.new_value, reason: i.reason,
    };
    issuesOf.set(i.normalized_record_id, [...(issuesOf.get(i.normalized_record_id) ?? []), issue]);
  }

  const content = (cells: string[]) => JSON.stringify(cells.map((c) => c.trim()));
  const firstRow = new Map<string, number>();
  const rowsOfHome = new Map<string, number[]>();
  for (const r of rows) {
    if (r.is_exact_copy) continue;
    firstRow.set(content(r.cells), r.row_number);
    if (r.home_id) rowsOfHome.set(r.home_id, [...(rowsOfHome.get(r.home_id) ?? []), r.row_number]);
  }

  const records = rows.map((r): PreviewRecord => {
    const value = (field: Field) => {
      const stored = r[field === "status" ? "listing_status" : field];
      return stored !== null && NUMERIC.has(field) ? Number(stored) : stored; // Postgres sends decimals as text.
    };
    return {
      row: r.row_number,
      recordId: r.external_id,
      clean: Object.fromEntries(FIELDS.map((f) => [f, value(f)])) as PreviewRecord["clean"],
      issues: issuesOf.get(r.id) ?? [],
      status: r.status as RecordStatus,
      duplicateRows: r.is_exact_copy
        ? [firstRow.get(content(r.cells))!]
        : (rowsOfHome.get(r.home_id) ?? []).filter((row) => row !== r.row_number),
    };
  });
  return {
    id, filename: file.filename, importedBy: file.imported_by, importedAt: file.imported_at,
    preview: assemblePreview(records, file.notices),
  };
}

const NUMERIC = new Set<Field>([
  "beds", "baths", "sqft", "year_built", "lot_sqft", "list_price", "arv_estimate", "repair_estimate",
  "rent_estimate_monthly", "days_listed",
]);
