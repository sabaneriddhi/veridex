import { homeKey } from "./match";
import { normalizeCity, placeKey } from "./normalize";
import { measureQuality } from "./quality";
import { scoreHome, type PropertyScore } from "./score";
import { trustedHomes, type OtherRecord, type QuestionField, type TrustedFieldName, type TrustedHome } from "./trust";
import type { PreviewRecord } from "./types";

export type Band = PropertyScore["band"];
/** Official centers of ZIP areas and cities. */
export type Places = { zip: (zip: string) => LatLon | null; city: (city: string, state: string) => LatLon | null };
export type LatLon = { latitude: number; longitude: number };
export type XY = { x: number; y: number };

/** One place on the map. Every home in it shares the same point, because nothing more exact is known. */
export type Spot = XY & LatLon & { key: string; kind: "zip" | "city"; name: string };
export type MapHome = {
  id: number;
  /** Null when the reader may not see it. */
  address: string | null;
  place: string;
  score: number;
  band: Band;
  /** Null when the reader may not see them. A value is null while it is unknown or undecided. */
  facts: { price: number | null; beds: number | null; baths: number | null; sqft: number | null } | null;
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
        facts: showPrivate ? factsOf(home) : null,
        // A reason can quote another home's address.
        issues: home.open.map((q) => ({ field: q.field, reason: showPrivate ? q.reasons.join(" ") : null })),
      });
    }
  }
  return { homes, spots: [...spots.values()], unplaced: [...unplaced].map(([reason, n]) => ({ reason, homes: n })) };
}

function factsOf(home: TrustedHome): MapHome["facts"] {
  const number = (field: TrustedFieldName) => {
    const value = home.fields.find((f) => f.field === field)?.value;
    return typeof value === "number" ? value : null;
  };
  return { price: number("list_price"), beds: number("beds"), baths: number("baths"), sqft: number("sqft") };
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

function onMap(center: LatLon, spot: Pick<Spot, "key" | "kind" | "name">): Spot {
  // Alaska's last islands are past the date line. Counting on keeps them beside the rest of it.
  const at = { latitude: center.latitude, longitude: center.longitude > 170 ? center.longitude - 360 : center.longitude };
  return { ...spot, ...at, ...mercator(at) };
}

/** Web Mercator, in the units map libraries use: the world is 512 wide at zoom 0, and doubles with each step. */
export function mercator({ latitude, longitude }: LatLon): XY {
  const sin = Math.sin((latitude * Math.PI) / 180);
  return { x: ((longitude + 180) / 360) * 512, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * 512 };
}

/** West, south, east and north edges around some places. */
export function boundsOf(spots: LatLon[]): [number, number, number, number] {
  const lon = spots.map((s) => s.longitude), lat = spots.map((s) => s.latitude);
  return [Math.min(...lon), Math.min(...lat), Math.max(...lon), Math.max(...lat)];
}

export type Marker = { at: Spot; spots: Spot[]; homes: MapHome[]; bands: Record<Band, number> };

/** Joins places too close to tell apart at this zoom. A marker sits on its busiest place, never at an average point. */
export function markersAt(spots: Spot[], homes: MapHome[], zoom: number, apart = 60): Marker[] {
  const scale = 2 ** zoom;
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
