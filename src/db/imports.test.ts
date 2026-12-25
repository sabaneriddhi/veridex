import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/imports/route";
import { usToday } from "@/app/api/imports/upload";
import { analyzeCsv } from "@/engine/analyze";
import { parseCsv } from "@/engine/parse";
import { trustedHomes } from "@/engine/trust";
import type { Preview } from "@/engine/types";
import { COOKIE, createSession } from "@/server/access";
import { migrate } from "../../scripts/migrate.mjs";
import { getPool } from "./client";
import { loadImport } from "./imports";

const server = process.env.TEST_DATABASE_URL;
if (!server && process.env.CI) throw new Error("TEST_DATABASE_URL is required in CI.");
if (server && !["localhost", "127.0.0.1"].includes(new URL(server).hostname)) {
  throw new Error("Database tests only run against a local database.");
}

vi.stubEnv("VERIDEX_PASSCODE", "a passcode only for tests");
const signedIn = () => ({ cookie: `${COOKIE}=${createSession()}` });

const save = (content: BlobPart, importedBy: string | null = "Sam", name = "test.csv") => {
  const body = new FormData();
  body.set("file", new File([content], name));
  if (importedBy !== null) body.set("importedBy", importedBy);
  return POST(new Request("http://test/api/imports", { method: "POST", body, headers: signedIn() }));
};
/** Saved issues also have an ID, which a preview does not. */
const withoutIds = (preview: Preview): Preview => ({
  ...preview, records: preview.records.map((r) => ({ ...r, issues: r.issues.map((issue) => ({ ...issue, id: undefined })) })),
});
const HEADER = "record_id,address,city,state,zip,list_price,beds,baths,sqft,source,agent notes";
const file = (...rows: string[]) => [HEADER, ...rows].join("\n");

afterEach(() => vi.restoreAllMocks());

describe("POST /api/imports without a working database", () => {
  afterEach(() => vi.stubEnv("DATABASE_URL", undefined));

  it("needs a name and a readable file", async () => {
    vi.stubEnv("DATABASE_URL", "");
    for (const name of [null, "", " \n "]) expect((await save(file("R1,1 Oak St"), name)).status).toBe(400);
    expect((await save("x".repeat(2 * 1024 * 1024 + 1))).status).toBe(413);
  });
  it("says so when no database is connected", async () => {
    vi.stubEnv("DATABASE_URL", "");
    expect((await save(file("R1,1 Oak St,Dallas,TX,75236,200000,3,2,1500,MLS,"))).status).toBe(503);
  });
  it("does not reveal the database when it cannot be reached", async () => {
    vi.resetModules(); // The connection pool is shared, so this test needs its own.
    vi.stubEnv("DATABASE_URL", "postgresql://user:hunter2@127.0.0.1:1/secret_db");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const route = await import("@/app/api/imports/route");
    const body = new FormData();
    body.set("file", new File([file("R1,1 Oak St,Dallas,TX,75236,200000,3,2,1500,MLS,")], "x.csv"));
    body.set("importedBy", "Sam");
    const res = await route.POST(new Request("http://test", { method: "POST", body, headers: signedIn() }));
    expect(res.status).toBe(503);
    expect((await res.text()) + JSON.stringify(log.mock.calls)).not.toMatch(/hunter2|127\.0\.0\.1|secret_db/);
  });
});

describe.skipIf(!server)("saved imports", () => {
  const name = `veridex_test_${randomUUID().replaceAll("-", "")}`;
  let admin: Client;
  let db: Client;

  beforeAll(async () => {
    admin = new Client({ connectionString: server });
    await admin.connect();
    await admin.query(`create database ${name}`);
    const url = Object.assign(new URL(server!), { pathname: `/${name}` }).href;
    db = new Client({ connectionString: url });
    await db.connect();
    await migrate(db);
    vi.stubEnv("DATABASE_URL", url);
  });
  afterAll(async () => {
    await getPool().end();
    await db.end();
    await admin.query(`drop database ${name}`);
    await admin.end();
    vi.unstubAllEnvs();
  });

  const count = async (table: string) => (await db.query(`select count(*)::int as n from ${table}`)).rows[0].n as number;
  const counts = async (tables: string[]) => {
    const result: number[] = [];
    for (const table of tables) result.push(await count(table));
    return result;
  };
  const saved = async (content: BlobPart, by?: string, filename?: string) => {
    const res = await save(content, by, filename);
    expect(res.status).toBe(201);
    return (await res.json()).id as string;
  };

  it("saves the whole challenge file and reads back exactly what the preview showed", async () => {
    const bytes = readFileSync("data/messy-properties.csv");
    const text = bytes.toString("utf8");
    const id = await saved(bytes, "  Sam\tLee ", "messy.csv");
    const result = await loadImport(getPool(), id);
    expect(result).toMatchObject({ id, filename: "messy.csv", importedBy: "Sam Lee" });
    expect(withoutIds(result!.preview)).toEqual(analyzeCsv(text, usToday()));

    const { rows: [stored] } = await db.query("select original_file, headers, row_count from imports where id = $1", [id]);
    expect(bytes.equals(stored.original_file)).toBe(true);
    const parsed = parseCsv(text);
    expect(stored).toMatchObject({ headers: parsed.headers, row_count: parsed.rows.length });
    const { rows } = await db.query("select row_number as row, cells from source_records where import_id = $1 order by row_number", [id]);
    expect(rows).toEqual(parsed.rows.map(({ row, cells }) => ({ row, cells })));
    expect(await count("audit_events")).toBe(1 + await count("issues"));
  });

  it("keeps awkward rows exactly as they arrived", async () => {
    const text = "\uFEFF" + file(
      'R1," 10 OAK  st ",dallas,Texas,75236,"$200,000",3,2,"1,500 sqft",mls,"said ""call\nback"" "',
      "R2,11 Elm St,Dallas,TX,75236,150000,3,2,1200,MLS,spare,cells",
      "R3,12 Ash St,,TX,75236,150000,3,2,1200,MLS,no city",
      "R4,no number,Dallas,TX,75236,150000,3,2,1200,MLS,",
      "",
      "R3,12 Ash St,,TX,75236,150000,3,2,1200,MLS, no city ",
      "R1,10 Oak Street,Dallas,TX,,12,3,2,,County,",
      "R4,no number,Dallas,TX,75236,150000,3,2,1200,MLS,",
    );
    const id = await saved(text);
    expect(withoutIds((await loadImport(getPool(), id))!.preview)).toEqual(analyzeCsv(text.slice(1), usToday()));
    const { rows } = await db.query("select row_number, cells from source_records where import_id = $1 order by row_number", [id]);
    expect(rows[0].cells).toEqual(["R1", " 10 OAK  st ", "dallas", "Texas", "75236", "$200,000", "3", "2", "1,500 sqft", "mls", 'said "call\nback" ']);
    expect(rows[1].cells).toHaveLength(12);
    const { rows: [file_] } = await db.query("select original_file from imports where id = $1", [id]);
    expect(file_.original_file.equals(Buffer.from(text))).toBe(true);
  });

  it("keeps the original bytes of files that are not UTF-8", async () => {
    const text = file("R1,5 Oak St,Ca\u00f1on City,CO,,200000,3,2,1500,MLS,");
    const bytes = Uint8Array.from(text, (c) => c.charCodeAt(0));
    const id = await saved(bytes);
    expect((await loadImport(getPool(), id))!.preview.records[0].clean.city).toBe("Ca\u00f1on City");
    const { rows: [row] } = await db.query("select original_file from imports where id = $1", [id]);
    expect(row.original_file.equals(Buffer.from(bytes))).toBe(true);
  });

  it("saves the same file only once, even when sent twice at the same time", async () => {
    const text = file("R1,20 Oak St,Dallas,TX,75236,200000,3,2,1500,MLS,");
    const before = await count("imports");
    const results = await Promise.all([save(text), save(text), save(text)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(new Set(await Promise.all(results.map(async (r) => (await r.json()).id))).size).toBe(1);
    expect(await count("imports")).toBe(before + 1);
  });

  it("links the same home across imports, but keeps each import's records apart", async () => {
    const homes = await count("homes");
    const a = await saved(file("A1,30 Oak St,Dallas,TX,75236,200000,3,2,1500,MLS,"));
    const b = await saved(file("B1,30 OAK STREET,Dallas,TX,75236,210000,3,2,1500,County,"));
    expect(await count("homes")).toBe(homes + 1);
    for (const [id, recordId] of [[a, "A1"], [b, "B1"]]) {
      const { preview } = (await loadImport(getPool(), id))!;
      expect(preview.records.map((r) => [r.recordId, r.duplicateRows])).toEqual([[recordId, []]]);
    }
  });

  it("sends a contradiction between files to review, and changes nothing already saved", async () => {
    const row = (id: string, price: number, status: string, date: string) => `${id},50 Oak St,Dallas,TX,75236,${price},3,2,1500,${id},,${status},${date}`;
    const text = (...rows: string[]) => [`${HEADER},status,listed_date`, ...rows].join("\n");
    const queue = async (id: string) =>
      (await db.query("select code, field, original_value from review_queue where import_id = $1", [id])).rows;
    const homeOf = async (id: string) => {
      const { preview, others } = (await loadImport(getPool(), id))!;
      const [home] = trustedHomes(preview.records, others);
      return { records: home.records, price: home.fields[0].value, status: home.fields.find((f) => f.field === "status")!.value };
    };
    const a = await saved(text(row("A", 200000, "Active", "2026-05-01")));
    const original = (await loadImport(getPool(), a))!.preview;
    expect(await homeOf(a)).toEqual({ records: 1, price: 200000, status: "Active" });

    const b = await saved(text(row("B", 200000, "Sold", "2026-07-01"))); // Agrees on price, and is newer.
    expect(await queue(b)).toEqual([]);
    expect(await homeOf(a)).toEqual({ records: 2, price: 200000, status: "Sold" });

    const c = await saved(text(row("C", 180000, "Sold", "2026-06-01")));
    expect(await queue(c)).toEqual([{ code: "price_conflict", field: "list_price", original_value: "180000" }]);
    expect((await loadImport(getPool(), c))!.preview.totals).toMatchObject({ review: 1 });
    for (const id of [a, b, c]) expect(await homeOf(id)).toEqual({ records: 3, price: null, status: "Sold" });
    expect((await loadImport(getPool(), a))!.preview).toEqual(original);

    await db.query("update imports set status = \u0027rolled_back\u0027, rolled_back_by = \u0027Sam\u0027, rolled_back_at = now() where id = $1", [c]);
    expect(await homeOf(a)).toEqual({ records: 2, price: 200000, status: "Sold" });
  });

  it("notices a contradiction even when both files are saved at the same moment", async () => {
    const results = await Promise.all([200000, 180000].map((price) => saved(file(`R1,60 Oak St,Dallas,TX,75236,${price},3,2,1500,S${price},`))));
    const { rows } = await db.query("select code from review_queue where import_id = any($1)", [results]);
    expect(rows).toEqual([{ code: "price_conflict" }]);
  });

  it("does not say which import another record came from", async () => {
    const id = await saved(file("R1,60 Oak St,Dallas,TX,75236,,3,2,1500,X,"), "Private Person", "private.csv");
    const { rows: [other] } = await db.query("select id from imports where id <> $1 order by imported_at desc limit 1", [id]);
    const text = JSON.stringify((await loadImport(getPool(), other.id))!.others);
    expect(text).toContain("60 Oak St");
    expect(text).not.toMatch(new RegExp(`Private Person|private.csv|${id}`));
  });

  it("stores nothing when saving fails partway", async () => {
    const tables = ["imports", "source_records", "homes", "normalized_records", "issues", "audit_events"];
    const before = await counts(tables);
    vi.spyOn(console, "error").mockImplementation(() => {});
    await db.query("alter table issues add constraint force_failure check (code <> 'price_missing') not valid");
    const text = file("R1,40 Oak St,Dallas,TX,75236,,3,2,1500,MLS,");
    const res = await save(text);
    await db.query("alter table issues drop constraint force_failure");
    expect(res.status).toBe(503);
    expect((await res.json()).error).toContain("nothing was stored");
    expect(await counts(tables)).toEqual(before);
    await saved(text);
  });

  it("refuses unreadable files, and finds nothing for unknown links", async () => {
    expect((await save("a,b\n1,2")).status).toBe(422);
    for (const id of [randomUUID(), "nope", "'; drop table homes"]) expect(await loadImport(getPool(), id)).toBeNull();
  });

  it("saves the largest file allowed", async () => {
    const text = file(...Array.from({ length: 3000 }, (_, i) => `R${i},${i + 1} OAK STREET,dallas,texas,752,"$1",3,,x,mls,n${i}`));
    const id = await saved(text);
    expect(withoutIds((await loadImport(getPool(), id))!.preview)).toEqual(analyzeCsv(text, usToday()));
  }, 30_000);
});
