import { readFileSync } from "node:fs";
import Papa from "papaparse";
import { describe, expect, it } from "vitest";
import { analyzeCsv } from "./analyze";
import { measureQuality, weakestPart, wholePercent } from "./quality";
import { LIMITS } from "./rules";
import type { PreviewRecord } from "./types";

const TODAY = "2026-12-25";
const HEADER = "address,city,state,zip,list_price,beds,baths,sqft,source";
const read = (...lines: string[]) => analyzeCsv([HEADER, ...lines].join("\n"), TODAY);
const line = (n: number, source: string, rest = "33602,250000,3,2,1500") => `${n} Oak St,Tampa,FL,${rest},${source}`;
const of = (csv: { records: PreviewRecord[] }, key: string) => measureQuality([csv]).find((q) => q.key === key)!;

describe("quality by source", () => {
  it("separates blanks, errors and formatting", () => {
    const q = of(read(
      line(1, "County"), // Fine.
      line(2, "County", "33602,$250k,3,2,1500 sqft"), // Only formatting.
      line(3, "County", ",250000,n/a,2,1500"), // Two blanks.
      line(4, "County", "336,12,3,2,1500"), // Two errors, both of which arrived.
    ), "County");
    expect(q).toMatchObject({ records: 4, distinct: 4, needed: 32, supplied: 30, withErrors: 1, homes: 4, disputedHomes: 0, openConflicts: 0 });
    expect(q.parts).toEqual({ complete: 30 / 32, correct: 3 / 4, agreed: 1, unique: 1 });
  });

  it("counts a missing column as missing values", () => {
    const p = analyzeCsv("address,city,state,list_price\n1 Oak St,Tampa,FL,250000", TODAY);
    expect(measureQuality([p])[0]).toMatchObject({ key: "Source not given", needed: 8, supplied: 4 });
  });

  it("does not credit a source for a value another one supplied", () => {
    const p = read(line(1, "County", ",250000,3,2,1500"), line(1, "Mls"));
    expect(p.records[0].clean.zip).toBe("33602"); // Filled from the other record.
    expect(of(p, "County").supplied).toBe(7);
    expect(of(p, "Mls").supplied).toBe(8);
  });

  it("charges repeats to the source that repeats itself, and not for sharing a home", () => {
    const p = read(line(1, "County"), line(1, "County"), line(1, "County", "33602,$250k,3,2,1500"), line(1, "Mls"), line(2, "Mls"));
    expect(of(p, "County")).toMatchObject({ records: 3, distinct: 2, duplicates: 3, repeats: 2, homes: 1 });
    expect(of(p, "Mls")).toMatchObject({ records: 2, distinct: 2, duplicates: 1, repeats: 0, homes: 2 });
    expect(measureQuality([p], () => "all")[0]).toMatchObject({ records: 5, repeats: 2, homes: 2 }); // The same however it is grouped.
  });

  it("counts a conflict once for each source in it, and once overall", () => {
    const p = read(line(1, "County"), line(1, "Mls", "33602,260000,3,2,1500"), line(1, "Blog", "33602,,3,2,1500"), line(2, "County"));
    expect(of(p, "County")).toMatchObject({ homes: 2, disputedHomes: 1, openConflicts: 1 });
    expect(of(p, "Mls")).toMatchObject({ homes: 1, disputedHomes: 1, openConflicts: 1 });
    expect(of(p, "Blog")).toMatchObject({ homes: 1, disputedHomes: 0, openConflicts: 0 }); // It gave no price.
    expect(measureQuality([p], () => "all")[0].openConflicts).toBe(1);
  });

  it("clears the source a person agrees with, but not the other", () => {
    const p = read(line(1, "County"), line(1, "Mls", "33602,260000,3,2,1500"));
    const decision = { id: 1, action: "approve" as const, value: "250000", by: "Lee", at: "2026-12-25T12:00:00Z", note: null };
    for (const r of p.records) for (const i of r.issues) if (i.code === "price_conflict") i.decision = decision;
    expect(of(p, "County")).toMatchObject({ disputedHomes: 0, openConflicts: 0 });
    expect(of(p, "Mls")).toMatchObject({ disputedHomes: 1, openConflicts: 0 });
  });

  it("counts rows that cannot be used as errors, without guessing at their blanks", () => {
    const p = read(line(1, "County"), "2 Oak St,Tampa,FL", ",Tampa,FL,33602,250000,3,2,1500,County");
    expect(of(p, "Source not given")).toMatchObject({ records: 1, needed: 0, withErrors: 1, homes: 0, commonError: { label: "Columns do not line up", records: 1 } });
    expect(of(p, "County")).toMatchObject({ records: 2, needed: 16, supplied: 15, withErrors: 0, homes: 1 });
  });
});

describe("trust score", () => {
  const many = (n: number, source: string, rest?: (i: number) => string | undefined) => Array.from({ length: n }, (_, i) => line(i + 1, source, rest?.(i)));

  it("adds up to 100", () => expect(Object.values(LIMITS.quality.weights).reduce<number>((a, b) => a + b, 0)).toBe(100));

  it("is 100 only for faultless data, and is not given for a handful of records", () => {
    expect(of(read(...many(10, "County")), "County")).toMatchObject({ score: 100 });
    expect(of(read(...many(9, "County")), "County").score).toBeNull();
    const almost = of(read(...many(400, "County", (i) => (i === 0 ? "33602,250000,3,2," : undefined))), "County");
    expect(almost.score).toBe(99);
  });

  it("follows the published weights, and names what cost the most", () => {
    // Half the records have an impossible price, so 15 of the 30 points for being correct are lost.
    const q = of(read(...many(10, "County", (i) => (i < 5 ? "33602,12,3,2,1500" : undefined))), "County");
    expect(q.score).toBe(85);
    expect(weakestPart(q)).toBe("correct");
    expect(weakestPart(of(read(...many(10, "County")), "County"))).toBeNull();
  });

  it("puts the best first and those without a score last", () => {
    const p = read(...many(10, "Bad", () => "33602,12,3,2,1500"), "99 Elm St,Tampa,FL,33602,250000,3,2,1500,Tiny",
      ...Array.from({ length: 10 }, (_, i) => `${i + 1} Elm St,Tampa,FL,33602,250000,3,2,1500,Good`));
    expect(measureQuality([p]).map((q) => q.key)).toEqual(["Good", "Bad", "Tiny"]);
  });

  it("never rounds to all or nothing", () => expect([0, 0.001, 0.5, 0.999, 1].map(wholePercent)).toEqual([0, 1, 50, 99, 100]));
});

describe("several imports", () => {
  it("adds up a source across files, and does not call an update a duplicate", () => {
    const [first, second] = [read(line(1, "County"), line(2, "County")), read(line(1, "County", "33602,$250000,3,2,1500"))];
    expect(measureQuality([first, second])).toMatchObject([{ key: "County", records: 3, homes: 2, duplicates: 0, repeats: 0 }]);
    expect(measureQuality([first, second], (_, i) => String(i)).map((q) => [q.key, q.records])).toEqual([["0", 2], ["1", 1]]);
  });
});

describe("the challenge file", () => {
  const p = analyzeCsv(readFileSync("data/messy-properties.csv", "utf8"), TODAY);
  const bySource = measureQuality([p]);
  const [all] = measureQuality([p], () => "all");
  const sum = (pick: (q: (typeof bySource)[number]) => number) => bySource.reduce((n, q) => n + pick(q), 0);

  it("accounts for every record once", () => {
    expect(bySource).toHaveLength(5);
    for (const field of ["records", "distinct", "needed", "supplied", "withErrors", "duplicates", "repeats"] as const) expect(sum((q) => q[field])).toBe(all[field]);
    expect(all).toMatchObject({ records: p.totals.records, homes: p.totals.homes, duplicates: p.totals.extraRecords + p.totals.duplicatedHomes });
  });
  it("finds as many blanks as a plain look at the file does", () => {
    const [header, ...rows] = Papa.parse<string[]>(readFileSync("data/messy-properties.csv", "utf8").trim()).data;
    const needed = ["address", "city", "state", "zip", "list_price", "beds", "baths", "sqft"].map((c) => header.indexOf(c));
    expect(rows.every((r) => r.length === header.length)).toBe(true);
    expect(all.needed - all.supplied).toBe(rows.reduce((n, r) => n + needed.filter((i) => /^(n\/a|null|none|unknown|-)?$/i.test(r[i].trim())).length, 0));
  });
});
