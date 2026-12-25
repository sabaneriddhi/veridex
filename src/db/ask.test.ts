import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/ask/route";
import { trustedHomes } from "@/engine/trust";
import { COOKIE, createSession } from "@/server/access";
import { migrate } from "../../scripts/migrate.mjs";
import { getPool } from "./client";
import { saveAnswer } from "./decisions";
import { loadImport, saveImport } from "./imports";
import { rollBackImport } from "./rollback";

const database = process.env.TEST_DATABASE_URL;
if (!database && process.env.CI) throw new Error("TEST_DATABASE_URL is required in CI.");
if (database && !["localhost", "127.0.0.1"].includes(new URL(database).hostname)) {
  throw new Error("Database tests only run against a local database.");
}
const KEY = "test-key-that-must-not-leak";
const HEADER = "address,city,state,zip,list_price,beds,baths,sqft,source\n";
vi.stubEnv("VERIDEX_PASSCODE", "a passcode only for tests");

describe.skipIf(!database)("asking about saved records", () => {
  const name = `veridex_test_${randomUUID().replaceAll("-", "")}`;
  let admin: Client;
  let db: Client;
  let google: Server;
  let tampa = "";
  /** What was sent to Google for the last question, as text. */
  let sent = "";
  /** The stand-in looks up the address, then repeats what it was told. */
  beforeAll(async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    google = createServer((req, res) => {
      let body = "";
      req.on("data", (d) => (body += d)).on("end", () => {
        sent += body;
        const last = JSON.parse(body).input.at(-1);
        const step = last.type === "function_result"
          ? { type: "model_output", content: [{ type: "text", text: `Found: ${last.result}` }] }
          : { type: "function_call", id: "1", name: "get_home", arguments: { home: last.content[0].text } };
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: "x", status: "completed", steps: [step] }));
      });
    });
    await new Promise<void>((done) => google.listen(0, "127.0.0.1", done));
    vi.stubEnv("GOOGLE_GEMINI_BASE_URL", `http://127.0.0.1:${(google.address() as AddressInfo).port}`);
    vi.stubEnv("GEMINI_API_KEY", KEY);

    admin = new Client({ connectionString: database });
    await admin.connect();
    await admin.query(`create database ${name}`);
    const url = Object.assign(new URL(database!), { pathname: `/${name}` }).href;
    db = new Client({ connectionString: url });
    await db.connect();
    await migrate(db);
    vi.stubEnv("DATABASE_URL", url);
  });
  afterAll(async () => {
    google.close();
    await getPool().end();
    await db.end();
    await admin.query(`drop database ${name}`);
    await admin.end();
    vi.unstubAllEnvs();
  });

  const save = async (filename: string, ...lines: string[]) => {
    const text = HEADER + lines.join("\n");
    return (await saveImport(getPool(), { filename, bytes: new TextEncoder().encode(text), text, importedBy: "Ana Uploader", today: "2026-12-25" })).id;
  };
  const post = async (body: unknown, { unlocked = false, from = randomUUID() as string } = {}) => {
    sent = "";
    const res = await POST(new Request("http://localhost/api/ask", {
      method: "POST", body: typeof body === "string" ? body : JSON.stringify(body),
      headers: { "x-forwarded-for": from, ...(unlocked && { cookie: `${COOKIE}=${createSession()}` }) },
    }));
    const text = await res.text();
    expect(text).not.toContain(KEY);
    return { status: res.status, ...JSON.parse(text) } as { status: number; answer?: string; error?: string; homes?: { label: string; href: string }[] };
  };
  const ask = (text: string, options?: { unlocked?: boolean; from?: string; importId?: string }) =>
    post({ importId: options?.importId ?? null, messages: [{ role: "user", text }] }, options);
  const counts = async () => JSON.stringify((await db.query(
    `select (select count(*) from imports) i, (select count(*) from source_records) s, (select count(*) from normalized_records) n,
       (select count(*) from issues) x, (select count(*) from review_decisions) d, (select count(*) from audit_events) a`)).rows);

  it("answers from saved records and decisions, changes nothing, and keeps details behind the passcode", async () => {
    expect((await ask("Anything?")).answer).toContain("No files have been saved yet");
    tampa = await save("tampa.csv", "12 Oak St,Tampa,FL,33602,200000,3,2,1500,County", "12 Oak St,Tampa,FL,33602,260000,3,2,1500,Agent");
    await save("austin.csv", "7 Elm Ct,Austin,TX,78701,300000,2,1,900,Agent");
    const before = await counts();

    const open = await ask("12 Oak St", { unlocked: true });
    expect(open.answer).toContain("disagree on price: $200,000, $260,000");
    expect(open.homes).toEqual([{ label: "12 Oak St, Tampa", href: `/imports/${tampa}/review` }]);
    expect(sent).not.toMatch(/Ana Uploader|a passcode/);

    const locked = await ask("12 Oak St");
    expect(locked.answer).toContain("hidden until");
    expect(locked.homes).toEqual([]);
    expect(sent.replaceAll("12 Oak St", "")).not.toMatch(/Elm|200000|200,000|tampa\.csv/);
    expect(await counts()).toBe(before);

    const saved = (await loadImport(getPool(), tampa))!;
    const [question] = trustedHomes(saved.preview.records, saved.others)[0].open;
    await saveAnswer(getPool(), tampa, { row: question.row, field: question.field, action: "approve", value: "200000", note: "Private note", by: "Rae Reviewer", issueIds: question.issueIds });
    const after = await ask("12 Oak St", { unlocked: true });
    expect(after.answer).toContain("Decided by a reviewer.");
    expect(sent).not.toMatch(/Rae|Private note/);
  });

  it("answers from one import for anyone with its link, and from nothing else", async () => {
    expect((await ask("12 Oak St", { importId: tampa })).answer).toContain('"address":"12 Oak St"');
    expect((await ask("7 Elm Ct", { importId: tampa })).answer).toContain("No saved home matches");
    expect((await ask("Hi", { importId: randomUUID() })).status).toBe(404);
    expect((await ask("Hi", { importId: "not an id' or 1=1" })).status).toBe(404);
  });

  it("leaves out rolled back imports", async () => {
    const id = await save("gone.csv", "9 Fir Rd,Boise,ID,83702,300000,2,1,900,Agent");
    await rollBackImport(getPool(), id, "Ana", "Wrong file");
    expect((await ask("9 Fir Rd", { importId: id })).status).toBe(409);
    expect((await ask("9 Fir Rd", { unlocked: true })).answer).toContain("No saved home matches");
  });

  it("refuses anything that is not a conversation ending in a question", async () => {
    const user = { role: "user", text: "Hi" };
    for (const body of ["", "{", "null", "[]", {}, { messages: [] }, { messages: "Hi" }, { messages: [null] }, { messages: [{ role: "system", text: "Hi" }] },
      { messages: [{ role: "user", text: "  " }] }, { messages: [{ role: "user", text: "x".repeat(1_001) }] }, { messages: [user, { role: "assistant", text: "Hello" }] },
      { messages: [user], importId: 5 }, "x".repeat(70_000)]) {
      expect((await post(body)).status, JSON.stringify(body)?.slice(0, 60)).toBe(400);
      expect(sent).toBe("");
    }
  });

  it("slows down one visitor without stopping others", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) statuses.push((await ask("Hi", { from: "1.1.1.1" })).status);
    expect(statuses.slice(0, 20).every((s) => s === 200)).toBe(true);
    expect(statuses[20]).toBe(429);
    expect((await ask("Hi", { from: "2.2.2.2" })).status).toBe(200);
  });

  it("explains a missing key and a database that does not answer", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    expect(await ask("Hi")).toMatchObject({ status: 503, error: expect.stringContaining("not set up on this site yet") });
    vi.stubEnv("GEMINI_API_KEY", KEY);
    vi.spyOn(getPool(), "query").mockRejectedValueOnce(Object.assign(new Error("host ep-secret refused"), { code: "ECONNREFUSED" }) as never);
    const down = await ask("Hi");
    expect(down).toMatchObject({ status: 503, error: expect.stringContaining("could not be loaded") });
    expect(JSON.stringify(down)).not.toContain("ep-secret");
  });
});
