import { ISSUE_LABELS, LIMITS } from "./rules";
import type { CleanRecord, Decision, Field, Issue, PreviewRecord } from "./types";

/**
 * Works out one trusted record per home. Nothing is stored or overwritten: the answer always follows
 * from the records themselves. The rules, in order:
 *
 *   1. Exact copies and rejected rows are not evidence.
 *   2. If every record that lists a value agrees, it is trusted.
 *   3. If prices or physical details disagree, no value is chosen. A person decides.
 *   4. If physical details disagree, the records may be separate units, so anything
 *      that not every record lists is left undecided too.
 *      A person's decision stands until a later file brings a value they have not seen.
 *   5. Listing details and estimates change over time, so the most recent listing wins.
 *      If nothing shows which is most recent, a person decides.
 */
const FACTS = ["zip", "property_type", "beds", "baths", "sqft", "year_built", "lot_sqft"] as const;
const TIMED = ["status", "listed_date", "days_listed", "arv_estimate", "repair_estimate", "rent_estimate_monthly"] as const;
export const TRUSTED_FIELDS = ["list_price", ...FACTS, ...TIMED] as const;
export type TrustedFieldName = (typeof TRUSTED_FIELDS)[number];

export type Value = string | number;
type EvidenceIssue = Pick<Issue, "id" | "code" | "outcome" | "field" | "decision"> & { original?: string; reason?: string };
export type Evidence = { clean: CleanRecord; issues: EvidenceIssue[] };
/** A record of the same home from another saved import. `row` is a row of this import with that home. */
export type OtherRecord = Evidence & { row: number };

export type TrustedField = {
  field: TrustedFieldName;
  /** Null unless the value is trusted. */
  value: Value | null;
  state: "trusted" | "review" | "unknown";
  /** Whether a person's decision is what settled it. */
  decided?: true;
  reason: string;
  /** What the records say, when they do not all agree. Best supported first. */
  options: { value: Value; sources: string[] }[];
};
export type TrustedHome = {
  /** First row of this home in the file. */
  row: number;
  address: string;
  city: string | null;
  state: string | null;
  place: string;
  records: number;
  sources: string[];
  status: "trusted" | "review";
  /** Doubts about which home this is. */
  questions: string[];
  fields: TrustedField[];
  open: Question[];
  decided: Decided[];
};

const PLACE = ["address", "city", "state"] as const;
export type QuestionField = TrustedFieldName | (typeof PLACE)[number];

/** Something about one home that only a person can settle. */
export type Question = {
  row: number;
  address: string;
  place: string;
  field: QuestionField;
  /** The saved issues that one answer settles. */
  issueIds: string[];
  reasons: string[];
  conflict: boolean;
  /** Values the records offer, best supported first. */
  candidates: { value: Value; sources: string[] }[];
  suggested: Value | null;
  /** What each record of the home says. */
  entries: { source: string; listed: string | null; written: string; value: Value | null }[];
};
export type Decided = Pick<Question, "row" | "address" | "place" | "field" | "issueIds"> & { decision: Decision };

const isFact = (field: Field) => (FACTS as readonly string[]).includes(field);

export const isPlace = (field: Field | "row") => (PLACE as readonly string[]).includes(field);
export const isOpen = (i: Pick<Issue, "outcome" | "decision">) => i.outcome === "review" && !i.decision;
/** Whether a person still has to look at this, as shown on a record. */
export const needsPerson = (i: Pick<Issue, "outcome" | "decision" | "settled">) => isOpen(i) && !i.settled;
const isConflict = (i: Pick<Issue, "code">) => i.code === "price_conflict" || i.code === "detail_conflict";

/** The latest decision on a field, unless a new contradiction has come up since. */
function settled(records: Evidence[], field: Field): Decision | null {
  const issues = records.flatMap((r) => r.issues).filter((i) => i.field === field);
  if (issues.some((i) => isConflict(i) && isOpen(i))) return null;
  return issues.flatMap((i) => i.decision ?? []).sort((a, b) => b.id - a.id)[0] ?? null;
}

const NUMBERS = new Set<Field>([
  "beds", "baths", "sqft", "year_built", "lot_sqft", "list_price", "arv_estimate", "repair_estimate", "rent_estimate_monthly", "days_listed",
]);
/** Decisions are saved as text. */
export const decidedValue = (field: Field, d: Decision): Value | null => (d.value !== null && NUMBERS.has(field) ? Number(d.value) : d.value);

/** A date still to come was flagged when the file was read, so it settles nothing unless a person approves it. */
const holds = (r: Evidence, field: Field) =>
  r.clean[field] !== null && !r.issues.some((i) => i.field === field && i.code === "date_future" && i.decision?.action !== "approve");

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

/** Conflicts that no one has been asked about, which can happen when an import is rolled back. */
export function unaskedConflicts(records: Evidence[]): Conflict[] {
  return findConflicts(records).filter(({ field }) =>
    !settled(records, field) && !records.some((r) => r.issues.some((i) => i.field === field && isConflict(i) && isOpen(i))));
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

/** "a, b, c", cut short when there are many. Only the items shown are formatted. */
export function listed<T>(items: T[], format: (item: T) => string = String): string {
  const max = LIMITS.listed.inMessage;
  return items.slice(0, max).map(format).join(", ") + (items.length > max ? ` and ${(items.length - max).toLocaleString("en-US")} more` : "");
}

/** The issue that sends a conflict to a person. `who` is what disagrees, such as "Records at this address". */
export function conflictIssue({ field, values }: Conflict, original: Value, who: string): Issue {
  const why = field === "list_price" ? "" : isFact(field) ? " They may be separate units." : " Nothing shows which is most recent.";
  return {
    code: field === "list_price" ? "price_conflict" : "detail_conflict",
    outcome: "review", field, original: String(original), value: null,
    reason: `${who} disagree on ${NAMES[field]}: ${listed(values, (v) => formatValue(field, v))}.${why}`,
  };
}

/**
 * Finds conflicts that appear only once a home's new records are compared with ones already saved.
 * A value that is already known, or already in question within the new file, is not asked about twice.
 */
export function conflictsWithSaved<T extends Evidence>(added: T[], saved: Evidence[]): { record: T; issue: Issue }[] {
  const asked = new Set(findConflicts(added).map((c) => c.field));
  const raised = new Set(findConflicts(saved).map((c) => c.field));
  return TRUSTED_FIELDS.filter((field) => !asked.has(field)).flatMap((field) => {
    const known = valuesOf(saved, field);
    const decision = settled(saved, field);
    const answer = decision && decidedValue(field, decision);
    const together = findConflicts([...added, ...saved]).some((c) => c.field === field);
    // An answer that no record gives, such as a corrected price, can be contradicted too.
    const overruled = decision !== null && known.length === 0 && (field === "list_price" || isFact(field));
    if (!together && !overruled) return [];
    const values = [...new Set([...valuesOf(added, field), ...known, ...(answer === null ? [] : [answer])])];
    return added
      .filter((r) => holds(r, field) && r.clean[field] !== answer)
      // Changing details can conflict without a new value, when nothing shows which record is most recent.
      .filter((r) => !known.includes(r.clean[field]!) || (!raised.has(field) && field !== "list_price" && !isFact(field)))
      .map((record) => ({ record, issue: conflictIssue({ field, values }, record.clean[field]!, "This file and one saved earlier") }));
  });
}

export const isCopy = (r: Evidence) => r.issues.some((i) => i.code === "duplicate_row");

const DAY = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "America/New_York" });
export const formatDay = (at: string) => DAY.format(new Date(at));

/** One entry per home in a file, using records of the same homes from other saved imports as well. */
export function trustedHomes(records: PreviewRecord[], others: OtherRecord[] = []): TrustedHome[] {
  const homes = new Map<number, Evidence[]>();
  for (const r of records) {
    if (isCopy(r) || r.status === "rejected") continue;
    const first = Math.min(r.row, ...r.duplicateRows);
    const home = homes.get(first);
    if (home) home.push(r);
    else homes.set(first, [r]);
  }
  const firstRow = new Map(records.map((r) => [r.row, Math.min(r.row, ...r.duplicateRows)]));
  for (const other of others) homes.get(firstRow.get(other.row) ?? -1)?.push(other);
  return [...homes].map(([row, evidence]) => trustHome(row, evidence));
}

function trustHome(row: number, records: Evidence[]): TrustedHome {
  const { address, city, state } = records[0].clean;
  const conflicts = findConflicts(records);
  const separate = mayBeSeparateUnits(conflicts.filter((c) => !settled(records, c.field)));
  const fields = TRUSTED_FIELDS.map((field) => trustField(field, records, conflicts, separate));
  const home = { row, address: address!, place: [city, state].filter(Boolean).join(", ") };
  const { open, decided } = questionsAbout(home, records, conflicts);
  const questions = open.filter((q) => isPlace(q.field)).flatMap((q) => q.reasons);
  return {
    ...home, city, state, open, decided,
    records: records.length,
    sources: sourcesOf(records),
    status: open.length > 0 || fields.some((f) => f.state === "review") ? "review" : "trusted",
    questions, fields,
  };
}

/** Other files' issues arrive without their wording, so they are described only if nothing here explains more. */
function explain(issues: EvidenceIssue[]): string[] {
  const reasons = issues.flatMap((i) => i.reason ?? []);
  return [...new Set(reasons.length > 0 ? reasons : issues.map((i) => `${ISSUE_LABELS[i.code]}, in another saved file.`))];
}

function questionsAbout(home: { row: number; address: string; place: string }, records: Evidence[], conflicts: Conflict[]) {
  const open: Question[] = [];
  const decided: Decided[] = [];
  for (const field of [...PLACE, ...TRUSTED_FIELDS]) {
    const issues = records.flatMap((r) => r.issues).filter((i) => i.field === field && i.outcome === "review");
    const ids = (list: EvidenceIssue[]) => list.flatMap((i) => i.id ?? []);
    const conflict = conflicts.some((c) => c.field === field);
    const decision = settled(records, field);
    if (decision) {
      decided.push({ ...home, field, issueIds: ids(issues.filter((i) => i.decision)), decision });
      continue;
    }
    // A conflict can end without an answer, when the import that caused it is rolled back.
    const unanswered = issues.filter((i) => isOpen(i) && (conflict || !isConflict(i)));
    if (unanswered.length === 0) continue;

    const own = records.filter((r) => r.clean[field] !== null && !r.issues.some((i) => i.field === field && i.outcome === "filled"));
    const earlier = issues.flatMap((i) => i.decision ?? []).sort((a, b) => b.id - a.id)[0];
    const earlierValue = earlier ? decidedValue(field, earlier) : null;
    const candidates = [...new Set([...records.map((r) => r.clean[field]), earlierValue].filter((v) => v !== null))]
      .map((value) => ({
        value, sources: [...sourcesOf(own.filter((r) => r.clean[field] === value)), ...(value === earlierValue ? [`${earlier.by}'s earlier decision`] : [])],
      }))
      .sort((a, b) => b.sources.length - a.sources.length);
    const leads = candidates.length === 1 || (candidates.length > 1 && candidates[0].sources.length > candidates[1].sources.length);
    open.push({
      ...home, field, conflict, candidates,
      issueIds: ids(issues.filter(isOpen)),
      reasons: explain(unanswered),
      suggested: leads ? candidates[0].value : null,
      entries: records.map((r) => {
        const value = r.clean[field];
        const issue = r.issues.find((i) => i.field === field && !isConflict(i));
        return {
          source: r.clean.source ?? "Source not given", listed: r.clean.listed_date, value,
          written: issue?.original ?? (value === null ? "" : String(value)),
        };
      }),
    });
  }
  return { open, decided };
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

  const conflict = conflicts.some((c) => c.field === field);
  const decision = settled(records, field);
  // Changing details follow the newest listing again as soon as there is one.
  if (decision && (conflict || values.length === 0 || field === "list_price" || isFact(field))) {
    const value = decidedValue(field, decision);
    const why = `${value === null ? "Left unknown" : "Decided"} by ${decision.by} on ${formatDay(decision.at)}.${decision.note ? ` ${decision.note}` : ""}`;
    return { ...result(value === null ? "unknown" : "trusted", value, why), decided: true };
  }
  if (values.length === 0) {
    const open = records.flatMap((r) => r.issues).find((i) => i.field === field && isOpen(i));
    return open ? result("review", null, open.reason ?? `${ISSUE_LABELS[open.code]}.`) : result("unknown", null, "No record lists it.");
  }
  if (conflict) {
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
