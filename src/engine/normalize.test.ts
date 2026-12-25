import { describe, expect, it } from "vitest";
import {
  inferDateOrders, normalizeAddress, normalizeCity, normalizeDate, normalizeState, normalizeZip, parseNumber,
} from "./normalize";

describe("normalizeAddress", () => {
  it.each([
    ["1525 HICKORY LN", "1525 Hickory Ln"],
    ["1238 Ash Drive", "1238 Ash Dr"],
    ["  923   birch avenue. ", "923 Birch Ave"],
    ["12 Court Street", "12 Court St"],
    ["40 nw 5TH st", "40 NW 5th St"],
    ["9 McKinley Rd", "9 McKinley Rd"],
  ])("%s becomes %s", (raw, expected) => expect(normalizeAddress(raw)).toBe(expected));

  it.each(["", "Hickory Ln", "1525", "PO Box 12"])("refuses %j", (raw) =>
    expect(normalizeAddress(raw)).toBeNull());
});

describe("units", () => {
  it.each(["10 Oak St Apt 4b", "10 Oak St, #4B", "10 Oak Street Unit #4b", "10 oak st apt4B", "10 Oak St Apartment 4B"])(
    "%s is Unit 4B", (raw) => expect(normalizeAddress(raw)).toBe("10 Oak St Unit 4B"));
  it("keeps suites apart from units, and leaves road numbers alone", () => {
    expect(normalizeAddress("10 Oak St Suite 4")).toBe("10 Oak St Ste 4");
    expect(normalizeAddress("10 Highway 12")).toBe("10 Highway 12");
    expect(normalizeAddress("12 Aptos")).toBe("12 Aptos");
  });
});

describe("normalizeCity and normalizeState", () => {
  it("fixes casing, spacing and abbreviations", () => {
    expect(normalizeCity("KANSAS CITY ")).toBe("Kansas City");
    expect(normalizeCity("Ft Worth")).toBe("Fort Worth");
    expect(normalizeCity("St. Louis")).toBe("Saint Louis");
  });
  it("accepts codes and full names, and refuses anything else", () => {
    expect(normalizeState("tx")).toBe("TX");
    expect(normalizeState("New York")).toBe("NY");
    expect(normalizeState("ZZ")).toBeNull();
  });
});

describe("normalizeZip", () => {
  it("keeps the five digits of ZIP+4 and spreadsheet numbers", () => {
    expect(normalizeZip("75236-9363", "TX")).toEqual({ kind: "ok", zip: "75236" });
    expect(normalizeZip("76114.0", "TX")).toEqual({ kind: "ok", zip: "76114" });
  });
  it("restores a lost leading zero only where the state uses one", () => {
    expect(normalizeZip("2139", "MA")).toEqual({ kind: "ok", zip: "02139" });
    expect(normalizeZip("6416", "MO")).toEqual({ kind: "incomplete" });
  });
  it.each(["00000", "99999", "abcde", "752366"])("refuses %s", (raw) =>
    expect(normalizeZip(raw, null)).toEqual({ kind: "invalid" }));
  it("catches a ZIP from another state", () => {
    expect(normalizeZip("30301", "TX")).toEqual({ kind: "wrong_state", zip: "30301" });
  });
});

describe("parseNumber", () => {
  it.each([
    ["$144,000.0", 144000], ["2,630 sqft", 2630], ["250k", 250000], ["1.5", 1.5], ["-5", -5],
  ])("reads %s as %d", (raw, expected) => expect(parseNumber(raw)).toBe(expected));

  it.each(["", "abc", "1,44,000", "3-4", "$"])("refuses %j", (raw) =>
    expect(parseNumber(raw)).toBeNull());
});

describe("dates", () => {
  it("learns the order for each separator from unambiguous dates", () => {
    expect(inferDateOrders([
      "17-11-2026", "18-11-2026", "19-11-2026", "02-04-2026", "5/25/2026", "5/26/2026", "5/27/2026",
    ])).toEqual({
      "-": "day-first", "/": "month-first",
    });
  });
  it("learns nothing when the evidence conflicts", () => {
    expect(inferDateOrders(["17-11-2026", "18-11-2026", "19-11-2026", "11-17-2026"])).toEqual({});
  });
  it("learns nothing from one or two dates", () => {
    expect(inferDateOrders(["17-11-2026", "18-11-2026", "02-04-2026"])).toEqual({});
  });
  it("applies the learned order, and says it was assumed", () => {
    expect(normalizeDate("02-04-2026", { "-": "day-first" })).toEqual({
      kind: "assumed", date: "2026-04-02", order: "day-first",
    });
  });
  it("does not guess without evidence", () => {
    expect(normalizeDate("02-04-2026", {})).toEqual({ kind: "ambiguous" });
  });
  it("reads clear dates and refuses impossible ones", () => {
    expect(normalizeDate("2026/08/10", {})).toEqual({ kind: "ok", date: "2026-08-10" });
    expect(normalizeDate("05-05-2026", {})).toEqual({ kind: "ok", date: "2026-05-05" });
    expect(normalizeDate("2026-02-30", {})).toEqual({ kind: "unreadable" });
  });
});
