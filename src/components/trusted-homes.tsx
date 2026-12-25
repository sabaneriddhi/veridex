"use client";

import { useMemo, useState } from "react";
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

type Props = { records: PreviewRecord[]; others?: OtherRecord[]; /** Only once saved. */ importId?: string };

export function TrustedHomes({ records, others, importId }: Props) {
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
        recent listing. Anything else waits for a person.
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
          {visible.slice(0, shown).map((home) => <HomeItem key={home.row} home={home} />)}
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

function HomeItem({ home }: { home: TrustedHome }) {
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
        <summary className="grid cursor-pointer grid-cols-[1fr_auto] gap-x-4 gap-y-1 px-4 py-3 -outline-offset-2 hover:bg-background">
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
          <p className="text-muted">Sources: {home.sources.join(", ")}</p>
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
