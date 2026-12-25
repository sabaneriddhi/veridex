"use client";

import { useMemo, useState } from "react";
import type { Quality } from "@/engine/quality";
import { LIMITS } from "@/engine/rules";
import { scoreHome, type PropertyScore, type ScorePart } from "@/engine/score";
import { formatValue, isPlace, trustedHomes, type OtherRecord, type TrustedField, type TrustedHome } from "@/engine/trust";
import type { PreviewRecord } from "@/engine/types";
import { FIELD_NAMES } from "./record-item";

const FIRST = 10;
const MORE = 25;
type Filter = TrustedHome["status"];
const FILTERS: { status: Filter; label: string }[] = [
  { status: "review", label: "Need a decision" },
  { status: "trusted", label: "Trusted" },
];

type Props = { records: PreviewRecord[]; others?: OtherRecord[]; /** Only once saved. */ importId?: string; quality: Quality[] };

export function TrustedHomes({ records, others, importId, quality }: Props) {
  const sourceScores = useMemo(() => new Map(quality.map((q) => [q.key, q.score])), [quality]);
  const homes = useMemo(() => trustedHomes(records, others), [records, others]);
  const count = (status: Filter) => homes.filter((h) => h.status === status).length;
  const [filter, setFilter] = useState<Filter>(() => (count("review") > 0 ? "review" : "trusted"));
  const [shown, setShown] = useState(FIRST);
  const visible = homes.filter((h) => h.status === filter);
  if (homes.length === 0) return null;

  return (
    <section id="homes" className="mt-10">
      <h2 className="text-lg font-semibold">One record per home</h2>
      <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
        Records of the same home are combined. A value is used only when the records agree, or when it comes from the most
        recent listing. Anything else waits for a person. Each home has a trust score out of 100: open it to see every point it lost.
      </p>
      {importId && (
        <p className="mt-3 flex flex-wrap gap-x-5 text-sm">
          {/* Plain links, because these are files rather than pages. */}
          {count("trusted") > 0 && (
            <a href={`/api/imports/${importId}/export`} className="inline-flex min-h-11 items-center font-medium text-accent underline underline-offset-4">
              Download trusted homes ({count("trusted").toLocaleString("en-US")}, CSV)
            </a>
          )}
          {count("review") > 0 && (
            <a href={`/api/imports/${importId}/export?homes=all`} className="inline-flex min-h-11 items-center font-medium text-accent underline underline-offset-4">
              Download all homes ({homes.length.toLocaleString("en-US")}, CSV, undecided values left blank)
            </a>
          )}
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        {FILTERS.map(({ status, label }) => (
          <button
            key={status} type="button" aria-pressed={filter === status}
            onClick={() => { setFilter(status); setShown(FIRST); }}
            className="rounded-md border border-muted px-3 py-2 text-sm font-medium tabular-nums aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:text-on-accent"
          >
            {label} ({count(status).toLocaleString("en-US")})
          </button>
        ))}
      </div>
      {visible.length === 0 ? (
        <p className="mt-4 text-muted">No homes in this group.</p>
      ) : (
        <ul className="mt-4 overflow-hidden rounded-lg border border-line bg-panel">
          {visible.slice(0, shown).map((home) => <HomeItem key={home.row} home={home} trust={scoreHome(home, sourceScores)} />)}
        </ul>
      )}
      {visible.length > shown && (
        <button type="button" onClick={() => setShown(shown + MORE)} className="mt-4 w-full rounded-md border border-muted py-2.5 font-medium">
          Show {Math.min(MORE, visible.length - shown)} more homes
        </button>
      )}
    </section>
  );
}

const BANDS = {
  high: { label: "High trust", tone: "text-good", bar: "bg-good" },
  fair: { label: "Fair trust", tone: "text-warn", bar: "bg-warn" },
  low: { label: "Low trust", tone: "text-bad", bar: "bg-bad" },
};
const PARTS: { part: ScorePart; label: string; perfect: string }[] = [
  { part: "complete", label: "Completeness", perfect: "Every needed value is known." },
  { part: "consistent", label: "Agreement", perfect: "No values are in conflict." },
  { part: "resolved", label: "Open questions", perfect: "Nothing is waiting for a person." },
  { part: "sources", label: "Source reliability", perfect: "Its sources are reliable." },
];

/** Shows what every part kept and lost, so the numbers can be added up by hand. */
function ScoreBreakdown({ trust }: { trust: PropertyScore }) {
  const { label, tone, bar } = BANDS[trust.band];
  return (
    <section aria-label="Trust score" className="mt-3 rounded-md border border-line bg-background p-3">
      <p className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span><span className={`text-2xl font-semibold ${tone}`}>{trust.score}</span> <span className="text-muted">out of 100</span></span>
        <span className={`font-medium ${tone}`}>{label}</span>
      </p>
      <div aria-hidden className="mt-1 h-2 rounded-r bg-line"><div className={`h-2 rounded-r ${bar}`} style={{ width: `${trust.score}%` }} /></div>
      <ul className="mt-2 divide-y divide-line">
        {PARTS.map(({ part, label, perfect }) => {
          const lost = trust.deductions.filter((d) => d.part === part);
          const most = LIMITS.propertyScore.parts[part];
          const kept = most - lost.reduce((sum, d) => sum + d.points, 0);
          return (
            <li key={part} className="py-2 last:pb-0">
              <p className="flex justify-between gap-3">
                <span className="font-medium">{label}</span>
                <span className="shrink-0 tabular-nums text-muted">{kept} of {most}</span>
              </p>
              {lost.length === 0 ? <p className="text-muted">{perfect}</p> : (
                <ul className="mt-0.5 space-y-1">
                  {lost.map((d, i) => (
                    <li key={i} className="flex justify-between gap-3">
                      <span className="min-w-0">{d.field && <span className="font-medium">{FIELD_NAMES[d.field]}: </span>}{d.reason}</span>
                      <span className="shrink-0 font-medium tabular-nums">{d.points > 0 ? `−${d.points}` : "Limit reached"}</span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function HomeItem({ home, trust }: { home: TrustedHome; trust: PropertyScore }) {
  const open = home.fields.filter((f) => f.state === "review");
  const price = home.fields.find((f) => f.field === "list_price")!;
  const undecided = new Set([
    ...(home.questions.length > 0 ? ["Which home this is"] : []),
    ...open.map((f) => FIELD_NAMES[f.field]),
    ...home.open.filter((q) => !isPlace(q.field)).map((q) => FIELD_NAMES[q.field]),
  ]);
  return (
    <li className="border-b border-line last:border-b-0">
      <details>
        <summary className="grid cursor-pointer grid-cols-[auto_1fr_auto] gap-x-3 sm:gap-x-4 gap-y-1 px-4 py-3 -outline-offset-2 hover:bg-background">
          <span className="row-span-2 w-11 text-center">
            <span className="sr-only">Trust score </span>
            <span className={`block text-2xl leading-7 font-semibold ${BANDS[trust.band].tone}`}>{trust.score}</span>
            <span className="sr-only"> out of 100, </span>
            <span className="block text-xs text-muted">{BANDS[trust.band].label.split(" ")[0]}</span>
          </span>
          <span className="min-w-0">
            <span className="block font-medium">{home.address}</span>
            <span className="block text-sm text-muted">{home.place || "No location"}</span>
          </span>
          <span className="text-right">
            <span className="block font-medium tabular-nums">{price.value !== null ? formatValue("list_price", price.value) : "Price undecided"}</span>
            <span className="block text-sm text-muted tabular-nums">{home.records} record{home.records === 1 ? "" : "s"}</span>
          </span>
          {undecided.size > 0 && <span className="col-span-2 text-sm text-warn">To decide: {[...undecided].join(", ")}</span>}
        </summary>
        <div className="px-4 pt-1 pb-4 text-sm">
          <ScoreBreakdown trust={trust} />
          <p className="mt-3 text-muted">Sources: {home.sources.join(", ")}</p>
          {home.questions.length > 0 && (
            <ul className="mt-3 space-y-1 border-l-2 border-warn pl-3">{home.questions.map((q) => <li key={q}>{q}</li>)}</ul>
          )}
          <dl className="mt-3 divide-y divide-line border-t border-line">
            {[...open, ...home.fields.filter((f) => f.state !== "review")].map((f) => <FieldRow key={f.field} item={f} />)}
          </dl>
        </div>
      </details>
    </li>
  );
}

function FieldRow({ item }: { item: TrustedField }) {
  const { field, value, state, reason, options } = item;
  return (
    <div className="grid gap-x-4 gap-y-1 py-2.5 sm:grid-cols-[1.2fr_1fr_2fr]">
      <dt className="font-medium">{FIELD_NAMES[field]}</dt>
      <dd className={state === "review" ? "font-medium text-warn" : state === "unknown" ? "text-muted" : "tabular-nums"}>
        {value !== null ? formatValue(field, value) : state === "review" ? "Needs a decision" : "Unknown"}
      </dd>
      <dd className="min-w-0 break-words text-muted">
        {reason}
        {options.length > 0 && (
          <ul className="mt-1">
            {options.map((o) => (
              <li key={o.value}><span className="text-foreground tabular-nums">{formatValue(field, o.value)}</span> from {o.sources.join(", ")}</li>
            ))}
          </ul>
        )}
      </dd>
    </div>
  );
}
