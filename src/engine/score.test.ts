import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TrustedHomes } from "@/components/trusted-homes";
import { analyzeCsv } from "./analyze";
import { measureQuality } from "./quality";
import { LIMITS } from "./rules";
import { scoreHome } from "./score";
import { trustedHomes } from "./trust";
import type { Decision, PreviewRecord } from "./types";

const HEADER = "address,city,state,zip,list_price,beds,baths,sqft,source,listed_date";
const read = (...lines: string[]) => analyzeCsv([HEADER, ...lines].join("\n"), "2026-12-25").records;
const line = (rest = "33602,250000,3,2,1500", source = "County", date = "") => `10 Oak St,Tampa,FL,${rest},${source},${date}`;
const PERFECT = new Map([["County", 100], ["Mls", 100]]);
const score = (records: PreviewRecord[], sources: Map<string, number | null> = PERFECT) => scoreHome(trustedHomes(records)[0], sources);
const lost = (s: ReturnType<typeof score>) => s.deductions.map((d) => [d.part, d.field, d.points]);
const decide = (records: PreviewRecord[], value: string | null) => {
  const decision: Decision = { id: 1, action: value === null ? "reject" : "approve", value, by: "Lee", at: "2026-12-25T12:00:00Z", note: null };
  for (const r of records) for (const i of r.issues) if (i.outcome === "review") i.decision = decision;
  return records;
};

describe("property trust score", () => {
  it("is 100 when everything is known, agreed and well sourced", () => {
    expect(score(read(line(), line("33602,$250k,3,2,1500", "Mls")))).toEqual({ score: 100, band: "high", deductions: [] });
  });

  it("charges for a missing value, and for the question about it", () => {
    const s = score(read(line("33602,250000,3,,1500")));
    expect(s).toMatchObject({ score: 91, deductions: [{ reason: "No bathroom count was supplied." }, { reason: "Waiting for a person to decide." }] });
    expect(lost(s)).toEqual([["complete", "baths", 4], ["resolved", "baths", 5]]);
    expect(lost(score(read(line("33602,,3,2,1500"))))).toEqual([["complete", "list_price", 16], ["resolved", "list_price", 5]]);
  });

  it("charges for a disputed value once, and explains the dispute", () => {
    const s = score(read(line(), line("33602,260000,3,2,1500", "Mls")));
    expect(s).toMatchObject({ score: 75, band: "fair", deductions: [{ part: "consistent", points: 25, reason: "Records at this address disagree on price: $250,000, $260,000." }] });
    expect(s.deductions).toHaveLength(1);
  });

  it("never takes more than a part is worth, and still lists every reason", () => {
    const s = score(read(line(), line("33602,260000,4,3,1900", "Mls")));
    expect(lost(s)).toEqual([["consistent", "list_price", 25], ["consistent", "beds", 5], ["consistent", "baths", 0], ["consistent", "sqft", 0]]);
    expect(s.score).toBe(70);
  });

  it("gives points back when a person settles a question", () => {
    const disputed = () => read(line(), line("33602,260000,3,2,1500", "Mls"));
    expect(score(decide(disputed(), "260000")).score).toBe(100);
    // Nobody is waiting any more, but the price is still not known.
    expect(lost(score(decide(disputed(), null)))).toEqual([["complete", "list_price", 16]]);
    expect(lost(score(decide(read(line("33602,250000,3,,1500")), null)))).toEqual([["complete", "baths", 4]]);
  });

  it("charges more for a doubt about which home it is", () => {
    const s = score([...read(line(), "10 Oak Ave,Tampa,FL,33602,250000,3,2,1500,County,")]);
    expect(s).toMatchObject({ score: 90, deductions: [{ part: "resolved", field: "address", points: 10, reason: expect.stringContaining("May be the same home as") }] });
  });

  it("counts a question about an optional value, but does not call the value missing", () => {
    expect(lost(score(read(line(undefined, "County", "2027-05-05"))))).toEqual([["resolved", "listed_date", 5]]);
  });

  it.each([[100, 0], [98, 1], [90, 3], [75, 8], [50, 15], [20, 15]])("takes from a source rated %i, %i points", (rating, points) => {
    expect(score(read(line()), new Map([["County", rating]])).score).toBe(100 - points);
  });

  it("averages the sources that can be rated, and takes half when none can", () => {
    const both = read(line(), line("33602,$250k,3,2,1500", "Mls"));
    expect(score(both, new Map([["County", 90], ["Mls", 80]])).deductions).toEqual([
      { part: "sources", points: 5, field: null, reason: "Source trust averages 85 out of 100: County 90, Mls 80." }]);
    expect(score(both, new Map([["County", 90], ["Mls", null]])).score).toBe(97);
    expect(score(both, new Map([["County", null]]))).toMatchObject({ score: 93, deductions: [{ part: "sources", points: 7 }] });
  });

  it("has parts that add up to 100", () => {
    expect(Object.values(LIMITS.propertyScore.parts).reduce<number>((a, b) => a + b, 0)).toBe(100);
  });
});

describe("the challenge file", () => {
  const { records } = analyzeCsv(readFileSync("data/messy-properties.csv", "utf8"), "2026-12-25");
  const quality = measureQuality([{ records }]);
  const sources = new Map(quality.map((q) => [q.key, q.score]));
  const scored = trustedHomes(records).map((home) => ({ home, ...scoreHome(home, sources) }));

  it("scores every home, and every score is 100 minus its deductions", () => {
    expect(scored).toHaveLength(120);
    for (const s of scored) {
      expect(s.score).toBe(100 - s.deductions.reduce((n, d) => n + d.points, 0));
      expect(s.score).toBeGreaterThanOrEqual(0);
      expect(s.deductions.every((d) => Number.isInteger(d.points) && d.reason.length > 0)).toBe(true);
    }
  });

  it("puts every settled home above every home that still needs a decision", () => {
    const of = (status: string) => scored.filter((s) => s.home.status === status).map((s) => s.score);
    expect(Math.min(...of("trusted"))).toBeGreaterThan(Math.max(...of("review")));
  });

  it("shows the score and its reasons on the page", () => {
    const html = renderToStaticMarkup(createElement(TrustedHomes, { records, quality }));
    expect(html.match(/aria-label="Trust score"/g)).toHaveLength(10); // The first ten homes.
    expect(html).toContain("Source reliability");
    expect(html).toMatch(/−\d+/);
  });
});
