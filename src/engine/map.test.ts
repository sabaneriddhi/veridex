import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import data from "zipcodes/lib/codes";
import { beforeAll, describe, expect, it } from "vitest";
import { PropertyMap } from "@/components/property-map";
import { loadPlaces } from "@/server/places";
import { analyzeCsv } from "./analyze";
import { boundsOf, mapHomes, markersAt, mercator, type MapHome, type Places, type Spot } from "./map";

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
    expect(spots).toEqual([{ key: "30354", kind: "zip", name: "ZIP 30354", latitude: 33.6604, longitude: -84.3865, ...mercator({ latitude: 33.6604, longitude: -84.3865 }) }]);
    expect(homes).toMatchObject([{ address: "10 Oak St", place: "Atlanta, GA", spot: "30354", issues: [], facts: { price: 250000, beds: 3, baths: 2, sqft: 1500 } }]);
  });

  it.each([["a PO box ZIP", "30353"], ["a missing ZIP", ""], ["an incomplete ZIP", "3035"], ["a ZIP from another state", "75236"]])("uses the city's center for %s", (_, zip) => {
    expect(map(home(`Atlanta,GA,${zip}`)).spots).toMatchObject([{ kind: "city", name: "Atlanta, GA" }]);
  });

  it("uses the city when records disagree on the ZIP, instead of picking one", () => {
    const { spots, homes } = map(home("Atlanta,GA,30354"), home("Atlanta,GA,30346"));
    expect(spots).toMatchObject([{ kind: "city" }]);
    expect(homes[0].issues).toEqual([{ field: "zip", reason: expect.stringContaining("disagree on ZIP") }]);
  });

  it("shows no price while records disagree on it", () => {
    expect(map(home("Atlanta,GA,30354"), home("Atlanta,GA,30354", "10 Oak St", 260000)).homes[0].facts).toMatchObject({ price: null, beds: 3 });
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
  it("has scores and the kind of issue, but no address, price, reason or link", () => {
    const records = read(home("Atlanta,GA,30354"), "10 Oak Ave,Atlanta,GA,30354,250000,3,,1500,County");
    const sent = mapHomes([{ id: "secret-id", records }], places, false);
    expect(sent.homes).toHaveLength(2);
    expect(sent.homes.some((h) => h.issues.length > 0 && h.score > 0)).toBe(true);
    expect(JSON.stringify(sent)).not.toMatch(/Oak|secret-id|250000/);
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
      const spot = at.get(h.spot)!;
      expect(Math.hypot(spot.latitude - center.latitude, spot.longitude - center.longitude), h.place).toBeLessThan(0.4); // About 25 miles.
    }
  });

  it("puts every home in exactly one marker, however far in the map is", () => {
    const { homes, spots } = mapHomes([{ id: "a", records }], places, true);
    for (const zoom of [1.5, 4, 8, 14]) {
      const ids = markersAt(spots, homes, zoom).flatMap((m) => m.homes.map((h) => h.id));
      expect(ids).toHaveLength(120);
      expect(new Set(ids).size).toBe(120);
    }
    expect(markersAt(spots, homes, 14).length).toBe(spots.length);
  });

  it("is compared by city on the page, even before the map has loaded", () => {
    const { homes, spots } = mapHomes([{ id: "a", records }], places, true);
    const html = renderToStaticMarkup(createElement(PropertyMap, { homes, spots }));
    for (const text of ["Loading the map", "Atlanta, GA (26)", "Houston, TX", "Average score", "Unresolved only"]) expect(html).toContain(text);
  });
});

describe("the basemap", () => {
  it("needs no key, and asks only one free service for tiles, fonts and icons", () => {
    const hosts = [...readFileSync("src/components/map-style.json", "utf8").matchAll(/https?:\/\/[^"]+/g)].map((m) => new URL(m[0]));
    expect(hosts.length).toBeGreaterThan(0);
    for (const url of hosts) expect([url.protocol, url.host, url.search]).toEqual(["https:", "tiles.openfreemap.org", ""]);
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

describe("the map's coordinates", () => {
  it("match the Web Mercator standard", () => {
    expect(mercator({ latitude: 0, longitude: 0 })).toEqual({ x: 256, y: 256 });
    const top = mercator({ latitude: 85.0511287798, longitude: 180 });
    expect(top.x).toBeCloseTo(512);
    expect(top.y).toBeCloseTo(0, 4);
  });

  it("surround the places given, and keep Alaska's last islands beside Alaska", () => {
    const { spots } = map(home("Shemya,AK,99546"), home("Anchorage,AK,99503", "2 Oak St"));
    const [west, south, east, north] = boundsOf(spots);
    expect(east - west).toBeLessThan(60);
    expect(north).toBeGreaterThan(south);
    expect(boundsOf([{ latitude: 25, longitude: -80 }, { latitude: 47, longitude: -122 }])).toEqual([-122, 25, -80, 47]);
  });
});

describe("markers", () => {
  const spot = (key: string, x: number, y: number): Spot => ({ key, x, y, latitude: 0, longitude: 0, kind: "zip", name: key });
  const homeAt = (id: number, at: string, band: MapHome["band"] = "high"): MapHome =>
    ({ id, spot: at, band, score: 95, address: null, place: "Tampa, FL", issues: [], importId: null, facts: null });

  it("joins places that would overlap, at a real place, and separates them when closer", () => {
    const spots = [spot("a", 100, 100), spot("b", 101, 100), spot("c", 300, 100), spot("empty", 200, 100)];
    const homes = [homeAt(1, "a", "low"), homeAt(2, "b"), homeAt(3, "b", "fair"), homeAt(4, "c")];
    const joined = markersAt(spots, homes, 0, 48);
    expect(joined.map((m) => [m.at.key, m.homes.length])).toEqual([["b", 3], ["c", 1]]);
    expect(joined[0].bands).toEqual({ high: 1, fair: 1, low: 1 });
    expect(markersAt(spots, homes, 7, 48)).toHaveLength(3);
  });

  it("joins a place to the nearest marker, not the biggest", () => {
    const spots = [spot("big", 0, 0), spot("small", 50, 0), spot("between", 40, 0)];
    const homes = [homeAt(1, "big"), homeAt(2, "big"), homeAt(3, "big"), homeAt(4, "small"), homeAt(5, "small"), homeAt(6, "between")];
    expect(markersAt(spots, homes, 0, 48).map((m) => [m.at.key, m.homes.length])).toEqual([["big", 3], ["small", 3]]);
  });
});
