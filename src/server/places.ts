import { readFile } from "node:fs/promises";
import path from "node:path";
import type { LatLon, Places } from "@/engine/map";
import { normalizeCity, placeKey } from "@/engine/normalize";

let loaded: Promise<Places> | null = null;

/** Centers of US ZIP areas and cities, from the Census Bureau's 2024 Gazetteer. Made by scripts/build-geo.mjs. */
export function loadPlaces(): Promise<Places> {
  loaded ??= read().catch((error) => {
    loaded = null;
    throw error;
  });
  return loaded;
}

async function read(): Promise<Places> {
  const [zipFile, cityFile] = await Promise.all([
    readFile(path.join(process.cwd(), "data", "geo", "zips.csv"), "utf8"),
    readFile(path.join(process.cwd(), "data", "geo", "places.csv"), "utf8"),
  ]);
  const lines = (text: string) => text.trimEnd().split("\n").slice(1).map((line) => line.split(","));
  const point = (latitude: string, longitude: string): LatLon => ({ latitude: Number(latitude), longitude: Number(longitude) });
  const keyOf = (city: string, state: string) => `${state}|${placeKey(normalizeCity(city))}`;
  const zips = new Map(lines(zipFile).map(([zip, lat, lon]) => [zip, point(lat, lon)]));
  const cities = new Map(lines(cityFile).map(([state, city, lat, lon]) => [keyOf(city, state), point(lat, lon)]));
  return { zip: (zip) => zips.get(zip) ?? null, city: (city, state) => cities.get(keyOf(city, state)) ?? null };
}
