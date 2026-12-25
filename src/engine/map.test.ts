import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import data from "zipcodes/lib/codes";
import { beforeAll, describe, expect, it } from "vitest";
import { PropertyMap } from "@/components/property-map";
import { loadPlaces } from "@/server/places";
import { analyzeCsv } from "./analyze";
import { fit, limit, mapHomes, markersAt, zoomAt, type MapHome, type Places, type Spot } from "./map";
import { MAP, project } from "./projection";

let places: Places;
beforeAll(async () => {
  places = await loadPlaces();
});

const HEADER = "address,city,state,zip,list_price,beds,baths,sqft,source";
const read = (...lines: string[]) => analyzeCsv([HEADER, ...lines].join("\n"), "2026-12-25").records;
const home = (where: string, address = "10 Oak St", price = 250000) => `${address},${where},${price},3,2,1500,County`;
const map = (...lines: string[]) => mapHomes([{ id: "a", records: read(...lines) }], places, true);

describe("where a home is placed", () => {
  it("uses the official center of its ZIP", () => {
    const { homes, spots } = map(home("Atlanta,GA,30354"));
    expect(places.zip("30354")).toEqual({ latitude: 33.6604, longitude: -84.3865 });
    expect(spots).toEqual([{ key: "30354", kind: "zip", name: "ZIP 30354", ...project(33.6604, -84.3865) }]);
    expect(homes).toMatchObject([{ address: "10 Oak St", place: "Atlanta, GA", spot: "30354", issues: [] }]);
  });

  it.each([["a PO box ZIP", "30353"], ["a missing ZIP", ""], ["an incomplete ZIP", "3035"], ["a ZIP from another state", "75236"]])("uses the city's center for %s", (_, zip) => {
    expect(map(home(`Atlanta,GA,${zip}`)).spots).toMatchObject([{ kind: "city", name: "Atlanta, GA" }]);
  });

  it("uses the city when records disagree on the ZIP, instead of picking one", () => {
    const { spots, homes } = map(home("Atlanta,GA,30354"), home("Atlanta,GA,30346"));
    expect(spots).toMatchObject([{ kind: "city" }]);
    expect(homes[0].issues).toEqual([{ field: "zip", reason: expect.stringContaining("disagree on ZIP") }]);
  });

  it("leaves a home off the map, with a reason, when neither is known", () => {
    const { homes, unplaced } = map(home("Nowhereville,KS,"), home("Hagatna,GU,", "2 Oak St"));
    expect(homes).toEqual([]);
    expect(unplaced.reduce((n, u) => n + u.homes, 0)).toBe(2);
    expect(unplaced.every((u) => u.reason.length > 0)).toBe(true);
  });
});

describe("homes in several imports", () => {
  it("appear once, taken from the newest", () => {
    const older = read(home("Atlanta,GA,30354"));
    const newer = read(home("ATLANTA,GA,30354"), home("Atlanta,GA,30354", "11 Oak St"));
    const { homes } = mapHomes([{ id: "new", records: newer }, { id: "old", records: older }], places, true);
    expect(homes.map((h) => [h.address, h.importId])).toEqual([["10 Oak St", "new"], ["11 Oak St", "new"]]);
  });
});

describe("what a locked reader is sent", () => {
  it("has scores and the kind of issue, but no address, reason or link", () => {
    const records = read(home("Atlanta,GA,30354"), "10 Oak Ave,Atlanta,GA,30354,250000,3,,1500,County");
    const sent = mapHomes([{ id: "secret-id", records }], places, false);
    expect(sent.homes).toHaveLength(2);
    expect(sent.homes.some((h) => h.issues.length > 0 && h.score > 0)).toBe(true);
    expect(JSON.stringify(sent)).not.toMatch(/Oak|secret-id/);
  });
});

describe("the challenge file", () => {
  const { records } = analyzeCsv(readFileSync("data/messy-properties.csv", "utf8"), "2026-12-25");

  it("has a place for all of its homes, in the right city", () => {
    const { homes, spots, unplaced } = mapHomes([{ id: "a", records }], places, true);
    expect(homes).toHaveLength(120);
    expect(unplaced).toEqual([]);
    const at = new Map(spots.map((s) => [s.key, s]));
    for (const h of homes) {
      const [city, state] = h.place.split(", ");
      const center = places.city(city, state)!;
      const middle = project(center.latitude, center.longitude)!;
      const spot = at.get(h.spot)!;
      expect(Math.hypot(spot.x - middle.x, spot.y - middle.y), h.place).toBeLessThan(10); // About 30 miles.
    }
  });

  it("is shown as markers that name their homes and scores", () => {
    const { homes, spots } = mapHomes([{ id: "a", records }], places, true);
    const html = renderToStaticMarkup(createElement(PropertyMap, { homes, spots }));
    const counts = [...html.matchAll(/aria-label="[^"]*?: (\d+) homes?, [^"]*trust"/g)].map((m) => Number(m[1]));
    expect(counts.length).toBeGreaterThan(4);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(120);
    for (const label of ["High", "Fair", "Low"]) expect(html).toContain(label);
  });
});

describe("official positions", () => {
  it("agree with a second list of ZIPs almost everywhere", () => {
    let near = 0, compared = 0;
    for (const { zip, latitude, longitude } of Object.values(data.codes)) {
      const official = /^\d{5}$/.test(zip) && latitude ? places.zip(zip) : null;
      if (!official) continue;
      compared++;
      if (Math.abs(official.latitude - latitude) < 0.4 && Math.abs(official.longitude - longitude) < 0.4) near++;
    }
    expect(compared).toBeGreaterThan(30_000);
    expect(near / compared).toBeGreaterThan(0.98);
  });

  it.each([["Saint Louis", "MO"], ["St. Louis", "MO"], ["Ft Worth", "TX"], ["Nashville", "TN"], ["Louisville", "KY"], ["Honolulu", "HI"], ["Boise", "ID"], ["Indianapolis", "IN"]])("know %s, %s", (city, state) => {
    expect(places.city(city, state)).not.toBeNull();
  });
});

describe("the projection", () => {
  it("keeps directions, and puts every ZIP it covers inside the frame", () => {
    const seattle = project(47.6, -122.3)!, miami = project(25.8, -80.2)!, boston = project(42.4, -71.1)!;
    expect(seattle.x).toBeLessThan(miami.x);
    expect(seattle.y).toBeLessThan(miami.y);
    expect(boston.x).toBeGreaterThan(miami.x);
    let left = 0;
    for (const line of readFileSync("data/geo/zips.csv", "utf8").trim().split("\n").slice(1)) {
      const [, latitude, longitude] = line.split(",").map(Number);
      const at = project(latitude, longitude);
      if (!at) left++;
      else if (at.x < 0 || at.y < 0 || at.x > MAP.width || at.y > MAP.height) throw new Error(`Outside the frame: ${line}`);
    }
    expect(left).toBeLessThan(40); // Small territories.
    expect(project(13.45, 144.78)).toBeNull(); // Guam.
  });

  it("keeps distances true: one map unit is the same number of miles in the west and the east", () => {
    const a = project(40, -120)!, b = project(41, -120)!, c = project(40, -78)!, d = project(41, -78)!;
    expect(Math.hypot(a.x - b.x, a.y - b.y) / Math.hypot(c.x - d.x, c.y - d.y)).toBeCloseTo(1, 2);
  });
});

describe("moving around", () => {
  const size = { width: 400, height: 300 };
  const spot = (key: string, x: number, y: number): Spot => ({ key, x, y, kind: "zip", name: key });
  const homeAt = (id: number, at: string, band: MapHome["band"] = "high"): MapHome =>
    ({ id, spot: at, band, score: 95, address: null, place: "Tampa, FL", issues: [], importId: null });

  it("fits every point inside the frame", () => {
    const points = [{ x: 100, y: 100 }, { x: 800, y: 500 }, { x: 400, y: 50 }];
    const view = fit(points, size);
    for (const p of points) {
      expect(Math.abs((p.x - view.x) * view.scale)).toBeLessThanOrEqual(size.width / 2);
      expect(Math.abs((p.y - view.y) * view.scale)).toBeLessThanOrEqual(size.height / 2);
    }
    expect(fit([{ x: 30, y: 60 }, { x: 930, y: 580 }], size)).toEqual(fit([], size)); // Coast to coast shows it all.
    expect(Number.isFinite(fit([points[0]], size).scale)).toBe(true);
    expect(Number.isFinite(fit([], size).scale)).toBe(true);
  });

  it("zooms around the pointer, and stays within its limits", () => {
    const view = limit({ x: 500, y: 300, scale: 2 }, size), at = { x: 50, y: 250 };
    const under = (v: typeof view) => [v.x + (at.x - 200) / v.scale, v.y + (at.y - 150) / v.scale];
    const after = zoomAt(view, size, at, 3);
    expect(after.scale).toBe(6);
    under(after).forEach((value, i) => expect(value).toBeCloseTo(under(view)[i]));
    expect(zoomAt(view, size, at, 1e9).scale).toBeLessThan(1000);
    expect(zoomAt(view, size, at, 1e-9).scale).toBeGreaterThan(0.1);
  });

  it("joins places that would overlap, at a real place, and separates them when closer", () => {
    const spots = [spot("a", 100, 100), spot("b", 101, 100), spot("c", 300, 100), spot("empty", 200, 100)];
    const homes = [homeAt(1, "a", "low"), homeAt(2, "b"), homeAt(3, "b", "fair"), homeAt(4, "c")];
    const joined = markersAt(spots, homes, 1);
    expect(joined.map((m) => [m.at.key, m.homes.length])).toEqual([["b", 3], ["c", 1]]);
    expect(joined[0].bands).toEqual({ high: 1, fair: 1, low: 1 });
    expect(markersAt(spots, homes, 100)).toHaveLength(3);
  });

  it("joins a place to the nearest marker, not the biggest", () => {
    const spots = [spot("big", 0, 0), spot("small", 50, 0), spot("between", 40, 0)];
    const homes = [homeAt(1, "big"), homeAt(2, "big"), homeAt(3, "big"), homeAt(4, "small"), homeAt(5, "small"), homeAt(6, "between")];
    expect(markersAt(spots, homes, 1).map((m) => [m.at.key, m.homes.length])).toEqual([["big", 3], ["small", 3]]);
  });
});
