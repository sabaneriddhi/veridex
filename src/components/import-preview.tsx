"use client";

import { useMemo, useState, type ReactNode } from "react";
import { measureQuality } from "@/engine/quality";
import type { OtherRecord } from "@/engine/trust";
import type { IssueCode, Preview, RecordStatus } from "@/engine/types";
import { QualityDashboard } from "./quality-dashboard";
import { RecordItem } from "./record-item";
import { TrustedHomes } from "./trusted-homes";

const PAGE = 25;
const STATUSES: { status: RecordStatus; label: string; tone: string }[] = [
  { status: "review", label: "Need a decision", tone: "text-warn" },
  { status: "fixed", label: "Fixed automatically", tone: "text-good" },
  { status: "clean", label: "Already clean", tone: "text-foreground" },
  { status: "rejected", label: "Rejected", tone: "text-bad" },
];

const many = (n: number, one: string, other: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : other}`;

type Props = { name: string; preview: Preview; note: string; action: ReactNode; others?: OtherRecord[]; hideHomes?: boolean; importId?: string; /** Above the results. */ children?: ReactNode; /** Below everything. */ footer?: ReactNode };

export function ImportPreview({ name, preview, note, action, others, hideHomes, importId, children, footer }: Props) {
  const { totals, issues, notices, records } = preview;
  const [status, setStatus] = useState<RecordStatus | null>(totals.review > 0 ? "review" : null);
  const [code, setCode] = useState<IssueCode | null>(null);
  const [shown, setShown] = useState(PAGE);

  const visible = useMemo(
    () => records.filter((r) => (!status || r.status === status) && (!code || r.issues.some((i) => i.code === code))),
    [records, status, code],
  );
  // The two filters replace each other, so a filter never leads to an unexplained empty list.
  const pick = (nextStatus: RecordStatus | null, nextCode: IssueCode | null) => {
    setStatus(nextStatus);
    setCode(nextCode);
    setShown(PAGE);
  };
  const pickCode = (next: IssueCode) => {
    pick(null, code === next ? null : next);
    document.getElementById("records")?.scrollIntoView({ block: "start" });
  };

  const quality = useMemo(
    () => (hideHomes ? [] : measureQuality([{ records, others }]).map((q) => ({ ...q, label: q.key }))), [records, others, hideHomes]);

  const found = issues.reduce((n, i) => n + i.fixed + i.filled + i.review + i.rejected, 0);
  const left = issues.reduce((n, i) => n + i.review + i.rejected, 0);
  const activeLabel = code
    ? issues.find((i) => i.code === code)?.label
    : (STATUSES.find((s) => s.status === status)?.label ?? "All records");

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="page-title wrap-anywhere">{name}</h1>
          <p className="mt-2 text-muted">{note}</p>
        </div>
        {action}
      </div>
      {children}

      <p className="mt-10 max-w-3xl text-xl leading-relaxed">
        {many(totals.records, "record describes", "records describe")} {many(totals.homes, "home", "homes")}
        {totals.duplicatedHomes > 0 && `, and ${many(totals.duplicatedHomes, "of those homes appears", "of those homes appear")} more than once`}.{" "}
        {found === 0
          ? "No problems were found."
          : `${many(found, "problem was", "problems were")} found, and ${many(left, "is", "are")} still open.`}
      </p>

      <div className="mt-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {STATUSES.map((s) => (
          <button
            key={s.status} type="button" aria-pressed={status === s.status}
            onClick={() => pick(status === s.status ? null : s.status, null)}
            className="card cursor-pointer px-5 py-5 text-left transition-colors hover:border-edge aria-pressed:border-foreground aria-pressed:shadow-[inset_0_-3px_0_var(--gold)]"
          >
            <span className={`block text-4xl font-semibold tracking-tight tabular-nums ${s.tone}`}>{totals[s.status]}</span>
            <span className="mt-1 block text-sm text-muted">{s.label}</span>
          </button>
        ))}
      </div>

      {notices.length > 0 && (
        <ul className="note mt-6 space-y-1">
          {notices.map((n) => <li key={n}>{n}</li>)}
        </ul>
      )}

      {!hideHomes && <TrustedHomes records={records} others={others} importId={importId} quality={quality} />}

      {quality.length > 0 && (
        <section id="quality" className="mt-14">
          <h2 className="section-title">Quality by source</h2>
          <QualityDashboard rows={quality} noun="source" />
        </section>
      )}

      {issues.length > 0 && (
        <section className="mt-14">
          <h2 className="section-title">Problems found</h2>
          <p className="mt-1 text-sm text-muted">Choose a problem to see its records.</p>
          <div className="card mt-4 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-sand text-right text-xs text-muted">
              <tr className="align-bottom">
                <th scope="col" className="py-3 pr-2 pl-4 text-left font-semibold sm:pl-5">Problem</th>
                <th scope="col" className="px-2 py-3 font-semibold">Found</th>
                <th scope="col" className="px-2 py-3 font-semibold">Resolved</th>
                <th scope="col" className="py-3 pr-4 pl-2 font-semibold sm:pr-5">Left</th>
              </tr>
            </thead>
            <tbody>
              {issues.map((i) => {
                const open = i.review + i.rejected;
                return (
                  <tr key={i.code} className={`border-t border-line text-right tabular-nums transition-colors ${code === i.code ? "bg-gold-soft" : "hover:bg-background"}`}>
                    <th scope="row" className="pl-4 text-left font-normal sm:pl-5">
                      <button type="button" aria-pressed={code === i.code} onClick={() => pickCode(i.code)} className="link w-full py-3 pr-2 text-left font-medium">
                        {i.label}
                      </button>
                    </th>
                    <td className="px-2">{open + i.fixed + i.filled}</td>
                    <td className="px-2 text-good">{i.fixed + i.filled || "–"}</td>
                    <td className={`pr-4 pl-2 sm:pr-5 ${open ? "font-semibold text-warn" : "text-muted"}`}>{open || "–"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        </section>
      )}

      <section id="records" className="mt-14">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
          <h2 className="section-title">
            {activeLabel} <span className="font-normal text-muted tabular-nums">({visible.length})</span>
          </h2>
          {(status || code) && (
            <button type="button" onClick={() => pick(null, null)} className="link py-1 text-sm">
              Show all records
            </button>
          )}
        </div>
        {visible.length === 0 ? (
          <p className="mt-4 text-muted">No records in this group.</p>
        ) : (
          <ul className="card mt-4 overflow-hidden">
            {visible.slice(0, shown).map((r) => <RecordItem key={r.row} record={r} />)}
          </ul>
        )}
        {visible.length > shown && (
          <button type="button" onClick={() => setShown(shown + PAGE)} className="btn btn-secondary mt-4 w-full">
            Show {Math.min(PAGE, visible.length - shown)} more
          </button>
        )}
      </section>
      {footer}
    </div>
  );
}
