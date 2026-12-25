"use client";

import { useMemo, useState } from "react";
import type { Quality } from "@/engine/quality";
import { LIMITS } from "@/engine/rules";
import { scoreHome, type PropertyScore, type ScorePart } from "@/engine/score";
import { formatValue, isPlace, trustedHomes, type OtherRecord, type TrustedField, type TrustedHome } from "@/engine/trust";
import type { PreviewRecord } from "@/engine/types";
import { AskAboutHome } from "./ask-veridex";
import { FIELD_NAMES } from "./record-item";
import { BANDS, Chevron, ScoreTile } from "./score";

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
    <section id="homes" className="mt-14">
      <h2 className="section-title">One record per home</h2>
      <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
        Records of the same home are combined. A value is used only when the records agree, or when it comes from the most
        recent listing. Anything else waits for a person. Each home has a trust score out of 100: open it to see every point it lost.
      </p>
      {importId && (
        <p className="mt-3 flex flex-wrap gap-x-5 text-sm">
          {/* Plain links, because these are files rather than pages. */}
          {count("trusted") > 0 && (
            <a href={`/api/imports/${importId}/export`} className="link inline-flex min-h-11 items-center">
              Download trusted homes ({count("trusted").toLocaleString("en-US")}, CSV)
            </a>
          )}
          {count("review") > 0 && (
            <a href={`/api/imports/${importId}/export?homes=all`} className="link inline-flex min-h-11 items-center">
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
            className="chip"
          >
            {label} ({count(status).toLocaleString("en-US")})
          </button>
        ))}
      </div>
      {visible.length === 0 ? (
        <p className="mt-4 text-muted">No homes in this group.</p>
      ) : (
        <ul className="card mt-4 overflow-hidden">
          {visible.slice(0, shown).map((home) => <HomeItem key={home.row} home={home} trust={scoreHome(home, sourceScores)} saved={importId !== undefined} />)}
        </ul>
      )}
      {visible.length > shown && (
        <button type="button" onClick={() => setShown(shown + MORE)} className="btn btn-secondary mt-4 w-full">
          Show {Math.min(MORE, visible.length - shown)} more homes
        </button>
      )}
    </section>
  );
}

const PARTS: { part: ScorePart; label: string; perfect: string }[] = [
  { part: "complete", label: "Completeness", perfect: "Every needed value is known." },
  { part: "consistent", label: "Agreement", perfect: "No values are in conflict." },
  { part: "resolved", label: "Open questions", perfect: "Nothing is waiting for a person." },
  { part: "sources", label: "Source reliability", perfect: "Its sources are reliable." },
];

/** Shows what every part kept and lost, so the numbers can be added up by hand. */
function ScoreBreakdown({ trust }: { trust: PropertyScore }) {
  const { label, text: tone, mark } = BANDS[trust.band];
  return (
    <section aria-label="Trust score" className="mt-1 rounded-lg border border-line bg-panel p-4 sm:p-5">
      <p className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span><span className={`text-3xl font-semibold tracking-tight ${tone}`}>{trust.score}</span> <span className="text-muted">out of 100</span></span>
        <span className={`font-medium ${tone}`}>{label} trust</span>
      </p>
      <div aria-hidden className="mt-2 h-2 overflow-hidden rounded-full bg-line"><div className={`h-2 rounded-full ${mark}`} style={{ width: `${trust.score}%` }} /></div>
      <ul className="mt-3 grid gap-x-10 lg:grid-cols-2">
        {PARTS.map(({ part, label, perfect }) => {
          const lost = trust.deductions.filter((d) => d.part === part);
          const most = LIMITS.propertyScore.parts[part];
          const kept = most - lost.reduce((sum, d) => sum + d.points, 0);
          return (
            <li key={part} className="border-t border-line py-3 first:border-t-0 lg:[&:nth-child(2)]:border-t-0">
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

function HomeItem({ home, trust, saved }: { home: TrustedHome; trust: PropertyScore; saved: boolean }) {
  const open = home.fields.filter((f) => f.state === "review");
  const price = home.fields.find((f) => f.field === "list_price")!;
  const undecided = new Set([
    ...(home.questions.length > 0 ? ["Which home this is"] : []),
    ...open.map((f) => FIELD_NAMES[f.field]),
    ...home.open.filter((q) => !isPlace(q.field)).map((q) => FIELD_NAMES[q.field]),
  ]);
  return (
    <li className="border-b border-line last:border-b-0">
      <details className="group">
        <summary className="grid cursor-pointer grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-1 px-4 py-4 -outline-offset-2 transition-colors hover:bg-background sm:grid-cols-[auto_1fr_auto_auto] sm:gap-x-5 sm:px-5">
          <span className="row-span-2 self-start"><ScoreTile score={trust.score} band={trust.band} /></span>
          <span className="min-w-0">
            <span className="block font-semibold">{home.address}</span>
            <span className="block text-sm text-muted">{home.place || "No location"}</span>
          </span>
          <span className="text-right">
            <span className="block font-semibold tabular-nums">{price.value !== null ? formatValue("list_price", price.value) : "Price undecided"}</span>
            <span className="block text-sm text-muted tabular-nums">{home.records} record{home.records === 1 ? "" : "s"}</span>
          </span>
          <span className="row-span-2 hidden sm:block"><Chevron /></span>
          {undecided.size > 0 && <span className="col-span-2 text-sm font-medium text-warn">To decide: {[...undecided].join(", ")}</span>}
        </summary>
        <div className="border-t border-line bg-background px-4 pt-3 pb-4 text-sm sm:px-5 sm:pt-5">
          <ScoreBreakdown trust={trust} />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4">
            <p className="text-muted">Sources: {home.sources.join(", ")}</p>
            {saved && <AskAboutHome address={home.address} place={home.place} />}
          </div>
          {home.questions.length > 0 && (
            <ul className="note mt-3 space-y-1">{home.questions.map((q) => <li key={q}>{q}</li>)}</ul>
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
