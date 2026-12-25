import { readFileSync } from "node:fs";
import Papa from "papaparse";
import { describe, expect, it } from "vitest";
import { analyzeCsv } from "./analyze";
import type { IssueCode, Preview } from "./types";

const TODAY = "2026-12-24";
const HEADER = "record_id,id,address,city,state,zip,beds,baths,sqft,list_price,source,listed_date";
const analyze = (...rows: string[]) => analyzeCsv([HEADER, ...rows].join("\n"), TODAY);
const codes = (p: Preview, i = 0) => p.records[i].issues.map((x) => `${x.code}:${x.outcome}`);

const home = (o: Partial<Record<string, string>> = {}) => {
  const v = {
    record_id: "R1", id: "P1", address: "10 Oak St", city: "Dallas", state: "TX", zip: "75236",
    beds: "3", baths: "2", sqft: "1500", list_price: "200000", source: "LEGACY", listed_date: "2026-01-05", ...o,
  };
  return HEADER.split(",").map((k) => v[k as keyof typeof v]).join(",");
};

describe("single records", () => {
  it("leaves a good record alone", () => {
    const p = analyze(home());
    expect(p.records[0]).toMatchObject({ status: "clean", issues: [], row: 2 });
  });

  it("treats a missing ZIP and a $12 price as different problems", () => {
    expect(codes(analyze(home({ zip: "" })))).toEqual(["zip_missing:review"]);
    expect(codes(analyze(home({ list_price: "12" })))).toEqual(["price_implausible:review"]);
  });

  it("never passes on a value it does not believe", () => {
    const { clean } = analyze(home({ list_price: "9999999", sqft: "120", zip: "6416" })).records[0];
    expect(clean).toMatchObject({ list_price: null, sqft: null, zip: null });
  });

  it("does not mistake a real $999,999 price for a placeholder", () => {
    expect(analyze(home({ list_price: "999999" })).records[0].status).toBe("clean");
  });

  it("flags a listing date in the future", () => {
    expect(codes(analyze(home({ listed_date: "2026-12-26" })))).toEqual(["date_future:review"]);
  });

  it("rejects a record without a street address but keeps it visible", () => {
    const p = analyze(home({ address: "" }), home());
    expect(p.totals).toMatchObject({ records: 2, homes: 1, rejected: 1 });
    expect(p.records[0].issues[0].code).toBe("address_missing");
  });

  it("rejects a row whose columns have shifted", () => {
    const p = analyze(home({ list_price: "$200,000" }));
    expect(codes(p)).toEqual(["row_misaligned:rejected"]);
  });
});

describe("matching", () => {
  it("matches homes despite formatting, and never by ID", () => {
    const p = analyze(
      home({ address: "10 OAK STREET", city: "dallas " }),
      home({ id: "P9" }),
      home({ address: "77 Elm Ct" }), // same ID and same details, different home
    );
    expect(p.totals).toMatchObject({ homes: 2, duplicatedHomes: 1, extraRecords: 1 });
    expect(p.records[0].duplicateRows).toEqual([3]);
    expect(p.records[2].duplicateRows).toEqual([]);
    expect(p.notices[0]).toMatch(/^1 property ID is used by more than one home/);
  });

  it("does not merge the same address in two cities", () => {
    expect(analyze(home(), home({ city: "Houston", zip: "77098" })).totals.homes).toBe(2);
  });

  it("flags near-identical addresses without merging them", () => {
    const p = analyze(home({ address: "10 Willow St" }), home({ address: "10 Wilow St" }));
    expect(p.totals.homes).toBe(2);
    expect(codes(p)).toEqual(["possible_duplicate:review"]);
    expect(codes(p, 1)).toEqual(["possible_duplicate:review"]);
  });

  it("does not confuse neighbours or numbered streets", () => {
    const p = analyze(home({ address: "10 5th St" }), home({ address: "10 6th St" }), home({ address: "12 5th St" }));
    expect(p.totals).toMatchObject({ homes: 3, review: 0 });
  });
});

describe("comparing records of the same home", () => {
  it("fills a gap when the others agree, and says where from", () => {
    const { clean, issues } = analyze(home({ beds: "" }), home(), home({ source: "Partner Feed" })).records[0];
    expect(clean.beds).toBe(3);
    expect(issues[0]).toMatchObject({ code: "beds_missing", outcome: "filled", value: "3" });
    expect(issues[0].reason).toContain("rows 3, 4");
  });

  it("does not fill a gap when the others disagree", () => {
    const p = analyze(home({ list_price: "" }), home(), home({ list_price: "210000" }));
    expect(p.records[0].clean.list_price).toBeNull();
    expect(codes(p)).toEqual(["price_missing:review"]);
    expect(codes(p, 1)).toEqual(["price_conflict:review"]);
  });

  it("does not treat an impossible price as a disagreement", () => {
    const p = analyze(home({ list_price: "1200" }), home());
    expect(codes(p)).toEqual(["price_implausible:filled"]);
    expect(p.records[1].status).toBe("clean");
  });

  it("does not complete a partial ZIP with one that contradicts it", () => {
    expect(codes(analyze(home({ zip: "7711" }), home()))).toEqual(["zip_incomplete:review"]);
    expect(codes(analyze(home({ zip: "7523" }), home()))).toEqual(["zip_incomplete:filled"]);
  });
});

describe("city spelling", () => {
  const many = ["1 A St", "2 B St", "3 C St"].map((address) => home({ address }));
  it("corrects a typo when the file has clear evidence", () => {
    const p = analyze(home({ city: "Dalas" }), ...many);
    expect(p.records[0].clean.city).toBe("Dallas");
    expect(codes(p)).toEqual(["city_spelling:fixed"]);
  });
  it("asks a person when the ZIP points somewhere else", () => {
    const p = analyze(home({ city: "Dalas", zip: "79901" }), ...many);
    expect(p.records[0].clean.city).toBe("Dalas");
    expect(codes(p)).toEqual(["city_unrecognized:review"]);
  });
  it("uses the record's own ZIP when the file is small", () => {
    expect(analyze(home({ city: "Dalas" })).records[0].clean.city).toBe("Dallas");
  });
  it("never changes one real city into another", () => {
    const allen = ["1 A St", "2 B St", "3 C St"].map((address) => home({ address, city: "Allen", zip: "75013" }));
    expect(analyze(home({ city: "Allen", zip: "" }), ...allen).records[0].clean.city).toBe("Allen");
    const garwood = ["1 A St", "2 B St", "3 C St"].map((address) => home({ address, city: "Garwood", zip: "" }));
    expect(analyze(home({ city: "Harwood", zip: "" }), ...garwood).records[0].clean.city).toBe("Harwood");
  });
});

describe("same address, different details", () => {
  it("asks a person, and copies nothing between records that may be separate units", () => {
    const p = analyze(home({ beds: "3", sqft: "1500", baths: "" }), home({ beds: "5", sqft: "3200", baths: "4" }));
    expect(codes(p)).toEqual(["baths_missing:review", "detail_conflict:review", "detail_conflict:review"]);
    expect(p.records[0].clean.baths).toBeNull();
  });
  it("still fills other gaps when only the price is disputed", () => {
    const p = analyze(home({ beds: "", list_price: "210000" }), home());
    expect(codes(p)).toEqual(["beds_missing:filled", "price_conflict:review"]);
  });
});

describe("apartments and units", () => {
  it("matches one unit written three ways", () => {
    const p = analyze(home({ address: "10 Oak St Apt 4" }), home({ address: "10 Oak St #4" }), home({ address: "10 Oak Street Unit 4" }));
    expect(p.totals.homes).toBe(1);
  });
  it("never merges or flags different units", () => {
    const p = analyze(home({ address: "10 Oak St Apt A" }), home({ address: "10 Oak St Apt B" }));
    expect(p.totals).toMatchObject({ homes: 2, review: 0 });
  });
  it("uses a separate unit column", () => {
    const p = analyzeCsv("address,unit,city,state,list_price\n10 Oak St,1,Dallas,TX,200000\n10 Oak St,2,Dallas,TX,350000", TODAY);
    expect(p.totals).toMatchObject({ homes: 2, review: 0 });
    expect(p.records[0].clean.address).toBe("10 Oak St Unit 1");
  });
  it("flags a unit column that contradicts the address", () => {
    const p = analyzeCsv("address,unit,city,state,list_price\n10 Oak St Apt 1,2,Dallas,TX,200000", TODAY);
    expect(codes(p)).toContain("address_conflict:review");
  });
  it("asks when one record has no unit, or an unlabeled one", () => {
    const p = analyze(home(), home({ address: "10 Oak St Apt 4" }), home({ address: "10 Oak St 4" }));
    expect(p.totals.homes).toBe(3);
    expect(codes(p)).toEqual(["unit_missing:review"]);
    expect(codes(p, 2)).toEqual(["possible_duplicate:review"]);
  });
});

describe("prices that cannot be real", () => {
  it.each(["0", "$0.00", "-200000", "$-5", "200.000"])("%s is refused", (list_price) => {
    const p = analyze(home({ list_price }));
    expect(p.records[0].clean.list_price).toBeNull();
    expect(codes(p)).toEqual(["price_implausible:review"]);
  });
  it.each(["(200000)", "call", "2E+05"])("%s is not guessed at", (list_price) => {
    expect(codes(analyze(home({ list_price }), home()))).toEqual(["number_unreadable:review"]);
  });
  it("questions zero bedrooms in a house", () => {
    const p = analyzeCsv("address,city,state,list_price,beds,property_type\n10 Oak St,Dallas,TX,200000,0,Single Family", TODAY);
    expect(codes(p)).toEqual(["beds_implausible:review"]);
  });
});

describe("city and ZIP together", () => {
  it.each([["77098", "Houston"], ["76148", "Fort Worth"]])("catches %s used for Dallas", (zip, actual) => {
    const { clean, issues } = analyze(home({ zip })).records[0];
    expect(clean.zip).toBeNull();
    expect(issues).toMatchObject([{ code: "zip_wrong_city", outcome: "review", reason: `${zip} is in ${actual}, not Dallas.` }]);
  });
  it("accepts a suburb that shares a neighbour's ZIP", () => {
    expect(analyze(home({ city: "Watauga", zip: "76148" })).records[0].status).toBe("clean");
  });
  it("replaces the wrong ZIP only when the home's other records agree", () => {
    expect(codes(analyze(home({ zip: "77098" }), home()))).toEqual(["zip_wrong_city:filled"]);
  });
});

describe("exact copies", () => {
  it("counts them once and asks about them once", () => {
    const p = analyze(home({ zip: "" }), home({ zip: "" }), home({ zip: "" }));
    expect(p.totals).toMatchObject({ records: 3, homes: 1, duplicatedHomes: 0, copiedRows: 2, review: 1 });
    expect(codes(p, 1)).toEqual(["duplicate_row:fixed"]);
    expect(p.notices).toEqual(["2 rows are exact copies of another row and are counted once."]);
  });
  it("does not let copies act as evidence", () => {
    const copy = home({ address: "9 Elm St", listed_date: "17-11-2026" });
    expect(codes(analyze(home({ listed_date: "02-04-2026" }), copy, copy, copy))).toEqual(["date_ambiguous:review"]);
  });
});

describe("blank and shifted cells", () => {
  it("reports every blank a record needs", () => {
    const p = analyze(home({ city: "", state: "", zip: " ", beds: "N/A", baths: "-", sqft: "null", list_price: "", listed_date: "" }));
    expect(codes(p).sort()).toEqual([
      "baths_missing:review", "beds_missing:review", "city_missing:review", "price_missing:review",
      "sqft_missing:review", "state_invalid:review", "zip_missing:review",
    ]);
  });
  it("reads commas inside quotes", () => {
    const { clean } = analyze(home({ address: '"10 Oak St, Apt 4"', list_price: '"$200,000"' })).records[0];
    expect(clean).toMatchObject({ address: "10 Oak St Unit 4", list_price: 200000 });
  });
  it("rejects an unquoted comma even when the last cell is blank", () => {
    expect(codes(analyze(home({ list_price: "$200,000", listed_date: "" })))).toEqual(["row_misaligned:rejected"]);
  });
  it("rejects a row that is cut short, without affecting the others", () => {
    const p = analyze("R1,P1,10 Oak St,Dallas,TX", home());
    expect(p.records.map((r) => r.status)).toEqual(["rejected", "clean"]);
  });
  it("trims a full address only when it matches the other columns", () => {
    expect(analyze(home({ address: '"10 Oak St, Dallas, TX 75236"' })).records[0].clean.address).toBe("10 Oak St");
    expect(codes(analyze(home({ address: '"10 Oak St, Houston, TX 77098"' })))).toContain("address_conflict:review");
  });
});

describe("files that cannot be read", () => {
  it.each([
    ["", "empty"],
    [HEADER, "no records"],
    ["name,phone\nA,1", "no column for: address, city, state, list_price"],
    [`${HEADER}\n"R1,P1`, "quotation mark"],
    ["PK\u0003\u0004abc", "Excel"],
    [`${HEADER}\nR1\0`, "binary data"],
  ])("explains why (%#)", (text, message) => expect(() => analyzeCsv(text, TODAY)).toThrow(message));

  it("limits the number of records", () => {
    expect(() => analyze(...Array.from({ length: 3001 }, () => home()))).toThrow("The limit is 3,000");
  });
});

describe("files laid out differently", () => {
  it("accepts other column names, delimiters, a BOM and blank lines", () => {
    const p = analyzeCsv(
      "\uFEFFStreet Address;City;State;Zip Code;Price;Bedrooms;Agent\r\n\r\n10 Oak St;Dallas;TX;75236;$200,000;3;Kim\r\n",
      TODAY,
    );
    expect(p.records[0]).toMatchObject({ row: 3, clean: { list_price: 200000, beds: 3, zip: "75236" } });
    expect(p.notices).toEqual([
      "This file has no column for: baths, sqft.",
      "Columns not recognized and left out: Agent.",
    ]);
  });
});

describe("the challenge files", () => {
  const messy = analyzeCsv(readFileSync("data/messy-properties.csv", "utf8"), TODAY);
  const cleanText = readFileSync("data/properties.csv", "utf8");

  it("finds the homes and sorts the records", () => {
    expect(messy.totals).toEqual({
      records: 187, homes: 120, duplicatedHomes: 30, extraRecords: 67, copiedRows: 0,
      clean: 11, fixed: 115, review: 61, rejected: 0,
    });
  });

  // Counted separately with a Python script before this engine was written.
  it.each<[IssueCode, number, number]>([
    ["zip_missing", 12, 8], ["zip_incomplete", 15, 12], ["beds_missing", 20, 12], ["baths_missing", 21, 12],
    ["sqft_missing", 6, 2], ["sqft_implausible", 10, 5], ["price_implausible", 10, 5],
    ["price_conflict", 9, 9], ["date_future", 3, 3], ["date_assumed", 39, 0], ["date_format", 95, 0],
    ["city_spelling", 5, 0],
  ])("%s: %i records, %i left for a person", (code, records, review) => {
    expect(messy.issues.find((i) => i.code === code)).toMatchObject({ records, review });
  });

  it("finds no city and ZIP mismatches, exact copies or unit problems in it", () => {
    const found = messy.issues.map((i) => i.code);
    for (const code of ["zip_wrong_city", "zip_wrong_state", "duplicate_row", "unit_missing", "detail_conflict"]) {
      expect(found).not.toContain(code);
    }
  });

  it("raises no false alarms on the clean file", () => {
    expect(analyzeCsv(cleanText, TODAY).totals).toMatchObject({ records: 30, homes: 30, clean: 30 });
  });

  it("agrees with the clean file on every value it keeps, except disputed prices", () => {
    const answers = new Map(
      Papa.parse<Record<string, string>>(cleanText, { header: true, skipEmptyLines: true })
        .data.map((r) => [`${r.address}|${r.city}`, r]),
    );
    const wrong: string[] = [];
    let compared = 0;
    let filled = 0;
    for (const { row, clean, issues } of messy.records) {
      const answer = answers.get(`${clean.address}|${clean.city}`);
      if (!answer) continue;
      const disputed = issues.some((i) => i.code === "price_conflict");
      filled += issues.filter((i) => i.outcome === "filled").length;
      for (const field of ["zip", "beds", "baths", "sqft", "year_built", "list_price"] as const) {
        if (clean[field] === null || (field === "list_price" && disputed)) continue;
        compared++;
        if (Number(clean[field]) !== Number(answer[field])) wrong.push(`row ${row} ${field}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(filled).toBe(38);
    expect(compared).toBeGreaterThan(500);
  });
});
