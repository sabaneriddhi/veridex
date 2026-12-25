import { cityOfZip, isKnownCity, similarKnownCity, zipFitsCity } from "./geography";
import { editDistance, fold, placeKey, splitUnit, STREET_TYPE } from "./normalize";
import { LIMITS } from "./rules";
import { conflictIssue, findConflicts, listed, mayBeSeparateUnits } from "./trust";
import type { CleanRecord, Field, Issue, IssueCode } from "./types";

export type Working = { row: number; clean: CleanRecord; issues: Issue[]; usable: boolean };

/**
 * Corrects a city typo only with evidence: the record's own ZIP belongs to a city one letter away,
 * or that spelling is far more common in the file and the ZIP does not object.
 * A name that is a real city in that state is never changed.
 */
export function correctCitySpelling(records: Working[]): void {
  const places = new Map<string, { city: string; state: string; count: number; zip3: Set<string> }>();
  for (const { clean } of records) {
    if (!clean.city || !clean.state) continue;
    const key = `${clean.city}|${clean.state}`;
    const place = places.get(key) ?? { city: clean.city, state: clean.state, count: 0, zip3: new Set<string>() };
    place.count++;
    if (clean.zip) place.zip3.add(clean.zip.slice(0, 3));
    places.set(key, place);
  }
  const all = [...places.values()];
  const { minCount, minRatio, minLength } = LIMITS.citySpelling;
  const corrections = new Map<string, string>();
  for (const [key, place] of places) {
    if (isKnownCity(place.city, place.state)) continue;
    const matches = all.filter((other) =>
      other.state === place.state && other.city !== place.city && place.city.length >= minLength &&
      other.count >= minCount && other.count >= place.count * minRatio &&
      editDistance(place.city.toLowerCase(), other.city.toLowerCase()) === 1 &&
      (place.zip3.size === 0 || other.zip3.size === 0 || [...place.zip3].some((z) => other.zip3.has(z))));
    if (matches.length === 1) corrections.set(key, matches[0].city);
  }

  for (const { clean, issues } of records) {
    if (!clean.city || !clean.state || isKnownCity(clean.city, clean.state)) continue;
    const zipCity = clean.zip && cityOfZip(clean.zip, clean.state);
    const byZip = zipCity && clean.city.length >= minLength &&
      editDistance(clean.city.toLowerCase(), zipCity.toLowerCase()) === 1 ? zipCity : null;
    const better = byZip ?? corrections.get(`${clean.city}|${clean.state}`);
    if (!better) {
      const similar = clean.city.length >= minLength && similarKnownCity(clean.city, clean.state);
      if (similar) {
        issues.push({
          code: "city_unrecognized", outcome: "review", field: "city", original: clean.city, value: null,
          reason: `This may be a misspelling of ${similar}, but nothing else in the file confirms it.`,
        });
      }
      continue;
    }
    const formatted = issues.findIndex((i) => i.code === "city_format");
    const original = formatted >= 0 ? issues.splice(formatted, 1)[0].original : clean.city;
    issues.push({
      code: "city_spelling", outcome: "fixed", field: "city", original, value: better,
      reason: byZip
        ? `One letter away from ${better}, which is where ZIP ${clean.zip} is.`
        : `One letter away from ${better}, which is far more common in this file.`,
    });
    clean.city = better;
  }
}

/** A real ZIP from the wrong part of the state is dropped, because the city and ZIP cannot both be right. */
export function checkZipAgainstCity(records: Working[]): void {
  for (const { clean, issues } of records) {
    const { zip, city, state } = clean;
    if (!zip || !city || !state || zipFitsCity(zip, city, state)) continue;
    const formatted = issues.findIndex((i) => i.code === "zip_format");
    const original = formatted >= 0 ? issues.splice(formatted, 1)[0].original : zip;
    const actual = cityOfZip(zip, state);
    issues.push({
      code: "zip_wrong_city", outcome: "review", field: "zip", original, value: null,
      reason: actual ? `${zip} is in ${actual}, not ${city}.` : `${zip} is not near ${city}.`,
    });
    clean.zip = null;
  }
}

/** Identifies a home by its full address. Null without one, because then a person has to place the record. */
export function homeKey({ address, city, state }: CleanRecord): string | null {
  return address && city && state ? `${fold(address)}|${placeKey(city)}|${state.toLowerCase()}` : null;
}

/** Two records are the same home only if address, city and state all match. IDs are never used. */
export function groupByHome(records: Working[]): Map<string, Working[]> {
  const homes = new Map<string, Working[]>();
  for (const record of records) {
    if (!record.usable || !record.clean.address) continue;
    // Without a full location, a record stays on its own until a person places it.
    const key = homeKey(record.clean) ?? `row ${record.row}`;
    const home = homes.get(key);
    if (home) home.push(record);
    else homes.set(key, [record]);
  }
  return homes;
}

const FILLABLE: Partial<Record<IssueCode, "zip" | "list_price" | "beds" | "baths" | "sqft">> = {
  zip_missing: "zip", zip_incomplete: "zip", zip_wrong_state: "zip",
  zip_invalid: "zip", zip_wrong_city: "zip",
  price_missing: "list_price", price_implausible: "list_price",
  beds_missing: "beds", beds_implausible: "beds",
  baths_missing: "baths", baths_implausible: "baths",
  sqft_missing: "sqft", sqft_implausible: "sqft",
};

/**
 * Compares records of one home: flags disagreements, then fills gaps the others agree on.
 * If physical details disagree they may be separate units, so nothing is copied between them.
 */
export function reconcileHome(records: Working[]): void {
  if (records.length < 2) return;
  const conflicts = findConflicts(records);
  for (const conflict of conflicts) {
    for (const { clean, issues } of records) {
      const value = clean[conflict.field];
      if (value !== null) issues.push(conflictIssue(conflict, value, "Records at this address"));
    }
  }
  const sameHome = !mayBeSeparateUnits(conflicts);
  const agreed = new Map<Field, { value: string | number; rows: number[] }>();
  for (const field of new Set(Object.values(FILLABLE))) {
    const holders = records.filter((r) => r.clean[field] !== null);
    const values = new Set(holders.map((r) => r.clean[field]!));
    if (values.size === 1) agreed.set(field, { value: [...values][0], rows: holders.map((r) => r.row) });
  }

  if (!sameHome) return;
  for (const { clean, issues } of records) {
    for (const issue of issues) {
      const field = FILLABLE[issue.code];
      const match = field && agreed.get(field);
      if (!field || !match) continue;
      // An incomplete ZIP is still evidence: the full one has to contain it.
      if (issue.code === "zip_incomplete" && !String(match.value).includes(issue.original.trim())) continue;
      issue.outcome = "filled";
      issue.value = String(match.value);
      issue.reason = `${issue.reason} Filled from row${match.rows.length > 1 ? "s" : ""} ${listed(match.rows)} for the same home.`;
      Object.assign(clean, { [field]: match.value });
    }
  }
}

/** Flags homes whose addresses are almost the same. They are never merged automatically. */
export function flagPossibleDuplicates(homes: Map<string, Working[]>): void {
  type Home = { street: string; look: Look; unit: string | null; city: string; records: Working[] };
  const buckets = new Map<string, Home[]>();
  for (const records of homes.values()) {
    const { address, city, state } = records[0].clean;
    const parts = splitUnit(address!);
    const [number, ...street] = fold(parts.street).split(" ");
    const key = `${number}|${state}`;
    const home = { street: street.join(" "), look: lookOf(street.join(" ")), unit: parts.unit, city: placeKey(city ?? ""), records };
    const bucket = buckets.get(key);
    if (bucket) bucket.push(home);
    else buckets.set(key, [home]);
  }
  for (const bucket of buckets.values()) {
    for (const home of bucket.filter((h) => !h.unit)) {
      const unit = bucket.find((h) => h.unit && h.street === home.street && h.city === home.city);
      if (!unit) continue;
      for (const { clean, issues } of home.records) {
        issues.push({
          code: "unit_missing", outcome: "review", field: "address", original: clean.address!, value: null,
          reason: `Row ${unit.records[0].row} lists ${unit.unit} at this address, so this record may be missing its unit.`,
        });
      }
    }
    const alike = new Map<Working[], Working[]>();
    for (let i = 0; i < bucket.length; i++) {
      for (let j = i + 1; j < bucket.length; j++) {
        const [a, b] = [bucket[i], bucket[j]];
        if (a.city && b.city && a.city !== b.city) continue;
        const sameUnit = a.unit === b.unit; // Different units are different homes.
        if (!(sameUnit && similarStreets(a.look, b.look)) && !unlabeledUnit(a, b) && !unlabeledUnit(b, a)) continue;
        for (const [home, other] of [[a, b], [b, a]]) {
          const found = alike.get(home.records);
          if (found) found.push(other.records[0]);
          else alike.set(home.records, [other.records[0]]);
        }
      }
    }
    for (const [records, others] of alike) {
      const reason = `May be the same home as ${listed(others, (o) => `${o.clean.address} on row ${o.row}`)}.`;
      for (const { clean, issues } of records) {
        issues.push({ code: "possible_duplicate", outcome: "review", field: "address", original: clean.address!, value: null, reason });
      }
    }
  }
}

/** "10 Oak St 4B" may be "10 Oak St Unit 4B", but "10 County Rd 5" is a road, so only a person can say. */
function unlabeledUnit(a: { street: string; unit: string | null }, b: { street: string; unit: string | null }): boolean {
  return !a.unit && b.unit !== null && a.street === `${b.street} ${b.unit.split(" ")[1].toLowerCase()}`;
}

/** A street taken apart once, because homes with the same number are compared pair by pair. */
type Look = { full: string; words: string[]; core: string; direction: string; name: string; initial: string; numbered: boolean };
function lookOf(full: string): Look {
  // A direction at the start or end, unless it is the whole name.
  const m = /^(?:([ns][ew]?|[ew]) (?=\S+ \S)(.+)|(.+) ([ns][ew]?|[ew]))$/.exec(full);
  const core = m ? m[2] ?? m[3] : full;
  return {
    full, words: full.split(" "), core, direction: m ? m[1] ?? m[4] : "", name: core.replace(STREET_TYPE, ""),
    initial: full.replace(/^(north|south|east|west)(?= \S+$)/, (word) => word[0]), numbered: /\d/.test(full),
  };
}

function similarStreets(a: Look, b: Look): boolean {
  // "N Oak St" and "S Oak St" are two streets. "Oak St" may be either of them, with something left out.
  if (a.core === b.core) return !a.direction || !b.direction || a.direction === b.direction;
  if (a.direction !== b.direction) return false;
  if (a.initial === b.initial) return true; // "North St" and "N St" may be one street, or N may be a letter.
  if (a.numbered || b.numbered) return false; // "5th" and "6th", or two units, are not typos.
  if (a.name === b.name) return true;
  if (Math.min(a.full.length, b.full.length) < 6 || !oneEditApart(a.full, b.full)) return false;
  // "Avenue A" and "Avenue B" are two streets.
  return !(a.words.length === b.words.length && a.words.some((word, i) => word !== b.words[i] && word.length === 1 && b.words[i].length === 1));
}

/** Whether one letter was changed, added or left out. */
function oneEditApart(a: string, b: string): boolean {
  if (a.length > b.length) [a, b] = [b, a];
  if (b.length - a.length > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(a.length === b.length ? i + 1 : i) === b.slice(i + 1);
}
