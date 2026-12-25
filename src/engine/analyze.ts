import { checkZipAgainstCity, correctCitySpelling, flagPossibleDuplicates, groupByHome, reconcileHome, type Working } from "./match";
import { dateOrdersBySource, isBlank, normalizeLabel } from "./normalize";
import { parseCsv, type ParsedRow } from "./parse";
import { ISSUE_LABELS, LIMITS } from "./rules";
import { isCopy, needsPerson } from "./trust";
import type { CleanRecord, Issue, IssueCode, IssueSummary, Preview, PreviewRecord, RawRow, RecordStatus } from "./types";
import { validateRecord } from "./validate";

/** Turns the text of a CSV file into a preview. Saves nothing. Throws ImportError if unreadable. */
export function analyzeCsv(text: string, today: string): Preview {
  const parsed = parseCsv(text);
  const { columns, ignored } = parsed;

  // An exact copy adds nothing, and must not count as extra evidence for any rule.
  const firstByContent = new Map<string, number>();
  const copyOf = new Map<number, number>();
  for (const { row, fingerprint } of parsed.rows) {
    const first = firstByContent.get(fingerprint);
    if (first === undefined) firstByContent.set(fingerprint, row);
    else copyOf.set(row, first);
  }
  const rows = parsed.rows.filter((r) => !copyOf.has(r.row));
  const rowsOf = new Map<Working[], number[]>();
  const sourceOf = (raw: RawRow) => normalizeLabel(raw.source ?? "");
  const orders = dateOrdersBySource(
    rows.filter((r) => !r.misaligned).map(({ raw }) => ({ source: sourceOf(raw), value: raw.listed_date ?? "" })));

  const working: Working[] = rows.map(({ row, raw, misaligned }) => {
    if (misaligned) {
      const issue: Issue = {
        code: "row_misaligned", outcome: "rejected", field: "row", original: "", value: null,
        reason: "This row has a different number of columns from the header, so its values may be in the wrong places.",
      };
      const { clean } = validateRecord({ address: raw.address, source: raw.source }, { today, dateOrders: {} });
      return { row, clean, issues: [issue], usable: false };
    }
    const { clean, issues } = validateRecord(raw, { today, dateOrders: orders.get(sourceOf(raw)) ?? {} });
    return { row, clean, issues, usable: clean.address !== null };
  });

  const usable = working.filter((r) => r.usable);
  correctCitySpelling(usable);
  checkZipAgainstCity(usable);
  const homes = groupByHome(usable);
  for (const records of homes.values()) reconcileHome(records);
  flagPossibleDuplicates(homes);

  for (const home of homes.values()) rowsOf.set(home, home.map((r) => r.row));
  const homeOf = new Map([...homes.values()].flatMap((home) => home.map((r) => [r.row, home] as const)));
  const unique: PreviewRecord[] = working.map(({ row, clean, issues }, i) => ({
    row,
    recordId: rows[i].raw.record_id?.trim() || null,
    clean,
    issues,
    status: statusOf(issues),
    duplicateRows: otherRows(rowsOf.get(homeOf.get(row)!) ?? [], row),
  }));

  const byRow = new Map(unique.map((r) => [r.row, r]));
  const records = parsed.rows.map(({ row }) => byRow.get(row) ?? copyRecord(row, byRow.get(copyOf.get(row)!)!));

  return assemblePreview(records, [...copyNotice(copyOf.size), ...fileNotices(rows, homeOf, columns, ignored)]);
}

/** Rows of the same home, in file order. The first is always kept, because it identifies the home. */
export const otherRows = (rows: number[], row: number) =>
  rows.slice(0, LIMITS.listed.rows + 1).filter((r) => r !== row).slice(0, LIMITS.listed.rows);

/** Counts everything a preview reports, from its records alone, so a saved import adds up the same way. */
export function assemblePreview(records: PreviewRecord[], notices: string[]): Preview {
  const count = (status: RecordStatus) => records.filter((r) => r.status === status).length;
  const unique = records.filter((r) => !isCopy(r));
  const placed = unique.filter((r) => r.status !== "rejected");
  const homes = placed.filter((r) => r.duplicateRows.every((row) => row > r.row)); // The first record of each home.
  return {
    totals: {
      records: records.length,
      homes: homes.length,
      duplicatedHomes: homes.filter((r) => r.duplicateRows.length > 0).length,
      extraRecords: placed.length - homes.length,
      copiedRows: records.length - unique.length,
      clean: count("clean"), fixed: count("fixed"), review: count("review"), rejected: count("rejected"),
    },
    issues: summarize(records),
    notices,
    records,
  };
}

/** The first copy carries any decisions, so a person is never asked the same thing twice. */
function copyRecord(row: number, first: PreviewRecord): PreviewRecord {
  const clean: CleanRecord = { ...first.clean };
  const issue: Issue = {
    code: "duplicate_row", outcome: "fixed", field: "row", original: "", value: null,
    reason: `Identical to row ${first.row}, so it is counted once.`,
  };
  return { row, recordId: first.recordId, clean, issues: [issue], status: "fixed", duplicateRows: [first.row] };
}

function statusOf(issues: Issue[]): RecordStatus {
  if (issues.some((i) => i.outcome === "rejected")) return "rejected";
  if (issues.some((i) => i.outcome === "review")) return "review";
  return issues.length > 0 ? "fixed" : "clean";
}

function summarize(records: PreviewRecord[]): IssueSummary[] {
  const byCode = new Map<IssueCode, IssueSummary>();
  for (const { issues } of records) {
    const seen = new Set<IssueCode>();
    for (const issue of issues) {
      const { code } = issue;
      const outcome = issue.outcome === "review" && !needsPerson(issue) ? "fixed" : issue.outcome;
      const entry = byCode.get(code) ??
        { code, label: ISSUE_LABELS[code], records: 0, fixed: 0, filled: 0, review: 0, rejected: 0 };
      if (!seen.has(code)) entry.records++;
      seen.add(code);
      entry[outcome]++;
      byCode.set(code, entry);
    }
  }
  return [...byCode.values()].sort(
    (a, b) => b.review + b.rejected - (a.review + a.rejected) || b.records - a.records,
  );
}

const copyNotice = (n: number): string[] =>
  n === 0 ? [] : [`${n} row${n === 1 ? " is an exact copy" : "s are exact copies"} of another row and ${n === 1 ? "is" : "are"} counted once.`];

function fileNotices(
  rows: ParsedRow[], homeOf: Map<number, Working[]>, columns: Set<string>, ignored: string[],
): string[] {
  const notices: string[] = [];
  const homesById = new Map<string, Set<Working[]>>();
  const recordIds = new Map<string, number>();
  for (const { row, raw } of rows) {
    const home = homeOf.get(row);
    if (home && !isBlank(raw.id)) {
      homesById.set(raw.id!.trim(), (homesById.get(raw.id!.trim()) ?? new Set()).add(home));
    }
    if (!isBlank(raw.record_id)) {
      const id = raw.record_id!.trim();
      recordIds.set(id, (recordIds.get(id) ?? 0) + 1);
    }
  }
  const shared = [...homesById.values()].filter((h) => h.size > 1).length;
  if (shared > 0) {
    notices.push(`${shared} property ID${shared === 1 ? " is" : "s are"} used by more than one home, so homes are matched by address instead.`);
  }
  const repeated = [...recordIds.values()].filter((n) => n > 1).length;
  if (repeated > 0) notices.push(`${repeated} record ID${repeated === 1 ? " appears" : "s appear"} more than once.`);
  const absent = (["zip", "beds", "baths", "sqft"] as const).filter((c) => !columns.has(c));
  if (absent.length > 0) notices.push(`This file has no column for: ${absent.join(", ")}.`);
  if (ignored.length > 0) notices.push(`Columns not recognized and left out: ${ignored.join(", ")}.`);
  return notices;
}
