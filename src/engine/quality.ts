import { fold, isBlank, placeKey } from "./normalize";
import { ISSUE_LABELS, LIMITS } from "./rules";
import { decidedValue, isCopy, isPlace, trustedHomes, type Evidence, type OtherRecord } from "./trust";
import type { Field, Issue, IssueCode, PreviewRecord } from "./types";

/** What a usable record needs. Other columns are welcome, but nobody is asked about them when they are blank. */
export const NEEDED = ["address", "city", "state", "zip", "list_price", "beds", "baths", "sqft"] as const satisfies readonly Field[];

/** These say how records relate to each other, not that a source wrote something wrong. */
const BETWEEN_RECORDS = new Set<IssueCode>(["price_conflict", "detail_conflict", "possible_duplicate", "unit_missing", "duplicate_row"]);

export type Part = "complete" | "correct" | "agreed" | "unique";
export type Quality = {
  /** The source or import measured. */
  key: string;
  records: number;
  /** Records without exact copies. Completeness and errors are measured on these. */
  distinct: number;
  /** Values the records should have, and how many arrived. */
  needed: number;
  supplied: number;
  /** Records with a wrong or doubtful value. Blanks and formatting are not counted. */
  withErrors: number;
  commonError: { label: string; records: number } | null;
  /** Records of a home that is listed more than once in the same file, by anyone. */
  duplicates: number;
  /** Records of a home the same source had already listed in the same file. Only these cost points. */
  repeats: number;
  homes: number;
  /** Homes where a value from here is in dispute, or a person chose another one. */
  disputedHomes: number;
  /** Conflicts still waiting for a person. */
  openConflicts: number;
  parts: Record<Part, number>;
  /** 0 to 100, or null when there are too few records to judge. */
  score: number | null;
};

type Tally = {
  records: number; distinct: number; needed: number; supplied: number; withErrors: number; duplicates: number; repeats: number;
  homes: Set<string>; disputed: Set<string>; open: Set<string>; codes: Map<IssueCode, number>;
};

/** Everything here describes the data as it arrived, so a value filled in or corrected later does not hide a gap. */
export function measureQuality(
  imports: { records: PreviewRecord[]; others?: OtherRecord[] }[],
  groupOf: (record: PreviewRecord, importIndex: number) => string = sourceOf,
): Quality[] {
  const tallies = new Map<string, Tally>();
  const tallyOf = (key: string) => {
    let tally = tallies.get(key);
    if (!tally) {
      tally = { records: 0, distinct: 0, needed: 0, supplied: 0, withErrors: 0, duplicates: 0, repeats: 0, homes: new Set(), disputed: new Set(), open: new Set(), codes: new Map() };
      tallies.set(key, tally);
    }
    return tally;
  };

  imports.forEach(({ records, others }, index) => {
    const recordsOf = new Map<number, PreviewRecord[]>();
    const listed = new Set<string>();
    for (const record of records) {
      const group = groupOf(record, index);
      const tally = tallyOf(group);
      tally.records++;
      if (isCopy(record)) {
        tally.duplicates++;
        tally.repeats++;
        continue;
      }
      tally.distinct++;
      const errors = new Set(record.issues.filter(isError).map((i) => i.code));
      if (errors.size > 0) tally.withErrors++;
      for (const code of errors) tally.codes.set(code, (tally.codes.get(code) ?? 0) + 1);
      // When the columns have shifted, nobody can say which values are missing.
      if (!errors.has("row_misaligned")) {
        tally.needed += NEEDED.length;
        tally.supplied += NEEDED.filter((field) => arrived(record, field)).length;
      }
      if (record.status === "rejected") continue;

      const first = Math.min(record.row, ...record.duplicateRows);
      const home = recordsOf.get(first);
      if (home) home.push(record);
      else recordsOf.set(first, [record]);
      if (record.duplicateRows.length > 0) tally.duplicates++;
      const listing = JSON.stringify([sourceOf(record), first]);
      if (listed.has(listing)) tally.repeats++;
      listed.add(listing);
    }

    for (const home of trustedHomes(records, others)) {
      // Without a full location, nothing says it is the same home as one in another file.
      const id = home.city && home.state ? `${fold(home.address)}|${placeKey(home.place)}` : `${index}|${home.row}`;
      const conflicts = home.open.filter((q) => q.conflict).map((q) => q.field);
      const settled = home.decided.filter((d) => home.fields.some((f) => f.field === d.field && f.decided));
      for (const record of recordsOf.get(home.row) ?? []) {
        const tally = tallyOf(groupOf(record, index));
        tally.homes.add(id);
        for (const field of conflicts) {
          if (ownValue(record, field) === null) continue;
          tally.open.add(`${id}|${field}`);
          tally.disputed.add(id);
        }
        for (const { field, decision } of settled) {
          const value = isPlace(field) ? null : ownValue(record, field);
          if (value !== null && value !== decidedValue(field, decision)) tally.disputed.add(id);
        }
      }
    }
  });

  return [...tallies].map(([key, tally]) => summarize(key, tally)).sort(
    (a, b) => (b.score ?? -1) - (a.score ?? -1) || b.records - a.records || a.key.localeCompare(b.key));
}

export const sourceOf = (record: Evidence) => record.clean.source ?? "Source not given";

const isError = (i: Issue) =>
  i.code === "row_misaligned" || i.code === "city_spelling" ||
  (i.outcome !== "fixed" && !BETWEEN_RECORDS.has(i.code) && !isBlank(i.original));

/** Whether the file had a value, even one that could not be used. */
function arrived({ clean, issues }: PreviewRecord, field: Field): boolean {
  const about = issues.filter((i) => i.field === field && i.outcome !== "fixed" && !BETWEEN_RECORDS.has(i.code));
  return about.length > 0 ? !about.some((i) => isBlank(i.original)) : clean[field] !== null;
}

/** A value copied from another record is not this record's word. */
const ownValue = ({ clean, issues }: PreviewRecord, field: Field) =>
  issues.some((i) => i.field === field && i.outcome === "filled") ? null : clean[field];

function summarize(key: string, t: Tally): Quality {
  const share = (n: number, of: number) => (of === 0 ? 0 : n / of);
  const parts: Record<Part, number> = {
    complete: share(t.supplied, t.needed),
    correct: share(t.distinct - t.withErrors, t.distinct),
    agreed: share(t.homes.size - t.disputed.size, t.homes.size),
    unique: share(t.records - t.repeats, t.records),
  };
  const common = [...t.codes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  return {
    key, records: t.records, distinct: t.distinct, needed: t.needed, supplied: t.supplied, withErrors: t.withErrors,
    commonError: common ? { label: ISSUE_LABELS[common[0]], records: common[1] } : null,
    duplicates: t.duplicates, repeats: t.repeats, homes: t.homes.size, disputedHomes: t.disputed.size, openConflicts: t.open.size, parts,
    score: t.distinct < LIMITS.quality.minRecords ? null : wholePercent(
      Object.entries(LIMITS.quality.weights).reduce((sum, [part, weight]) => sum + weight * parts[part as Part], 0) / 100),
  };
}

/** Rounds to a whole percent, but keeps 100 for "all" and 0 for "none". */
export function wholePercent(share: number): number {
  const percent = Math.round(share * 100);
  if (percent === 100 && share < 1 - 1e-9) return 99;
  return percent === 0 && share > 1e-9 ? 1 : percent;
}

/** The part that cost the most points, or null when none were lost. */
export function weakestPart({ parts }: Quality): Part | null {
  const lost = (part: Part) => LIMITS.quality.weights[part] * (1 - parts[part]);
  const [worst] = (Object.keys(parts) as Part[]).sort((a, b) => lost(b) - lost(a));
  return lost(worst) > 0 ? worst : null;
}
