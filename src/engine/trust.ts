import { ISSUE_LABELS } from "./rules";
import type { CleanRecord, Field, Issue, PreviewRecord } from "./types";

/**
 * Works out one trusted record per home. Nothing is stored or overwritten: the answer always follows
 * from the records themselves. The rules, in order:
 *
 *   1. Exact copies and rejected rows are not evidence.
 *   2. If every record that lists a value agrees, it is trusted.
 *   3. If prices or physical details disagree, no value is chosen. A person decides.
 *   4. If physical details disagree, the records may be separate units, so anything
 *      that not every record lists is left undecided too.
 *   5. Listing details and estimates change over time, so the most recent listing wins.
 *      If nothing shows which is most recent, a person decides.
 */
const FACTS = ["zip", "property_type", "beds", "baths", "sqft", "year_built", "lot_sqft"] as const;
const TIMED = ["status", "listed_date", "days_listed", "arv_estimate", "repair_estimate", "rent_estimate_monthly"] as const;
export const TRUSTED_FIELDS = ["list_price", ...FACTS, ...TIMED] as const;
export type TrustedFieldName = (typeof TRUSTED_FIELDS)[number];

type Value = string | number;
export type Evidence = {
  clean: CleanRecord;
  issues: (Pick<Issue, "code" | "outcome" | "field"> & { reason?: string })[];
};
/** A record of the same home from another saved import. `row` is a row of this import with that home. */
export type OtherRecord = Evidence & { row: number };

export type TrustedField = {
  field: TrustedFieldName;
  /** Null unless the value is trusted. */
  value: Value | null;
  state: "trusted" | "review" | "unknown";
  reason: string;
  /** What the records say, when they do not all agree. Best supported first. */
  options: { value: Value; sources: string[] }[];
};
export type TrustedHome = {
  /** First row of this home in the file. */
  row: number;
  address: string;
  place: string;
  records: number;
  sources: string[];
  status: "trusted" | "review";
  /** Doubts about which home this is. */
  questions: string[];
  fields: TrustedField[];
};

const isFact = (field: Field) => (FACTS as readonly string[]).includes(field);

/** A date still to come was flagged when the file was read, so it cannot settle anything. */
const holds = (r: Evidence, field: Field) =>
  r.clean[field] !== null && !r.issues.some((i) => i.field === field && i.code === "date_future");

const valuesOf = (records: Evidence[], field: Field) =>
  [...new Set(records.filter((r) => holds(r, field)).map((r) => r.clean[field]!))];

/** The value from the most recent listing, or null if that cannot be told. */
function newest(records: Evidence[], field: Field): { value: Value; date: string } | null {
  const holders = records.filter((r) => holds(r, field));
  if (holders.length === 0 || holders.some((r) => !holds(r, "listed_date"))) return null;
  const date = holders.map((r) => r.clean.listed_date!).sort().at(-1)!;
  const values = valuesOf(holders.filter((r) => r.clean.listed_date === date), field);
  return values.length === 1 ? { value: values[0], date } : null;
}

export type Conflict = { field: TrustedFieldName; values: Value[] };

/** Disagreements the rules cannot settle. */
export function findConflicts(records: Evidence[]): Conflict[] {
  return TRUSTED_FIELDS
    .map((field) => ({ field, values: valuesOf(records, field) }))
    .filter(({ field, values }) => values.length > 1 && (field === "list_price" || isFact(field) || !newest(records, field)));
}

export const mayBeSeparateUnits = (conflicts: Conflict[]) => conflicts.some((c) => isFact(c.field));

const MONEY = new Set<Field>(["list_price", "arv_estimate", "repair_estimate", "rent_estimate_monthly"]);
const COUNTS = new Set<Field>(["sqft", "lot_sqft"]);
export function formatValue(field: Field, value: Value): string {
  if (typeof value === "string") return value;
  return MONEY.has(field) ? `$${value.toLocaleString("en-US")}` : COUNTS.has(field) ? value.toLocaleString("en-US") : String(value);
}

const NAMES: Record<TrustedFieldName, string> = {
  zip: "ZIP", list_price: "price", beds: "bedrooms", baths: "bathrooms", sqft: "square footage",
  year_built: "year built", lot_sqft: "lot size", property_type: "property type", status: "status",
  listed_date: "listing date", days_listed: "days listed", arv_estimate: "after-repair value",
  repair_estimate: "repair cost", rent_estimate_monthly: "monthly rent",
};

/** The issue that sends a conflict to a person. `who` is what disagrees, such as "Records at this address". */
export function conflictIssue({ field, values }: Conflict, original: Value, who: string): Issue {
  const why = field === "list_price" ? "" : isFact(field) ? " They may be separate units." : " Nothing shows which is most recent.";
  return {
    code: field === "list_price" ? "price_conflict" : "detail_conflict",
    outcome: "review", field, original: String(original), value: null,
    reason: `${who} disagree on ${NAMES[field]}: ${values.map((v) => formatValue(field, v)).join(", ")}.${why}`,
  };
}

/**
 * Finds conflicts that appear only once a home's new records are compared with ones already saved.
 * A value that is already known, or already in question within the new file, is not asked about twice.
 */
export function conflictsWithSaved<T extends Evidence>(added: T[], saved: Evidence[]): { record: T; issue: Issue }[] {
  const asked = new Set(findConflicts(added).map((c) => c.field));
  return findConflicts([...added, ...saved]).filter((c) => !asked.has(c.field)).flatMap((conflict) => {
    const known = valuesOf(saved, conflict.field);
    return added
      .filter((r) => holds(r, conflict.field) && known.length > 0 && !known.includes(r.clean[conflict.field]!))
      .map((record) => ({ record, issue: conflictIssue(conflict, record.clean[conflict.field]!, "This file and one saved earlier") }));
  });
}

export const isCopy = (r: Evidence) => r.issues.some((i) => i.code === "duplicate_row");

/** One entry per home in a file, using records of the same homes from other saved imports as well. */
export function trustedHomes(records: PreviewRecord[], others: OtherRecord[] = []): TrustedHome[] {
  const homes = new Map<number, Evidence[]>();
  for (const r of records) {
    if (isCopy(r) || r.status === "rejected") continue;
    const first = Math.min(r.row, ...r.duplicateRows);
    homes.set(first, [...(homes.get(first) ?? []), r]);
  }
  const firstRow = new Map(records.map((r) => [r.row, Math.min(r.row, ...r.duplicateRows)]));
  for (const other of others) homes.get(firstRow.get(other.row) ?? -1)?.push(other);
  return [...homes].map(([row, evidence]) => trustHome(row, evidence));
}

function trustHome(row: number, records: Evidence[]): TrustedHome {
  const { address, city, state } = records[0].clean;
  const conflicts = findConflicts(records);
  const separate = mayBeSeparateUnits(conflicts);
  const fields = TRUSTED_FIELDS.map((field) => trustField(field, records, conflicts, separate));
  const questions = [...new Set(records.flatMap((r) => r.issues)
    .filter((i) => i.outcome === "review" && (i.field === "address" || i.field === "city" || i.field === "state"))
    .map((i) => i.reason ?? `${ISSUE_LABELS[i.code]}, in another saved file.`))];
  return {
    row, address: address!, place: [city, state].filter(Boolean).join(", "),
    records: records.length,
    sources: sourcesOf(records),
    status: questions.length > 0 || fields.some((f) => f.state === "review") ? "review" : "trusted",
    questions, fields,
  };
}

const sourcesOf = (records: Evidence[]) => [...new Set(records.map((r) => r.clean.source ?? "Source not given"))];

function trustField(field: TrustedFieldName, records: Evidence[], conflicts: Conflict[], separate: boolean): TrustedField {
  const holders = records.filter((r) => holds(r, field));
  const values = valuesOf(records, field);
  const result = (state: TrustedField["state"], value: Value | null, reason: string): TrustedField => ({ field, value, state, reason, options });

  // A value filled from another record is that record's word, not a second opinion.
  const own = holders.filter((r) => !r.issues.some((i) => i.field === field && i.outcome === "filled"));
  const options = values.length < 2 ? [] : values
    .map((value) => ({ value, sources: sourcesOf(own.filter((r) => r.clean[field] === value)) }))
    .sort((a, b) => b.sources.length - a.sources.length);

  if (values.length === 0) {
    const open = records.flatMap((r) => r.issues).find((i) => i.field === field && i.outcome === "review");
    return open ? result("review", null, open.reason ?? `${ISSUE_LABELS[open.code]}.`) : result("unknown", null, "No record lists it.");
  }
  if (conflicts.some((c) => c.field === field)) {
    if (isFact(field)) return result("review", null, "Records disagree, so they may be separate units.");
    if (field !== "list_price") return result("review", null, "Records disagree, and nothing shows which is most recent.");
    const [first, second] = options;
    const lead = first.sources.length > second.sources.length ? ` Most sources say ${formatValue(field, first.value)}.` : "";
    return result("review", null, `Records disagree, so a person has to decide.${lead}`);
  }
  if (separate && (values.length > 1 || holders.length < records.length)) {
    return result("review", null, "These may be separate units, and not every record says the same.");
  }
  if (values.length > 1) {
    const latest = newest(records, field)!;
    return result("trusted", latest.value, `From the most recent listing, ${latest.date}.`);
  }
  return result("trusted", values[0], records.length === 1 ? "From the only record of this home."
    : own.length <= 1 ? "Only one record lists it."
    : own.length === records.length ? `All ${own.length} records agree.` : `The ${own.length} records that list it agree.`);
}
