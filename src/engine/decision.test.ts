import { describe, expect, it } from "vitest";
import { readAnswer } from "./decision";

describe("values typed by a reviewer", () => {
  it.each([
    ["list_price", "$218,000", "218000"], ["list_price", "25000000", "25000000"], ["beds", "0", "0"], ["baths", "2.5", "2.5"],
    ["sqft", "1,850 sqft", "1850"], ["zip", " 75236 ", "75236"], ["listed_date", "5/31/2026", "2026-05-31"], ["status", "SOLD", "Sold"],
  ] as const)("reads %s %s", (field, text, value) => expect(readAnswer(field, text, "Dallas, TX")).toEqual({ value }));

  it.each([
    ["list_price", ""], ["list_price", "0"], ["list_price", "-5"], ["list_price", "about 200k"], ["list_price", "9".repeat(400)],
    ["beds", "2.5"], ["baths", "2.3"], ["year_built", "85"], ["zip", "752"], ["zip", "77001"], ["zip", "10001"],
    ["listed_date", "05/06/2026"], ["listed_date", "2026-02-30"],
  ] as const)("refuses %s %s", (field, text) => expect(readAnswer(field, text, "Dallas, TX")).toHaveProperty("error"));
});
