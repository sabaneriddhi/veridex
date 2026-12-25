import data from "zipcodes/lib/codes";
import { editDistance, normalizeCity, placeKey } from "./normalize";
import { LIMITS } from "./rules";

/**
 * Real US ZIPs and cities, from the open-source "zipcodes" package. The list has gaps, so a ZIP or
 * city it does not know is never treated as wrong for that reason alone.
 */
type Point = { latitude: number; longitude: number };
type City = { name: string; points: Point[] };

const keyOf = (city: string) => placeKey(normalizeCity(city));
const cities = new Map<string, Map<string, City>>();
const areas = new Map<string, Point[]>();
const similar = new Map<string, string | null>();

for (const { zip, city, state, latitude, longitude } of Object.values(data.codes)) {
  const point = { latitude, longitude };
  const inState = cities.get(state) ?? new Map<string, City>();
  const entry = inState.get(keyOf(city)) ?? { name: city, points: [] };
  entry.points.push(point);
  inState.set(keyOf(city), entry);
  cities.set(state, inState);
  const area = `${state}${zip.slice(0, 3)}`;
  areas.set(area, [...(areas.get(area) ?? []), point]);
}

const findCity = (city: string, state: string) => cities.get(state)?.get(keyOf(city));

export const isKnownCity = (city: string, state: string): boolean => findCity(city, state) !== undefined;

export function cityOfZip(zip: string, state: string): string | null {
  const place = data.codes[zip];
  return place?.state === state ? place.city : null;
}

/** The one real city in the state a single letter away, if there is exactly one. */
export function similarKnownCity(city: string, state: string): string | null {
  const key = `${city}|${state}`;
  const cached = similar.get(key);
  if (cached !== undefined) return cached;
  const near = [...(cities.get(state)?.values() ?? [])].filter(
    (c) => editDistance(placeKey(c.name), placeKey(city)) === 1,
  );
  const result = near.length === 1 ? near[0].name : null;
  if (similar.size > 5_000) similar.clear();
  similar.set(key, result);
  return result;
}

/**
 * Suburbs often share a ZIP with a bigger neighbour, so a different name is not enough to object.
 * It is wrong if it is far from the city, or if it belongs to a different large city.
 */
export function zipFitsCity(zip: string, city: string, state: string): boolean {
  const claimed = findCity(city, state);
  if (!claimed) return true;
  const actualName = cityOfZip(zip, state);
  if (actualName && keyOf(actualName) === keyOf(city)) return true;

  const { maxMiles, largeCityZips } = LIMITS.cityZip;
  const actual = actualName ? findCity(actualName, state) : undefined;
  if (actual && actual.points.length >= largeCityZips && claimed.points.length >= largeCityZips) return false;

  const own = data.codes[zip];
  const from = own && own.state === state ? [own] : areas.get(`${state}${zip.slice(0, 3)}`);
  if (!from) return true;
  return from.some((a) => claimed.points.some((b) => miles(a, b) <= maxMiles));
}

function miles(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.latitude - a.latitude) * rad) / 2) ** 2 +
    Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(((b.longitude - a.longitude) * rad) / 2) ** 2;
  return 7918 * Math.asin(Math.sqrt(h));
}
