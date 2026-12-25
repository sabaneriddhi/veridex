import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import Papa from "papaparse";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as decidePost } from "@/app/api/imports/[id]/decisions/route";
import { GET } from "@/app/api/imports/[id]/export/route";
import { POST as importPost } from "@/app/api/imports/route";
import { trustedHomes } from "@/engine/trust";
import { COOKIE, createSession } from "@/server/access";
import { migrate } from "../../scripts/migrate.mjs";
import { getPool } from "./client";
import { loadImport } from "./imports";
import { rollBackImport } from "./rollback";

const server = process.env.TEST_DATABASE_URL;
if (!server && process.env.CI) throw new Error("TEST_DATABASE_URL is required in CI.");
if (server && !["localhost", "127.0.0.1"].includes(new URL(server).hostname)) {
  throw new Error("Database tests only run against a local database.");
}
vi.stubEnv("VERIDEX_PASSCODE", "a passcode only for tests");
const headers = () => ({ cookie: `${COOKIE}=${createSession()}` });
const context = (id: string) => ({ params: Promise.resolve({ id }) });
const download = (id: string, query = "") => GET(new Request(`http://test/api/imports/${id}/export${query}`), context(id));

afterEach(() => vi.restoreAllMocks());

describe("GET /api/imports/[id]/export without a database", () => {
  it("fails without revealing why", async () => {
    vi.stubEnv("DATABASE_URL", "");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await download(randomUUID());
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("DATABASE_URL");
    vi.stubEnv("DATABASE_URL", undefined);
  });
});

describe.skipIf(!server)("downloading a saved import", () => {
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

  const save = async (content: string, filename = "test.csv") => {
    const body = new FormData();
    body.set("file", new File([content], filename));
    body.set("importedBy", "Ana");
    const res = await importPost(new Request("http://test", { method: "POST", body, headers: headers() }));
    expect(res.status).toBe(201);
    return (await res.json()).id as string;
  };
  const csv = (street: string, price: number, source: string) =>
    `address,city,state,zip,list_price,beds,baths,sqft,source\n${street},Dallas,TX,75236,${price},3,2,1500,${source}`;
  const rows = async (id: string, query = "") => {
    const res = await download(id, query);
    expect(res.status).toBe(200);
    return Papa.parse<Record<string, string>>((await res.text()).replace(/^\uFEFF/, ""), { header: true, skipEmptyLines: true }).data;
  };
  const decide = async (id: string, action: string, value: string | null) => {
    const saved = (await loadImport(getPool(), id))!;
    const q = trustedHomes(saved.preview.records, saved.others)[0].open[0];
    const res = await decidePost(new Request("http://test", {
      method: "POST", headers: headers(), body: JSON.stringify({ row: q.row, field: q.field, action, value, by: "Lee", issueIds: q.issueIds }),
    }), context(id));
    expect(res.status).toBe(201);
  };

  it("includes a reviewer's correction, and leaves out what is undecided until then", async () => {
    const a = await save(csv("1 Oak St", 200000, "Partner"));
    await save(csv("1 Oak St", 180000, "County"));
    expect(await rows(a)).toEqual([]);
    expect(await rows(a, "?homes=all")).toMatchObject([{ Address: "1 Oak St", Price: "", "Still to decide": "Price", "Decided by a person": "" }]);
    await decide(a, "edit", "$195,500");
    expect(await rows(a)).toMatchObject([{ Price: "195500", Sources: "Partner; County", "Records combined": "2", "Decided by a person": "Price", "Still to decide": "" }]);
  });

  it("leaves a rejected value blank, and says a person decided that", async () => {
    const a = await save(csv("2 Oak St", 200000, "Partner"));
    await save(csv("2 Oak St", 180000, "County"));
    await decide(a, "reject", null);
    expect(await rows(a)).toMatchObject([{ Price: "", "Decided by a person": "Price", "Still to decide": "" }]);
  });

  it("uses nothing from rolled back imports, and does not export one", async () => {
    const a = await save(csv("3 Oak St", 200000, "Partner"));
    const b = await save(csv("3 Oak St", 180000, "County"));
    await rollBackImport(getPool(), b, "Sam", "Old prices");
    expect(await rows(a)).toMatchObject([{ Price: "200000", Sources: "Partner", "Records combined": "1" }]);
    for (const query of ["", "?homes=all"]) {
      const res = await download(b, query);
      expect(res.status).toBe(409);
      expect(await res.text()).not.toContain("180000");
    }
  });

  it("downloads as a safely named file, and only for imports that exist", async () => {
    const id = await save(csv("4 Oak St", 200000, "Partner"), 'my "best"\r\n homes\u00e9.CSV');
    const res = await download(id);
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="[\w-]+-trusted-homes\.csv"$/);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    for (const missing of [randomUUID(), "nope"]) expect((await download(missing)).status).toBe(404);
  });

  it("exports the challenge file with exactly the values shown on the page", async () => {
    const id = await save(readFileSync("data/messy-properties.csv", "utf8"));
    const saved = (await loadImport(getPool(), id))!;
    const homes = trustedHomes(saved.preview.records, saved.others);
    const all = await rows(id, "?homes=all");
    expect(all.map((r) => [r.Address, r.Price])).toEqual(homes.map((h) => [h.address, String(h.fields[0].value ?? "")]));
    expect(await rows(id)).toEqual(all.filter((r) => r["Still to decide"] === ""));
    expect(await rows(id)).toHaveLength(homes.filter((h) => h.status === "trusted").length);
  });
});
