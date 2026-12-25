import type { IssueCode } from "./types";

/** Every threshold in one place, so a non-engineer can read and question them. */
export const LIMITS = {
  price: { min: 10_000, max: 20_000_000 },
  /** List price compared with the after-repair value estimate. */
  priceToArv: { min: 0.2, max: 3 },
  sqft: { min: 300, max: 20_000 },
  beds: { min: 0, max: 20 },
  baths: { min: 0.5, max: 20 },
  oldestYearBuilt: 1800,
  oldestListing: 1990,
  /** Smaller lots are usually acres in the wrong column. Zero is allowed, for condos. */
  smallestLotSqft: 100,
  /** A city is treated as a typo only if the likely spelling is this common in the file. */
  citySpelling: { minCount: 3, minRatio: 3, minLength: 5 },
  /** Unambiguous dates needed, with none against, before day or month order is inferred. */
  dateOrder: { minClearDates: 3 },
  /** A ZIP this far from every ZIP of its city does not belong to it. */
  cityZip: { maxMiles: 25, largeCityZips: 5 },
  /** How many values, homes or rows one message lists, so a file of near-copies cannot produce a huge result. */
  listed: { inMessage: 5, rows: 50 },
  /** The trust score's points, which add up to 100, how many records a source needs to
   * get one, and the difference below which scores are called close. */
  quality: { minRecords: 10, weights: { complete: 30, correct: 30, agreed: 25, unique: 15 }, closeScores: 5 },
  /** A property's trust score starts at 100. Each part can lose at most the points given in `parts`. */
  propertyScore: {
    parts: { complete: 40, consistent: 30, resolved: 15, sources: 15 },
    missing: { price: 16, other: 4 },
    disagreement: { price: 25, other: 10 },
    /** A doubt about which home it is matters more than one about a detail. */
    question: { place: 10, other: 5 },
    /** A source rated this low costs every source point. One rated 100 costs none. */
    worstSource: 50,
    /** Taken when no source can be rated. Half, because nothing is known for or against them. */
    unrated: 7,
    bands: { high: 90, fair: 70 },
  },
  /** How much the assistant is told at once: homes in one lookup, records of one home, cities, imports, and links under an answer. */
  ask: { homes: 20, records: 10, cities: 30, imports: 10, links: 5 },
} as const;

export const ISSUE_LABELS: Record<IssueCode, string> = {
  address_format: "Address formatting",
  address_missing: "No usable address",
  address_conflict: "Address contradicts itself",
  unit_missing: "Unit number may be missing",
  row_misaligned: "Columns do not line up",
  duplicate_row: "Exact copy of another row",
  city_format: "City formatting",
  city_spelling: "City misspelled",
  city_unrecognized: "City not recognized",
  city_missing: "City missing",
  state_format: "State formatting",
  state_invalid: "State missing or unknown",
  zip_format: "ZIP formatting",
  zip_missing: "ZIP missing",
  zip_incomplete: "ZIP incomplete",
  zip_invalid: "ZIP invalid",
  zip_wrong_state: "ZIP not in this state",
  zip_wrong_city: "ZIP not in this city",
  number_format: "Number formatting",
  number_unreadable: "Number unreadable",
  price_missing: "Price missing",
  price_implausible: "Price implausible",
  beds_missing: "Beds missing",
  beds_implausible: "Beds implausible",
  baths_missing: "Baths missing",
  baths_implausible: "Baths implausible",
  sqft_missing: "Square footage missing",
  sqft_implausible: "Square footage implausible",
  year_implausible: "Year built implausible",
  label_format: "Type or status formatting",
  date_format: "Date formatting",
  date_assumed: "Date order inferred",
  date_ambiguous: "Date order unknown",
  date_unreadable: "Date unreadable",
  date_future: "Listing date in the future",
  price_conflict: "Sources disagree on price",
  detail_conflict: "Sources disagree on details",
  possible_duplicate: "Possible duplicate",
};

/** First three ZIP digits used by each state, as inclusive ranges. */
export const STATE_ZIP3: Record<string, [number, number][]> = {
  AL: [[350, 369]], AK: [[995, 999]], AZ: [[850, 865]], AR: [[716, 729]],
  CA: [[900, 961]], CO: [[800, 816]], CT: [[60, 69]], DE: [[197, 199]],
  DC: [[200, 205], [569, 569]], FL: [[320, 349]], GA: [[300, 319], [398, 399]],
  HI: [[967, 968]], ID: [[832, 838]], IL: [[600, 629]], IN: [[460, 479]],
  IA: [[500, 528]], KS: [[660, 679]], KY: [[400, 427]], LA: [[700, 714]],
  ME: [[39, 49]], MD: [[206, 219]], MA: [[10, 27], [55, 55]], MI: [[480, 499]],
  MN: [[550, 567]], MS: [[386, 397]], MO: [[630, 658]], MT: [[590, 599]],
  NE: [[680, 693]], NV: [[889, 898]], NH: [[30, 38]], NJ: [[70, 89]],
  NM: [[870, 884]], NY: [[5, 5], [63, 63], [100, 149]], NC: [[270, 289]],
  ND: [[580, 588]], OH: [[430, 459]], OK: [[730, 749]], OR: [[970, 979]],
  PA: [[150, 196]], RI: [[28, 29]], SC: [[290, 299]], SD: [[570, 577]],
  TN: [[370, 385]], TX: [[733, 733], [750, 799], [885, 885]], UT: [[840, 847]],
  VT: [[50, 59]], VA: [[201, 201], [220, 246]], WA: [[980, 994]],
  WV: [[247, 268]], WI: [[530, 549]], WY: [[820, 831], [834, 834]],
};

export const STATE_NAMES: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA",
  colorado: "CO", connecticut: "CT", delaware: "DE", "district of columbia": "DC",
  florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL",
  indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY", louisiana: "LA",
  maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI", minnesota: "MN",
  mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV",
  "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY",
  "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK",
  oregon: "OR", pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC",
  "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT",
  virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI",
  wyoming: "WY",
};
