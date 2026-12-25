import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { analyzeCsv, assemblePreview } from "@/engine/analyze";
import { homeKey } from "@/engine/match";
import { parseCsv } from "@/engine/parse";
import { conflictsWithSaved, isCopy, isOpen, needsPerson, trustedHomes, type Evidence, type OtherRecord } from "@/engine/trust";
import { FIELDS, type CleanRecord, type Decision, type Field, type Issue, type IssueCode, type Outcome, type Preview, type PreviewRecord, type RecordStatus } from "@/engine/types";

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
 * returns that import instead. Values that contradict an earlier import are sent to review. Throws ImportError if the file is unreadable.
 */
export async function saveImport(pool: Pool, file: NewImport): Promise<{ id: string; created: boolean }> {
  const { headers, rows } = parseCsv(file.text);
  const { records, notices } = analyzeCsv(file.text, file.today);
  const hash = createHash("sha256").update(file.bytes).digest("hex");

  const sources = rows.map(({ row, cells }) => ({ row, cells }));
  const homes = Map.groupBy(records.filter((r) => homeKey(r.clean) !== null), (r) => homeKey(r.clean)!);

  const db = await pool.connect();
  let failure: Error | undefined;
  try {
    await db.query("begin");
    // One import at a time, so two files that disagree about a home cannot miss each other.
    await db.query("select pg_advisory_xact_lock(hashtext('veridex.imports'))");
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
    await db.query("insert into homes (match_key) select unnest($1::text[]) on conflict (match_key) do nothing", [[...homes.keys()]]);

    const saved = Map.groupBy(await savedRecords(db, [...homes.keys()], id), (r) => r.homeKey);
    for (const [key, earlier] of saved) {
      const added = homes.get(key)!.filter((r) => !isCopy(r) && r.status !== "rejected");
      for (const { record, issue } of conflictsWithSaved(added, earlier)) {
        record.issues.push(issue);
        record.status = "review";
      }
    }
    const normalized = records.map((r) => ({
      ...r.clean, row: r.row, record_status: r.status, external_id: r.recordId, is_copy: isCopy(r), home_key: homeKey(r.clean),
    }));
    const issues = records.flatMap((r) => r.issues.map((i) => ({ ...i, row: r.row }))).map((i, seq) => ({ ...i, seq }));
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

/** Usable records of these homes from every other import that has not been rolled back. */
export async function savedRecords(
  db: Pool | PoolClient, homeKeys: string[], exceptImport: string,
): Promise<(Evidence & { homeKey: string; recordId: string })[]> {
  const { rows } = await db.query(
    `select h.match_key, n.*, n.listed_date::text as listed_date,
       coalesce((select jsonb_agg(jsonb_build_object('id', i.id::text, 'code', i.code, 'outcome', i.outcome, 'field', i.field,
                   'original', i.original_value, 'decision', ${DECISION}) order by i.id)
                 from issues i ${LATEST} where i.normalized_record_id = n.id), '[]') as issues
     from homes h
     join normalized_records n on n.home_id = h.id and not n.is_exact_copy and n.status <> 'rejected'
     join source_records s on s.id = n.source_record_id
     join imports m on m.id = s.import_id and m.status = 'active' and m.id <> $2
     where h.match_key = any($1) order by n.id`, [homeKeys, exceptImport]);
  return rows.map((r) => ({ homeKey: r.match_key, recordId: r.id, clean: toClean(r), issues: r.issues.map(toIssue) }));
}

/** Joins the latest decision on each issue, unless it was reopened. */
const LATEST = `left join lateral (select * from review_decisions where issue_id = i.id order by id desc limit 1) d on d.action <> 'reopen'`;
const DECISION = `case when d.id is not null then jsonb_build_object(
  'id', d.id, 'action', d.action, 'value', d.value, 'by', d.decided_by, 'at', d.decided_at, 'note', d.note) end`;

function toIssue<T extends { decision: Decision | null }>({ decision, ...issue }: T) {
  return decision ? { ...issue, decision: { ...decision, at: new Date(decision.at).toISOString() } } : issue;
}

/** Postgres sends decimals as text, to keep them exact. */
function toClean(row: Record<string, unknown>): CleanRecord {
  return Object.fromEntries(FIELDS.map((f) => {
    const stored = row[f === "status" ? "listing_status" : f];
    return [f, stored !== null && NUMERIC.has(f) ? Number(stored) : stored];
  })) as CleanRecord;
}

export type SavedImport = {
  id: string; filename: string; importedBy: string; importedAt: Date; preview: Preview;
  /** Records of the same homes in other imports, without saying which import they are from. */
  others: OtherRecord[];
  rolledBack: { by: string; at: Date; reason: string | null } | null;
};

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Reads a saved import as it was stored. The rules are not run again. Null if there is none. */
export async function loadImport(db: Pool | PoolClient, id: string): Promise<SavedImport | null> {
  if (!UUID.test(id)) return null;
  const { rows: [file] } = await db.query(
    "select filename, notices, imported_by, imported_at, status, rolled_back_by, rolled_back_at, rollback_reason from imports where id = $1", [id]);
  if (!file) return null;

  const { rows } = await db.query(
      `select s.row_number, s.cells, h.match_key, n.*, n.listed_date::text as listed_date
       from source_records s join normalized_records n on n.source_record_id = s.id
       left join homes h on h.id = n.home_id
       where s.import_id = $1 order by s.row_number`, [id]);
  const { rows: issueRows } = await db.query(
      `select i.*, ${DECISION} as decision from issues i ${LATEST}
       join normalized_records n on n.id = i.normalized_record_id
       join source_records s on s.id = n.source_record_id
       where s.import_id = $1 order by i.id`, [id]);

  const issuesOf = new Map<string, Issue[]>();
  for (const i of issueRows) {
    const issue: Issue = toIssue({
      id: i.id as string, decision: i.decision as Decision | null, code: i.code as IssueCode, outcome: i.outcome as Outcome, field: i.field as Issue["field"],
      original: i.original_value, value: i.new_value, reason: i.reason,
    });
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

  const records = rows.map((r): PreviewRecord => ({
    row: r.row_number,
    recordId: r.external_id,
    clean: toClean(r),
    issues: issuesOf.get(r.id) ?? [],
    status: r.status as RecordStatus,
    duplicateRows: r.is_exact_copy
      ? [firstRow.get(content(r.cells))!]
      : (rowsOfHome.get(r.home_id) ?? []).filter((row) => row !== r.row_number),
  }));
  const rowOfKey = new Map<string, number>(rows.filter((r) => r.match_key && !r.is_exact_copy).map((r) => [r.match_key, r.row_number]));
  const others = (await savedRecords(db, [...rowOfKey.keys()], id))
    .map(({ homeKey: key, clean, issues }) => ({ row: rowOfKey.get(key)!, clean, issues }));
  const rolledBack = file.status === "rolled_back" ? { by: file.rolled_back_by, at: file.rolled_back_at, reason: file.rollback_reason } : null;

  // Decisions, later files and rollbacks all change what is still in question, so this is worked out now.
  const asked = rolledBack ? null : new Set(trustedHomes(records, others).flatMap((h) => h.open.flatMap((q) => q.issueIds)));
  for (const r of records) {
    if (r.status === "rejected") continue;
    for (const issue of r.issues) if (asked && isOpen(issue) && !asked.has(issue.id!)) issue.settled = true;
    if (r.issues.some(needsPerson)) r.status = "review";
    else if (r.issues.length > 0) r.status = "fixed";
  }
  return {
    rolledBack, id, filename: file.filename, importedBy: file.imported_by, importedAt: file.imported_at,
    preview: assemblePreview(records, file.notices), others,
  };
}

const NUMERIC = new Set<Field>([
  "beds", "baths", "sqft", "year_built", "lot_sqft", "list_price", "arv_estimate", "repair_estimate",
  "rent_estimate_monthly", "days_listed",
]);
