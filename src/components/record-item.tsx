import type { Field, Issue, Outcome, PreviewRecord, RecordStatus } from "@/engine/types";

const STATUS: Record<RecordStatus, { label: string; tone: string }> = {
  review: { label: "Needs a decision", tone: "text-warn" },
  fixed: { label: "Fixed", tone: "text-good" },
  clean: { label: "Clean", tone: "text-muted" },
  rejected: { label: "Rejected", tone: "text-bad" },
};
const OUTCOME: Record<Outcome, { label: string; tone: string }> = {
  review: { label: "Needs a decision", tone: "text-warn" },
  rejected: { label: "Rejected", tone: "text-bad" },
  filled: { label: "Filled from a duplicate", tone: "text-good" },
  fixed: { label: "Fixed", tone: "text-good" },
};
const ORDER: Outcome[] = ["rejected", "review", "filled", "fixed"];

export const FIELD_NAMES: Record<Field | "row", string> = {
  address: "Address", city: "City", state: "State", zip: "ZIP", property_type: "Property type",
  beds: "Beds", baths: "Baths", sqft: "Square footage", year_built: "Year built", lot_sqft: "Lot size",
  list_price: "Price", arv_estimate: "After-repair value (estimate)", repair_estimate: "Repair cost (estimate)",
  rent_estimate_monthly: "Monthly rent (estimate)", days_listed: "Days listed", status: "Status",
  source: "Source", listed_date: "Listing date", row: "Whole row",
};

export function RecordItem({ record }: { record: PreviewRecord }) {
  const { clean, issues, duplicateRows, recordId, row } = record;
  const place = [clean.city, [clean.state, clean.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const facts = [
    clean.list_price !== null ? `$${clean.list_price.toLocaleString("en-US")}` : "Price unknown",
    clean.beds !== null ? `${clean.beds} bd` : "? bd",
    clean.baths !== null ? `${clean.baths} ba` : "? ba",
    clean.sqft !== null ? `${clean.sqft.toLocaleString("en-US")} sq ft` : "? sq ft",
  ].join(" · ");
  const isCopy = issues.some((i) => i.code === "duplicate_row");
  const status = isCopy ? { label: "Exact copy", tone: "text-muted" } : STATUS[record.status];
  const sorted = [...issues].sort((a, b) => ORDER.indexOf(a.outcome) - ORDER.indexOf(b.outcome));

  return (
    <li className="border-b border-line last:border-b-0">
      <details>
        <summary className="grid cursor-pointer grid-cols-[1fr_auto] gap-x-4 gap-y-1 px-4 py-3 -outline-offset-2 hover:bg-background sm:grid-cols-[1.2fr_1fr_9rem]">
          <span className="min-w-0">
            <span className="block font-medium">{clean.address ?? "No usable address"}</span>
            <span className="block text-sm text-muted">{place || "No location"}</span>
          </span>
          <span className="col-span-2 row-start-2 text-sm text-muted tabular-nums sm:col-span-1 sm:col-start-2 sm:row-start-1 sm:self-center">
            {facts}
          </span>
          <span className={`text-right text-sm font-medium sm:col-start-3 sm:self-center ${status.tone}`}>
            {status.label}
          </span>
        </summary>
        <div className="px-4 pt-3 pb-4 text-sm">
          <p className="text-muted">
            {[recordId, `row ${row}`, clean.source && `from ${clean.source}`,
              duplicateRows.length > 0 && `same home as row${duplicateRows.length > 1 ? "s" : ""} ${duplicateRows.slice(0, 10).join(", ")}${duplicateRows.length > 10 ? " and more" : ""}`,
            ].filter(Boolean).join(" · ")}
          </p>
          {sorted.length === 0 ? (
            <p className="mt-3">Nothing needed to change.</p>
          ) : (
            <ul className="mt-3 divide-y divide-line border-t border-line">
              {sorted.map((issue, i) => <IssueItem key={`${issue.code}-${issue.field}-${i}`} issue={issue} />)}
            </ul>
          )}
        </div>
      </details>
    </li>
  );
}

function IssueItem({ issue }: { issue: Issue }) {
  const original = issue.original.trim() === "" ? "blank" : issue.original;
  const { decision } = issue;
  const value = decision ? decision.value : issue.value;
  const outcome = issue.code === "duplicate_row" ? { label: "Counted once", tone: "text-muted" }
    : issue.settled ? { label: "No longer in question", tone: "text-muted" }
    : decision ? { label: decision.value === null ? "Left unknown" : "Decided", tone: "text-good" } : OUTCOME[issue.outcome];
  return (
    <li className="grid gap-x-4 gap-y-1 py-3 sm:grid-cols-[1.2fr_2fr]">
      <span>
        <span className="block font-medium">{FIELD_NAMES[issue.field]}</span>
        <span className={outcome.tone}>{outcome.label}</span>
      </span>
      <span className="min-w-0 break-words">
        {issue.field !== "row" && (
          <span className="block font-mono text-[0.8125rem]">
            {original}
            {value !== null && value !== issue.original && <> <span aria-label="changed to">→</span> {value}</>}
          </span>
        )}
        <span className="block text-muted">{issue.reason}</span>
        {decision && <span className="block text-muted">Decided by {decision.by}.{decision.note && ` ${decision.note}`}</span>}
      </span>
    </li>
  );
}
