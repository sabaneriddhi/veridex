import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { analyzeCsv } from "./analyze";
import { conflictsWithSaved, trustedHomes, type TrustedFieldName, type TrustedHome } from "./trust";

const TODAY = "2026-12-24";
const HEADER = "address,city,state,zip,property_type,beds,baths,sqft,list_price,status,source,listed_date";
type Row = Partial<Record<string, string>>;
const BASE: Row = {
  address: "10 Oak St", city: "Dallas", state: "TX", zip: "75236", property_type: "Condo", beds: "3", baths: "2",
  sqft: "1500", list_price: "200000", status: "Active", source: "Partner", listed_date: "2026-05-01",
};
const preview = (...rows: Row[]) =>
  analyzeCsv([HEADER, ...rows.map((r) => HEADER.split(",").map((c) => ({ ...BASE, ...r })[c] ?? "").join(","))].join("\n"), TODAY);
const homesOf = (...rows: Row[]) => trustedHomes(preview(...rows).records);
const field = (home: TrustedHome, name: TrustedFieldName) => home.fields.find((f) => f.field === name)!;
const stateOf = (home: TrustedHome, name: TrustedFieldName) => [field(home, name).state, field(home, name).value];

describe("one trusted record per home", () => {
  it("combines records that agree", () => {
    const homes = homesOf({}, { address: "10 OAK STREET", source: "County" }, { address: "11 Oak St" });
    expect(homes.map((h) => [h.address, h.records, h.status])).toEqual([["10 Oak St", 2, "trusted"], ["11 Oak St", 1, "trusted"]]);
    expect(homes[0].sources).toEqual(["Partner", "County"]);
    expect(field(homes[0], "beds")).toMatchObject({ value: 3, reason: "All 2 records agree.", options: [] });
    expect(field(homes[1], "beds").reason).toBe("From the only record of this home.");
  });

  it("never picks a price when sources disagree, but says which has more support", () => {
    const [home] = homesOf({}, { source: "Agent" }, { source: "County", list_price: "190000" });
    expect(home.status).toBe("review");
    expect(field(home, "list_price")).toMatchObject({ state: "review", value: null,
      options: [{ value: 200000, sources: ["Partner", "Agent"] }, { value: 190000, sources: ["County"] }] });
    expect(field(home, "list_price").reason).toContain("Most sources say $200,000");
    expect(stateOf(home, "beds")).toEqual(["trusted", 3]);
  });

  it("does not count one source twice, or suggest a price in a tie", () => {
    const [home] = homesOf({}, { listed_date: "2026-04-01" }, { source: "County", list_price: "190000" });
    expect(field(home, "list_price").reason).toBe("Records disagree, so a person has to decide.");
  });

  it("treats contradicting details as possible separate units", () => {
    const [home] = homesOf({ baths: "" }, { source: "County", beds: "5", status: "Sold", listed_date: "2026-06-01" });
    expect(stateOf(home, "beds")).toEqual(["review", null]);
    expect(stateOf(home, "baths")).toEqual(["review", null]); // Only one record lists it, and it may be another unit's.
    expect(stateOf(home, "status")).toEqual(["review", null]);
    expect(stateOf(home, "sqft")).toEqual(["trusted", 1500]);
  });

  it("takes listing details from the most recent listing", () => {
    const [home] = homesOf({ status: "Sold", listed_date: "2026-09-01" }, { source: "County" });
    expect(home.status).toBe("trusted");
    expect(field(home, "status")).toMatchObject({ value: "Sold", reason: "From the most recent listing, 2026-09-01." });
    expect(field(home, "listed_date").value).toBe("2026-09-01");
  });

  it.each([
    ["the dates are the same", { status: "Sold", source: "County" }],
    ["a date is missing", { status: "Sold", source: "County", listed_date: "" }],
    ["a date has not happened yet", { status: "Sold", source: "County", listed_date: "2027-03-01" }],
  ])("asks a person when %s", (_, other) => {
    const result = preview({}, other);
    expect(stateOf(trustedHomes(result.records)[0], "status")).toEqual(["review", null]);
    expect(result.records.every((r) => r.issues.some((i) => i.code === "detail_conflict" && i.field === "status"))).toBe(true);
  });

  it("ignores exact copies and rejected rows", () => {
    const homes = homesOf({}, {}, { address: "nowhere" });
    expect(homes.map((h) => h.records)).toEqual([1]);
  });

  it("does not present a filled value as a second opinion", () => {
    const [home] = homesOf({ beds: "" }, { source: "County" });
    expect(field(home, "beds")).toMatchObject({ value: 3, reason: "Only one record lists it." });
  });

  it("explains missing values, and asks which home it is when the location is in doubt", () => {
    const [home] = homesOf({ list_price: "", city: "" });
    expect(field(home, "list_price")).toMatchObject({ state: "review", value: null, reason: "No price was supplied." });
    expect(home).toMatchObject({ status: "review", questions: ["No city was supplied."] });
    expect(homesOf({ property_type: "" })[0].status).toBe("trusted");
  });
});

describe("conflicts with saved records", () => {
  const compare = (added: Row[], saved: Row[]) => conflictsWithSaved(preview(...added).records, preview(...saved).records);

  it("reports only what the new file contradicts", () => {
    expect(compare([{ source: "County" }], [{}])).toEqual([]);
    expect(compare([{ list_price: "190000" }], [{}]).map(({ issue }) => issue)).toEqual([expect.objectContaining({
      code: "price_conflict", outcome: "review", original: "190000", value: null,
      reason: "This file and one saved earlier disagree on price: $190,000, $200,000.",
    })]);
    expect(compare([{ beds: "4" }], [{}]).map(({ issue }) => issue.code)).toEqual(["detail_conflict"]);
    expect(compare([{ status: "Sold", listed_date: "2026-08-01" }], [{}])).toEqual([]); // Newer, so not a conflict.
  });
  it("does not ask twice", () => {
    expect(compare([{}], [{}, { list_price: "190000", source: "County" }])).toEqual([]);
    expect(compare([{}, { list_price: "190000", source: "County" }], [{ list_price: "180000" }])).toEqual([]);
  });
});

describe("the challenge file", () => {
  const messy = analyzeCsv(readFileSync("data/messy-properties.csv", "utf8"), TODAY);
  const homes = trustedHomes(messy.records);

  it("gives one record per home and leaves every original record alone", () => {
    const before = structuredClone(messy.records);
    expect(homes).toHaveLength(messy.totals.homes);
    expect(new Set(homes.map((h) => `${h.address}|${h.place}`)).size).toBe(120);
    expect(homes.reduce((n, h) => n + h.records, 0)).toBe(187);
    expect(messy.records).toEqual(before);
  });

  it("trusts no value that the clean file contradicts", () => {
    const key = new Map(trustedHomes(analyzeCsv(readFileSync("data/properties.csv", "utf8"), TODAY).records).map((h) => [`${h.address}|${h.place}`, h]));
    let checked = 0;
    for (const home of homes) {
      const answer = key.get(`${home.address}|${home.place}`);
      for (const f of answer ? home.fields : []) {
        const expected = field(answer!, f.field).value;
        if (f.value === null || expected === null) continue;
        expect(f.value, `${home.address} ${f.field}`).toBe(expected);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(300);
  });

  it("sends the three price conflicts to a person", () => {
    const disputed = homes.filter((h) => field(h, "list_price").options.length > 0);
    expect(disputed.map((h) => h.address).sort()).toEqual(["4347 Ash Ave", "5244 Sycamore St", "7562 Magnolia Blvd"]);
    expect(disputed.every((h) => h.status === "review" && field(h, "list_price").value === null)).toBe(true);
  });
});
