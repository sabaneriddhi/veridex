import Papa from "papaparse";
import { isPlace, type TrustedFieldName, type TrustedHome } from "./trust";

/** Column names people can read, which Veridex also recognizes if the file is imported again. */
const COLUMNS: [TrustedFieldName, string][] = [
  ["zip", "ZIP"], ["list_price", "Price"], ["property_type", "Property type"], ["beds", "Beds"], ["baths", "Baths"],
  ["sqft", "Square footage"], ["year_built", "Year built"], ["lot_sqft", "Lot size (sq ft)"],
  ["arv_estimate", "ARV estimate"], ["repair_estimate", "Repair estimate"], ["rent_estimate_monthly", "Rent estimate (monthly)"],
  ["status", "Listing status"], ["listed_date", "Listing date"], ["days_listed", "Days listed"],
];
const NAMES = new Map<string, string>([["address", "Address"], ["city", "City"], ["state", "State"], ...COLUMNS]);
const HEADERS = ["Address", "City", "State", ...COLUMNS.map(([, name]) => name), "Sources", "Records combined", "Decided by a person", "Still to decide"];

/**
 * Writes one row per home. Only trusted values are written: anything undecided is blank and named
 * in the last column. Numbers are plain and dates are year-month-day, so nothing is rounded or reinterpreted.
 */
export function homesToCsv(homes: TrustedHome[]): string {
  const rows = homes.map((home) => {
    const value = new Map(home.fields.map((f) => [f.field, f.state === "trusted" ? f.value : null]));
    const undecided = new Set<string>([
      ...home.open.map((q) => q.field), ...home.fields.filter((f) => f.state === "review").map((f) => f.field)]);
    const names = (fields: Iterable<string>) => [...fields].map((f) => NAMES.get(f)).join("; ");
    return [
      home.address, home.city, home.state, ...COLUMNS.map(([field]) => value.get(field)),
      home.sources.join("; "), home.records,
      names(home.decided.map((d) => d.field).filter((f) => isPlace(f) || home.fields.find((x) => x.field === f)?.decided)),
      names(undecided),
    ].map((cell) => (typeof cell === "string" ? inert(cell) : cell ?? ""));
  });
  // The mark at the start makes Excel read accents correctly.
  return `\uFEFF${Papa.unparse({ fields: HEADERS, data: rows }, { newline: "\r\n" })}\r\n`;
}

/** Spreadsheets run text that starts like a formula. A leading apostrophe keeps it as text. */
const inert = (text: string) => (/^\s*[=+\-@\t\r]/.test(text) ? `'${text}` : text);
