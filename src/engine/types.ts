export const FIELDS = [
  "address", "city", "state", "zip", "property_type", "beds", "baths", "sqft",
  "year_built", "lot_sqft", "list_price", "arv_estimate", "repair_estimate",
  "rent_estimate_monthly", "days_listed", "status", "source", "listed_date",
] as const;

export type Field = (typeof FIELDS)[number];

/** Cells exactly as they arrived. A missing column is absent, not blank. */
export type RawRow = Partial<Record<Field | "id" | "record_id" | "unit", string>>;

/** null means there is no value we are willing to vouch for. */
export type CleanRecord = {
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  property_type: string | null;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  year_built: number | null;
  lot_sqft: number | null;
  list_price: number | null;
  arv_estimate: number | null;
  repair_estimate: number | null;
  rent_estimate_monthly: number | null;
  days_listed: number | null;
  status: string | null;
  source: string | null;
  listed_date: string | null;
};

/**
 * fixed:    rewritten without changing the meaning
 * filled:   copied from another record of the same home
 * review:   a person has to decide
 * rejected: cannot be tied to a home at all; kept, but not used
 */
export type Outcome = "fixed" | "filled" | "review" | "rejected";

export type IssueCode =
  | "address_format" | "address_missing" | "address_conflict" | "unit_missing"
  | "row_misaligned" | "duplicate_row"
  | "city_format" | "city_spelling" | "city_unrecognized" | "city_missing"
  | "state_format" | "state_invalid"
  | "zip_format" | "zip_missing" | "zip_incomplete" | "zip_invalid"
  | "zip_wrong_state" | "zip_wrong_city"
  | "number_format" | "number_unreadable"
  | "price_missing" | "price_implausible"
  | "beds_missing" | "beds_implausible"
  | "baths_missing" | "baths_implausible"
  | "sqft_missing" | "sqft_implausible"
  | "year_implausible"
  | "label_format"
  | "date_format" | "date_assumed" | "date_ambiguous" | "date_unreadable" | "date_future"
  | "price_conflict" | "detail_conflict" | "possible_duplicate";

/** What a person decided about an issue. A reopened issue has none. */
export type Decision = {
  id: number;
  action: "approve" | "edit" | "reject";
  /** Null when no value should be used. */
  value: string | null;
  by: string;
  at: string;
  note: string | null;
};

export type Issue = {
  /** Only once saved. */
  id?: string;
  decision?: Decision;
  /** Flagged once, but nothing is left to ask, such as a conflict with an import that was rolled back. */
  settled?: true;
  code: IssueCode;
  outcome: Outcome;
  field: Field | "row";
  original: string;
  /** The value now used, or null while it is undecided. */
  value: string | null;
  reason: string;
};

export type RecordStatus = "clean" | "fixed" | "review" | "rejected";

export type PreviewRecord = {
  row: number;
  recordId: string | null;
  clean: CleanRecord;
  issues: Issue[];
  status: RecordStatus;
  /** Row numbers of other records for the same home. */
  duplicateRows: number[];
};

export type IssueSummary = {
  code: IssueCode;
  label: string;
  records: number;
  fixed: number;
  filled: number;
  review: number;
  rejected: number;
};

export type Preview = {
  totals: {
    records: number;
    homes: number;
    duplicatedHomes: number;
    extraRecords: number;
    /** Rows identical to an earlier row. They are listed but never used as evidence. */
    copiedRows: number;
    clean: number;
    fixed: number;
    review: number;
    rejected: number;
  };
  issues: IssueSummary[];
  /** Findings about the file as a whole. */
  notices: string[];
  records: PreviewRecord[];
};
