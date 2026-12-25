import { readFileSync } from "node:fs";
import Papa from "papaparse";
import { describe, expect, it } from "vitest";
import { analyzeCsv } from "./analyze";
import { homesToCsv } from "./export";
import { trustedHomes, type TrustedHome } from "./trust";

const TODAY = "2026-12-24";
const homesOf = (csv: string) => trustedHomes(analyzeCsv(csv, TODAY).records);
const read = (csv: string) => Papa.parse<Record<string, string>>(csv.replace(/^\uFEFF/, ""), { header: true, skipEmptyLines: true });
const HEADER = "address,city,state,zip,property_type,beds,baths,sqft,list_price,status,source,listed_date";

describe("CSV export", () => {
  it("has clear headers, plain numbers and dates, and one row per home", () => {
    const csv = homesToCsv(homesOf(`${HEADER}\n10 OAK STREET,dallas,Texas,75236,condo,3,2.5,"1,500 sqft","$200,000",active,Agent,5/31/2026\n10 Oak St,Dallas,TX,75236,Condo,3,2.5,1500,200000,Sold,County,2026-06-30`));
    expect(csv).toBe("\uFEFF" + [
      "Address,City,State,ZIP,Price,Property type,Beds,Baths,Square footage,Year built,Lot size (sq ft),ARV estimate,Repair estimate,Rent estimate (monthly),Listing status,Listing date,Days listed,Sources,Records combined,Decided by a person,Still to decide",
      "10 Oak St,Dallas,TX,75236,200000,Condo,3,2.5,1500,,,,,,Sold,2026-06-30,,Agent; County,2,,", "",
    ].join("\r\n"));
  });

  it("leaves undecided values blank and names them", () => {
    const [row] = read(homesToCsv(homesOf(`${HEADER}\n10 Oak St,Dallas,TX,75236,Condo,,2,1500,200000,Active,Agent,2026-05-31\n10 Oak St,Dallas,TX,75236,Condo,,2,1500,190000,Active,County,2026-05-31`))).data;
    expect(row).toMatchObject({ Price: "", Beds: "", Baths: "2", "Still to decide": "Price; Beds" });
  });

  it("keeps leading zeros, accents, commas and quotes", () => {
    const [row] = read(homesToCsv(homesOf(`${HEADER}\n5 Main St,Boston,MA,02108,"Condo, ""garden""",3,2,1500,200000,Active,Se\u00f1or Feed,2026-05-31`))).data;
    expect(row).toMatchObject({ ZIP: "02108", "Property type": 'Condo, "garden"', Sources: "Se\u00f1or Feed" });
  });

  it("does not let a spreadsheet run text from a file", () => {
    for (const text of ["=HYPERLINK(1)", "+1", "-1+1", "@SUM(1)", " =1"]) {
      const home = { ...homesOf(`${HEADER}\n5 Oak St,Dallas,TX,75236,Condo,3,2,1500,200000,Active,Agent,2026-05-31`)[0], sources: [text] } as TrustedHome;
      expect(read(homesToCsv([home])).data[0].Sources).toBe(`'${text}`);
    }
  });

  it("still has headers when there are no homes", () => {
    expect(homesToCsv([]).split("\r\n").filter(Boolean)).toHaveLength(1);
  });

  it("matches the trusted records of the challenge file, and can be read back without a change", () => {
    const homes = homesOf(readFileSync("data/messy-properties.csv", "utf8"));
    const { data, errors } = read(homesToCsv(homes));
    expect(errors).toEqual([]);
    expect(data).toHaveLength(120);
    const trusted = homes.filter((h) => h.status === "trusted");
    const again = analyzeCsv(homesToCsv(trusted), TODAY);
    expect(again.records).toHaveLength(trusted.length);
    again.records.forEach((record, i) => {
      expect(record.clean).toMatchObject({
        address: trusted[i].address, city: trusted[i].city, state: trusted[i].state,
        ...Object.fromEntries(trusted[i].fields.map((f) => [f.field, f.value])),
      });
      expect(record.issues).toEqual([]);
    });
  });
});
