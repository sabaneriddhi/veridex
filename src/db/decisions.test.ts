import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as decidePost } from "@/app/api/imports/[id]/decisions/route";
import { POST as importPost } from "@/app/api/imports/route";
import { usToday } from "@/app/api/imports/upload";
import { analyzeCsv } from "@/engine/analyze";
import { trustedHomes, type QuestionField } from "@/engine/trust";
import { COOKIE, createSession } from "@/server/access";
import { migrate } from "../../scripts/migrate.mjs";
import { getPool } from "./client";
import { reviewHistory } from "./decisions";
import { loadImport } from "./imports";

const server = process.env.TEST_DATABASE_URL;
if (!server && process.env.CI) throw new Error("TEST_DATABASE_URL is required in CI.");
if (server && !["localhost", "127.0.0.1"].includes(new URL(server).hostname)) {
  throw new Error("Database tests only run against a local database.");
}

vi.stubEnv("VERIDEX_PASSCODE", "a passcode only for tests");
const headers = () => ({ cookie: `${COOKIE}=${createSession()}` });
const post = (id: string, body: unknown) =>
  decidePost(new Request("http://test", { method: "POST", headers: headers(), body: typeof body === "string" ? body : JSON.stringify(body) }), { params: Promise.resolve({ id }) });

describe("POST /api/imports/[id]/decisions", () => {
  it("refuses incomplete requests before touching the database", async () => {
    vi.stubEnv("DATABASE_URL", "");
    const good = { row: 2, field: "beds", action: "reject", value: null, note: "", by: "Sam", issueIds: ["1"] };
    for (const body of ["", "null", "{", { ...good, row: "2" }, { ...good, action: "delete" }, { ...good, issueIds: ["1; drop"] }, { ...good, value: 5 }, { ...good, by: " " }]) {
      expect((await post(randomUUID(), body)).status).toBe(400);
    }
    expect((await post(randomUUID(), good)).status).toBe(503);
    vi.stubEnv("DATABASE_URL", undefined);
  });
});

describe.skipIf(!server)("reviewing a saved import", () => {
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

  const HEADER = "address,city,state,zip,list_price,beds,baths,sqft,source,status,listed_date";
  const save = async (content: string) => {
    const body = new FormData();
    body.set("file", new File([content], "test.csv"));
    body.set("importedBy", "Ana");
    const res = await importPost(new Request("http://test", { method: "POST", body, headers: headers() }));
    expect(res.status).toBe(201);
    return (await res.json()).id as string;
  };
  const rows = (...lines: string[]) => save([HEADER, ...lines].join("\n"));
  const homes = async (id: string) => {
    const saved = (await loadImport(getPool(), id))!;
    return trustedHomes(saved.preview.records, saved.others);
  };
  const home = async (id: string) => (await homes(id))[0];
  const question = async (id: string, field: QuestionField) => (await home(id)).open.find((q) => q.field === field);
  const value = async (id: string, field: string) => {
    const f = (await home(id)).fields.find((x) => x.field === field)!;
    return [f.state, f.value];
  };
  const answer = async (id: string, field: QuestionField, action: string, text: string | null = null, by = "Sam") => {
    const h = await home(id);
    const item = action === "reopen" ? h.decided.find((d) => d.field === field) : h.open.find((q) => q.field === field);
    return post(id, { row: h.row, field, action, value: text, note: "Called the agent", by, issueIds: item?.issueIds ?? ["1"] });
  };
  const queue = async (id: string) =>
    (await db.query("select field from review_queue where import_id = $1", [id])).rows.map((r) => r.field);
  const conflict = (street: string) => rows(
    `${street},Dallas,TX,75236,200000,3,2,1500,Partner,Active,2026-05-01`,
    `${street},Dallas,TX,75236,200000,3,2,1500,Agent,Active,2026-05-02`,
    `${street},Dallas,TX,75236,190000,3,2,1500,County,Active,2026-05-03`);

  it("shows both prices, and one approval settles every record without changing any", async () => {
    const id = await conflict("1 Oak St");
    const q = (await question(id, "list_price"))!;
    expect(q).toMatchObject({ conflict: true, suggested: 200000, candidates: [{ value: 200000, sources: ["Partner", "Agent"] }, { value: 190000, sources: ["County"] }] });
    expect(q.reasons).toEqual(["Records at this address disagree on price: $200,000, $190,000."]);
    expect(q.entries.map((e) => [e.source, e.value])).toEqual([["Partner", 200000], ["Agent", 200000], ["County", 190000]]);
    const stored = async () => (await db.query(
      "select n.*, s.cells from normalized_records n join source_records s on s.id = n.source_record_id where s.import_id = $1 order by n.id", [id])).rows;
    const before = await stored();

    expect((await answer(id, "list_price", "approve", "200000")).status).toBe(201);
    expect(await value(id, "list_price")).toEqual(["trusted", 200000]);
    expect((await home(id)).status).toBe("trusted");
    expect(await queue(id)).toEqual([]);
    expect(await stored()).toEqual(before);
    expect((await loadImport(getPool(), id))!.preview.totals).toMatchObject({ review: 0, fixed: 3 });

    const { rows: decisions } = await db.query(
      "select action, value, decided_by, note from review_decisions d join issues i on i.id = d.issue_id join normalized_records n on n.id = i.normalized_record_id join source_records s on s.id = n.source_record_id where s.import_id = $1", [id]);
    expect(decisions).toEqual(Array(3).fill({ action: "approve", value: "200000", decided_by: "Sam", note: "Called the agent" }));
    const { rows: audit } = await db.query(
      "select actor_type, actor, action, field, old_value, new_value, reason from audit_events where import_id = $1 and action like 'review.%' order by id", [id]);
    expect(audit.map((a) => a.old_value)).toEqual(["200000", "200000", "190000"]);
    expect(audit[0]).toMatchObject({ actor_type: "person", actor: "Sam", action: "review.approve", field: "list_price", new_value: "200000", reason: "Called the agent" });
    expect(await reviewHistory(getPool(), id)).toEqual([
      { at: expect.any(String), by: "Sam", action: "approve", field: "list_price", address: "1 Oak St", value: "200000", note: "Called the agent" }]);
  });

  it("can reject, reopen and enter another value, keeping every step", async () => {
    const id = await conflict("2 Oak St");
    expect((await answer(id, "list_price", "reject")).status).toBe(201);
    expect(await value(id, "list_price")).toEqual(["unknown", null]);
    expect((await answer(id, "list_price", "reopen")).status).toBe(201);
    expect(await value(id, "list_price")).toEqual(["review", null]);
    expect(await queue(id)).toHaveLength(3);
    expect((await answer(id, "list_price", "edit", "$195,500")).status).toBe(201);
    expect(await value(id, "list_price")).toEqual(["trusted", 195500]);
    expect((await reviewHistory(getPool(), id)).map((h) => [h.action, h.value])).toEqual([["edit", "195500"], ["reopen", null], ["reject", null]]);
  });

  it("refuses values that were not offered or cannot be right, and saves nothing", async () => {
    const id = await conflict("3 Oak St");
    for (const [action, text] of [["approve", "1"], ["approve", null], ["edit", "lots"], ["edit", "-1"], ["edit", ""]] as const) {
      expect((await answer(id, "list_price", action, text)).status, `${action} ${text}`).toBe(422);
    }
    expect((await answer(id, "beds", "edit", "3")).status).toBe(409); // Not in question.
    expect((await post(randomUUID(), { row: 2, field: "beds", action: "reject", by: "Sam", issueIds: ["1"] })).status).toBe(404);
    expect(await reviewHistory(getPool(), id)).toEqual([]);
  });

  it("does not let two people overwrite each other", async () => {
    const id = await conflict("4 Oak St");
    const results = await Promise.all([answer(id, "list_price", "approve", "200000", "Sam"), answer(id, "list_price", "approve", "190000", "Lee")]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await reviewHistory(getPool(), id)).toHaveLength(1);
  });

  it("asks again only when a later file brings a value nobody has seen", async () => {
    const id = await conflict("5 Oak St");
    await answer(id, "list_price", "approve", "200000");
    const same = await rows("5 Oak St,Dallas,TX,75236,190000,3,2,1500,Legacy,Active,2026-05-04");
    expect(await queue(same)).toEqual([]);
    expect(await value(same, "list_price")).toEqual(["trusted", 200000]);
    const different = await rows("5 Oak St,Dallas,TX,75236,170000,3,2,1500,Manual,Active,2026-05-05");
    expect(await queue(different)).toEqual(["list_price"]);
    const q = (await question(id, "list_price"))!; // The same question, seen from the first import.
    expect(q.candidates.find((c) => c.value === 200000)!.sources).toContain("Sam's earlier decision");
    expect((await answer(id, "list_price", "approve", "170000")).status).toBe(201);
    expect(await value(different, "list_price")).toEqual(["trusted", 170000]);
  });

  it("asks when a later file contradicts a value a person entered", async () => {
    const id = await rows("6 Oak St,Dallas,TX,75236,200000,,2,1500,Partner,Active,2026-05-01");
    expect((await answer(id, "beds", "edit", "3")).status).toBe(201);
    expect(await queue(await rows("6 Oak St,Dallas,TX,75236,200000,3,2,1500,Agent,Active,2026-05-02"))).toEqual([]);
    const other = await rows("6 Oak St,Dallas,TX,75236,200000,5,2,1500,County,Active,2026-05-03");
    expect(await queue(other)).toEqual(["beds"]);
    expect(await value(other, "beds")).toEqual(["review", null]);
  });

  it("releases details that waited on whether the records are one home", async () => {
    const id = await rows(
      "7 Oak St,Dallas,TX,75236,200000,3,2,1500,Partner,Active,2026-05-01",
      "7 Oak St,Dallas,TX,75236,200000,4,,1500,County,Sold,2026-06-01");
    expect(await value(id, "status")).toEqual(["review", null]);
    await answer(id, "beds", "approve", "3");
    expect(await value(id, "status")).toEqual(["trusted", "Sold"]);
    expect((await question(id, "baths"))).toMatchObject({ suggested: 2 });
  });

  it("lets a newer listing replace a decision about something that changes", async () => {
    const id = await rows(
      "8 Oak St,Dallas,TX,75236,200000,3,2,1500,Partner,Active,2026-05-01",
      "8 Oak St,Dallas,TX,75236,200000,3,2,1500,County,Pending,2026-05-01");
    await answer(id, "status", "approve", "Pending");
    expect(await value(id, "status")).toEqual(["trusted", "Pending"]);
    await rows("8 Oak St,Dallas,TX,75236,200000,3,2,1500,Agent,Sold,2026-08-01");
    expect(await value(id, "status")).toEqual(["trusted", "Sold"]);
  });

  it("asks when nothing shows which file is more recent", async () => {
    await rows(
      "9 Oak St,Dallas,TX,75236,200000,3,2,1500,Partner,Active,2026-05-01",
      "9 Oak St,Dallas,TX,75236,200000,3,2,1500,County,Sold,2026-06-01");
    const undated = await rows("9 Oak St,Dallas,TX,75236,200000,3,2,1500,Agent,Active,");
    expect(await queue(undated)).toEqual(["status"]);
    expect((await answer(undated, "status", "approve", "Sold")).status).toBe(201);
  });

  it("keeps a doubtful address, but does not change one", async () => {
    const id = await rows(
      "10 Maple St,Dallas,TX,75236,200000,3,2,1500,Partner,Active,2026-05-01",
      "10 Maple St Unit 4,Dallas,TX,75236,200000,3,2,1500,County,Active,2026-05-01");
    expect((await question(id, "address"))).toMatchObject({ candidates: [{ value: "10 Maple St" }] });
    for (const action of ["reject", "edit"]) expect((await answer(id, "address", action, "11 Maple St")).status).toBe(422);
    expect((await answer(id, "address", "approve", "10 Maple St")).status).toBe(201);
    expect((await home(id)).status).toBe("trusted");
  });

  it("can settle every question in the challenge file", async () => {
    const text = readFileSync("data/messy-properties.csv", "utf8");
    const id = await save(text);
    const before = (await loadImport(getPool(), id))!.preview.totals;
    // Compared with today's analysis, because listings stop being "in the future" as days pass.
    expect(before.review).toBe(analyzeCsv(text, usToday()).totals.review);
    expect(before.review).toBeGreaterThan(50);
    const open = (await homes(id)).flatMap((h) => h.open);
    for (const q of open) {
      const best = q.suggested ?? q.candidates[0]?.value;
      const res = await post(id, { row: q.row, field: q.field, action: best === undefined ? "reject" : "approve", value: best === undefined ? null : String(best), by: "Sam", issueIds: q.issueIds });
      expect(res.status, `${q.address} ${q.field}`).toBe(201);
    }
    const after = await homes(id);
    expect(after.flatMap((h) => h.open)).toEqual([]);
    expect(after.every((h) => h.status === "trusted")).toBe(true);
    expect(await queue(id)).toEqual([]);
    expect((await loadImport(getPool(), id))!.preview.totals).toMatchObject({ review: 0, records: before.records, homes: before.homes });
  }, 60_000);

  it("refuses decisions on an import that was rolled back", async () => {
    const id = await conflict("12 Oak St");
    await db.query("update imports set status = 'rolled_back', rolled_back_by = 'Ana', rolled_back_at = now() where id = $1", [id]);
    expect((await answer(id, "list_price", "approve", "200000")).status).toBe(409);
  });
});
