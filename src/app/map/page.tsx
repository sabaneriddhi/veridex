import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PropertyMap } from "@/components/property-map";
import { QualityAccess } from "@/components/quality-access";
import { getPool } from "@/db/client";
import { loadImport } from "@/db/imports";
import { loadForQuality } from "@/db/quality";
import { mapHomes } from "@/engine/map";
import { accessOf } from "@/server/access";
import { loadPlaces } from "@/server/places";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Property map | Veridex", robots: { index: false } };

export default async function MapPage({ searchParams }: PageProps<"/map">) {
  const { import: only } = await searchParams;
  const data = await load(only);
  if (data === "missing") notFound();
  if (data === null) {
    return <p role="alert" className="text-bad">The map could not be loaded right now. Refresh the page to try again.</p>;
  }
  const { imports, leftOut, places } = data;
  const single = only === undefined ? null : imports[0];
  // Whoever has an import's link can already read it. The map of everything is public, so it names no homes until unlocked.
  const showPrivate = single !== null || accessOf({ headers: await headers() }) === "unlocked";
  const map = mapHomes(imports.map((i) => ({ id: i.id, records: i.preview.records, others: i.others })), places, showPrivate);
  const figures: [string, number][] = [
    ["Homes", map.homes.length],
    ["Average score", Math.round(map.homes.reduce((n, h) => n + h.score, 0) / Math.max(1, map.homes.length))],
    ["Unresolved issues", map.homes.reduce((n, h) => n + h.issues.length, 0)],
  ];
  const left = map.unplaced.reduce((n, u) => n + u.homes, 0);

  return (
    <div>
      {single && <Link href={`/imports/${single.id}`} className="link -mt-3 inline-flex min-h-11 items-center text-sm">Back to the import</Link>}
      <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
        <div className="max-w-2xl min-w-0">
          <h1 className="page-title wrap-anywhere">{single ? `Map of ${single.filename}` : "Property map"}</h1>
          {map.homes.length > 0 && (
            <p className="mt-2 text-muted">
              Homes colored by trust score. Each marker is the center of a ZIP or a city, not a home&apos;s exact position.
              {leftOut > 0 && ` Only the newest imports are included, and ${leftOut} older ${leftOut === 1 ? "one is" : "ones are"} not.`}
            </p>
          )}
        </div>
        {!single?.rolledBack && map.homes.length > 0 && (
          <dl className="flex gap-6 sm:gap-10">
            {figures.map(([label, value]) => (
              <div key={label} className="flex flex-col-reverse justify-end">
                <dt className="text-sm text-muted">{label}</dt>
                <dd className="text-3xl font-semibold tracking-tight whitespace-nowrap">{value.toLocaleString("en-US")}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
      {single?.rolledBack ? (
        <p className="mt-3 text-muted">This import was rolled back, so its homes are not on the map.</p>
      ) : imports.length === 0 ? (
        <p className="mt-3 max-w-2xl leading-relaxed text-muted">
          No files have been saved yet, so there are no homes to show. <Link href="/" className="link tap-inline">Check a file</Link> and save it to see its homes here.
        </p>
      ) : (
        <>
          {map.homes.length > 0 && <PropertyMap homes={map.homes} spots={map.spots} />}
          {left > 0 && (
            <section className="mt-10 text-sm">
              <h2 className="font-semibold">{left.toLocaleString("en-US")} {left === 1 ? "home is" : "homes are"} not on the map</h2>
              <ul className="mt-1 text-muted">
                {map.unplaced.map((u) => <li key={u.reason}>{u.homes.toLocaleString("en-US")}: {u.reason}</li>)}
              </ul>
            </section>
          )}
          {!single && <QualityAccess purpose="see addresses and the reasons behind each issue" />}
          <p className="mt-8 text-sm text-muted">ZIP and city positions are from the US Census Bureau.</p>
        </>
      )}
    </div>
  );
}

async function load(only: string | string[] | undefined) {
  try {
    const places = loadPlaces();
    if (only === undefined) return { ...(await loadForQuality(getPool())), places: await places };
    const found = typeof only === "string" ? await loadImport(getPool(), only) : null;
    return found ? { imports: [found], leftOut: 0, places: await places } : "missing";
  } catch (error) {
    // The full message can name the database host, so only the code is logged.
    console.error("Loading the map failed", (error as { code?: string }).code ?? "unknown");
    return null;
  }
}
