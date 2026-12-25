import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as decidePost } from "@/app/api/imports/[id]/decisions/route";
import { POST as rollbackPost } from "@/app/api/imports/[id]/rollback/route";
import { POST as importPost } from "@/app/api/imports/route";
import { trustedHomes } from "@/engine/trust";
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
const rollBack = (id: string, body: unknown = { by: "Sam", reason: "Wrong file" }, headers: Record<string, string> = signedIn()) =>
  rollbackPost(new Request("http://test", { method: "POST", headers, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });

afterEach(() => vi.restoreAllMocks());

describe("POST /api/imports/[id]/rollback", () => {
  it("needs the passcode, a name, a reason and a real import ID", async () => {
    expect((await rollBack(randomUUID(), undefined, {})).status).toBe(401);
    for (const body of [null, {}, { by: "Sam" }, { by: "Sam", reason: "  " }, { reason: "Wrong" }, { by: 5, reason: "Wrong" }]) {
      expect((await rollBack(randomUUID(), body)).status).toBe(400);
    }
    expect((await rollBack("nope")).status).toBe(404);
  });
});

describe.skipIf(!server)("rolling back an import", () => {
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

  const send = (content: string) => {
    const body = new FormData();
    body.set("file", new File([content], "test.csv"));
    body.set("importedBy", "Ana");
    return importPost(new Request("http://test", { method: "POST", body, headers: signedIn() }));
  };
  const save = async (content: string) => {
    const res = await send(content);
    expect(res.status).toBe(201);
    return (await res.json()).id as string;
  };
  const csv = (street: string, price: number, source: string, beds = 3) =>
    `address,city,state,zip,list_price,beds,baths,sqft,source\n${street},Dallas,TX,75236,${price},${beds},2,1500,${source}`;
  const load = async (id: string) => (await loadImport(getPool(), id))!;
  const home = async (id: string) => {
    const saved = await load(id);
    return trustedHomes(saved.preview.records, saved.others)[0];
  };
  const price = async (id: string) => (await home(id)).fields[0].value;
  const decide = async (id: string, value: string) => {
    const q = (await home(id)).open[0];
    return decidePost(new Request("http://test", {
      method: "POST", headers: signedIn(),
      body: JSON.stringify({ row: q.row, field: q.field, action: "approve", value, by: "Lee", issueIds: q.issueIds }),
    }), { params: Promise.resolve({ id }) });
  };

  it("stops the file counting, deletes nothing, and records who and why", async () => {
    const a = await save(csv("1 Oak St", 200000, "Partner"));
    const b = await save(csv("1 Oak St", 180000, "County"));
    expect(await price(a)).toBeNull();
    const tables = ["imports", "source_records", "normalized_records", "issues", "review_decisions", "homes"];
    const counts = async () => {
      const result: number[] = [];
      for (const t of tables) result.push((await db.query(`select count(*)::int as n from ${t}`)).rows[0].n);
      return result;
    };
    const before = await counts();
    expect((await rollBack(b, { by: " Sam ", reason: "Old\nprices" })).status).toBe(200);
    expect(await counts()).toEqual(before);
    expect(await price(a)).toBe(200000);
    expect((await home(a)).status).toBe("trusted");
    expect(await load(b)).toMatchObject({ rolledBack: { by: "Sam", reason: "Old prices" }, preview: { totals: { records: 1 } } });
    const { rows } = await db.query("select actor, action, old_value, new_value, reason from audit_events where import_id = $1 and action like 'import.r%'", [b]);
    expect(rows).toEqual([{ actor: "Sam", action: "import.rolled_back", old_value: "active", new_value: "rolled_back", reason: "Old prices" }]);
    expect((await db.query("select 1 from review_queue where import_id = $1", [b])).rows).toEqual([]);
    expect((await decide(a, "200000").catch(() => null))).toBeNull(); // Nothing is left to decide.
  });

  it("clears a flag on a kept file when the file it disagreed with is rolled back", async () => {
    const a = await save(csv("2 Oak St", 200000, "Partner"));
    const b = await save(csv("2 Oak St", 180000, "County")); // The flag is on this one.
    expect((await load(b)).preview.totals.review).toBe(1);
    expect((await rollBack(a)).status).toBe(200);
    const kept = await load(b);
    expect(kept.preview.totals).toMatchObject({ review: 0, fixed: 1 });
    expect(kept.preview.records[0].issues[0]).toMatchObject({ code: "price_conflict", settled: true });
    expect(await price(b)).toBe(180000);
  });

  it("asks about a disagreement that would otherwise be left without a question", async () => {
    const a = await save(csv("3 Oak St", 200000, "Partner"));
    const b = await save(csv("3 Oak St", 180000, "County"));
    const c = await save(csv("3 Oak St", 180000, "Agent")); // Not flagged, because the value was already in question.
    expect((await rollBack(b)).status).toBe(200);
    const open = (await home(a)).open;
    expect(open).toMatchObject([{ field: "list_price", conflict: true, reasons: ["Saved files disagree on price: $200,000, $180,000."] }]);
    expect((await load(c)).preview.totals.review).toBe(1);
    expect((await decide(c, "180000")).status).toBe(201);
    for (const id of [a, c]) expect(await price(id)).toBe(180000);
  });

  it("asks again if the answer belonged to the rolled back file, and not if it still stands", async () => {
    const a = await save(csv("4 Oak St", 200000, "Partner"));
    const b = await save(csv("4 Oak St", 180000, "County"));
    expect((await decide(a, "200000")).status).toBe(201); // Saved on b, where the flag is.
    const c = await save(csv("4 Oak St", 180000, "Agent"));
    expect(await price(c)).toBe(200000);
    await rollBack(b);
    expect((await home(c)).open).toHaveLength(1);

    const d = await save(csv("5 Oak St", 200000, "Partner"));
    const e = await save(csv("5 Oak St", 180000, "County"));
    const f = await save(csv("5 Oak St", 170000, "Agent"));
    expect((await decide(d, "180000")).status).toBe(201); // Saved on e and f.
    await rollBack(f);
    expect((await home(e)).open).toEqual([]);
    expect(await price(d)).toBe(180000);
  });

  it("works once, even when two people do it together, and the file can then be imported again", async () => {
    const text = csv("6 Oak St", 200000, "Partner");
    const id = await save(text);
    expect((await send(text)).status).toBe(409);
    const results = await Promise.all([rollBack(id), rollBack(id, { by: "Lee", reason: "Duplicate" })]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await save(text)).not.toBe(id);
    expect((await rollBack(randomUUID())).status).toBe(404);
  });

  it("refuses decisions made from a page that is still open on a rolled back import", async () => {
    const a = await save(csv("7 Oak St", 200000, "Partner"));
    await save(csv("7 Oak St", 180000, "County"));
    const { row, field, issueIds } = (await home(a)).open[0];
    await rollBack(a);
    const res = await decidePost(new Request("http://test", {
      method: "POST", headers: signedIn(), body: JSON.stringify({ row, field, action: "approve", value: "200000", by: "Lee", issueIds }),
    }), { params: Promise.resolve({ id: a }) });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("rolled back");
  });

  it("changes nothing if it fails partway", async () => {
    const a = await save(csv("8 Oak St", 200000, "Partner"));
    const b = await save(csv("8 Oak St", 180000, "County"));
    await save(csv("8 Oak St", 180000, "Agent"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await db.query("alter table issues add constraint force_failure check (reason not like 'Saved files%') not valid");
    const res = await rollBack(b);
    await db.query("alter table issues drop constraint force_failure");
    expect(res.status).toBe(503);
    expect((await load(b)).rolledBack).toBeNull();
    expect((await home(a)).records).toBe(3);
  });

  it("handles the whole challenge file", async () => {
    const text = readFileSync("data/messy-properties.csv", "utf8");
    const id = await save(text);
    const { preview } = await load(id);
    expect(preview.records.flatMap((r) => r.issues).some((i) => i.settled)).toBe(false);
    expect((await rollBack(id)).status).toBe(200);
    expect((await load(id)).preview.totals.records).toBe(187);
    const again = await load(await save(text));
    expect(again.others).toEqual([]);
    expect(again.preview.totals).toEqual(preview.totals);
  }, 30_000);
});
