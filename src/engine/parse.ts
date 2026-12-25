import Papa from "papaparse";
import { FIELDS, type RawRow } from "./types";

export const MAX_ROWS = 3_000;

export class ImportError extends Error {}

type Column = keyof RawRow;

/** Other names each column may arrive under. Matching ignores case, spaces and punctuation. */
const ALIASES: Partial<Record<Column, string[]>> = {
  record_id: ["recordnumber"],
  id: ["propertyid"],
  address: ["streetaddress", "street", "propertyaddress", "address1", "addressline1"],
  unit: ["unitnumber", "unitno", "apt", "aptnumber", "aptno", "apartment", "suite", "address2", "addressline2"],
  city: ["town"],
  zip: ["zipcode", "postalcode", "postcode"],
  property_type: ["type", "hometype"],
  beds: ["bedrooms", "bed", "br"],
  baths: ["bathrooms", "bath", "ba"],
  sqft: ["squarefeet", "squarefootage", "livingarea"],
  year_built: ["built", "yearbuilt"],
  lot_sqft: ["lotsize", "lotsqft", "lotsizesqft"],
  list_price: ["price", "listingprice", "askingprice", "listprice"],
  arv_estimate: ["arv"],
  repair_estimate: ["repairs", "repaircost"],
  rent_estimate_monthly: ["rent", "monthlyrent", "rentestimate"],
  days_listed: ["daysonmarket", "dom"],
  listed_date: ["listdate", "datelisted", "listingdate"],
  source: ["datasource", "feed"],
  status: ["listingstatus"],
};
const REQUIRED: Column[] = ["address", "city", "state", "list_price"];

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export type ParsedRow = { row: number; cells: string[]; raw: RawRow; misaligned: boolean; fingerprint: string };
export type ParsedFile = { headers: string[]; rows: ParsedRow[]; columns: Set<Column>; ignored: string[] };

export function parseCsv(text: string): ParsedFile {
  if (text.startsWith("PK\u0003\u0004")) {
    throw new ImportError("This looks like an Excel workbook. Save it as CSV and upload that file.");
  }
  if (text.includes("\0")) throw new ImportError("This file contains binary data. Save it as a plain CSV and try again.");
  const { data, errors } = Papa.parse<string[]>(text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"), // Files joined together can mix line endings.
    { skipEmptyLines: false });
  const badQuote = errors.find((e) => e.type === "Quotes");
  if (badQuote) {
    throw new ImportError(
      `A quotation mark near row ${(badQuote.row ?? 0) + 1} is misplaced or never closed, so this file cannot be read safely.`,
    );
  }

  const lines = data
    .map((cells, i) => ({ cells, row: i + 1 }))
    .filter(({ cells }) => cells.some((c) => c.trim() !== ""));
  if (lines.length === 0) throw new ImportError("This file is empty.");

  const headers = lines[0].cells;
  const mapping = mapHeaders(headers);
  const columns = new Set(mapping.filter((c): c is Column => c !== null));
  const missing = REQUIRED.filter((c) => !columns.has(c));
  if (missing.length > 0) {
    throw new ImportError(`This file has no column for: ${missing.join(", ")}.`);
  }
  if (lines.length === 1) throw new ImportError("This file has column names but no records.");
  if (lines.length - 1 > MAX_ROWS) {
    throw new ImportError(
      `This file has ${(lines.length - 1).toLocaleString("en-US")} records. The limit is ${MAX_ROWS.toLocaleString("en-US")} per file.`,
    );
  }

  const rows = lines.slice(1).map(({ cells, row }) => {
    const raw: RawRow = {};
    mapping.forEach((column, i) => {
      if (column) raw[column] = cells[i] ?? "";
    });
    return {
      row, cells, raw,
      // Even one spare blank cell can mean an unquoted comma pushed the values sideways.
      misaligned: cells.length !== headers.length,
      fingerprint: JSON.stringify(cells.map((c) => c.trim())),
    };
  });
  const ignored = headers.filter((h, i) => mapping[i] === null && h.trim() !== "");
  return { headers, rows, columns, ignored };
}

/** Exact names win over aliases, and each column is used once. */
function mapHeaders(headers: string[]): (Column | null)[] {
  const known: Column[] = ["record_id", "id", "unit", ...FIELDS];
  const names = headers.map(squash);
  const result: (Column | null)[] = headers.map(() => null);
  const claim = (column: Column, candidates: string[]) => {
    if (result.includes(column)) return;
    const at = names.findIndex((n, i) => result[i] === null && candidates.includes(n));
    if (at >= 0) result[at] = column;
  };
  for (const c of known) claim(c, [squash(c)]);
  for (const c of known) claim(c, ALIASES[c] ?? []);
  return result;
}
