import {
  isBlank, isPlainNumber, splitUnit, normalizeUnit, normalizeAddress, normalizeCity, normalizeDate, normalizeLabel,
  normalizeState, normalizeZip, parseNumber, type DateOrders,
} from "./normalize";
import { LIMITS } from "./rules";
import type { CleanRecord, Field, Issue, IssueCode, Outcome, RawRow } from "./types";

export type Context = {
  /** ISO date treated as today, passed in so results are repeatable. */
  today: string;
  dateOrders: DateOrders;
};

const usd = (n: number) => `$${n.toLocaleString("en-US")}`;

/** Cleans one record on its own, without looking at any other record. */
export function validateRecord(raw: RawRow, ctx: Context): { clean: CleanRecord; issues: Issue[] } {
  const issues: Issue[] = [];
  const add = (
    code: IssueCode, outcome: Outcome, field: Field, value: string | number | null, reason: string,
  ) => issues.push({
    code, outcome, field, original: raw[field] ?? "", value: value === null ? null : String(value), reason,
  });

  /** Reads a numeric cell. Undefined means the column is absent or the cell is blank. */
  const readNumber = (field: Field): number | null | undefined => {
    const text = raw[field];
    if (text === undefined || isBlank(text)) return undefined;
    const n = parseNumber(text);
    if (n === null) {
      add("number_unreadable", "review", field, null, "This is not a number we can read safely.");
      return null;
    }
    if (!isPlainNumber(text.trim())) {
      add("number_format", "fixed", field, n, "Removed symbols and units.");
    }
    return n;
  };

  /** Reads a number a usable record must have, and checks that it is believable. */
  const readRequired = (
    field: Field, missing: IssueCode, implausible: IssueCode, name: string, problem: (n: number) => string | null,
  ): number | null => {
    const n = readNumber(field);
    if (n === undefined) {
      if (raw[field] !== undefined) add(missing, "review", field, null, `No ${name} was supplied.`);
      return null;
    }
    const reason = n === null ? null : problem(n);
    if (reason === null) return n;
    // The value is being thrown out, so do not also report that it was tidied up.
    const tidied = issues.findIndex((i) => i.field === field && i.code === "number_format");
    if (tidied >= 0) issues.splice(tidied, 1);
    add(implausible, "review", field, null, reason);
    return null;
  };

  const optional = (field: Field) => {
    const n = readNumber(field) ?? null;
    if (n === null || n >= 0) return n;
    add("number_unreadable", "review", field, null, "This cannot be a negative number.");
    return null;
  };

  // Location
  const addressText = raw.address ?? "";
  const street = withoutLocation(addressText, raw.city ?? "", raw.state ?? "");
  let address = normalizeAddress(street);
  const unit = normalizeUnit(raw.unit);
  let unitAdded = false;
  if (address !== null && unit !== null) {
    const written = splitUnit(address).unit;
    if (written === null) {
      address = `${address} ${unit}`;
      unitAdded = true;
    } else if (written !== unit) {
      add("address_conflict", "review", "address", null, `The address says ${written}, but the unit column says ${unit}.`);
    }
  }
  if (/,[^,]+,\s*[a-z]{2}\.?(\s+\d{5}(-\d{4})?)?\s*$/i.test(street)) {
    add("address_conflict", "review", "address", null, "The address names a different city or state from the other columns.");
  }
  if (address === null) {
    add("address_missing", "rejected", "address", null, "Without a house number and street, this cannot be tied to a home.");
  } else if (address !== addressText) {
    add("address_format", "fixed", "address", address, unitAdded ? "Added the unit from the unit column, and standardized the format." : "Standardized spacing, casing, street type and unit.");
  }

  const cityText = raw.city ?? "";
  const city = isBlank(cityText) ? null : normalizeCity(cityText);
  if (city === null) add("city_missing", "review", "city", null, "No city was supplied.");
  else if (city !== cityText) add("city_format", "fixed", "city", city, "Standardized spacing, casing and abbreviations.");

  const stateText = raw.state ?? "";
  const state = normalizeState(stateText);
  if (state === null) add("state_invalid", "review", "state", null, isBlank(stateText) ? "No state was supplied." : "This is not a US state.");
  else if (state !== stateText) add("state_format", "fixed", "state", state, "Standardized to the two-letter code.");

  let zip: string | null = null;
  if (raw.zip !== undefined) {
    if (isBlank(raw.zip)) {
      add("zip_missing", "review", "zip", null, "No ZIP was supplied.");
    } else {
      const result = normalizeZip(raw.zip, state);
      if (result.kind === "incomplete") {
        add("zip_incomplete", "review", "zip", null, "A ZIP needs five digits, and the missing part cannot be guessed safely.");
      } else if (result.kind === "invalid") {
        add("zip_invalid", "review", "zip", null, "This is not a real ZIP.");
      } else if (result.kind === "wrong_state") {
        add("zip_wrong_state", "review", "zip", null, `${result.zip} is not a ZIP used in ${state}.`);
      } else {
        zip = result.zip;
        if (zip !== raw.zip) add("zip_format", "fixed", "zip", zip, "Standardized to five digits.");
      }
    }
  }

  // Money. The after-repair estimate is read first because it helps judge the price.
  const arv = optional("arv_estimate");
  const list_price = readRequired("list_price", "price_missing", "price_implausible", "price", (n) => {
    if (n <= 0) return `A price of ${n < 0 ? "less than zero" : "zero"} is not possible.`;
    if (/^9{7,}$/.test(String(n))) return `${usd(n)} looks like a placeholder.`;
    if (n < LIMITS.price.min) return `${usd(n)} is too low to be a home's asking price.`;
    if (n > LIMITS.price.max) return `${usd(n)} is above the ${usd(LIMITS.price.max)} limit.`;
    if (arv) {
      const ratio = n / arv;
      if (ratio < LIMITS.priceToArv.min || ratio > LIMITS.priceToArv.max) {
        return `${usd(n)} is far from this home's estimated value of ${usd(arv)}.`;
      }
    }
    return null;
  });

  // Physical details
  const isHouse = /single|town|duplex|triplex|fourplex/i.test(raw.property_type ?? "");
  const beds = readRequired("beds", "beds_missing", "beds_implausible", "bedroom count", (n) =>
    n === 0 && isHouse ? "Zero bedrooms is unlikely for a house, and may mean the count was left blank."
    : Number.isInteger(n) && n >= LIMITS.beds.min && n <= LIMITS.beds.max ? null : `${n} is not a believable bedroom count.`);
  const baths = readRequired("baths", "baths_missing", "baths_implausible", "bathroom count", (n) =>
    Number.isInteger(n * 4) && n >= LIMITS.baths.min && n <= LIMITS.baths.max ? null : `${n} is not a believable bathroom count.`);
  const sqft = readRequired("sqft", "sqft_missing", "sqft_implausible", "square footage", (n) =>
    n >= LIMITS.sqft.min && n <= LIMITS.sqft.max
      ? null
      : `${n.toLocaleString("en-US")} is outside the expected ${LIMITS.sqft.min} to ${LIMITS.sqft.max.toLocaleString("en-US")} range.`);

  let year_built = optional("year_built");
  if (year_built !== null && !(Number.isInteger(year_built) && year_built >= LIMITS.oldestYearBuilt && year_built <= Number(ctx.today.slice(0, 4)) + 2)) {
    add("year_implausible", "review", "year_built", null, `${year_built} is not a believable year.`);
    year_built = null;
  }

  // Labels and dates
  const label = (field: "property_type" | "status") => {
    const text = raw[field];
    if (text === undefined || isBlank(text)) return null;
    const value = normalizeLabel(text);
    if (value !== text) add("label_format", "fixed", field, value, "Standardized spacing and casing.");
    return value;
  };
  const property_type = label("property_type");
  const status = label("status");

  let listed_date: string | null = null;
  if (raw.listed_date !== undefined && !isBlank(raw.listed_date)) {
    const result = normalizeDate(raw.listed_date, ctx.dateOrders);
    if (result.kind === "ambiguous") {
      add("date_ambiguous", "review", "listed_date", null, "Day and month could be swapped, and nothing else in the file settles it.");
    } else if (result.kind === "unreadable") {
      add("date_unreadable", "review", "listed_date", null, "This is not a date we can read safely.");
    } else {
      listed_date = result.date;
      if (result.kind === "assumed") {
        add("date_assumed", "fixed", "listed_date", listed_date, `Read as ${result.order}, like every clear date in this file written the same way.`);
      } else if (listed_date !== raw.listed_date) {
        add("date_format", "fixed", "listed_date", listed_date, "Standardized to year-month-day.");
      }
      if (listed_date > ctx.today) {
        add("date_future", "review", "listed_date", listed_date, `${listed_date} has not happened yet.`);
      }
    }
  }

  return {
    clean: {
      address, city, state, zip, property_type, beds, baths, sqft, year_built,
      lot_sqft: optional("lot_sqft"),
      list_price,
      arv_estimate: arv,
      repair_estimate: optional("repair_estimate"),
      rent_estimate_monthly: optional("rent_estimate_monthly"),
      days_listed: optional("days_listed"),
      status,
      // Source names describe the record, not the home, so tidying them is not an issue.
      source: isBlank(raw.source) ? null : normalizeLabel(raw.source ?? ""),
      listed_date,
    },
    issues,
  };
}

/** Drops a repeated ", Dallas, TX 75236" from the end of an address, only if it matches the other columns. */
function withoutLocation(address: string, city: string, state: string): string {
  const m = /^(.+?),\s*([^,]+),\s*([a-z]{2})\.?(?:\s+\d{5}(?:-\d{4})?)?\s*$/i.exec(address);
  if (!m || isBlank(city)) return address;
  const same = normalizeCity(m[2]) === normalizeCity(city) && normalizeState(m[3]) === normalizeState(state);
  return same ? m[1] : address;
}
