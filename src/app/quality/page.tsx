import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { QualityAccess } from "@/components/quality-access";
import { QualityDashboard, type QualityRow } from "@/components/quality-dashboard";
import { getPool } from "@/db/client";
import { loadForQuality } from "@/db/quality";
import { measureQuality } from "@/engine/quality";
import { accessOf } from "@/server/access";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Data quality | Veridex", robots: { index: false } };

const WHEN = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });

export default async function QualityPage() {
  const data = await load();
  if (data === null) {
    return <p role="alert" className="text-bad">Data quality could not be loaded right now. Refresh the page to try again.</p>;
  }
  const { imports, leftOut } = data;
  if (imports.length === 0) {
    return (
      <div className="max-w-2xl">
        <h1 className="text-2xl font-semibold tracking-tight">Data quality</h1>
        <p className="mt-3 leading-relaxed text-muted">
          No files have been saved yet. <Link href="/" className="tap-inline font-medium text-accent underline underline-offset-4">Check a file</Link> to see its quality by source without saving it.
        </p>
      </div>
    );
  }

  const measured = imports.map((i) => ({ records: i.preview.records, others: i.others }));
  const [total] = measureQuality(measured, () => "All");
  const bySource = measureQuality(measured);
  // Import links are not listed in public, so names and links are left out of the page until it is unlocked.
  const unlocked = accessOf({ headers: await headers() }) === "unlocked";
  const byImport = measureQuality(measured, (_, index) => String(index)).map((q): QualityRow => {
    const { id, filename, importedAt } = imports[Number(q.key)];
    const when = WHEN.format(importedAt);
    return unlocked ? { ...q, label: `${filename} (${when})`, href: `/imports/${id}` } : { ...q, label: `Saved ${when}` };
  });
  const tiles: [string, number][] = [
    ["Imports", imports.length], ["Records", total.records], ["Homes", total.homes], ["Unresolved conflicts", total.openConflicts],
  ];

  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">Data quality</h1>
      <p className="mt-1 max-w-2xl text-muted">
        How reliable each source and each saved import is. Rolled back imports are left out.
        {leftOut > 0 && ` Only the newest imports are included, and ${leftOut} older ${leftOut === 1 ? "one is" : "ones are"} not.`}
      </p>
      <dl className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-4">
        {tiles.map(([label, value]) => (
          <div key={label} className="flex flex-col-reverse justify-end bg-panel px-4 py-4">
            <dt className="mt-1 text-sm text-muted">{label}</dt>
            <dd className="text-3xl font-semibold">{value.toLocaleString("en-US")}</dd>
          </div>
        ))}
      </dl>
      <section className="mt-10">
        <h2 className="text-lg font-semibold">By source</h2>
        <QualityDashboard rows={bySource.map((q) => ({ ...q, label: q.key }))} noun="source" />
      </section>
      <section className="mt-10">
        <h2 className="text-lg font-semibold">By import</h2>
        <p className="mt-1 text-sm text-muted">Times are US Eastern.</p>
        <QualityDashboard rows={byImport} noun="import" />
        <QualityAccess />
      </section>
    </div>
  );
}

async function load() {
  try {
    return await loadForQuality(getPool());
  } catch (error) {
    // The full message can name the database host, so only the code is logged.
    console.error("Loading data quality failed", (error as { code?: string }).code ?? "unknown");
    return null;
  }
}
