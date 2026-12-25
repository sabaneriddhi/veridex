"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { weakestPart, wholePercent, type Part, type Quality } from "@/engine/quality";
import { LIMITS } from "@/engine/rules";
import { Chevron } from "./score";

export type QualityRow = Quality & { label: string; href?: string };

const SHOWN = 8;
const num = (n: number) => n.toLocaleString("en-US");
const count = (n: number, one: string, other = `${one}s`) => `${num(n)} ${n === 1 ? one : other}`;
const percent = (n: number, of: number) => (of === 0 ? "–" : `${wholePercent(n / of)}%`);
const share = (n: number, of: number) => (of === 0 ? 0 : n / of);

const LOST: Record<Part, string> = {
  complete: "missing values", correct: "wrong or doubtful values", agreed: "values that are in dispute", unique: "repeated records",
};

type Measure = {
  title: string; note: string; tone: string;
  size: (q: Quality) => number; value: (q: Quality) => string; detail: (q: Quality) => string;
  /** The length of a full bar. Without one, the longest bar is full. */
  full?: number;
};
const MEASURES: Measure[] = [
  { title: "Trust score", note: "Out of 100. Higher is better.", tone: "bg-accent", full: 100,
    size: (q) => q.score ?? 0, value: (q) => (q.score === null ? "Too few records" : String(q.score)),
    detail: (q) => q.score === null ? `Needs at least ${LIMITS.quality.minRecords} records` : `Based on ${count(q.distinct, "record")}` },
  { title: "Completeness", note: "Needed values that arrived. Higher is better.", tone: "bg-accent", full: 1,
    size: (q) => share(q.supplied, q.needed), value: (q) => percent(q.supplied, q.needed), detail: (q) => `${num(q.supplied)} of ${count(q.needed, "value")}` },
  { title: "Records", note: "How much each one sent.", tone: "bg-stone",
    size: (q) => q.records, value: (q) => num(q.records), detail: (q) => `Describing ${count(q.homes, "home")}` },
  { title: "Records with errors", note: "A wrong or doubtful value. Lower is better.", tone: "bg-warn-mark", full: 1,
    size: (q) => share(q.withErrors, q.distinct), value: (q) => percent(q.withErrors, q.distinct),
    detail: (q) => `${num(q.withErrors)} of ${count(q.distinct, "record")}${q.commonError ? `. Most often: ${q.commonError.label.toLowerCase()}` : ""}` },
  { title: "Duplicate rate", note: "Records of a home listed more than once.", tone: "bg-stone", full: 1,
    size: (q) => share(q.duplicates, q.records), value: (q) => percent(q.duplicates, q.records),
    detail: (q) => `${num(q.duplicates)} of ${count(q.records, "record")}. ${q.repeats === 0 ? "None repeat" : `${num(q.repeats)} ${q.repeats === 1 ? "repeats" : "repeat"}`} the same source` },
  { title: "Unresolved conflicts", note: "Waiting for a person. Lower is better.", tone: "bg-warn-mark",
    size: (q) => q.openConflicts, value: (q) => num(q.openConflicts), detail: (q) => `${num(q.disputedHomes)} of ${count(q.homes, "home")} in dispute` },
];

/** Compares sources or imports. Every chart lists them in the same order, best score first. */
export function QualityDashboard({ rows, noun }: { rows: QualityRow[]; noun: "source" | "import" }) {
  const [all, setAll] = useState(false);
  // The ones with the most records matter most, but they keep their place in the order.
  const largest = new Set([...rows].sort((a, b) => b.records - a.records).slice(0, SHOWN));
  const shown = all ? rows : rows.filter((r) => largest.has(r));
  const scored = rows.filter((r) => r.score !== null);
  const lowest = scored.at(-1);
  const highest = scored[0]?.score ?? 0;
  const reason = lowest && weakestPart(lowest);

  return (
    <div>
      {lowest && reason && scored.length > 1 && (
        <p className="mt-2 max-w-3xl text-lg leading-relaxed break-words">
          {highest - lowest.score! < LIMITS.quality.closeScores ? (
            `Trust scores are close, ${highest === lowest.score ? `all ${highest}` : `from ${lowest.score} to ${highest}`} out of 100, so small differences mean little.`
          ) : (
            <><strong className="font-semibold">{lowest.label}</strong> has the lowest trust score, {lowest.score} out of 100. It lost the most points for {LOST[reason]}.</>
          )}
        </p>
      )}
      <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {MEASURES.map((m) => <BarChart key={m.title} measure={m} rows={shown} linked={m === MEASURES[0]} />)}
      </div>
      {rows.length > SHOWN && (
        <button type="button" onClick={() => setAll(!all)} className="btn btn-secondary mt-4 w-full">
          {all ? `Show the ${SHOWN} largest` : `Show all ${num(rows.length)} ${noun}s`}
        </button>
      )}
      <details className="card group mt-4">
        <summary className="flex min-h-12 cursor-pointer items-center justify-between px-5 py-3 text-sm font-medium -outline-offset-2">Exact numbers, and how the score works<Chevron /></summary>
        <div className="border-t border-line px-5 py-5">
          <ScoreRules />
          <NumbersTable rows={shown} noun={noun} />
        </div>
      </details>
    </div>
  );
}

function BarChart({ measure: m, rows, linked }: { measure: Measure; rows: QualityRow[]; linked: boolean }) {
  const full = m.full ?? Math.max(...rows.map(m.size), 0);
  return (
    <figure className="card min-w-0 px-5 py-5">
      <figcaption>
        <span className="block font-semibold">{m.title}</span>
        <span className="block text-sm text-muted">{m.note}</span>
      </figcaption>
      <ul className="mt-4 space-y-1.5">
        {rows.map((r) => (
          <li key={r.key} className="group relative py-1 text-sm">
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 break-words">
                {linked && r.href ? <Link href={r.href} className="link tap-inline font-medium">{r.label}</Link> : r.label}
              </span>
              <span className={`shrink-0 tabular-nums ${m.value(r).length > 12 ? "text-muted" : "font-semibold"}`}>{m.value(r)}</span>
            </div>
            {/* The number above says the same, so the bar is only for the eye. A track is drawn when a full bar means everything. */}
            <div aria-hidden className={`mt-1.5 h-2 overflow-hidden rounded-full ${m.full ? "bg-sand" : ""}`}>
              {m.size(r) > 0 && <div className={`h-2 min-w-1 rounded-full ${m.tone}`} style={{ width: `${(m.size(r) / full) * 100}%` }} />}
            </div>
            <span aria-hidden className="pointer-events-none absolute top-full left-0 z-10 hidden max-w-full rounded-md bg-foreground px-2.5 py-1.5 text-xs text-white shadow-float group-hover:block">
              {m.detail(r)}
            </span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

function ScoreRules() {
  const { weights, minRecords } = LIMITS.quality;
  return (
    <div className="max-w-2xl text-sm leading-relaxed">
      <p>The score describes the data as it arrived, before anything was fixed. It adds up to 100:</p>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        <li><strong className="font-medium">Complete, {weights.complete} points.</strong> Address, city, state, ZIP, price, beds, baths and square footage all arrived.</li>
        <li><strong className="font-medium">Correct, {weights.correct} points.</strong> Records without a wrong or doubtful value. Formatting does not count against anyone.</li>
        <li><strong className="font-medium">Agreed, {weights.agreed} points.</strong> Homes where no value is in dispute, and no person chose a different one.</li>
        <li><strong className="font-medium">Unique, {weights.unique} points.</strong> Records that do not repeat a home the same source already listed in the file. Listing the same home as someone else costs nothing.</li>
      </ul>
      <p className="mt-2 text-muted">A dispute counts against everyone involved until a person settles it. With fewer than {minRecords} records there is no score.</p>
    </div>
  );
}

function NumbersTable({ rows, noun }: { rows: QualityRow[]; noun: string }) {
  const columns: [string, (r: QualityRow) => ReactNode][] = [
    ["Score", (r) => r.score ?? "–"],
    ["Records", (r) => num(r.records)],
    ["Homes", (r) => num(r.homes)],
    ["Complete", (r) => percent(r.supplied, r.needed)],
    ["With errors", (r) => `${num(r.withErrors)} (${percent(r.withErrors, r.distinct)})`],
    ["Duplicates", (r) => `${num(r.duplicates)} (${percent(r.duplicates, r.records)})`],
    ["Repeats of itself", (r) => num(r.repeats)],
    ["In dispute", (r) => `${num(r.disputedHomes)} (${percent(r.disputedHomes, r.homes)})`],
    ["Open conflicts", (r) => num(r.openConflicts)],
  ];
  return (
    <>
      <p className="mt-5 text-sm text-muted lg:hidden">Scroll the table sideways to see every column.</p>
    <div role="region" aria-label={`Quality numbers by ${noun}`} tabIndex={0} className="mt-2 overflow-x-auto lg:mt-5">
      <table className="w-full text-right text-sm tabular-nums">
        <thead className="text-xs text-muted">
          <tr className="border-b border-line align-bottom">
            <th scope="col" className="sticky left-0 bg-panel py-2 pr-2 text-left font-medium">{noun === "source" ? "Source" : "Import"}</th>
            {columns.map(([name]) => <th key={name} scope="col" className="px-2 py-2 font-medium">{name}</th>)}
            <th scope="col" className="py-2 pl-2 text-left font-medium">Most common error</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-line last:border-0">
              <th scope="row" className="sticky left-0 max-w-32 min-w-28 bg-panel py-2.5 pr-2 text-left font-normal wrap-anywhere sm:max-w-56">{r.label}</th>
              {columns.map(([name, cell]) => <td key={name} className="px-2 whitespace-nowrap">{cell(r)}</td>)}
              <td className="min-w-32 py-1 pl-2 text-left">{r.commonError ? `${r.commonError.label} (${num(r.commonError.records)})` : "None"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    </>
  );
}
