import { NEEDED } from "./quality";
import { LIMITS } from "./rules";
import { isPlace, type TrustedHome } from "./trust";
import type { Field } from "./types";

export type ScorePart = "complete" | "consistent" | "resolved" | "sources";
export type Deduction = {
  part: ScorePart;
  /** Whole points. Zero when the part had already lost everything it can. */
  points: number;
  field: Field | null;
  reason: string;
};
export type PropertyScore = {
  /** 100 minus every deduction, exactly. */
  score: number;
  band: "high" | "fair" | "low";
  deductions: Deduction[];
};

/**
 * How far one home's record can be relied on, from what is already known about it:
 *
 *   complete    a needed value is not known
 *   consistent  records disagree, and no person has settled it
 *   resolved    a question other than a disagreement is still waiting for a person
 *   sources     the sources that list the home are less than fully reliable
 *
 * A disputed value costs points as a disagreement, not as a missing value too.
 */
export function scoreHome(home: TrustedHome, sourceScores: ReadonlyMap<string, number | null>): PropertyScore {
  const { parts, missing, disagreement, question, worstSource, unrated, bands } = LIMITS.propertyScore;
  const deductions: Deduction[] = [];
  const left: Record<ScorePart, number> = { ...parts };
  const deduct = (part: ScorePart, wanted: number, field: Field | null, reason: string) => {
    const points = Math.min(wanted, left[part]);
    left[part] -= points;
    deductions.push({ part, points, field, reason });
  };
  const cost = (table: { price: number; other: number }, field: Field) => (field === "list_price" ? table.price : table.other);

  const disputed = new Map<Field, string>();
  for (const q of home.open) if (q.conflict) disputed.set(q.field, q.reasons[0]);

  for (const field of NEEDED) {
    if (disputed.has(field)) continue;
    if (field === "address" || field === "city" || field === "state") {
      if (home[field] === null) deduct("complete", missing.other, field, "Not known.");
      continue;
    }
    const known = home.fields.find((f) => f.field === field)!;
    if (known.value === null) deduct("complete", cost(missing, field), field, known.reason);
  }
  for (const [field, reason] of disputed) deduct("consistent", cost(disagreement, field), field, reason);
  for (const q of home.open) {
    if (q.conflict) continue;
    deduct("resolved", isPlace(q.field) ? question.place : question.other, q.field,
      isPlace(q.field) ? q.reasons.join(" ") : "Waiting for a person to decide.");
  }

  const rated = home.sources.flatMap((name) => {
    const score = sourceScores.get(name) ?? null;
    return score === null ? [] : [{ name, score }];
  });
  if (rated.length === 0) {
    deduct("sources", unrated, null, "None of its sources has enough records in this file to be rated.");
  } else {
    const average = rated.reduce((sum, s) => sum + s.score, 0) / rated.length;
    const points = Math.round((parts.sources * (100 - average)) / (100 - worstSource));
    if (points > 0) {
      deduct("sources", points, null, `Source trust ${rated.length > 1 ? `averages ${Math.round(average)}` : `is ${average}`} out of 100: ${rated.map((s) => `${s.name} ${s.score}`).join(", ")}.`);
    }
  }

  const score = Object.values(left).reduce((sum, points) => sum + points, 0);
  return { score, band: score >= bands.high ? "high" : score >= bands.fair ? "fair" : "low", deductions };
}
