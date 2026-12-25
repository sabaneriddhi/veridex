import { homeKey } from "./match";
import { measureQuality } from "./quality";
import { scoreHome, type PropertyScore } from "./score";
import { trustedHomes, type OtherRecord, type TrustedHome } from "./trust";
import type { PreviewRecord } from "./types";

export type SavedRecords = { id: string; records: PreviewRecord[]; others?: OtherRecord[] };
export type SavedHome = { home: TrustedHome; trust: PropertyScore; importId: string };

/**
 * Every saved home once. Imports come newest first, and a home in several is taken from the newest,
 * so its score matches that import's page.
 */
export function savedHomes(imports: SavedRecords[]): SavedHome[] {
  const seen = new Set<string>();
  return imports.flatMap(({ id: importId, records, others }) => {
    const sourceScores = new Map(measureQuality([{ records, others }]).map((q) => [q.key, q.score]));
    const cleanOf = new Map(records.map((r) => [r.row, r.clean]));
    return trustedHomes(records, others).flatMap((home) => {
      // Without a full location, nothing says it is the same home as one in another file.
      const key = homeKey(cleanOf.get(home.row)!) ?? `${importId}|${home.row}`;
      if (seen.has(key)) return [];
      seen.add(key);
      return [{ home, trust: scoreHome(home, sourceScores), importId }];
    });
  });
}
