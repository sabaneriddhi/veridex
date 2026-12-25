"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import type { Map as GlMap, StyleSpecification } from "maplibre-gl";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { boundsOf, markersAt, type Band, type MapHome, type Marker, type Spot } from "@/engine/map";
import { formatValue } from "@/engine/trust";
import mapStyle from "./map-style.json";
import { AskAboutHome } from "./ask-veridex";
import { FIELD_NAMES } from "./record-item";
import { BAND_ORDER, BANDS, Chevron, ScoreTile } from "./score";

type Gl = typeof import("maplibre-gl");
type Loaded = { gl: Gl; map: GlMap };
type Selection = { title: string; spots: string[] };

const FIRST = 10;
const MORE = 25;
const plural = (n: number, one: string, other = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : other}`;

/** On a wide screen the details cover the right of the map, so places are kept clear of them. */
const PANEL = 416;
const roomFor = (map: GlMap) => (map.getContainer().clientWidth >= 900 ? PANEL : 0);
const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function PropertyMap({ homes, spots }: { homes: MapHome[]; spots: Spot[] }) {
  const [hidden, setHidden] = useState<Band[]>([]);
  const [openOnly, setOpenOnly] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(3);
  const frame = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);

  const visible = useMemo(
    () => homes.filter((h) => !hidden.includes(h.band) && (!openOnly || h.issues.length > 0)), [homes, hidden, openOnly]);
  const markers = useMemo(() => markersAt(spots, visible, zoom), [spots, visible, zoom]);
  const cities = useMemo(() => citiesOf(homes), [homes]);
  const chosen = selection ? visible.filter((h) => selection.spots.includes(h.spot)) : [];

  useEffect(() => {
    let gone = false;
    let map: GlMap | undefined;
    // Loaded only here, because it is large and only works in a browser.
    import("maplibre-gl").then((gl) => {
      if (gone) return;
      gl.setWorkerUrl(`${location.origin}/maplibre-worker.mjs?v=${gl.getVersion()}`);
      map = new gl.Map({
        container: frame.current!, style: mapStyle as unknown as StyleSpecification,
        bounds: boundsOf(spots), fitBoundsOptions: { padding: 64, maxZoom: 9 }, minZoom: 1.5, maxZoom: 14,
        // The page still scrolls past the map: zooming takes Ctrl or ⌘ with the wheel, or two fingers.
        cooperativeGestures: true, dragRotate: false, pitchWithRotate: false, touchPitch: false, renderWorldCopies: false,
        attributionControl: { compact: false },
      });
      map.touchZoomRotate.disableRotation();
      map.keyboard.disableRotation();
      map.getCanvas().setAttribute("aria-label", "Map of saved homes. Use the arrow keys to move it, and plus or minus to zoom.");
      // Steps, so markers do not jump about on every frame of a zoom.
      const step = () => setZoom(Math.round(map!.getZoom() * 4) / 4);
      map.on("zoom", step);
      step();
      setLoaded({ gl, map });
    }).catch(() => { if (!gone) setFailed(true); });
    return () => {
      gone = true;
      map?.remove();
    };
  }, [spots]);

  const showPlaces = (keys: string[], maxZoom = 11, room = true) => {
    const some = spots.filter((s) => keys.includes(s.key));
    if (!loaded || some.length === 0) return;
    const { map } = loaded;
    map.fitBounds(boundsOf(some), { padding: { top: 72, bottom: 72, left: 72, right: 72 + (room ? roomFor(map) : 0) }, maxZoom, duration: still() ? 0 : 900 });
  };
  const select = (next: Selection) => {
    setSelection(next);
    // On a phone the details are below the map.
    if (loaded && roomFor(loaded.map) === 0) requestAnimationFrame(() => panel.current?.scrollIntoView({ block: "nearest", behavior: still() ? "auto" : "smooth" }));
  };
  const choose = (marker: Marker) => {
    const keys = marker.spots.map((s) => s.key);
    select({ title: nameOf(marker), spots: keys });
    if (keys.length > 1) return showPlaces(keys);
    const { map } = loaded!;
    const at = map.project([marker.at.longitude, marker.at.latitude]);
    if (at.x > map.getContainer().clientWidth - roomFor(map) - 40) showPlaces(keys, map.getZoom());
  };
  const showAll = () => {
    setSelection(null);
    showPlaces(spots.map((s) => s.key), 9, false);
  };
  const pickCity = (city: string) => {
    const keys = [...new Set(homes.filter((h) => h.place === city).map((h) => h.spot))];
    if (keys.length === 0) return showAll();
    select({ title: city, spots: keys });
    showPlaces(keys);
  };

  return (
    <div data-wide className="mt-6">
      <div className="card overflow-hidden">
        <div role="group" aria-label="Filter the homes on the map" className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-3 sm:px-4">
          {BAND_ORDER.map((band) => {
            const { label, range, mark } = BANDS[band];
            const on = !hidden.includes(band);
            return (
              <button key={band} type="button" aria-pressed={on} onClick={() => setHidden(on ? [...hidden, band] : hidden.filter((b) => b !== band))}
                className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-line px-4 text-sm font-medium tabular-nums transition-colors hover:border-foreground aria-pressed:border-edge aria-[pressed=false]:bg-sand aria-[pressed=false]:text-muted aria-[pressed=false]:line-through">
                <span aria-hidden className={`size-3 shrink-0 rounded-full ${on ? mark : "border border-edge"}`} />
                {label} {homes.filter((h) => h.band === band).length.toLocaleString("en-US")}
                <span className="hidden font-normal text-muted xl:inline">{range}</span>
              </button>
            );
          })}
          <button type="button" aria-pressed={openOnly} onClick={() => setOpenOnly(!openOnly)} className="chip">Unresolved only</button>
          <label className="relative min-w-40 flex-1 sm:ml-auto sm:max-w-60">
            <span className="sr-only">City</span>
            <select value={selection && cities.some(([c]) => c === selection.title) ? selection.title : ""} onChange={(e) => pickCity(e.target.value)} className="field min-h-11 cursor-pointer appearance-none truncate rounded-full pr-10 pl-4 font-medium">
              <option value="">All cities</option>
              {cities.map(([city, inCity]) => <option key={city} value={city}>{city} ({inCity.length})</option>)}
            </select>
            <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center"><Chevron /></span>
          </label>
        </div>

        <div className="relative">
          <div className="relative h-[26rem] bg-sand sm:h-[32rem] lg:h-[calc(100dvh-20rem)] lg:max-h-[54rem] lg:min-h-[34rem]">
            {/* The map library sets its own position on this, so it is sized rather than placed. */}
            <div ref={frame} role="region" aria-label="Map" className="size-full" />
            {!loaded && (
              <p role="status" className="absolute inset-0 flex items-center justify-center px-6 text-center text-muted">
                {failed ? "This browser could not draw the map. The table below has the same homes." : "Loading the map…"}
              </p>
            )}
            {loaded && markers.map((marker) => (
              <MapMarker key={marker.at.key} loaded={loaded} marker={marker} onChoose={() => choose(marker)}
                active={selection !== null && marker.spots.some((s) => selection.spots.includes(s.key))} />
            ))}
            {loaded && (
              <div className="absolute top-3 left-3 flex flex-col overflow-hidden rounded-lg border border-line bg-panel shadow-float sm:top-4 sm:left-4">
                <MapButton label="Zoom in" path="M10 4.5v11M4.5 10h11" onClick={() => loaded.map.zoomIn()} />
                <MapButton label="Zoom out" path="M4.5 10h11" onClick={() => loaded.map.zoomOut()} />
                <MapButton label="Show every home" path="M4 7.5V4h3.5M12.5 4H16v3.5M16 12.5V16h-3.5M7.5 16H4v-3.5" onClick={showAll} />
              </div>
            )}
            {loaded && (
              <div aria-hidden className="pointer-events-none absolute bottom-3 left-3 hidden items-center gap-4 rounded-lg border border-line bg-panel/95 px-3 py-2 text-xs text-muted shadow-card sm:flex">
                <span className="flex items-center gap-2"><span className="flex size-7 items-center justify-center rounded-full border-4 border-good text-xs font-semibold text-foreground">8</span> Homes in one place</span>
                <span className="flex items-center gap-2"><span className="rounded bg-good px-1.5 py-0.5 text-xs font-semibold text-white">94</span> One home&apos;s trust score</span>
              </div>
            )}
          </div>

          {selection && (
            <section ref={panel} aria-label="Homes at the chosen place" tabIndex={0} onKeyDown={(e) => { if (e.key === "Escape") setSelection(null); }}
              className="scroll-mt-20 border-t border-line bg-panel lg:absolute lg:top-4 lg:right-4 lg:bottom-10 lg:w-96 lg:overflow-y-auto lg:rounded-xl lg:border lg:shadow-float">
              <PanelHeader selection={selection} homes={chosen} onClose={() => setSelection(null)} />
              <HomeList key={selection.spots.join()} homes={chosen} spots={spots} />
            </section>
          )}
        </div>
      </div>

      <CityTable homes={visible} onPick={(city) => { pickCity(city); frame.current?.scrollIntoView({ block: "center", behavior: still() ? "auto" : "smooth" }); }} />
    </div>
  );
}

function MapButton({ label, path, onClick }: { label: string; path: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className="flex size-11 cursor-pointer items-center justify-center border-line transition-colors not-first:border-t hover:bg-sand">
      <svg aria-hidden viewBox="0 0 20 20" className="size-5"><path d={path} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>
  );
}

/** A real button that the map library keeps in position. */
function MapMarker({ loaded: { gl, map }, marker, active, onChoose }: { loaded: Loaded; marker: Marker; active: boolean; onChoose: () => void }) {
  const [element] = useState(() => document.createElement("div"));
  const pressedAt = useRef<{ x: number; y: number } | null>(null);
  const { longitude, latitude } = marker.at;
  useEffect(() => {
    const pin = new gl.Marker({ element }).setLngLat([longitude, latitude]).addTo(map);
    // The button inside says what this is.
    for (const name of ["aria-label", "role", "tabindex"]) element.removeAttribute(name);
    return () => { pin.remove(); };
  }, [gl, map, element, longitude, latitude]);
  useEffect(() => { element.style.setProperty("z-index", active ? "2" : "1"); }, [element, active]);

  const name = nameOf(marker);
  const total = marker.homes.length;
  const only = total === 1 ? marker.homes[0] : null;
  const size = Math.round(Math.min(64, 38 + 9 * Math.log10(total) + (total > 9 ? 4 : 0)));
  return createPortal(
    <button type="button" aria-pressed={active}
      aria-label={`${name}: ${plural(total, "home")}, ${BAND_ORDER.filter((b) => marker.bands[b]).map((b) => `${marker.bands[b]} ${BANDS[b].label.toLowerCase()} trust`).join(", ")}`}
      onPointerDown={(e) => { pressedAt.current = { x: e.clientX, y: e.clientY }; }}
      onClick={(e) => {
        const from = pressedAt.current;
        // Letting go after dragging the map is not a choice. A key press has no pointer.
        if (e.detail > 0 && from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 5) return;
        onChoose();
      }}
      className="group/marker relative flex size-12 cursor-pointer items-center justify-center rounded-full">
      {only ? (
        <span className={`relative rounded-md px-2.5 py-1 text-sm font-semibold text-white tabular-nums shadow-float ring-2 transition-transform group-hover/marker:scale-110 ${only.band === "fair" ? "bg-[#a9640b]" : BANDS[only.band].mark} ${active ? "ring-foreground" : "ring-white"}`}>
          {only.score}
        </span>
      ) : (
        <span className={`flex shrink-0 items-center justify-center rounded-full shadow-float ring-2 transition-transform group-hover/marker:scale-110 ${active ? "ring-foreground" : "ring-white"}`} style={{ width: size, height: size, background: ring(marker.bands) }}>
          <span className="flex items-center justify-center rounded-full bg-panel text-sm font-semibold tabular-nums" style={{ width: size - 12, height: size - 12 }}>{shorten(total)}</span>
        </span>
      )}
      <span aria-hidden className={`pointer-events-none absolute top-full z-10 rounded-md bg-foreground px-2 py-1 text-xs font-medium whitespace-nowrap text-white shadow-float ${active ? "" : "hidden group-hover/marker:block group-focus-visible/marker:block"}`}>{name}</span>
    </button>, element);
}

function PanelHeader({ selection, homes, onClose }: { selection: Selection; homes: MapHome[]; onClose: () => void }) {
  const bands = countBands(homes);
  const issues = homes.reduce((n, h) => n + h.issues.length, 0);
  return (
    <div className="border-b border-line bg-panel px-5 pt-4 pb-4 lg:sticky lg:top-0 lg:z-10">
      <div className="flex items-start justify-between gap-3">
        <div role="status" className="min-w-0 pt-1">
          <h2 className="section-title">{selection.title}</h2>
          <p className="text-sm text-muted">{plural(homes.length, "home")} · {issues === 0 ? "nothing unresolved" : plural(issues, "unresolved issue")}</p>
        </div>
        <button type="button" aria-label="Close" onClick={onClose} className="-mr-2 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-sand">
          <svg aria-hidden viewBox="0 0 20 20" className="size-5"><path d="M5.5 5.5l9 9M14.5 5.5l-9 9" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" /></svg>
        </button>
      </div>
      {homes.length > 1 && (
        <>
          <div aria-hidden className="mt-3 flex h-2 gap-0.5 overflow-hidden rounded-full">
            {BAND_ORDER.filter((b) => bands[b] > 0).map((b) => <span key={b} className={`min-w-1.5 ${BANDS[b].mark}`} style={{ flexGrow: bands[b] }} />)}
          </div>
          <p className="mt-2 flex flex-wrap gap-x-4 text-xs text-muted">
            {BAND_ORDER.filter((b) => bands[b] > 0).map((b) => (
              <span key={b} className="flex items-center gap-1.5"><span aria-hidden className={`size-2 rounded-full ${BANDS[b].mark}`} />{bands[b]} {BANDS[b].label}</span>
            ))}
          </p>
        </>
      )}
    </div>
  );
}

function HomeList({ homes, spots }: { homes: MapHome[]; spots: Spot[] }) {
  const [shown, setShown] = useState(FIRST);
  const spotOf = new Map(spots.map((s) => [s.key, s]));
  const lowestFirst = [...homes].sort((a, b) => a.score - b.score || a.id - b.id);
  if (homes.length === 0) return <p className="px-5 py-5 text-sm text-muted">The filters above the map hide every home here.</p>;
  return (
    <>
      <ul className="divide-y divide-line">
        {lowestFirst.slice(0, shown).map((home) => <HomeCard key={home.id} home={home} spot={spotOf.get(home.spot)!} />)}
      </ul>
      {homes.length > shown && (
        <div className="border-t border-line p-4">
          <button type="button" onClick={() => setShown(shown + MORE)} className="btn btn-secondary w-full">Show {Math.min(MORE, homes.length - shown)} more</button>
        </div>
      )}
    </>
  );
}

function HomeCard({ home, spot }: { home: MapHome; spot: Spot }) {
  const { facts, issues } = home;
  const details = facts ? [
    facts.beds !== null && plural(facts.beds, "bed"), facts.baths !== null && plural(facts.baths, "bath"), facts.sqft !== null && `${formatValue("sqft", facts.sqft)} sq ft`,
  ].filter((d) => d !== false) : [];
  return (
    <li className="px-5 py-5 text-sm">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          {facts && <p className="text-xl leading-7 font-semibold tracking-tight tabular-nums">{facts.price === null ? "Price undecided" : formatValue("list_price", facts.price)}</p>}
          <h3 className={home.address ? "font-medium" : "text-muted"}>{home.address ?? "Address hidden until unlocked"}</h3>
          <p className="text-muted">{home.place}</p>
        </div>
        <ScoreTile score={home.score} band={home.band} />
      </div>
      {details.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-1.5">
          {details.map((d) => <li key={d} className="rounded-md border border-line px-2.5 py-1 text-xs font-medium tabular-nums">{d}</li>)}
        </ul>
      )}
      {issues.length === 0 ? <p className="mt-3 font-medium text-good">No unresolved issues</p> : (
        <div className="note mt-3">
          <p className="font-semibold">{plural(issues.length, "unresolved issue")}</p>
          <ul className="mt-0.5 space-y-1">
            {issues.map((issue) => <li key={issue.field}><span className="font-medium">{FIELD_NAMES[issue.field]}</span>{issue.reason && `: ${issue.reason}`}</li>)}
          </ul>
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4">
        <p className="text-xs text-muted">Shown at the center of {spot.kind === "zip" ? spot.name : "the city"}</p>
        {home.importId && (
          <Link href={`/imports/${home.importId}${issues.length > 0 ? "/review" : ""}`} className="link inline-flex min-h-11 items-center">
            {issues.length > 0 ? "Open the review" : "Open the import"}
          </Link>
        )}
      </div>
      {home.address && <AskAboutHome address={home.address} place={home.place} />}
    </li>
  );
}

/** The same facts without the map, for comparing cities and for readers who cannot use one. */
function CityTable({ homes, onPick }: { homes: MapHome[]; onPick: (city: string) => void }) {
  const [all, setAll] = useState(false);
  const rows = citiesOf(homes);
  if (rows.length === 0) return null;
  return (
    <section className="mt-12">
      <h2 className="section-title">By city</h2>
      <p className="mt-1 text-sm text-muted">Choose a city to see it on the map.</p>
      <div className="card mt-4 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-sand text-right text-xs text-muted">
            <tr className="align-bottom">
              <th scope="col" className="py-3 pr-1 pl-3 text-left font-semibold sm:pl-5">City</th>
              <th scope="col" className="px-1 py-3 font-semibold sm:px-3">Homes</th>
              <th scope="col" className="px-1 py-3 font-semibold sm:px-3">Average score</th>
              {BAND_ORDER.map((b) => <th key={b} scope="col" className="hidden px-3 py-3 font-semibold sm:table-cell">{BANDS[b].label}</th>)}
              <th scope="col" className="py-3 pr-3 pl-1 font-semibold sm:pr-5 sm:pl-3">Unresolved issues</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, all ? undefined : MORE).map(([city, inCity]) => {
              const bands = countBands(inCity);
              return (
                <tr key={city} className="border-t border-line text-right tabular-nums transition-colors hover:bg-background">
                  <th scope="row" className="pl-3 text-left font-medium sm:pl-5">
                    <button type="button" onClick={() => onPick(city)} className="link w-full py-3 pr-1 text-left font-medium">{city}</button>
                  </th>
                  <td className="px-1 sm:px-3">{inCity.length}</td>
                  <td className="px-1 font-semibold sm:px-3">{Math.round(inCity.reduce((n, h) => n + h.score, 0) / inCity.length)}</td>
                  {BAND_ORDER.map((b) => <td key={b} className="hidden px-3 sm:table-cell">{bands[b] || "–"}</td>)}
                  <td className="pr-3 pl-1 sm:pr-5 sm:pl-3">{inCity.reduce((n, h) => n + h.issues.length, 0) || "–"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!all && rows.length > MORE && <button type="button" onClick={() => setAll(true)} className="btn btn-secondary mt-4 w-full">Show all {rows.length} cities</button>}
    </section>
  );
}

/** Homes by city, the largest group first. */
function citiesOf(homes: MapHome[]): [string, MapHome[]][] {
  const cities = new Map<string, MapHome[]>();
  for (const home of homes) {
    const inCity = cities.get(home.place);
    if (inCity) inCity.push(home);
    else cities.set(home.place, [home]);
  }
  return [...cities].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
}

function countBands(homes: MapHome[]): Record<Band, number> {
  const bands = { high: 0, fair: 0, low: 0 };
  for (const home of homes) bands[home.band]++;
  return bands;
}

/** The place itself when there is one, the city when that covers everything here, or the busiest city and what is near it. */
function nameOf({ at, spots, homes }: Marker): string {
  if (spots.length === 1) return at.name;
  const first = homes[0].place;
  return homes.every((h) => h.place === first) ? first : `${first} and nearby`;
}

/** The marker's ring: one arc per band, sized by its share, with a gap between them. */
function ring(bands: Record<Band, number>): string {
  const present = BAND_ORDER.filter((b) => bands[b] > 0);
  if (present.length === 1) return BANDS[present[0]].color;
  const total = present.reduce((n, b) => n + bands[b], 0);
  const gap = 8;
  let from = 0;
  const arcs = present.flatMap((b) => {
    // Even one home in hundreds stays visible.
    const to = from + gap + (bands[b] / total) * (360 - 2 * gap * present.length) + gap;
    const arc = [`${BANDS[b].color} ${from}deg ${to - gap}deg`, `var(--panel) ${to - gap}deg ${to}deg`];
    from = to;
    return arc;
  });
  return `conic-gradient(${arcs.join(", ")})`;
}

const shorten = (n: number) => (n < 1000 ? String(n) : `${Math.floor(n / 1000)}k`);
