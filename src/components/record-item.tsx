import type { Field, Issue, Outcome, PreviewRecord, RecordStatus } from "@/engine/types";
import { Chevron } from "./score";

const STATUS: Record<RecordStatus, { label: string; tone: string }> = {
  review: { label: "Needs a decision", tone: "bg-warn-soft text-warn" },
  fixed: { label: "Fixed", tone: "bg-good-soft text-good" },
  clean: { label: "Clean", tone: "bg-sand text-muted" },
  rejected: { label: "Rejected", tone: "bg-bad-soft text-bad" },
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
  const status = isCopy ? { label: "Exact copy", tone: "bg-sand text-muted" } : STATUS[record.status];
  const sorted = [...issues].sort((a, b) => ORDER.indexOf(a.outcome) - ORDER.indexOf(b.outcome));

  return (
    <li className="border-b border-line last:border-b-0">
      <details className="group">
        <summary className="grid cursor-pointer grid-cols-[1fr_auto_auto] items-center gap-x-3 gap-y-1 px-4 py-4 -outline-offset-2 transition-colors hover:bg-background sm:grid-cols-[1.2fr_1fr_auto_auto] sm:gap-x-4 sm:px-5">
          <span className="min-w-0">
            <span className="block font-semibold">{clean.address ?? "No usable address"}</span>
            <span className="block text-sm text-muted">{place || "No location"}</span>
          </span>
          <span className="col-span-3 row-start-2 text-sm text-muted tabular-nums sm:col-span-1 sm:col-start-2 sm:row-start-1">
            {facts}
          </span>
          <span className={`rounded-full px-3 py-1 text-xs font-semibold whitespace-nowrap sm:col-start-3 ${status.tone}`}>
            {status.label}
          </span>
          <Chevron />
        </summary>
        <div className="border-t border-line bg-background px-4 pt-4 pb-4 text-sm sm:px-5">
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
