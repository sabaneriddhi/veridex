import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { analyzeCsv } from "@/engine/analyze";
import { factsFor } from "@/engine/ask";
import { answer, AskError } from "./gemini";

/** Stands in for Google, so the real SDK runs without a key, a cost or a network. */
type Sent = { model: string; store: boolean; tools: { name: string }[]; system_instruction: string; generation_config: { tool_choice: string }; input: Record<string, unknown>[] };
let server: Server;
let sent: Sent[] = [];
let answers: ((body: Sent) => [number, unknown])[] = [];
const says = (text: string) => (): [number, unknown] => [200, { id: "x", status: "completed", steps: [{ type: "thought", signature: "sig" }, { type: "model_output", content: [{ type: "text", text }] }] }];
const looksUp = (name: string, args: object) => (): [number, unknown] => [200, { id: "x", status: "requires_action", steps: [{ type: "thought", signature: "keep-me" }, { type: "function_call", id: "call-1", name, arguments: args }] }];
const fails = (status: number, error: object = {}) => (): [number, unknown] => [status, { error: { message: "internal detail", ...error } }];

const KEY = "test-key-that-must-not-leak";
const log = vi.spyOn(console, "error").mockImplementation(() => {});
beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d)).on("end", () => {
      sent.push(JSON.parse(body));
      const [status, reply] = (answers.length > 1 ? answers.shift()! : answers[0])(sent.at(-1)!);
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(reply));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  vi.stubEnv("GOOGLE_GEMINI_BASE_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
});
beforeEach(() => { vi.stubEnv("GEMINI_API_KEY", KEY); });
afterEach(() => { sent = []; answers = []; log.mockClear(); });
afterAll(() => { server.close(); vi.unstubAllEnvs(); });

const { records } = analyzeCsv("address,city,state,zip,list_price,beds,baths,sqft,source\n12 Oak St,Tampa,FL,33602,200000,3,2,1500,County", "2026-12-25");
const facts = factsFor([{ id: "i", filename: "f.csv", importedAt: new Date(), records }], true);
const ask = (...texts: string[]) => answer(texts.map((text, i) => ({ role: i % 2 === 0 ? "user" as const : "assistant" as const, text })), facts, "all");
const problem = (promise: Promise<string>) => promise.then(() => "answered", (e) => (e instanceof AskError ? e.problem : e));

describe("talking to Gemini", () => {
  it("sends the whole conversation, asks for nothing to be stored, and offers only lookups", async () => {
    answers = [says(" It is $200,000. ")];
    expect(await ask("Tell me about 12 Oak St", "It is in Tampa.", "What does it cost?")).toBe("It is $200,000.");
    expect(sent[0]).toMatchObject({ model: "gemini-3.8-flash", store: false });
    expect(sent[0].input.map((s) => s.type)).toEqual(["user_input", "model_output", "user_input"]);
    expect(sent[0].tools.map((t) => t.name)).toEqual(["find_homes", "get_home", "list_decisions"]);
    expect(JSON.stringify(sent)).not.toContain(KEY);
  });

  it("answers a lookup from the records, and returns Google's own steps unchanged", async () => {
    answers = [looksUp("get_home", { home: "12 Oak St" }), says("Done.")];
    expect(await ask("What about 12 Oak St?")).toBe("Done.");
    const [, thought, call, result] = sent[1].input;
    expect(thought).toEqual({ type: "thought", signature: "keep-me" });
    expect(call).toMatchObject({ type: "function_call", id: "call-1" });
    expect(result).toMatchObject({ type: "function_result", call_id: "call-1", name: "get_home" });
    expect(JSON.parse(result.result as string)).toMatchObject({ address: "12 Oak St", trust: "high" });
  });

  it("stops a model that keeps looking things up", async () => {
    answers = [(body) => (body.generation_config.tool_choice === "none" ? says("Enough.")() : looksUp("find_homes", {})())];
    expect(await ask("Loop")).toBe("Enough.");
    expect(sent).toHaveLength(5);
  });

  it("tries the second free model when the first is out of quota or down", async () => {
    for (const status of [429, 500, 503, 404]) {
      sent = [];
      answers = [fails(status), says("From the second.")];
      expect(await ask("Hi")).toBe("From the second.");
      expect(sent.map((s) => s.model)).toEqual(["gemini-3.8-flash", "gemini-3.5-flash-lite"]);
    }
  });

  it("tells the daily limit from a busy minute, and an outage from a bad key", async () => {
    answers = [fails(429, { code: "quota_exceeded" })];
    expect(await problem(ask("Hi"))).toBe("daily limit");
    answers = [fails(429, { code: "quota_exceeded" }), fails(503)];
    expect(await problem(ask("Hi"))).toBe("daily limit");
    answers = [fails(429, { code: "rate_limit_exceeded" })];
    expect(await problem(ask("Hi"))).toBe("busy");
    answers = [fails(503)];
    expect(await problem(ask("Hi"))).toBe("unavailable");
    // What Google really sends for a wrong key.
    sent = [];
    answers = [fails(400, { status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }] })];
    expect(await problem(ask("Hi"))).toBe("bad key");
    expect(sent).toHaveLength(1);
    answers = [says("  ")];
    expect(await problem(ask("Hi"))).toBe("no answer");
  });

  it("does not call Google without a key", async () => {
    vi.stubEnv("GEMINI_API_KEY", " ");
    expect(await problem(ask("Hi"))).toBe("not configured");
    expect(sent).toHaveLength(0);
  });

  it("says in the log what was pasted instead of a key, without repeating it or calling Google", async () => {
    for (const [value, hint] of [["GEMINI_API_KEY", "its own name"], ["GEMINI_API_KEY=abc123", "'='"], ['"abc123"', "quotes"], ["abc 123", "spaces"], ["••••••", "other characters"]]) {
      log.mockClear();
      vi.stubEnv("GEMINI_API_KEY", value);
      expect(await problem(ask("Hi")), value).toBe("bad key");
      expect(log.mock.calls.flat().join(" ")).toContain(hint);
      expect(log.mock.calls.flat().join(" ")).not.toMatch(/abc|123|•/);
    }
    expect(sent).toHaveLength(0);
  });

  it("logs the kind of problem, but never the key, the question or Google's message", async () => {
    answers = [fails(503)];
    await problem(ask("Is 12 Oak St haunted?"));
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).toContain("unavailable");
    expect(logged).not.toMatch(/Oak|internal detail|test-key/);
  });
});
