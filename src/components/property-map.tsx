"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { fit, limit, markersAt, zoomAt, type Band, type MapHome, type Marker, type Size, type Spot, type View } from "@/engine/map";
import type { XY } from "@/engine/projection";
import { FIELD_NAMES } from "./record-item";
import { US_OUTLINE } from "./us-outline";

const BANDS: { band: Band; label: string; range: string; tone: string; dot: string; color: string }[] = [
  { band: "high", label: "High", range: "90 to 100", tone: "text-good", dot: "bg-good", color: "var(--good)" },
  { band: "fair", label: "Fair", range: "70 to 89", tone: "text-warn", dot: "bg-warn", color: "var(--warn)" },
  { band: "low", label: "Low", range: "under 70", tone: "text-bad", dot: "bg-bad", color: "var(--bad)" },
];
const FIRST = 10;
const MORE = 25;
const plural = (n: number, one: string, other = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : other}`;

type Selection = { title: string; spots: string[] };

export function PropertyMap({ homes, spots }: { homes: MapHome[]; spots: Spot[] }) {
  const [hidden, setHidden] = useState<Band[]>([]);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [size, setSize] = useState<Size>({ width: 600, height: 480 });
  /** Null until someone moves the map, so that it keeps fitting its frame. */
  const [moved, setMoved] = useState<View | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const pointers = useRef(new Map<number, XY>());
  const dragged = useRef(false);

  const visible = useMemo(() => homes.filter((h) => !hidden.includes(h.band)), [homes, hidden]);
  const view = useMemo(() => (moved ? limit(moved, size) : fit(spots, size)), [moved, spots, size]);
  const markers = useMemo(() => markersAt(spots, visible, view.scale), [spots, visible, view.scale]);
  const toScreen = (p: XY): XY => ({ x: (p.x - view.x) * view.scale + size.width / 2, y: (p.y - view.y) * view.scale + size.height / 2 });
  const onScreen = markers.map((marker) => ({ marker, at: toScreen(marker.at) }))
    .filter(({ at }) => at.x > -22 && at.y > -22 && at.x < size.width + 22 && at.y < size.height + 22);
  const labelled = labelsThatFit(onScreen, size);

  useEffect(() => {
    const element = frame.current!;
    const observer = new ResizeObserver(() => setSize({ width: element.clientWidth, height: element.clientHeight }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    // A plain wheel scrolls the page. A trackpad pinch arrives as a wheel with Ctrl.
    const element = frame.current!;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const box = element.getBoundingClientRect();
      const at = { x: event.clientX - box.left, y: event.clientY - box.top };
      const step = Math.max(-60, Math.min(60, event.deltaY));
      setMoved((m) => zoomAt(m ?? view, size, at, Math.exp(-step / 100)));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [view, size]);

  const zoom = (factor: number) => setMoved((m) => zoomAt(m ?? view, size, { x: size.width / 2, y: size.height / 2 }, factor));
  const pan = (dx: number, dy: number) => setMoved((m) => {
    const from = m ?? view;
    return limit({ ...from, x: from.x - dx / from.scale, y: from.y - dy / from.scale }, size);
  });

  const point = (event: PointerEvent): XY => {
    const box = frame.current!.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const onDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    if (pointers.current.size === 0) dragged.current = false;
    pointers.current.set(event.pointerId, point(event));
  };
  const onMove = (event: PointerEvent) => {
    const before = pointers.current.get(event.pointerId);
    if (!before) return;
    const now = point(event);
    // A small wobble is still a tap.
    if (!dragged.current && Math.hypot(now.x - before.x, now.y - before.y) < 5) return;
    if (!dragged.current) frame.current!.setPointerCapture(event.pointerId);
    dragged.current = true;
    pointers.current.set(event.pointerId, now);
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
    if (!other) return pan(now.x - before.x, now.y - before.y);
    // The other finger is the fixed point, so moving both also moves the map.
    const factor = Math.hypot(now.x - other.x, now.y - other.y) / Math.max(1, Math.hypot(before.x - other.x, before.y - other.y));
    setMoved((m) => zoomAt(m ?? view, size, other, factor));
  };
  const onUp = (event: PointerEvent) => pointers.current.delete(event.pointerId);
  const onKey = (event: KeyboardEvent) => {
    if (event.target !== event.currentTarget) return;
    const step = 60;
    const action = { ArrowLeft: () => pan(step, 0), ArrowRight: () => pan(-step, 0), ArrowUp: () => pan(0, step), ArrowDown: () => pan(0, -step),
      "+": () => zoom(1.6), "=": () => zoom(1.6), "-": () => zoom(1 / 1.6) }[event.key];
    if (!action || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    action();
  };

  const select = (next: Selection) => {
    setSelection(next);
    // On a phone the details are below the map.
    requestAnimationFrame(() => panel.current?.scrollIntoView({ block: "nearest" }));
  };
  const zoomTo = (keys: string[]) => setMoved(fit(spots.filter((s) => keys.includes(s.key)), size, 60));
  const chosen = selection ? visible.filter((h) => selection.spots.includes(h.spot)) : [];

  return (
    <div className="mt-6">
      <div role="group" aria-label="Show homes by trust score" className="flex flex-wrap gap-2">
        {BANDS.map(({ band, label, range, dot }) => {
          const on = !hidden.includes(band);
          return (
            <button key={band} type="button" aria-pressed={on} onClick={() => setHidden(on ? [...hidden, band] : hidden.filter((b) => b !== band))}
              className={`flex items-center gap-2 rounded-md border px-3 py-2 text-left text-sm font-medium ${on ? "border-muted" : "border-line text-muted line-through"}`}>
              <span aria-hidden className={`size-3 shrink-0 rounded-full ${on ? dot : "border border-muted"}`} />
              {label} ({homes.filter((h) => h.band === band).length.toLocaleString("en-US")})<span className="font-normal text-muted">{range}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-3 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div>
          <div ref={frame} role="region" aria-label="Map of saved homes. Use the arrow keys to move it, and plus or minus to zoom." tabIndex={0} onKeyDown={onKey}
            onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
            className="relative h-80 cursor-grab touch-pan-y overflow-hidden rounded-lg border border-line bg-background select-none active:cursor-grabbing sm:h-[30rem]">
            <svg aria-hidden className="absolute inset-0 size-full" viewBox={`0 0 ${size.width} ${size.height}`}>
              <path d={US_OUTLINE} transform={`translate(${size.width / 2 - view.x * view.scale} ${size.height / 2 - view.y * view.scale}) scale(${view.scale / 10})`}
                vectorEffect="non-scaling-stroke" className="fill-panel stroke-muted/60" strokeWidth={1} strokeLinejoin="round" />
            </svg>
            {onScreen.map(({ marker, at }) => {
              const active = selection !== null && marker.spots.some((s) => selection.spots.includes(s.key));
              const name = nameOf(marker);
              return (
                <button key={marker.at.key} type="button" aria-pressed={active}
                  aria-label={`${name}: ${plural(marker.homes.length, "home")}, ${BANDS.filter((b) => marker.bands[b.band]).map((b) => `${marker.bands[b.band]} ${b.label.toLowerCase()} trust`).join(", ")}`}
                  onClick={(e) => { if (!dragged.current || e.detail === 0) select({ title: name, spots: marker.spots.map((s) => s.key) }); }}
                  className="absolute flex size-11 -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full"
                  style={{ left: at.x, top: at.y }}>
                  <span className={`flex size-9 items-center justify-center rounded-full ${active ? "outline-2 outline-offset-2 outline-foreground" : ""}`} style={{ background: ring(marker.bands) }}>
                    <span className="flex size-6 items-center justify-center rounded-full bg-panel text-xs font-semibold tabular-nums">{shorten(marker.homes.length)}</span>
                  </span>
                  {labelled.has(marker.at.key) && (
                    <span aria-hidden className="pointer-events-none absolute top-full -mt-0.5 rounded bg-background/80 px-1 text-xs whitespace-nowrap">{name}</span>
                  )}
                </button>
              );
            })}
            <div className="absolute top-2 right-2 flex flex-col gap-1" onPointerDown={(e) => e.stopPropagation()}>
              <button type="button" aria-label="Zoom in" onClick={() => zoom(2)} className="size-11 rounded-md border border-muted bg-panel text-xl">+</button>
              <button type="button" aria-label="Zoom out" onClick={() => zoom(0.5)} className="size-11 rounded-md border border-muted bg-panel text-xl">−</button>
              {moved && <button type="button" aria-label="Show every home again" onClick={() => setMoved(null)} className="size-11 rounded-md border border-muted bg-panel text-sm font-medium">All</button>}
            </div>
          </div>
          <p className="mt-2 text-sm text-muted">
            The number is how many homes share that place, and the ring shows how they score.
            <span className="hidden pointer-coarse:inline"> Use two fingers to zoom.</span>
          </p>
        </div>

        <section ref={panel} aria-label="Homes at the chosen place" tabIndex={selection ? 0 : undefined} className="scroll-my-4 rounded-lg border border-line bg-panel px-4 py-4 text-sm lg:max-h-[30rem] lg:overflow-y-auto">
          {selection === null ? <p className="text-muted">Choose a marker to see its homes, their scores and what is still unresolved.</p> : (
            <>
              <div role="status">
                <h2 className="text-base font-semibold">{selection.title}</h2>
                <p className="text-muted">{plural(chosen.length, "home")}{selection.spots.length > 1 && ` in ${plural(selection.spots.length, "place")}`}</p>
              </div>
              {selection.spots.length > 1 && (
                <button type="button" onClick={() => zoomTo(selection.spots)} className="mt-2 rounded-md border border-muted px-3 py-2 font-medium">Zoom in on these</button>
              )}
              <HomeList key={selection.spots.join()} homes={chosen} spots={spots} />
            </>
          )}
        </section>
      </div>

      <CityTable homes={visible} onPick={(title, keys) => { select({ title, spots: keys }); zoomTo(keys); frame.current?.scrollIntoView({ block: "center" }); }} />
    </div>
  );
}

function HomeList({ homes, spots }: { homes: MapHome[]; spots: Spot[] }) {
  const [shown, setShown] = useState(FIRST);
  const spotOf = new Map(spots.map((s) => [s.key, s]));
  const lowestFirst = [...homes].sort((a, b) => a.score - b.score || a.id - b.id);
  if (homes.length === 0) return <p className="mt-3 text-muted">Homes here are hidden by the filter above the map.</p>;
  return (
    <>
      <ul className="mt-3 divide-y divide-line border-t border-line">
        {lowestFirst.slice(0, shown).map((home) => {
          const { label, tone } = BANDS.find((b) => b.band === home.band)!;
          const spot = spotOf.get(home.spot)!;
          return (
            <li key={home.id} className="flex gap-3 py-3 last:pb-0">
              <p className="w-11 shrink-0 text-center">
                <span className="sr-only">Trust score </span>
                <span className={`block text-2xl leading-7 font-semibold ${tone}`}>{home.score}</span>
                <span className="block text-xs text-muted">{label}</span>
              </p>
              <div className="min-w-0">
                <h3 className={home.address ? "font-medium" : "text-muted"}>{home.address ?? "Address hidden until unlocked"}</h3>
                <p className="text-muted">{home.place}{spot.kind === "zip" ? `, shown at ${spot.name}` : ", shown at the city's center"}</p>
                {home.issues.length === 0 ? <p className="mt-1 text-good">No unresolved issues</p> : (
                  <>
                    <p className="mt-1 text-warn">{plural(home.issues.length, "unresolved issue")}</p>
                    <ul className="space-y-1">
                      {home.issues.map((issue) => (
                        <li key={issue.field}><span className="font-medium">{FIELD_NAMES[issue.field]}</span>{issue.reason && `: ${issue.reason}`}</li>
                      ))}
                    </ul>
                  </>
                )}
                {home.importId && (
                  <Link href={`/imports/${home.importId}${home.issues.length > 0 ? "/review" : ""}`} className="inline-flex min-h-11 items-center font-medium text-accent underline underline-offset-4">
                    {home.issues.length > 0 ? "Open the review" : "Open the import"}
                  </Link>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {homes.length > shown && (
        <button type="button" onClick={() => setShown(shown + MORE)} className="mt-3 w-full rounded-md border border-muted py-2.5 font-medium">
          Show {Math.min(MORE, homes.length - shown)} more
        </button>
      )}
    </>
  );
}

/** The same facts without the map, for comparing cities and for readers who cannot use one. */
function CityTable({ homes, onPick }: { homes: MapHome[]; onPick: (title: string, spots: string[]) => void }) {
  const [all, setAll] = useState(false);
  const cities = new Map<string, MapHome[]>();
  for (const home of homes) cities.set(home.place, [...(cities.get(home.place) ?? []), home]);
  const rows = [...cities].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  if (rows.length === 0) return null;
  return (
    <section className="mt-10">
      <h2 className="text-lg font-semibold">By city</h2>
      <p className="mt-1 text-sm text-muted">Choose a city to see it on the map.</p>
      <table className="mt-3 w-full text-sm">
        <thead className="text-right text-muted">
          <tr className="border-b border-line align-bottom">
            <th scope="col" className="py-2 pr-2 text-left font-medium">City</th>
            <th scope="col" className="px-1.5 py-2 font-medium sm:px-2">Homes</th>
            <th scope="col" className="px-1.5 py-2 font-medium sm:px-2">Average score</th>
            {BANDS.map((b) => <th key={b.band} scope="col" className="hidden px-2 py-2 font-medium sm:table-cell">{b.label}</th>)}
            <th scope="col" className="py-2 pl-1.5 font-medium sm:pl-2">Unresolved issues</th>
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, all ? undefined : MORE).map(([city, inCity]) => (
            <tr key={city} className="border-b border-line text-right tabular-nums">
              <th scope="row" className="text-left font-normal">
                <button type="button" onClick={() => onPick(city, [...new Set(inCity.map((h) => h.spot))])} className="w-full py-2.5 pr-2 text-left underline decoration-line underline-offset-4 hover:decoration-current">{city}</button>
              </th>
              <td className="px-1.5 sm:px-2">{inCity.length}</td>
              <td className="px-1.5 sm:px-2">{Math.round(inCity.reduce((n, h) => n + h.score, 0) / inCity.length)}</td>
              {BANDS.map((b) => <td key={b.band} className="hidden px-2 sm:table-cell">{inCity.filter((h) => h.band === b.band).length || "–"}</td>)}
              <td className="pl-1.5 sm:pl-2">{inCity.reduce((n, h) => n + h.issues.length, 0) || "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!all && rows.length > MORE && (
        <button type="button" onClick={() => setAll(true)} className="mt-4 w-full rounded-md border border-muted py-2.5 font-medium">Show all {rows.length} cities</button>
      )}
    </section>
  );
}

/** The city when that covers everything here, the ZIP for a single one, or the busiest city and what is near it. */
function nameOf({ at, spots, homes }: Marker): string {
  if (spots.length === 1) return at.name;
  const places = new Set(homes.map((h) => h.place));
  const first = homes[0].place;
  return places.size === 1 ? first : `${first} and nearby`;
}

/** The marker's ring: one arc per band, sized by its share, with a gap between them. */
function ring(bands: Record<Band, number>): string {
  const present = BANDS.filter((b) => bands[b.band] > 0);
  if (present.length === 1) return present[0].color;
  const total = present.reduce((n, b) => n + bands[b.band], 0);
  const gap = 10;
  let from = 0;
  const arcs = present.flatMap((b) => {
    // Even one home in hundreds stays visible.
    const to = from + gap + (bands[b.band] / total) * (360 - 2 * gap * present.length) + gap;
    const arc = [`${b.color} ${from}deg ${to - gap}deg`, `var(--background) ${to - gap}deg ${to}deg`];
    from = to;
    return arc;
  });
  return `conic-gradient(${arcs.join(", ")})`;
}

const shorten = (n: number) => (n < 1000 ? String(n) : `${Math.floor(n / 1000)}k`);

/** Which markers have room for their name, busiest first. */
function labelsThatFit(onScreen: { marker: Marker; at: XY }[], size: Size): Set<string> {
  type Box = { left: number; right: number; top: number; bottom: number };
  const taken: { key: string; box: Box }[] = onScreen.map(({ marker, at }) => (
    { key: marker.at.key, box: { left: at.x - 20, right: at.x + 20, top: at.y - 20, bottom: at.y + 20 } }));
  const fits = new Set<string>();
  for (const { marker, at } of onScreen.slice(0, 200)) {
    const half = nameOf(marker).length * 3.5 + 5;
    const box = { left: at.x - half, right: at.x + half, top: at.y + 20, bottom: at.y + 38 };
    if (box.left < 0 || box.right > size.width || box.bottom > size.height) continue;
    if (taken.some((t) => t.key !== marker.at.key && t.box.left < box.right && t.box.right > box.left && t.box.top < box.bottom && t.box.bottom > box.top)) continue;
    taken.push({ key: "", box });
    fits.add(marker.at.key);
  }
  return fits;
}
