import { LIMITS, STATE_NAMES, STATE_ZIP3 } from "./rules";

const BLANKS = new Set([
  "", "n/a", "na", "n.a.", "null", "none", "nan", "-", "--", "?", "tbd", "unknown", "missing",
  "#n/a", "#ref!", "#value!", "#name?", "#null!", // Failed spreadsheet formulas.
]);

/** Characters that take up no space, often pasted in from web pages. */
const INVISIBLE = /[\u00ad\u200b-\u200d\u2060\ufeff]/g;

export const isBlank = (raw: string | undefined): boolean =>
  BLANKS.has((raw ?? "").replace(INVISIBLE, "").trim().toLowerCase());

const collapse = (s: string) => s.replace(INVISIBLE, "").replace(/[\u2018\u2019]/g, "'").trim().replace(/\s+/g, " ");

/** How a name is compared: "Cañon City" and "Canon City", or "O'Fallon" and "O Fallon", are one place. */
export const placeKey = (name: string) => fold(name).replace(/['.-]+/g, " ").replace(/\s+/g, " ").trim();
export const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Street types and their postal abbreviations. A Map, because a word like "constructor" exists on every object. */
const SUFFIXES = new Map(Object.entries({
  St: "street st", Ave: "avenue ave av", Rd: "road rd", Dr: "drive dr", Ln: "lane ln", Ct: "court ct",
  Blvd: "boulevard blvd", Pl: "place pl", Cir: "circle cir", Ter: "terrace ter", Pkwy: "parkway pkwy",
  Hwy: "highway hwy", Trl: "trail trl", Way: "way", Sq: "square sq", Loop: "loop lp", Plz: "plaza plz",
  Cv: "cove cv", Xing: "crossing xing", Aly: "alley aly", Expy: "expressway expy", Fwy: "freeway fwy",
}).flatMap(([short, names]) => names.split(" ").map((name) => [name, short] as const)));
/** The end of a street name that is only its type, for comparing names without it. */
export const STREET_TYPE = new RegExp(` (${[...new Set(SUFFIXES.values())].join("|").toLowerCase()})$`);

const DIRECTIONS = new Set(["n", "s", "e", "w", "ne", "nw", "se", "sw"]);
const DIRECTION_NAMES = new Map([
  ["north", "N"], ["south", "S"], ["east", "E"], ["west", "W"],
  ["northeast", "NE"], ["northwest", "NW"], ["southeast", "SE"], ["southwest", "SW"],
]);
const ORDINALS = new Map(
  ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"]
    .map((name, i) => [name, ["1st", "2nd", "3rd"][i] ?? `${i + 1}th`]));
/** Written both ways at the start of a street name. */
const SHORT_NAMES = new Map([["saint", "St"], ["mount", "Mt"], ["fort", "Ft"]]);

/** Recase only words that are all upper or all lower, so "McKinley" survives. */
function titleWord(word: string): string {
  if (/^\d/.test(word)) return word.toLowerCase();
  if (word !== word.toUpperCase() && word !== word.toLowerCase()) return word;
  // A letter after an apostrophe is a capital in "O'Brien", but not in "Martha's".
  return word.toLowerCase().replace(/(^|-|'(?=\p{L}{2}))\p{L}/gu, (m) => m.toUpperCase());
}

/** "Apt 4b", "apt4B", "#4B" and "Unit 4B" are the same unit. Suites are kept apart from units. */
const UNIT = /(?:^|\s)(?:(apartment|apt|unit|suite|ste)(?:\s*#\s*|\s+|(?=\d))|#\s*)([a-z0-9][a-z0-9-]*)$/i;

function readUnit(text: string): { rest: string; unit: string | null } {
  const m = UNIT.exec(text);
  if (!m) return { rest: text, unit: null };
  const kind = /^s/i.test(m[1] ?? "") ? "Ste" : "Unit";
  return { rest: text.slice(0, m.index).trim(), unit: `${kind} ${m[2].toUpperCase().replace(/^(\d+)-([A-Z])$/, "$1$2")}` }; // "4-B" is "4B".
}

/** Reads a separate unit column, where "4B" alone is enough. Null when blank. */
export function normalizeUnit(raw: string | undefined): string | null {
  if (isBlank(raw)) return null;
  const text = collapse(raw!.replace(/[.,]/g, " "));
  return readUnit(text).unit ?? readUnit(`Unit ${text}`).unit ?? `Unit ${text.toUpperCase()}`;
}

/** Splits "10 Oak St Unit 4B" into its street and unit. */
export function splitUnit(address: string): { street: string; unit: string | null } {
  const { rest, unit } = readUnit(address);
  return { street: rest, unit };
}

/** "10A", "10-12" and the grid numbers used in Wisconsin and Utah, such as "W204N11912". Zero is not a house number. */
const HOUSE = /^(?!0+(?:$|\D))(?:\d+[a-z]?(?:-\d+)?|[nsew]\d+[nsew]\d+)$/i;

/** "1525 HICKORY LANE" becomes "1525 Hickory Ln". Null without a house number and street. */
export function normalizeAddress(raw: string): string | null {
  const text = raw
    .replace(/\b([NS])\.([EW])\b\.?/gi, "$1$2") // N.W.
    .replace(/[.,"\u201c\u201d]/g, " ")
    .replace(/\u00bd/g, " 1/2");
  const { rest, unit } = readUnit(collapse(text));
  const words = rest
    .replace(/^([nsew]\d+) (?=[nsew]\d+ )/i, "$1")
    .replace(/^(\d+)-([a-z]) /i, "$1$2 ")
    .split(" ");
  if (words.length < 2 || !HOUSE.test(words[0])) return null;
  if (!words.slice(1).some((w) => /\p{L}/u.test(w))) return null;

  const lower = words.map((w) => w.toLowerCase());
  // The suffix is the last matching word, so "12 Court St" stays "12 Court St".
  let suffixAt = -1;
  for (let i = words.length - 1; i >= 2 && suffixAt < 0; i--) if (SUFFIXES.has(lower[i])) suffixAt = i;
  // The type comes first in "Avenue A" and "Highway 50".
  if (suffixAt < 0 && SUFFIXES.has(lower[1]) && /^(\d+|[a-z])$/.test(lower[2] ?? "")) suffixAt = 1;

  const short = [...words];
  // "North Oak St" is "N Oak St", but "North St" is a street called North, and West Virginia is one name.
  const leads = words.length > 2 && suffixAt !== 2 && DIRECTION_NAMES.has(lower[1]) && !/^(virginia|carolina|dakota)$/.test(lower[2]);
  if (leads) short[1] = DIRECTION_NAMES.get(lower[1])!;
  const last = words.length - 1;
  if (suffixAt > 0 && last > suffixAt && DIRECTION_NAMES.has(lower[last])) short[last] = DIRECTION_NAMES.get(lower[last])!;
  const name = leads || (DIRECTIONS.has(lower[1]) && suffixAt !== 2) ? 2 : 1;
  if (suffixAt === name + 1) short[name] = ORDINALS.get(lower[name]) ?? short[name];
  else if (name < last) short[name] = SHORT_NAMES.get(lower[name]) ?? short[name];

  return short
    .map((w, i) => {
      if (i === 0) return w.toUpperCase();
      if (i === suffixAt) return SUFFIXES.get(lower[i])!;
      if (DIRECTIONS.has(w.toLowerCase())) return w.toUpperCase();
      return titleWord(w);
    })
    .concat(unit ?? [])
    .join(" ");
}

/** Fixes spacing, casing and the abbreviations Ft, Mt, St and N, S, E or W. Spelling is handled separately. */
export function normalizeCity(raw: string): string {
  const compass: Record<string, string> = { n: "North", s: "South", e: "East", w: "West" };
  const words = collapse(raw.replace(/\b(st|ft|mt|[nsew])\.(?=[^\s.]{2})/gi, "$1. ").replace(/[\s,]+$/, "")).split(" ");
  return words
    .map((w, i) => {
      if (i === 0 && /^ft\.?$/i.test(w)) return "Fort";
      if (i === 0 && words.length > 1 && /^[nsew]\.?$/i.test(w)) return compass[w[0].toLowerCase()];
      if (/^mt\.?$/i.test(w)) return "Mount";
      if (/^st\.?$/i.test(w) && (i === 0 || i < words.length - 1)) return "Saint";
      return titleWord(w);
    })
    .join(" ");
}

export function normalizeState(raw: string): string | null {
  const s = collapse(raw.replace(/\./g, ""));
  const code = s.toUpperCase();
  if (Object.hasOwn(STATE_ZIP3, code)) return code;
  return Object.hasOwn(STATE_NAMES, s.toLowerCase()) ? STATE_NAMES[s.toLowerCase()] : null;
}

export type ZipResult =
  | { kind: "ok"; zip: string }
  | { kind: "wrong_state"; zip: string }
  | { kind: "incomplete" }
  | { kind: "invalid" };

export function normalizeZip(raw: string, state: string | null): ZipResult {
  // Spreadsheets turn 01234 into 1234, and sometimes 76114 into 76114.0.
  const text = collapse(raw).replace(/\.0+$/, "");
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
    collapse(raw),
  );
  if (!m || (!m[3] && !m[4])) return null;
  // Scaled as text, because 2.01 * 1,000,000 is not exactly 2,010,000 in floating point.
  const zeros = /^k$/i.test(m[5] ?? "") ? 3 : /^m$/i.test(m[5] ?? "") ? 6 : 0;
  const n = Number(`${m[3]?.replace(/,/g, "") ?? "0"}${m[4] ?? ""}e${zeros}`);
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
export function inferDateOrders(values: string[], minClear: number = LIMITS.dateOrder.minClearDates): DateOrders {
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
    if (day >= minClear && month === 0) orders[separator] = "day-first";
    if (month >= minClear && day === 0) orders[separator] = "month-first";
  }
  return orders;
}

/**
 * Sources often format dates differently, so an order seen in the file is used for a source only if
 * at least one clear date of its own agrees. A source with enough clear dates speaks for itself.
 */
export function dateOrdersBySource(dates: { source: string; value: string }[]): Map<string, DateOrders> {
  const inFile = inferDateOrders(dates.map((d) => d.value));
  return new Map([...Map.groupBy(dates, (d) => d.source)].map(([source, own]) => {
    const values = own.map((d) => d.value);
    const hints = inferDateOrders(values, 1);
    const agreed = Object.entries(inFile).filter(([separator, order]) => hints[separator] === order);
    return [source, { ...Object.fromEntries(agreed), ...inferDateOrders(values) }];
  }));
}

export type DateResult =
  | { kind: "ok"; date: string }
  | { kind: "assumed"; date: string; order: DateOrder }
  | { kind: "ambiguous" }
  | { kind: "unreadable" };

export function normalizeDate(raw: string, orders: DateOrders): DateResult {
  const text = collapse(raw);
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
  if (y < LIMITS.oldestListing) return null; // 1900-01-01 and 1970-01-01 are what software writes for "no date".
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
