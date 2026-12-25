import { zipFitsCity } from "./geography";
import { isBlank, normalizeDate, normalizeLabel, normalizeState, normalizeZip, parseNumber } from "./normalize";
import type { TrustedFieldName } from "./trust";

/**
 * Reads a value a person typed. It may be unusual, because a person can know better than the limits
 * in rules.ts, but it has to be possible. Returns the value to save, or why it cannot be used.
 */
export function readAnswer(field: TrustedFieldName, text: string, place: string): { value: string } | { error: string } {
  if (isBlank(text)) return { error: "Enter a value first." };
  if (field === "property_type" || field === "status") return { value: normalizeLabel(text).slice(0, 80) };
  if (field === "listed_date") {
    const result = normalizeDate(text, {});
    if (result.kind === "ok") return { value: result.date };
    return { error: "Enter the date as year-month-day, such as 2026-05-31." };
  }
  if (field === "zip") {
    const [city, state] = place.split(", ");
    const result = normalizeZip(text, normalizeState(state ?? ""));
    if (result.kind === "wrong_state") return { error: `${result.zip} is not a ZIP used in ${state}.` };
    if (result.kind !== "ok") return { error: "Enter a real five-digit ZIP." };
    if (state && !zipFitsCity(result.zip, city, state)) return { error: `${result.zip} is not near ${city}.` };
    return { value: result.zip };
  }
  const n = parseNumber(text);
  if (n === null || !Number.isFinite(n)) return { error: "Enter a number." };
  const zeroAllowed = field === "beds" || field === "days_listed" || field === "repair_estimate";
  if (n < 0 || (n === 0 && !zeroAllowed)) return { error: "Enter a number above zero." };
  if (n > 1_000_000_000) return { error: "This number is too large." };
  if ((field === "beds" || field === "days_listed") && !Number.isInteger(n)) return { error: "Enter a whole number." };
  if (field === "beds" && n > 100) return { error: "This number is too large." };
  if (field === "baths" && (!Number.isInteger(n * 4) || n > 100)) return { error: "Enter a number of bathrooms, such as 2 or 2.5." };
  if (field === "year_built" && !(Number.isInteger(n) && n >= 1600 && n <= 2200)) return { error: "Enter a four-digit year." };
  return { value: String(n) };
}
