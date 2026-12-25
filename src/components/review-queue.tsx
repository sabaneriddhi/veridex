"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import type { HistoryEntry } from "@/db/decisions";
import { formatDay, formatValue, isPlace, type Decided, type Question, type Value } from "@/engine/trust";
import type { Field } from "@/engine/types";
import { AccessPanel, useAccess } from "./access";
import { FIELD_NAMES } from "./record-item";

const PAGE = 10;
type Filter = "all" | "conflict" | "other";
type Send = (item: Question | Decided, action: "approve" | "edit" | "reject" | "reopen", value: string | null, note: string) => Promise<string | null>;
type Props = { importId: string; open: Question[]; decided: Decided[]; history: HistoryEntry[] };

/** Which keyboard a phone shows. Dates and labels need the full one. */
const KEYBOARD: Partial<Record<string, "numeric" | "decimal">> = {
  zip: "numeric", beds: "numeric", year_built: "numeric", days_listed: "numeric", list_price: "decimal", baths: "decimal", sqft: "decimal",
  lot_sqft: "decimal", arv_estimate: "decimal", repair_estimate: "decimal", rent_estimate_monthly: "decimal",
};

/** A price cut in two reads as a different price, so only long text may break. */
const wrapping = (text: string) => (text.length <= 12 ? "whitespace-nowrap" : "wrap-anywhere");

const keyOf = (q: Question | Decided) => `${q.row}-${q.field}`;
const show = (field: string, value: Value | null) =>
  value === null ? "No value" : formatValue(field as Field, typeof value === "string" && /^\d+(\.\d+)?$/.test(value) && field !== "zip" ? Number(value) : value);

export function ReviewQueue({ importId, open, decided, history }: Props) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [nameMissing, setNameMissing] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [shown, setShown] = useState(PAGE);
  const [message, setMessage] = useState("");
  const [refreshing, startRefresh] = useTransition();
  const [access, setAccess] = useAccess();
  const canEdit = access === "unlocked";

  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(""), 8_000);
    return () => clearTimeout(timer);
  }, [message]);

  const conflicts = open.filter((q) => q.conflict);
  const others = open.filter((q) => !q.conflict);
  const visible = filter === "conflict" ? conflicts : filter === "other" ? others : [...conflicts, ...others];
  const filters: { id: Filter; label: string; count: number }[] = [
    { id: "all", label: "All", count: open.length },
    { id: "conflict", label: "Records disagree", count: conflicts.length },
    { id: "other", label: "Missing or doubtful", count: others.length },
  ];

  /** Returns why the answer was not saved, or null once it is. */
  const send: Send = async (item, action, value, note) => {
    if (!name.trim()) {
      setNameMissing(true);
      nameInput.current?.focus();
      return "Your name is needed first. Enter it at the top of the page.";
    }
    try {
      const res = await fetch(`/api/imports/${importId}/decisions`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ row: item.row, field: item.field, action, value, note, by: name, issueIds: item.issueIds }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        if (res.status === 401) setAccess("locked");
        if (res.status === 409) {
          setMessage(data?.error ?? "");
          startRefresh(() => router.refresh());
        }
        return data?.error ?? "Your decision could not be saved. Try again.";
      }
    } catch {
      return "The connection was lost. Refresh the page to see whether your decision was saved.";
    }
    const what = `${FIELD_NAMES[item.field]} for ${item.address}`;
    setMessage(action === "reopen" ? `${what} is back in the review list.` : action === "reject" ? `${what} was left unknown.` : `${what} was saved.`);
    startRefresh(() => router.refresh());
    return null;
  };

  return (
    <>
      <p className="mt-1 text-muted tabular-nums">
        {open.length === 0 ? "Nothing is left to decide." : `${open.length} to decide`}{decided.length > 0 && ` · ${decided.length} decided`}
      </p>
      <div className="mt-6 max-w-2xl rounded-lg border border-line bg-panel px-4 py-4">
        <AccessPanel access={access} onChange={setAccess} purpose="make decisions" />
      </div>
      {canEdit && <label className="mt-6 block max-w-sm text-sm font-medium">
        Your name
        <input
          ref={nameInput} value={name} maxLength={80} autoComplete="name" aria-invalid={nameMissing || undefined} autoCapitalize="words"
          onChange={(e) => { setName(e.target.value); setNameMissing(false); }}
          className="mt-1 block w-full rounded-md border border-muted bg-panel px-3 py-2 text-base font-normal aria-invalid:border-bad"
        />
        {nameMissing && <span className="mt-1 block text-bad">Enter your name, then choose your answer again.</span>}
        <span className="mt-1 block font-normal text-muted">Saved with each decision, so others can see who made it.</span>
      </label>}
      {/* Follows the reader down the page, because the answer that caused it may be far from the top. */}
      <div role="status" className="pointer-events-none sticky top-2 z-10 mt-4 min-h-6">
        {message && <p className="rounded-md border border-good bg-panel px-3 py-2 text-sm font-medium text-good shadow-md">{message}</p>}
      </div>

      {open.length > 0 && (
        <section aria-label="To decide" className="mt-2">
          <div className="flex flex-wrap gap-2">
            {filters.map(({ id, label, count }) => (
              <button
                key={id} type="button" aria-pressed={filter === id} onClick={() => { setFilter(id); setShown(PAGE); }}
                className="rounded-md border border-muted px-3 py-2 text-sm font-medium tabular-nums aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:text-on-accent"
              >
                {label} ({count})
              </button>
            ))}
          </div>
          {visible.length === 0 && <p className="mt-4 text-muted">Nothing in this group.</p>}
          <ul className="mt-4 space-y-4">
            {/* The issues are part of the key, so a question that changed starts again with an empty form. */}
            {visible.slice(0, shown).map((q) => <QuestionCard key={`${keyOf(q)}-${q.issueIds.join()}`} question={q} send={send} busy={refreshing} canEdit={canEdit} />)}
          </ul>
          {visible.length > shown && (
            <button type="button" onClick={() => setShown(shown + PAGE)} className="mt-4 w-full rounded-md border border-muted py-2.5 font-medium">
              Show {Math.min(PAGE, visible.length - shown)} more
            </button>
          )}
        </section>
      )}

      {decided.length > 0 && (
        <section className="mt-10">
          <h2 className="text-lg font-semibold">Decided</h2>
          <ul className="mt-4 divide-y divide-line rounded-lg border border-line bg-panel">
            {decided.map((d) => <DecidedRow key={`${keyOf(d)}-${d.decision.id}`} item={d} send={send} busy={refreshing} canEdit={canEdit} />)}
          </ul>
        </section>
      )}
      <History entries={history} />
    </>
  );
}

function QuestionCard({ question: q, send, busy, canEdit }: { question: Question; send: Send; busy: boolean; canEdit: boolean }) {
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const disabled = saving || busy;
  const place = isPlace(q.field);
  const label = FIELD_NAMES[q.field];

  const answer = async (action: "approve" | "edit" | "reject", value: string | null) => {
    if (disabled) return;
    setSaving(true);
    setError(await send(q, action, value, note));
    setSaving(false);
  };

  return (
    <li className="rounded-lg border border-line bg-panel p-4 sm:p-5">
      <h2 className="font-semibold">{label}: {q.address}</h2>
      <p className="text-sm text-muted">{q.place || "No location"}</p>
      <div className="mt-3 border-l-2 border-warn pl-3 text-sm leading-relaxed">
        <p className="font-medium">Why this needs a person</p>
        <ul>{q.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
      </div>

      {q.candidates.length > 0 && (
        <ul className="mt-4 grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(12rem,1fr))]">
          {q.candidates.map((c) => (
            <li key={c.value} className="flex flex-col rounded-md border border-line bg-background p-3">
              <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                <span className="text-xl font-semibold break-words tabular-nums">{show(q.field, c.value)}</span>
                {c.value === q.suggested && <span className="text-sm font-medium text-good">Suggested</span>}
              </span>
              <span className="mt-1 mb-3 text-sm text-muted">From {c.sources.join(", ")}</span>
              {canEdit && <button
                type="button" disabled={disabled} onClick={() => answer("approve", String(c.value))}
                className={`mt-auto rounded-md px-3 py-2 text-sm font-medium disabled:opacity-50 ${c.value === q.suggested ? "bg-accent text-on-accent" : "border border-muted"}`}
              >
                {place ? "Keep" : "Approve"} {show(q.field, c.value)}
              </button>}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="pb-1 text-left font-medium">What each record says</caption>
          <thead className="text-muted">
            <tr className="border-b border-line">
              <th scope="col" className="py-1.5 pr-3 font-medium">Source</th>
              <th scope="col" className="hidden px-3 py-1.5 font-medium sm:table-cell">Listed</th>
              <th scope="col" className="px-2 py-1.5 font-medium sm:px-3">In the file</th>
              <th scope="col" className="py-1.5 pl-2 font-medium sm:pl-3">Read as</th>
            </tr>
          </thead>
          <tbody>
            {q.entries.map((e, i) => (
              <tr key={i} className="border-b border-line last:border-b-0">
                <th scope="row" className="py-1.5 pr-2 font-normal wrap-anywhere sm:pr-3">
                  {e.source}
                  {/* On a phone the date sits here, so all the evidence fits without scrolling. */}
                  <span className="block text-muted tabular-nums sm:hidden">{e.listed ? `Listed ${e.listed}` : "No date"}</span>
                </th>
                <td className="hidden px-3 py-1.5 whitespace-nowrap tabular-nums sm:table-cell">{e.listed ?? "–"}</td>
                <td className={`px-2 py-1.5 font-mono text-[0.8125rem] sm:px-3 ${wrapping(e.written.trim())}`}>{e.written.trim() || "blank"}</td>
                <td className={`py-1.5 pl-2 tabular-nums sm:pl-3 ${wrapping(e.value === null ? "" : show(q.field, e.value))}`}>{e.value === null ? "Not used" : show(q.field, e.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {place && q.candidates.length === 0 && (
        <p className="mt-4 text-sm">This cannot be settled here. Add the missing location to the file and import it again.</p>
      )}
      {canEdit && !place && (
        <form
          onSubmit={(e) => { e.preventDefault(); void answer("edit", text); }}
          className="mt-4 flex flex-wrap items-end gap-3 text-sm"
        >
          <label className="min-w-0 flex-1 basis-40 font-medium sm:max-w-60">
            {q.candidates.length > 0 ? "Use another value" : "Enter the right value"}
            <input
              value={text} onChange={(e) => setText(e.target.value)} maxLength={100} required inputMode={KEYBOARD[q.field]}
              className="mt-1 block w-full rounded-md border border-muted bg-background px-3 py-2 text-base font-normal"
            />
          </label>
          <button type="submit" disabled={disabled} className="rounded-md border border-muted px-3 py-2.5 font-medium disabled:opacity-50">Save value</button>
          <button type="button" disabled={disabled} onClick={() => answer("reject", null)} className="rounded-md border border-bad px-3 py-2.5 font-medium text-bad disabled:opacity-50">
            {q.candidates.length > 1 ? "Reject all, leave unknown" : q.candidates.length === 1 ? "Reject, leave unknown" : "Leave unknown"}
          </button>
        </form>
      )}
      {canEdit && (!place || q.candidates.length > 0) && (
        <label className="mt-3 block text-sm font-medium">
          Note <span className="font-normal text-muted">(optional)</span>
          <input
            value={note} onChange={(e) => setNote(e.target.value)} maxLength={500}
            className="mt-1 block w-full rounded-md border border-muted bg-background px-3 py-2 text-base font-normal"
          />
        </label>
      )}
      {error && <p role="alert" className="mt-3 text-sm font-medium text-bad">{error}</p>}
    </li>
  );
}

function DecidedRow({ item, send, busy, canEdit }: { item: Decided; send: Send; busy: boolean; canEdit: boolean }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { decision: d, field } = item;
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 py-3 text-sm">
      <div className="min-w-0">
        <p><span className="font-medium">{FIELD_NAMES[field]}: {item.address}</span> <span className="text-muted">{item.place}</span></p>
        <p>
          <span className="font-medium tabular-nums">{d.value === null ? "Left unknown" : show(field, d.value)}</span>
          <span className="text-muted"> by {d.by} on {formatDay(d.at)}</span>
        </p>
        {d.note && <p className="break-words text-muted">{d.note}</p>}
        {error && <p role="alert" className="font-medium text-bad">{error}</p>}
      </div>
      {canEdit && <button
        type="button" disabled={saving || busy}
        onClick={async () => { setSaving(true); setError(await send(item, "reopen", null, "")); setSaving(false); }}
        className="rounded-md border border-muted px-3 py-2 font-medium disabled:opacity-50"
      >
        Reopen<span className="sr-only"> {FIELD_NAMES[field]} for {item.address}</span>
      </button>}
    </li>
  );
}

const DID: Record<string, string> = { approve: "approved", edit: "entered", reject: "left", reopen: "reopened" };
const TIME = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "America/New_York" });

export function History({ entries }: { entries: HistoryEntry[] }) {
  if (entries.length === 0) return null;
  return (
    <details className="mt-10 rounded-lg border border-line bg-panel">
      <summary className="cursor-pointer px-4 py-3 font-semibold -outline-offset-2">History ({entries.length === 50 ? "latest 50" : entries.length})</summary>
      <ol className="divide-y divide-line border-t border-line text-sm">
        {entries.map((e, i) => (
          <li key={`${e.at}-${i}`} className="px-4 py-2.5">
            <span className="font-medium">{e.by}</span> {DID[e.action] ?? e.action}{" "}
            {e.value !== null && <span className="tabular-nums">{show(e.field, e.value)} as </span>}
            {FIELD_NAMES[e.field as Field] ?? e.field}{e.action === "reject" && " unknown"} for {e.address ?? "a home"}
            <span className="block text-muted">{TIME.format(new Date(e.at))} Eastern{e.note && ` · ${e.note}`}</span>
          </li>
        ))}
      </ol>
    </details>
  );
}
