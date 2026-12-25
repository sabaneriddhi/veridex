import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it } from "vitest";
import { analyzeCsv } from "@/engine/analyze";
import { parseCsv } from "@/engine/parse";
import { assertTarget, findDestructive, migrate } from "../../scripts/migrate.mjs";

const url = process.env.TEST_DATABASE_URL;
if (!url && process.env.CI) throw new Error("TEST_DATABASE_URL is required in CI.");
if (url && !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) {
  throw new Error("Database tests only run against a local database.");
}

describe("migration safety", () => {
  it.each(["drop table homes", "ALTER TABLE homes DROP COLUMN x", "truncate homes", "delete from homes", "x on delete cascade"])(
    "refuses %s", (sql) => expect(findDestructive(sql)).not.toBeNull());
  it("ignores comments and protective triggers", () => {
    expect(findDestructive("-- drop table homes\ncreate trigger t before truncate on homes execute function f();")).toBeNull();
  });
});

describe("choosing a database to migrate", () => {
  const direct = "postgresql://user:hunter2@ep-dev-123.us-east-1.aws.neon.tech/secret_db";
  const refusal = (connection: string | undefined, target?: string, env = {}) => {
    try {
      assertTarget(connection, target, env);
    } catch (error) {
      return (error as Error).message;
    }
    return null;
  };
  it("accepts only the database that was named", () => {
    expect(refusal(direct, "ep-dev-123")).toBeNull();
    expect(refusal(direct, "ep-dev-123.us-east-1.aws.neon.tech")).toBeNull();
    expect(refusal(direct)).toContain("name the database");
    expect(refusal(direct, "ep-dev")).toContain("Nothing was changed");
    expect(refusal(direct, "ep-prod-456")).toContain("Nothing was changed");
  });
  it("refuses builds, the pooled connection and a hidden host", () => {
    expect(refusal(direct, "ep-dev-123", { CI: "1" })).toContain("never by a build");
    expect(refusal(direct.replace("123.", "123-pooler."), "ep-dev-123-pooler")).toContain("direct connection");
    expect(refusal(`${direct}?host=ep-prod-456`, "ep-dev-123")).toContain("override its host");
  });
  it("never repeats credentials", () => {
    for (const message of [refusal(direct), refusal(direct, "x"), refusal(direct, `${direct}?x`), refusal("user:hunter2@secret_db"), refusal(undefined)]) {
      expect(message).toBeTruthy();
      expect(message).not.toMatch(/hunter2|secret_db/);
    }
  });
  it.each([["--taget", "ep-dev-123"], ["--target"], ["postgresql://user:hunter2@host/secret_db"]])(
    "explains mistyped options without repeating them (%#)", (...args) => {
      const { status, stderr } = spawnSync(process.execPath, ["scripts/migrate.mjs", ...args], {
        encoding: "utf8", env: { ...process.env, DATABASE_URL_UNPOOLED: undefined },
      });
      expect(status).toBe(1);
      expect(stderr).toContain("options were not understood");
      expect(stderr).not.toMatch(/could not connect|hunter2|secret_db/);
    });
  it("is not part of any build script", async () => {
    const { scripts } = JSON.parse(await readFile("package.json", "utf8"));
    for (const name of ["prebuild", "build", "postbuild", "vercel-build", "postinstall"]) {
      expect(scripts[name] ?? "", name).not.toContain("migrate");
    }
  });
});

describe.skipIf(!url)("database schema", () => {
  const schema = `test_${randomUUID().replace(/-/g, "")}`;
  let db: Client;

  beforeAll(async () => {
    db = new Client({ connectionString: url });
    await db.connect();
    await db.query(`create schema ${schema}`);
    await db.query(`set search_path to ${schema}`);
    expect(await migrate(db)).toEqual(["0001_initial.sql"]);
  });
  afterAll(async () => {
    await db.query(`drop schema ${schema} cascade`); // Only the schema this file created.
    await db.end();
  });
  // Every test runs in a transaction that is undone, so tests cannot affect each other.
  beforeEach(() => db.query("begin"));
  afterEach(() => db.query("rollback"));

  const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0];
  /** Runs a statement that should fail, and keeps the surrounding transaction usable. */
  const refused = async (sql: string, params: unknown[] = []): Promise<string> => {
    await db.query("savepoint attempt");
    try {
      await db.query(sql, params);
    } catch (error) {
      await db.query("rollback to savepoint attempt");
      return (error as Error).message;
    }
    throw new Error(`Expected this to be refused: ${sql}`);
  };

  const addImport = async (content = "a") =>
    (await one(
      `insert into imports (filename, original_file, content_sha256, headers, row_count, analyzed_on, imported_by)
       values ('test.csv', $1, $2, '["address"]', 1, '2026-12-24', 'Riddhi') returning id`,
      [Buffer.from(content), createHash("sha256").update(content).digest("hex")],
    )).id as string;
  const addRecord = async (importId: string) => {
    const source = await one(
      `insert into source_records (import_id, row_number, cells) values ($1, 2, '["10 OAK ST", "12"]') returning id`, [importId]);
    return (await one(
      `insert into normalized_records (source_record_id, status, address) values ($1, 'review', '10 Oak St') returning id`,
      [source.id])).id as string;
  };
  const addIssue = async (recordId: string) =>
    (await one(
      `insert into issues (normalized_record_id, code, outcome, field, original_value, reason)
       values ($1, 'price_implausible', 'review', 'list_price', '12', 'Too low.') returning id`, [recordId])).id as string;
  const decide = (issueId: string, action: string, value: string | null = null) =>
    db.query("insert into review_decisions (issue_id, action, value, decided_by, note) values ($1, $2, $3, 'Sam', 'Called agent')",
      [issueId, action, value]);
  const setup = async () => {
    const importId = await addImport();
    const recordId = await addRecord(importId);
    return { importId, recordId, issueId: await addIssue(recordId) };
  };
  const queue = async () => (await db.query("select issue_id from review_queue")).rows.length;

  describe("migrations", () => {
    it("runs each file once", async () => {
      await db.query("rollback");
      expect(await migrate(db)).toEqual([]);
      await db.query("begin");
    });
    it("refuses a file that changed after it was applied", async () => {
      await db.query("rollback");
      const dir = await mkdtemp(path.join(tmpdir(), "veridex-"));
      await writeFile(path.join(dir, "0001_initial.sql"), "select 1;");
      await expect(migrate(db, dir)).rejects.toThrow("changed after it was applied");
      await db.query("begin");
    });
    it("leaves nothing behind when a migration fails halfway", async () => {
      await db.query("rollback");
      const dir = await mkdtemp(path.join(tmpdir(), "veridex-"));
      await writeFile(path.join(dir, "0002_broken.sql"), "create table half_done (id int); select nope;");
      await expect(migrate(db, dir)).rejects.toThrow();
      expect((await one("select to_regclass('half_done') as t")).t).toBeNull();
      expect((await one("select count(*)::int as n from schema_migrations")).n).toBe(1);
      await db.query("begin");
    });
  });

  describe("original data", () => {
    it.each(["source_records", "issues", "review_decisions", "audit_events"])("%s cannot be changed or removed", async (table) => {
      const { issueId } = await setup();
      await decide(issueId, "reject");
      expect(await refused(`update ${table} set id = default`)).toContain("append-only");
      expect(await refused(`delete from ${table}`)).toContain("append-only");
      expect(await refused(`truncate ${table} cascade`)).toContain("append-only");
    });
    it("normalized values cannot be edited, and imports and records cannot be deleted", async () => {
      await setup();
      expect(await refused("update normalized_records set list_price = 1")).toContain("record a review decision");
      expect(await refused("delete from normalized_records")).toContain("append-only");
      expect(await refused("delete from imports")).toContain("append-only");
      expect(await refused("update imports set filename = 'other.csv'")).toContain("rolling it back");
    });
    it("refuses values the engine should never produce", async () => {
      const importId = await addImport();
      const source = await one(`insert into source_records (import_id, row_number, cells) values ($1, 2, '[]') returning id`, [importId]);
      const add = (column: string, value: unknown) =>
        refused(`insert into normalized_records (source_record_id, status, ${column}) values ($1, 'clean', $2)`, [source.id, value]);
      for (const [column, value] of [["list_price", 0], ["list_price", -5], ["zip", "7523"], ["state", "Texas"], ["sqft", 0]] as const) {
        expect(await add(column, value)).toContain("check constraint");
      }
    });
  });

  describe("imports", () => {
    it("blocks the same file twice, until the first is rolled back", async () => {
      const id = await addImport();
      expect(await refused(
        `insert into imports (filename, original_file, content_sha256, headers, row_count, analyzed_on, imported_by)
         select 'again.csv', original_file, content_sha256, headers, 1, analyzed_on, 'Sam' from imports where id = $1`, [id],
      )).toContain("imports_one_active_copy");
      await db.query("update imports set status = 'rolled_back', rolled_back_by = 'Sam', rolled_back_at = now() where id = $1", [id]);
      await addImport();
    });
    it("rolls back without deleting anything, and only once", async () => {
      const { importId, issueId } = await setup();
      expect(await queue()).toBe(1);
      expect(await refused("update imports set status = 'rolled_back'")).toContain("check constraint");
      const rollback = "update imports set status = 'rolled_back', rolled_back_by = 'Sam', rolled_back_at = now(), rollback_reason = 'Wrong file' where id = $1";
      await db.query(rollback, [importId]);
      expect(await queue()).toBe(0);
      expect((await one("select count(*)::int as n from source_records")).n).toBe(1);
      expect(await refused(rollback, [importId])).toContain("only be changed by rolling it back once");
      expect(await refused("insert into review_decisions (issue_id, action, decided_by) values ($1, 'reject', 'Sam')", [issueId]))
        .toContain("rolled back");
      expect(await one("select actor, reason from audit_events where action = 'import.rolled_back'"))
        .toEqual({ actor: "Sam", reason: "Wrong file" });
    });
  });

  describe("review", () => {
    it("leaves the queue when decided, and returns when reopened", async () => {
      const { issueId } = await setup();
      await decide(issueId, "edit", "120000");
      expect(await queue()).toBe(0);
      await decide(issueId, "reopen");
      expect(await queue()).toBe(1);
      await decide(issueId, "reject");
      expect(await queue()).toBe(0);
    });
    it("needs a value for an edit, none for a rejection, and always a name", async () => {
      const { issueId } = await setup();
      const add = (action: string, value: string | null, by: string) =>
        refused("insert into review_decisions (issue_id, action, value, decided_by) values ($1, $2, $3, $4)", [issueId, action, value, by]);
      expect(await add("edit", " ", "Sam")).toContain("check constraint");
      expect(await add("reject", "5", "Sam")).toContain("check constraint");
      expect(await add("reject", null, " ")).toContain("check constraint");
      expect(await add("maybe", null, "Sam")).toContain("check constraint");
    });
    it("records who changed what, from what, to what, and why", async () => {
      const { recordId, issueId } = await setup();
      await decide(issueId, "edit", "120000");
      await decide(issueId, "edit", "125000");
      const { rows } = await db.query(
        "select actor_type, actor, action, field, old_value, new_value, reason from audit_events where normalized_record_id = $1 order by id", [recordId]);
      expect(rows.map((r) => Object.values(r))).toEqual([
        ["system", "rules engine", "value.flagged", "list_price", "12", null, "Too low."],
        ["person", "Sam", "review.edit", "list_price", "12", "120000", "Called agent"],
        ["person", "Sam", "review.edit", "list_price", "120000", "125000", "Called agent"],
      ]);
    });
    it("lets a person move a record to another home, and records it", async () => {
      const { recordId } = await setup();
      const home = await one("insert into homes (match_key) values ('10 oak st|dallas|tx') returning id");
      await db.query("select set_config('veridex.actor', 'Sam', true)");
      await db.query("update normalized_records set home_id = $1 where id = $2", [home.id, recordId]);
      expect(await one("select actor_type, actor, old_value, new_value from audit_events where action = 'record.moved'"))
        .toEqual({ actor_type: "person", actor: "Sam", old_value: null, new_value: home.id });
    });
  });

  it("holds the whole challenge file, and can give it back exactly", async () => {
    const file = await readFile("data/messy-properties.csv");
    const text = file.toString("utf8");
    const parsed = parseCsv(text);
    const preview = analyzeCsv(text, "2026-12-24");
    const { id } = await one(
      `insert into imports (filename, original_file, content_sha256, headers, row_count, notices, analyzed_on, imported_by)
       values ('messy-properties.csv', $1, $2, $3, $4, $5, '2026-12-24', 'Riddhi') returning id`,
      [file, createHash("sha256").update(file).digest("hex"), JSON.stringify(parsed.headers), parsed.rows.length, JSON.stringify(preview.notices)]);
    for (const [i, record] of preview.records.entries()) {
      const c = record.clean;
      const source = await one("insert into source_records (import_id, row_number, cells) values ($1, $2, $3) returning id",
        [id, record.row, JSON.stringify(parsed.rows[i].cells)]);
      const home = await one(
        "insert into homes (match_key) values ($1) on conflict (match_key) do update set match_key = excluded.match_key returning id",
        [`${c.address}|${c.city}|${c.state}`.toLowerCase()]);
      const saved = await one(
        `insert into normalized_records (source_record_id, home_id, external_id, status, address, city, state, zip, property_type,
           beds, baths, sqft, year_built, lot_sqft, list_price, arv_estimate, repair_estimate, rent_estimate_monthly,
           days_listed, listing_status, source, listed_date)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) returning id`,
        [source.id, home.id, record.recordId, record.status, c.address, c.city, c.state, c.zip, c.property_type, c.beds, c.baths,
          c.sqft, c.year_built, c.lot_sqft, c.list_price, c.arv_estimate, c.repair_estimate, c.rent_estimate_monthly,
          c.days_listed, c.status, c.source, c.listed_date]);
      for (const issue of record.issues) {
        await db.query(
          `insert into issues (normalized_record_id, code, outcome, field, original_value, new_value, reason) values ($1,$2,$3,$4,$5,$6,$7)`,
          [saved.id, issue.code, issue.outcome, issue.field, issue.original, issue.value, issue.reason]);
      }
    }
    expect(await one(`select
      (select count(*)::int from source_records) as records, (select count(*)::int from homes) as homes,
      (select count(*)::int from issues) as issues, (select count(*)::int from review_queue) as open,
      (select count(*)::int from audit_events) as audited`,
    )).toEqual({ records: 187, homes: 120, issues: 357, open: 68, audited: 358 });
    expect((await one("select original_file from imports where id = $1", [id])).original_file.equals(file)).toBe(true);
    const firstRow = await one("select cells from source_records where row_number = 2");
    expect(firstRow.cells).toEqual(parsed.rows[0].cells);
  });
});
