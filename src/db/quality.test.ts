import { randomUUID } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import MapPage from "@/app/map/page";
import QualityPage from "@/app/quality/page";
import { measureQuality } from "@/engine/quality";
import { COOKIE, createSession } from "@/server/access";
import { migrate } from "../../scripts/migrate.mjs";
import { getPool } from "./client";
import { saveImport } from "./imports";
import { loadForQuality } from "./quality";
import { rollBackImport } from "./rollback";

const server = process.env.TEST_DATABASE_URL;
if (!server && process.env.CI) throw new Error("TEST_DATABASE_URL is required in CI.");
if (server && !["localhost", "127.0.0.1"].includes(new URL(server).hostname)) {
  throw new Error("Database tests only run against a local database.");
}
let cookie = "";
vi.mock("next/headers", () => ({ headers: async () => new Headers({ cookie }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }), notFound: () => { throw new Error("not found"); } }));
vi.stubEnv("VERIDEX_PASSCODE", "a passcode only for tests");

describe.skipIf(!server)("quality across saved imports", () => {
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

  const save = async (filename: string, ...lines: string[]) => {
    const text = ["address,city,state,zip,list_price,beds,baths,sqft,source", ...lines].join("\n");
    return (await saveImport(getPool(), { filename, bytes: new TextEncoder().encode(text), text, importedBy: "Ana", today: "2026-12-25" })).id;
  };
  const page = async () => renderToStaticMarkup(await QualityPage());
  /** What the server sends for the map, including the data behind it. */
  const mapPage = async (search: { import?: string } = {}) => {
    const element = await MapPage({ params: Promise.resolve({}), searchParams: Promise.resolve(search) });
    return JSON.stringify(element, (key, value) => (key === "type" || key.startsWith("_") ? undefined : value)) + renderToStaticMarkup(element);
  };

  it("compares sources and imports, hides names until unlocked, and leaves out rolled back files", async () => {
    expect(await page()).toContain("No files have been saved yet.");
    expect(await mapPage()).toContain("No files have been saved yet");
    const a = await save("secret-a.csv", "1 Oak St,Tampa,FL,33602,250000,3,2,1500,County", "2 Oak St,Tampa,FL,33602,250000,3,2,1500,County");
    const b = await save("secret-b.csv", "1 Oak St,Tampa,FL,33602,260000,3,2,1500,Mls", "3 Oak St,Tampa,FL,,12,3,2,1500,Mls");

    const { imports, leftOut } = await loadForQuality(getPool());
    expect(leftOut).toBe(0);
    const measured = imports.map((i) => ({ records: i.preview.records, others: i.others }));
    const quality = Object.fromEntries(measureQuality(measured).map((q) => [q.key, q]));
    // The conflict is between files, so it belongs to both sources, but it is one conflict.
    expect(quality.County).toMatchObject({ records: 2, homes: 2, supplied: 16, withErrors: 0, disputedHomes: 1, openConflicts: 1 });
    expect(quality.Mls).toMatchObject({ records: 2, homes: 2, supplied: 15, withErrors: 1, disputedHomes: 1, openConflicts: 1 });
    expect(measureQuality(measured, () => "all")[0]).toMatchObject({ records: 4, homes: 3, openConflicts: 1 });

    const lockedMap = await mapPage();
    expect(lockedMap).toContain("ZIP 33602");
    expect(lockedMap).toContain("Tampa, FL (3)"); // One of the homes is in both files.
    for (const secret of ["Oak St", "secret-a", a, b, "Ana"]) expect(lockedMap).not.toContain(secret);
    // Whoever has an import's link can already read its addresses.
    const own = await mapPage({ import: a });
    expect(own).toContain("Map of secret-a.csv");
    expect(own).toContain("2 Oak St");
    expect(own).not.toContain("3 Oak St");
    await expect(mapPage({ import: "not-an-import" })).rejects.toThrow("not found");
    await expect(mapPage({ import: randomUUID() })).rejects.toThrow("not found");

    const locked = await page();
    expect(locked).toContain("County");
    for (const secret of ["secret-a", a, b, "Ana"]) expect(locked).not.toContain(secret);
    cookie = `${COOKIE}=${createSession()}`;
    const unlocked = await page();
    expect(unlocked).toContain("secret-a.csv");
    expect(unlocked).toContain(`/imports/${b}`);

    expect(await mapPage()).toContain("3 Oak St");

    await rollBackImport(getPool(), b, "Sam", "Wrong file");
    expect(await mapPage()).not.toContain("3 Oak St");
    const gone = await mapPage({ import: b });
    expect(gone).toContain("rolled back");
    expect(gone).not.toContain("3 Oak St");
    const after = await loadForQuality(getPool());
    expect(after.imports.map((i) => i.id)).toEqual([a]);
    expect(measureQuality(after.imports.map((i) => ({ records: i.preview.records, others: i.others }))))
      .toMatchObject([{ key: "County", disputedHomes: 0, openConflicts: 0 }]);
  });

  it("keeps to the newest files when there are too many records, and says so", async () => {
    await save("newest.csv", "9 Oak St,Tampa,FL,33602,250000,3,2,1500,County");
    const { imports, leftOut } = await loadForQuality(getPool(), 2);
    expect(imports.map((i) => i.filename)).toEqual(["newest.csv"]);
    expect(leftOut).toBe(1);
  });
});
