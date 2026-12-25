/**
 * Rebuilds the map's data from free US Census Bureau files. Only needed when the Census publishes new ones.
 *
 *   node --experimental-strip-types scripts/build-geo.mjs <folder>
 *
 * The folder holds these three, unzipped, from https://www2.census.gov/geo:
 *   2024_Gaz_zcta_national.txt and 2024_Gaz_place_national.txt  (docs/maps-data/data/gazetteer/2024_Gazetteer)
 *   cb_2023_us_state_20m.kml                                    (tiger/GENZ2023/kml)
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { project } from "../src/engine/projection.ts";

const folder = process.argv[2];
if (!folder) throw new Error("Give the folder that holds the Census files.");
const read = (name) => readFileSync(path.join(folder, name), "utf8");
const table = (name) => read(name).split("\n").slice(1).filter((l) => l.trim()).map((l) => l.split("\t").map((c) => c.trim()));
const short = (n) => String(Number(Number(n).toFixed(4)));

const zips = table("2024_Gaz_zcta_national.txt").map((c) => `${c[0]},${short(c[5])},${short(c[6])}`);
writeFileSync("data/geo/zips.csv", `zip,latitude,longitude\n${zips.join("\n")}\n`);

/** "Tampa city" is Tampa, and "Nashville-Davidson metropolitan government (balance)" is Nashville. */
function plainName(name, state, status) {
  const whole = name.replace(/ \(balance\)$/, "");
  if (whole === "Urban Honolulu CDP") return "Honolulu";
  if (whole === "Butte-Silver Bow") return "Butte";
  if (whole === "Boise City city" && state === "ID") return "Boise";
  if (/ (government|urban county|County)$/.test(whole) && status !== "S") return whole.split(/[-/,]/)[0];
  return whole.replace(/ (city|town|village|borough|CDP|municipality|city and borough|metro township|zona urbana|comunidad)$/, "");
}
const byName = new Map();
for (const [state, , , name, , status, , , , , latitude, longitude] of table("2024_Gaz_place_national.txt")) {
  const key = `${state},${plainName(name, state, status)}`;
  // S is a place the Census only counts in, and N is a city that no longer governs itself. A working one comes first.
  byName.set(key, [...(byName.get(key) ?? []), { real: status !== "S" && status !== "N", at: `${short(latitude)},${short(longitude)}` }]);
}
const places = [...byName].flatMap(([key, all]) => {
  const real = all.filter((p) => p.real);
  const choice = real.length > 0 ? real : all;
  // Two places with one name in one state: nothing says which is meant.
  return choice.length === 1 && !key.includes('"') && key.split(",").length === 2 ? [`${key},${choice[0].at}`] : [];
});
writeFileSync("data/geo/places.csv", `state,city,latitude,longitude\n${places.join("\n")}\n`);

let outline = "";
for (const [, ring] of read("cb_2023_us_state_20m.kml").matchAll(/<coordinates>([^<]+)<\/coordinates>/g)) {
  const points = ring.trim().split(/\s+/).map((p) => p.split(",").map(Number)).map(([lon, lat]) => project(lat, lon));
  if (points.some((p) => !p)) throw new Error("A state border falls outside the map.");
  // Whole tenths, each written as a step from the last, which halves the size.
  const tenths = points.map((p) => [Math.round(p.x * 10), Math.round(p.y * 10)]).filter(([x, y], i, all) => i === 0 || x !== all[i - 1][0] || y !== all[i - 1][1]);
  if (tenths.length > 3) outline += tenths.slice(0, -1).map(([x, y], i, all) => (i === 0 ? `M${x} ${y}l` : `${x - all[i - 1][0]} ${y - all[i - 1][1]}`)).join(" ") + "z";
}
writeFileSync("src/components/us-outline.ts", `/** State borders, made by scripts/build-geo.mjs from US Census Bureau data. In tenths of a map unit. */\nexport const US_OUTLINE = "${outline}";\n`);
console.log(`${zips.length} ZIPs, ${places.length} cities, ${Math.round(outline.length / 1024)} KB of borders`);
