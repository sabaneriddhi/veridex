import { homeKey } from "./match";
import { normalizeCity, placeKey } from "./normalize";
import { MAP, project, type XY } from "./projection";
import { measureQuality } from "./quality";
import { scoreHome, type PropertyScore } from "./score";
import { trustedHomes, type OtherRecord, type QuestionField, type TrustedHome } from "./trust";
import type { PreviewRecord } from "./types";

export type Band = PropertyScore["band"];
/** Official centers of ZIP areas and cities. */
export type Places = { zip: (zip: string) => LatLon | null; city: (city: string, state: string) => LatLon | null };
export type LatLon = { latitude: number; longitude: number };

/** One place on the map. Every home in it shares the same point, because nothing more exact is known. */
export type Spot = XY & { key: string; kind: "zip" | "city"; name: string };
export type MapHome = {
  id: number;
  /** Null when the reader may not see it. */
  address: string | null;
  place: string;
  score: number;
  band: Band;
  issues: { field: QuestionField; /** Null when the reader may not see it. */ reason: string | null }[];
  spot: string;
  /** The import to open for this home, or null when the reader may not see it. */
  importId: string | null;
};
export type HomeMap = {
  homes: MapHome[];
  spots: Spot[];
  /** Homes left off the map, by reason. */
  unplaced: { reason: string; homes: number }[];
};

type Source = { id: string; records: PreviewRecord[]; others?: OtherRecord[] };

/**
 * Puts every home on the map once. Imports come newest first, and a home in several is taken from the
 * newest, so its score matches that import's page.
 */
export function mapHomes(imports: Source[], places: Places, showPrivate: boolean): HomeMap {
  const seen = new Set<string>();
  const spots = new Map<string, Spot>();
  const unplaced = new Map<string, number>();
  const homes: MapHome[] = [];
  let id = 0;
  for (const { id: importId, records, others } of imports) {
    const sourceScores = new Map(measureQuality([{ records, others }]).map((q) => [q.key, q.score]));
    const cleanOf = new Map(records.map((r) => [r.row, r.clean]));
    for (const home of trustedHomes(records, others)) {
      // Without a full location, nothing says it is the same home as one in another file.
      const key = homeKey(cleanOf.get(home.row)!) ?? `${importId}|${home.row}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const spot = spotOf(home, places);
      if (typeof spot === "string") {
        unplaced.set(spot, (unplaced.get(spot) ?? 0) + 1);
        continue;
      }
      spots.set(spot.key, spot);
      const { score, band } = scoreHome(home, sourceScores);
      homes.push({
        id: id++, score, band, spot: spot.key, place: home.place || "City not known",
        address: showPrivate ? home.address : null,
        importId: showPrivate ? importId : null,
        // A reason can quote another home's address.
        issues: home.open.map((q) => ({ field: q.field, reason: showPrivate ? q.reasons.join(" ") : null })),
      });
    }
  }
  return { homes, spots: [...spots.values()], unplaced: [...unplaced].map(([reason, n]) => ({ reason, homes: n })) };
}

/** The center of the home's ZIP if that is trusted, or else of its city. Otherwise, why it has no place. */
function spotOf(home: TrustedHome, places: Places): Spot | string {
  const zip = home.fields.find((f) => f.field === "zip")?.value;
  const inZip = typeof zip === "string" ? places.zip(zip) : null;
  if (inZip) return onMap(inZip, { key: zip as string, kind: "zip", name: `ZIP ${zip}` });

  const { city, state } = home;
  if (!city || !state) return "The ZIP and the city are not both known well enough.";
  if (home.open.some((q) => q.field === "city" || q.field === "state")) return "A person still has to confirm the city.";
  const inCity = places.city(city, state);
  if (!inCity) return "The Census has no position for the ZIP or the city.";
  return onMap(inCity, { key: `${state}|${placeKey(normalizeCity(city))}`, kind: "city", name: home.place });
}

function onMap({ latitude, longitude }: LatLon, spot: Omit<Spot, "x" | "y">): Spot | string {
  const at = project(latitude, longitude);
  return at ? { ...spot, ...at } : "The map does not cover this territory.";
}

/** What part of the map is shown: its center, and how many pixels one map unit takes. */
export type View = XY & { scale: number };
export type Size = { width: number; height: number };
const MOST_PIXELS = 400;

export function limit(view: View, size: Size): View {
  const whole = Math.min(size.width / MAP.width, size.height / MAP.height);
  const within = (value: number, max: number) => Math.min(max, Math.max(0, value));
  return { x: within(view.x, MAP.width), y: within(view.y, MAP.height), scale: Math.min(MOST_PIXELS, Math.max(whole, view.scale)) };
}

/** A view that shows all the points, without zooming in so far that no border is left to recognize. */
export function fit(points: XY[], size: Size, closest = 12): View {
  const everything = limit({ x: MAP.width / 2, y: MAP.height / 2, scale: 0 }, size);
  if (points.length === 0) return everything;
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const margin = 48;
  const scale = Math.min((size.width - 2 * margin) / Math.max(right - left, 0.01), (size.height - 2 * margin) / Math.max(bottom - top, 0.01), closest);
  // Nearly the whole country looks better whole than with one coast cut off.
  if (scale < everything.scale * 1.25) return everything;
  return limit({ x: (left + right) / 2, y: (top + bottom) / 2, scale }, size);
}

/** Zooms while keeping the point under the finger or pointer where it is. `at` is in pixels from the top left. */
export function zoomAt(view: View, size: Size, at: XY, factor: number): View {
  const { scale } = limit({ ...view, scale: view.scale * factor }, size);
  const dx = at.x - size.width / 2, dy = at.y - size.height / 2;
  return limit({ x: view.x + dx / view.scale - dx / scale, y: view.y + dy / view.scale - dy / scale, scale }, size);
}

export type Marker = { at: Spot; spots: Spot[]; homes: MapHome[]; bands: Record<Band, number> };

/** Joins places too close to tell apart. A marker sits on its busiest place, never at an average point. */
export function markersAt(spots: Spot[], homes: MapHome[], scale: number, apart = 48): Marker[] {
  const at = new Map<string, MapHome[]>();
  for (const home of homes) at.set(home.spot, [...(at.get(home.spot) ?? []), home]);
  const markers: Marker[] = [];
  const count = (spot: Spot) => at.get(spot.key)!.length;
  for (const spot of spots.filter((s) => at.has(s.key)).sort((a, b) => count(b) - count(a) || a.key.localeCompare(b.key))) {
    let marker: Marker | undefined;
    let nearest = apart;
    for (const m of markers) {
      const distance = Math.hypot(m.at.x - spot.x, m.at.y - spot.y) * scale;
      if (distance < nearest) [marker, nearest] = [m, distance];
    }
    if (!marker) markers.push(marker = { at: spot, spots: [], homes: [], bands: { high: 0, fair: 0, low: 0 } });
    marker.spots.push(spot);
    for (const home of at.get(spot.key)!) {
      marker.homes.push(home);
      marker.bands[home.band]++;
    }
  }
  return markers;
}
