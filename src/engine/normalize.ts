import { LIMITS, STATE_NAMES, STATE_ZIP3 } from "./rules";

const BLANKS = new Set(["", "n/a", "na", "null", "none", "nan", "-", "--", "tbd", "unknown"]);

export const isBlank = (raw: string | undefined): boolean =>
  BLANKS.has((raw ?? "").trim().toLowerCase());

const collapse = (s: string) => s.trim().replace(/\s+/g, " ");

const SUFFIXES: Record<string, string> = {
  street: "St", st: "St", avenue: "Ave", ave: "Ave", av: "Ave", road: "Rd", rd: "Rd",
  drive: "Dr", dr: "Dr", lane: "Ln", ln: "Ln", court: "Ct", ct: "Ct",
  boulevard: "Blvd", blvd: "Blvd", place: "Pl", pl: "Pl", circle: "Cir", cir: "Cir",
  terrace: "Ter", ter: "Ter", parkway: "Pkwy", pkwy: "Pkwy", highway: "Hwy", hwy: "Hwy",
  trail: "Trl", trl: "Trl", way: "Way",
};
const DIRECTIONS = new Set(["n", "s", "e", "w", "ne", "nw", "se", "sw"]);

/** Recase only words that are all upper or all lower, so "McKinley" survives. */
function titleWord(word: string): string {
  if (/^\d/.test(word)) return word.toLowerCase();
  if (word !== word.toUpperCase() && word !== word.toLowerCase()) return word;
  return word.toLowerCase().replace(/(^|[-'])[a-z]/g, (m) => m.toUpperCase());
}

/** "Apt 4b", "apt4B", "#4B" and "Unit 4B" are the same unit. Suites are kept apart from units. */
const UNIT = /(?:^|\s)(?:(apartment|apt|unit|suite|ste)(?:\s*#\s*|\s+|(?=\d))|#\s*)([a-z0-9][a-z0-9-]*)$/i;

function readUnit(text: string): { rest: string; unit: string | null } {
  const m = UNIT.exec(text);
  if (!m) return { rest: text, unit: null };
  const kind = /^s/i.test(m[1] ?? "") ? "Ste" : "Unit";
  return { rest: text.slice(0, m.index).trim(), unit: `${kind} ${m[2].toUpperCase()}` };
}

/** Reads a separate unit column, where "4B" alone is enough. Null when blank. */
export function normalizeUnit(raw: string | undefined): string | null {
  if (isBlank(raw)) return null;
  const text = collapse(raw!.replace(/[.,]/g, " "));
  return readUnit(text).unit ?? `Unit ${text.toUpperCase()}`;
}

/** Splits "10 Oak St Unit 4B" into its street and unit. */
export function splitUnit(address: string): { street: string; unit: string | null } {
  const { rest, unit } = readUnit(address);
  return { street: rest, unit };
}

/** "1525 HICKORY LANE" becomes "1525 Hickory Ln". Null without a house number and street. */
export function normalizeAddress(raw: string): string | null {
  const { rest, unit } = readUnit(collapse(raw.replace(/[.,"\u201c\u201d]/g, " ")));
  const words = rest.split(" ");
  if (words.length < 2 || !/^\d+[a-z]?(-\d+)?$/i.test(words[0])) return null;
  if (!words.slice(1).some((w) => /[a-z]/i.test(w))) return null;

  // The suffix is the last matching word, so "12 Court St" stays "12 Court St".
  let suffixAt = -1;
  for (let i = words.length - 1; i >= 2 && suffixAt < 0; i--) {
    if (SUFFIXES[words[i].toLowerCase()]) suffixAt = i;
  }
  return words
    .map((w, i) => {
      if (i === 0) return w.toUpperCase();
      if (i === suffixAt) return SUFFIXES[w.toLowerCase()];
      if (DIRECTIONS.has(w.toLowerCase())) return w.toUpperCase();
      return titleWord(w);
    })
    .concat(unit ?? [])
    .join(" ");
}

/** Fixes spacing, casing and the abbreviations Ft, Mt and St. Spelling is handled separately. */
export function normalizeCity(raw: string): string {
  return collapse(raw)
    .split(" ")
    .map((w, i) => {
      if (i === 0 && /^ft\.?$/i.test(w)) return "Fort";
      if (i === 0 && /^mt\.?$/i.test(w)) return "Mount";
      if (i === 0 && /^st\.?$/i.test(w)) return "Saint";
      return titleWord(w);
    })
    .join(" ");
}

export function normalizeState(raw: string): string | null {
  const s = collapse(raw.replace(/\./g, ""));
  const code = s.toUpperCase();
  return code in STATE_ZIP3 ? code : (STATE_NAMES[s.toLowerCase()] ?? null);
}

export type ZipResult =
  | { kind: "ok"; zip: string }
  | { kind: "wrong_state"; zip: string }
  | { kind: "incomplete" }
  | { kind: "invalid" };

export function normalizeZip(raw: string, state: string | null): ZipResult {
  // Spreadsheets turn 01234 into 1234, and sometimes 76114 into 76114.0.
  const text = raw.trim().replace(/\.0+$/, "");
  const match = /^(\d{5})(?:-?\d{4})?$/.exec(text);
  let zip = match?.[1];
  if (!zip && /^\d{4}$/.test(text) && state && inState(`0${text}`, state)) zip = `0${text}`;
  if (!zip) return { kind: /^\d{1,4}$/.test(text) ? "incomplete" : "invalid" };
  if (zip === "00000" || zip === "99999") return { kind: "invalid" };
  return { kind: state && !inState(zip, state) ? "wrong_state" : "ok", zip };
}

function inState(zip: string, state: string): boolean {
  const zip3 = Number(zip.slice(0, 3));
  return STATE_ZIP3[state]?.some(([lo, hi]) => zip3 >= lo && zip3 <= hi) ?? true;
}

/** Reads "$144,000.0", "2,630 sqft" and "250k". Null if it is not clearly one number. */
export function parseNumber(raw: string): number | null {
  const m = /^(-?)\s*\$?\s*(-?)(\d{1,3}(?:,\d{3})+|\d+)?(\.\d+)?\s*(k|m|sq\.?\s*ft\.?|sf|square feet)?$/i.exec(
    raw.trim(),
  );
  if (!m || (!m[3] && !m[4])) return null;
  const scale = /^k$/i.test(m[5] ?? "") ? 1_000 : /^m$/i.test(m[5] ?? "") ? 1_000_000 : 1;
  const n = Number(`${m[3]?.replace(/,/g, "") ?? "0"}${m[4] ?? ""}`) * scale;
  return m[1] || m[2] ? -n : n;
}

/** True for plain numbers, including "156000.0". Anything else counts as reformatted. */
export const isPlainNumber = (raw: string): boolean => /^-?\d+(\.\d+)?$/.test(raw);

export type DateOrder = "day-first" | "month-first";
export type DateOrders = Partial<Record<string, DateOrder>>;

const SHORT_DATE = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4})$/;

/**
 * Works out, for each separator, whether the file writes day or month first,
 * using only dates that can be read one way. Thin or conflicting evidence proves nothing.
 */
export function inferDateOrders(values: string[]): DateOrders {
  const seen: Record<string, Record<DateOrder, number>> = {};
  for (const value of values) {
    const m = SHORT_DATE.exec(value.trim());
    if (!m) continue;
    const [a, b] = [Number(m[1]), Number(m[3])];
    const count = (seen[m[2]] ??= { "day-first": 0, "month-first": 0 });
    if (a > 12 && b <= 12) count["day-first"]++;
    if (b > 12 && a <= 12) count["month-first"]++;
  }
  const orders: DateOrders = {};
  for (const [separator, count] of Object.entries(seen)) {
    const { "day-first": day, "month-first": month } = count;
    if (day >= LIMITS.dateOrder.minClearDates && month === 0) orders[separator] = "day-first";
    if (month >= LIMITS.dateOrder.minClearDates && day === 0) orders[separator] = "month-first";
  }
  return orders;
}

export type DateResult =
  | { kind: "ok"; date: string }
  | { kind: "assumed"; date: string; order: DateOrder }
  | { kind: "ambiguous" }
  | { kind: "unreadable" };

export function normalizeDate(raw: string, orders: DateOrders): DateResult {
  const text = raw.trim();
  const finish = (y: number, m: number, d: number): DateResult => {
    const date = toIso(y, m, d);
    return date ? { kind: "ok", date } : { kind: "unreadable" };
  };

  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ]\d{2}:\d{2}.*)?$/.exec(text);
  if (iso) return finish(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const short = SHORT_DATE.exec(text);
  if (!short) return { kind: "unreadable" };
  const [a, b, y] = [Number(short[1]), Number(short[3]), Number(short[4])];
  if (a > 12) return finish(y, b, a);
  if (b > 12) return finish(y, a, b);
  if (a === b) return finish(y, a, b);

  const order = orders[short[2]];
  if (!order) return { kind: "ambiguous" };
  const date = order === "day-first" ? toIso(y, b, a) : toIso(y, a, b);
  return date ? { kind: "assumed", date, order } : { kind: "unreadable" };
}

function toIso(y: number, m: number, d: number): string | null {
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return date.toISOString().slice(0, 10);
}

/** "SINGLE FAMILY" and "single_family" both become "Single Family". */
export function normalizeLabel(raw: string): string {
  return collapse(raw.replace(/_/g, " ")).split(" ").map(titleWord).join(" ");
}

export function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return prev[b.length];
}
