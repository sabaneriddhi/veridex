import data from "zipcodes/lib/codes";
import { describe, expect, it } from "vitest";
import { analyzeCsv } from "./analyze";
import { zipFitsCity } from "./geography";
import { fold, normalizeAddress, normalizeCity, normalizeState, normalizeZip, parseNumber, placeKey } from "./normalize";
import { trustedHomes } from "./trust";

/**
 * Data unlike the challenge file. Expected results were written from what a careful person would say,
 * not from what the engine returned.
 */
const TODAY = "2026-12-25";
const HEADER = "address,city,state,zip,list_price,beds,baths,sqft,source,listed_date";
const quote = (s: string) => `"${s.replaceAll('"', '""')}"`;
const line = (address: string, city = "Tampa", state = "FL", zip = "33602", rest = "250000,3,2,1500,Agent,2026-05-31") =>
  [quote(address), quote(city), state, zip, rest].join(",");
const analyze = (...lines: string[]) => analyzeCsv([HEADER, ...lines].join("\n"), TODAY);
const codes = (p: ReturnType<typeof analyze>, i = 0) => p.records[i].issues.filter((x) => x.outcome !== "fixed").map((x) => x.code);

type Relation = "same" | "ask" | "different";
function relation(a: [string, string?], b: [string, string?], state = "FL", zip = "33602"): Relation {
  const p = analyze(line(a[0], a[1], state, zip), line(b[0], b[1], state, zip, "250000,3,2,1500,County,2026-06-01"));
  expect(p.totals.rejected).toBe(0);
  if (p.totals.homes === 1) return "same";
  return p.records.every((r) => r.status === "review") ? "ask" : "different";
}

describe("unusual addresses", () => {
  it.each([
    ["10 N Oak St", "10 North Oak Street"], ["10 Oak St NW", "10 Oak St N.W."], ["10 Oak St Northwest", "10 oak st nw"],
    ["10 St James Pl", "10 Saint James Place"], ["10 Mt Vernon Ave", "10 Mount Vernon Avenue"], ["10 5th Ave", "10 Fifth Ave"],
    ["10 Oak Square", "10 Oak Sq"], ["10 Oak Cove", "10 Oak Cv"], ["10 Highway 50", "10 Hwy 50"], ["10 Ave A", "10 Avenue A"],
    ["10 O'Brien St", "10 O\u2019BRIEN ST"], ["10 Pe\u00f1a St", "10 Pena St"], ["10 Oak\u00a0St", "10 Oak\u200b St"],
    ["10 Oak St, Tampa", "10 Oak St"], ["10 Oak St, Tampa, Florida 33602, USA", "10 Oak St"], ["10 Oak St Tampa FL 33602", "10 Oak St"],
    ["10 Oak St Apt 4-B", "10 Oak St #4B"], ["10-A Oak St", "10A Oak St"], ["W204 N11912 Goldendale Rd", "W204N11912 Goldendale Road"],
  ])("%s is %s", (a, b) => expect(relation([a], [b])).toBe("same"));

  it.each([
    ["10 N Oak St", "10 S Oak St"], ["10 Oak St NE", "10 Oak St NW"], ["10 Avenue A", "10 Avenue B"], ["10 Highway 50", "10 Highway 60"],
    ["10 Oak St Bldg A", "10 Oak St Bldg B"], ["10 Oak St Lot 5", "10 Oak St Lot 6"], ["10 1/2 Oak St", "10 Oak St"],
  ])("%s is not %s", (a, b) => expect(relation([a], [b])).toBe("different"));

  it.each([
    ["10 Oak St", "10 N Oak St"], ["10 5th St", "10 5th St NW"], ["10 North St", "10 N St"], ["10 Magnolia Ave", "10 Magnola Ave"],
  ])("asks whether %s is %s", (a, b) => expect(relation([a], [b])).toBe("ask"));

  it.each(["PO Box 12", "Oak St", "0 Oak St", "TBD", "10", "10 20", "\u2014"])("cannot place %j", (text) => expect(normalizeAddress(text)).toBeNull());

  it("keeps a direction or an ordinal that is the street's own name", () => {
    expect(["10 North Street", "10 West Virginia Ave", "10 Second Chance Rd", "10 Saint St"].map(normalizeAddress))
      .toEqual(["10 North St", "10 West Virginia Ave", "10 Second Chance Rd", "10 Saint St"]);
  });

  it("asks when the address names another city, state or ZIP", () => {
    for (const a of ["10 Oak St, Miami", "10 Oak St, Miami, Florida 33101", "10 Oak St, Atlanta, GA", "10 Oak St, Tampa, FL 33606"]) {
      expect(codes(analyze(line(a)))).toEqual(["address_conflict"]);
    }
  });
});

describe("unusual places", () => {
  it.each([
    ["Port St Lucie", "Port Saint Lucie", "FL", "34952"], ["N. Las Vegas", "North Las Vegas", "NV", "89030"], ["St.Louis", "ST. LOUIS", "MO", "63101"],
    ["Ca\u00f1on City", "Canon City", "CO", "81212"], ["O'Fallon", "O Fallon", "MO", "63366"], ["Tampa, FL", "Tampa", "FL", "33602"],
  ])("%s is %s", (a, b, state, zip) => expect(relation(["10 Oak St", a], ["10 Oak St", b], state, zip)).toBe("same"));

  it.each([["Ca\u00f1on City", "CO", "81212"], ["O'Fallon", "MO", "63366"], ["Winston-Salem", "NC", "27101"], ["Coeur d'Alene", "ID", "83814"]])(
    "does not rewrite %s", (city, state, zip) => {
      const [record] = analyze(line("10 Oak St", city, state, zip)).records;
      expect(record).toMatchObject({ status: "clean", clean: { city } });
    });

  it("asks about a city that is not a name", () => {
    for (const city of ["?", "#N/A", "123"]) expect(codes(analyze(line("10 Oak St", city)))).toEqual(["city_missing"]);
  });

  it.each([
    ["Los Angeles", "CA", "94103"], ["Seattle", "WA", "99201"], ["Buffalo", "NY", "10001"], ["Reno", "NV", "89101"], ["Boise", "ID", "83814"],
  ])("questions %s, %s with ZIP %s", (city, state, zip) => {
    const p = analyze(line("10 Oak St", city, state, zip));
    expect(codes(p)).toEqual(["zip_wrong_city"]);
    expect(p.records[0].clean.zip).toBeNull();
  });

  it.each([["Brooklyn", "NY", "11201"], ["Miami Beach", "FL", "33139"], ["Hollywood", "CA", "90028"], ["Aurora", "CO", "80012"], ["Texhoma", "TX", "73960"]])(
    "accepts %s, %s with ZIP %s", (city, state, zip) => expect(codes(analyze(line("10 Oak St", city, state, zip)))).toEqual([]));

  it("has no quarrel with any real city and ZIP", () => {
    const wrong = Object.values(data.codes).filter((c) => normalizeState(c.state) && !zipFitsCity(c.zip, normalizeCity(c.city), c.state));
    expect(wrong).toEqual([]);
  });
});

describe("numbers and dates", () => {
  it("reads shortened amounts exactly", () => {
    for (let i = 1; i < 2_000; i++) expect(parseNumber(`$${(i / 100).toFixed(2)}M`)).toBe(i * 10_000);
  });
  it("asks about amounts that are not one clear number", () => {
    for (const price of ["200000-250000", '"12,34,567"', "1e5", "Call agent", '"\u20ac250.000,00"', "250 000 EUR"]) {
      expect(codes(analyze(line("10 Oak St", "Tampa", "FL", "33602", `${price},3,2,1500,Agent,2026-05-31`)))).toEqual(["number_unreadable"]);
    }
  });
  it("asks about a lot that is probably in acres", () => {
    const p = analyzeCsv(`${HEADER},lot_sqft\n${line("10 Oak St")},0.25`, TODAY);
    expect(p.records[0]).toMatchObject({ status: "review", clean: { lot_sqft: null } });
  });
  it.each(["1900-01-01", "1970-01-01", "0026-05-01", "2026-02-30", "2026-31-05", "46173", "05/06/2026"])("does not trust the date %s", (date) => {
    const p = analyze(line("10 Oak St", "Tampa", "FL", "33602", `250000,3,2,1500,Agent,${date}`));
    expect(p.records[0]).toMatchObject({ status: "review", clean: { listed_date: null } });
  });
  it("does not read one source's dates the way another writes them", () => {
    const dated = (n: number, source: string, date: string) => line(`${n} Oak St`, "Tampa", "FL", "33602", `250000,3,2,1500,${source},${date}`);
    const europe = [21, 22, 23].map((d, i) => dated(i + 1, "Europe", `${d}/05/2026`));
    const usa = [21, 22, 23].map((d, i) => dated(i + 11, "USA", `05/${d}/2026`));
    const both = analyze(...europe, ...usa, dated(20, "Europe", "05/06/2026"), dated(21, "USA", "05/06/2026"), dated(22, "Other", "05/06/2026"));
    expect(both.records.slice(-3).map((r) => r.clean.listed_date)).toEqual(["2026-06-05", "2026-05-06", null]);
    expect(analyze(...europe, dated(22, "Other", "05/06/2026")).records.at(-1)!.clean.listed_date).toBeNull();
  });
  it("does not mistake words that every object has for data", () => {
    for (const word of ["constructor", "__proto__", "toString"]) {
      expect(normalizeState(word)).toBeNull();
      expect(normalizeAddress(`10 Oak ${word}`)).toMatch(/^10 Oak [\w]+$/);
      expect(codes(analyze(line("10 Oak St", "Tampa", word)))).toContain("state_invalid");
    }
  });
});

describe("malformed files", () => {
  const rows = [HEADER, line("1 Oak St"), line("2 Oak St"), line("3 Oak St")];
  it.each([
    ["Windows", rows.join("\r\n")], ["old Mac", rows.join("\r")], ["Windows then Unix", `${rows[0]}\r\n${rows.slice(1).join("\n")}`],
    ["Unix then Windows", `${rows[0]}\n${rows.slice(1).join("\r\n")}`], ["blank lines", rows.join("\n\n,,,,,,,,,\n")],
  ])("reads %s line endings", (_, text) => expect(analyzeCsv(text, TODAY).totals).toMatchObject({ records: 3, homes: 3, clean: 3 }));

  it.each([
    ["a title above the header", `Report\n${rows.join("\n")}`], ["a quote never closed", `${HEADER}\n"10 Oak St,Tampa,FL,33602\n${rows[2]}`],
    ["a web page", "<html><body>Not found</body></html>"], ["JSON", '[{"address":"10 Oak St"}]'], ["nothing", " \n\n "],
  ])("explains why it cannot read %s", (_, text) => expect(() => analyzeCsv(text, TODAY)).toThrow(/column|quotation|empty/));

  it("sets aside repeated headers and totals", () => {
    const p = analyzeCsv([...rows, HEADER, line("4 Oak St"), "Total,4", "Total,,,,1000000,,,,,"].join("\n"), TODAY);
    expect(p.totals).toMatchObject({ homes: 4, rejected: 3 });
  });
});

describe("a pile of records at one address", () => {
  const letters = (i: number) => String.fromCharCode(97 + (i % 26), 97 + (Math.floor(i / 26) % 26), 97 + Math.floor(i / 676));
  it.each([
    ["different prices", (i: number) => line("10 Oak St", "Tampa", "FL", "33602", `${200_000 + i},3,2,${1_000 + i},S${i},2026-05-31`)],
    ["nearly equal streets", (i: number) => line(`10 Oakwood${letters(i)} St`)],
    ["unrelated streets", (i: number) => line(`10 ${letters(i)}${letters(i * 7)} St`)],
  ])("stays small and quick with %s", (_, make) => {
    const started = performance.now();
    const p = analyze(...Array.from({ length: 3_000 }, (_, i) => make(i)));
    // An ordinary file this long takes well under 0.1 seconds. The margin is for slow test machines.
    expect(performance.now() - started).toBeLessThan(2_500);
    expect(p.totals.records).toBe(3_000);
    expect(JSON.stringify(p).length).toBeLessThan(4_500_000); // The most Vercel lets a function return.
  }, 20_000);
});

/** Repeatable random numbers (mulberry32). */
function random(seed: number) {
  const next = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  return { chance: (p: number) => next() < p, int, pick: <T,>(list: readonly T[]) => list[int(0, list.length - 1)] };
}

const PLACES = Object.values(data.codes).filter((c) => normalizeState(c.state) && /^[A-Z][a-z]+( [A-Z][a-z]+)*$/.test(c.city) && c.city.length > 4);
const STREETS = ["Juniper", "Van Buren", "Martin Luther King", "Saint Clair", "5th", "Mill Creek", "Lakeshore", "Mount Hope"];
const TYPES = [["St", "Street", "ST."], ["Ave", "Avenue", "ave"], ["Pkwy", "Parkway", "PKWY"], ["Ct", "Court", "ct."], ["Cir", "Circle", "CIR"]];
const SIDES = [["", ""], ["N", "North"], ["S", "South"]];
const SOURCES = ["MLS", "County", "Broker", "Portal"];

/** Invents homes, writes them the way several careless sources would, and keeps the truth. */
function invent(seed: number, faults: boolean) {
  const { chance, int, pick } = random(seed);
  const homes = Array.from({ length: 40 }, (_, i) => {
    const place = pick(PLACES);
    return {
      number: 100 + i * 7, side: pick(SIDES), street: pick(STREETS), type: pick(TYPES), unit: chance(0.2) ? String(int(1, 40)) : null, place,
      list_price: int(90, 900) * 1_000, beds: int(1, 6), baths: int(2, 8) / 2, sqft: int(700, 4_500), day: `2026-0${int(1, 9)}-${int(13, 28)}`,
    };
  });
  // Neighbours that differ in one respect only, which must never be merged.
  for (const h of homes.slice(0, 8)) {
    h.side = SIDES[1];
    homes.push({ ...h, side: SIDES[2], list_price: h.list_price + 5_000 });
    homes.push({ ...h, number: h.number + 1, unit: "7" }, { ...h, number: h.number + 1, unit: "8", beds: h.beds + 1 });
  }
  const records = homes.flatMap((h, home) => SOURCES.slice(0, int(1, 4)).map((source, i, all) => {
    const last = i > 0 && i === all.length - 1;
    const loud = chance(0.2);
    const text = [h.number, pick(h.side), h.street, pick(h.type), h.unit && pick([`Apt ${h.unit}`, `#${h.unit}`, `Unit ${h.unit}`])].filter(Boolean).join(" ");
    const [y, m, d] = h.day.split("-");
    const cells = {
      address: loud ? text.toUpperCase() : chance(0.1) ? `${text}, ${h.place.city}, ${h.place.state}` : text,
      city: loud ? h.place.city.toUpperCase() : `${h.place.city}${chance(0.2) ? " " : ""}`, state: h.place.state,
      zip: chance(0.2) ? `${h.place.zip}-1234` : h.place.zip,
      price: pick([String(h.list_price), `$${h.list_price.toLocaleString("en-US")}`, `${h.list_price / 1_000}k`]),
      beds: String(h.beds), baths: pick([String(h.baths), h.baths.toFixed(1)]), sqft: pick([String(h.sqft), `${h.sqft} sq ft`]),
      source, listed: pick([h.day, `${m}/${d}/${y}`, `${d}-${m}-${y}`]),
    };
    if (faults) {
      // A believable wrong price can be noticed only if another record has the right one, so the first always does.
      if (chance(0.1) && i > 0) cells.price = pick(["", "0", "9999999", "12", String(h.list_price * 1_000)]);
      if (chance(0.1) && last) cells.price = String(h.list_price + 7_000);
      if (chance(0.1)) cells.zip = pick(["", h.place.zip.slice(0, 3), "00000", h.place.state === "AK" ? "33602" : "99501"]);
      if (chance(0.1)) cells.beds = pick(["", "45", "three"]);
      if (chance(0.1)) cells.sqft = pick(["", "12", "n/a"]);
      if (chance(0.1)) cells.listed = pick(["", "2027-08-09", "1900-01-01", "soon"]);
    }
    return { home, text: Object.values(cells).map(quote).join(",") };
  }));
  for (let i = records.length - 1; i > 0; i--) {
    const j = int(0, i);
    [records[i], records[j]] = [records[j], records[i]];
  }
  return { homes, records, csv: [HEADER, ...records.map((r) => r.text)].join("\n") };
}

const SEEDS = Array.from({ length: Number(process.env.UNSEEN_SEEDS ?? 40) }, (_, i) => i + 1);

describe("invented files, checked against the truth", () => {
  it("never trusts a value that is not true, and never merges two homes", () => {
    let trusted = 0;
    for (const seed of SEEDS) {
      const { homes, records, csv } = invent(seed, true);
      const { records: read } = analyzeCsv(csv, TODAY);
      for (const r of read) {
        const same = [r.row, ...r.duplicateRows].map((row) => records[row - 2].home);
        expect(new Set(same).size, `seed ${seed}, row ${r.row}: ${records[r.row - 2].text}`).toBe(1);
      }
      for (const result of trustedHomes(read)) {
        const truth = homes[records[result.row - 2].home];
        const expected: Record<string, unknown> = { zip: truth.place.zip, list_price: truth.list_price, beds: truth.beds, baths: truth.baths, sqft: truth.sqft, listed_date: truth.day };
        for (const f of result.fields) {
          if (f.value === null || !(f.field in expected)) continue;
          trusted++;
          expect(f.value, `seed ${seed}, ${result.address}, ${f.field}: ${f.reason}`).toBe(expected[f.field]);
        }
        expect(placeKey(result.city!)).toBe(placeKey(normalizeCity(truth.place.city)));
      }
    }
    expect(trusted).toBeGreaterThan(SEEDS.length * 150); // Refusing to answer would also be "never wrong".
  }, 60_000);

  it("settles everything itself when only the formatting differs", () => {
    for (const seed of SEEDS) {
      const { homes, csv } = invent(seed, false);
      const p = analyzeCsv(csv, TODAY);
      const asked = p.records.filter((r) => r.status === "review" || r.status === "rejected").map((r) => [r.clean.address, r.issues.map((i) => i.reason)]);
      expect(asked, `seed ${seed}`).toEqual([]);
      expect(p.totals.homes, `seed ${seed}`).toBe(homes.length);
    }
  }, 60_000);

  it("gives the same answers whatever the order of the rows", () => {
    const answers = (lines: string[]) => trustedHomes(analyzeCsv([HEADER, ...lines].join("\n"), TODAY).records)
      .map((h) => JSON.stringify([fold(h.address), fold(h.place), h.status, h.fields.map((f) => [f.field, f.state, f.value])])).sort();
    for (const seed of SEEDS) {
      const lines = invent(seed, true).records.map((r) => r.text);
      expect(answers([...lines].reverse()), `seed ${seed}`).toEqual(answers(lines));
    }
  }, 60_000);
});

it("keeps ZIPs from other states out", () => expect(normalizeZip("33602", "GA").kind).toBe("wrong_state"));
