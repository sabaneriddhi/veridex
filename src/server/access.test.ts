import { globSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as decide } from "@/app/api/imports/[id]/decisions/route";
import { POST as preview } from "@/app/api/imports/preview/route";
import { POST as save } from "@/app/api/imports/route";
import { DELETE, GET, POST } from "@/app/api/session/route";
import { accessOf, COOKIE, createSession } from "./access";

const PASSCODE = "correct horse battery";
const request = (cookie?: string, init: RequestInit = {}) =>
  new Request("http://test", { ...init, headers: { ...(cookie && { cookie: `other=1; ${COOKIE}=${cookie}` }), ...init.headers } });
let visitor = 0;
const signIn = (passcode: unknown, ip = `10.0.0.${++visitor}`) =>
  POST(request(undefined, { method: "POST", body: JSON.stringify({ passcode }), headers: { "x-forwarded-for": ip } }));

beforeEach(() => {
  vi.stubEnv("VERIDEX_PASSCODE", PASSCODE);
  vi.stubEnv("DATABASE_URL", undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe("signing in", () => {
  it("gives a protected cookie for the right passcode only", async () => {
    const res = await signIn(PASSCODE);
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie")!;
    for (const part of ["HttpOnly", "SameSite=Strict", "Path=/", "Max-Age=43200"]) expect(cookie).toContain(part);
    expect(cookie + await res.text()).not.toContain(PASSCODE);
    expect(accessOf(request(cookie.split(/[=;]/)[1]))).toBe("unlocked");
    for (const wrong of ["", "correct horse", `${PASSCODE}!`, PASSCODE.toUpperCase(), null, 5, ["x"], { length: 3 }, "x".repeat(2000)]) {
      const refused = await signIn(wrong);
      expect(refused.status).toBe(401);
      expect(refused.headers.get("set-cookie")).toBeNull();
    }
  });

  it("requires HTTPS for the cookie in production", async () => {
    vi.resetModules();
    vi.stubEnv("NODE_ENV", "production");
    const { sessionCookie } = await import("./access");
    expect(sessionCookie("x")).toMatch(/^__Host-veridex=x; Path=\/; .*Secure$/);
  });

  it("blocks repeated guesses from one address, without blocking others", async () => {
    for (let i = 0; i < 10; i++) expect((await signIn("wrong", "10.9.9.9")).status).toBe(401);
    expect((await signIn(PASSCODE, "10.9.9.9")).status).toBe(429);
    expect((await signIn(PASSCODE, "10.9.9.8")).status).toBe(200);
  });

  it("locks again", async () => {
    expect(DELETE().headers.get("set-cookie")).toMatch(new RegExp(`^${COOKIE}=; .*Max-Age=0`));
    expect(await GET(request()).json()).toEqual({ access: "locked" });
  });
});

describe("sessions", () => {
  it("end after twelve hours", () => {
    const start = Date.now();
    const session = createSession(start);
    expect(accessOf(request(session), start + 11.9 * 3_600_000)).toBe("unlocked");
    expect(accessOf(request(session), start + 12.1 * 3_600_000)).toBe("locked");
  });
  it("cannot be forged or extended", () => {
    const [expires, signature] = createSession().split(".");
    for (const forged of ["", "x", expires, `${Number(expires) + 1}.${signature}`, `${expires}.${"A".repeat(43)}`, `${expires}.`, `.${signature}`]) {
      expect(accessOf(request(forged)), forged).toBe("locked");
    }
  });
  it("end when the passcode changes", () => {
    const session = createSession();
    vi.stubEnv("VERIDEX_PASSCODE", "a different passcode");
    expect(accessOf(request(session))).toBe("locked");
  });
});

describe("what the passcode protects", () => {
  const csv = "address,city,state,list_price\n1 Oak St,Dallas,TX,200000";
  const upload = () => {
    const body = new FormData();
    body.set("file", new File([csv], "x.csv"));
    body.set("importedBy", "Sam");
    return { method: "POST", body };
  };
  const answer = { method: "POST", body: JSON.stringify({ row: 2, field: "beds", action: "reject", by: "Sam", issueIds: ["1"] }) };
  const params = { params: Promise.resolve({ id: "x" }) };

  it("refuses writes without a session, and lets them through with one", async () => {
    for (const cookie of [undefined, "forged"]) {
      expect((await save(request(cookie, upload()))).status).toBe(401);
      expect((await decide(request(cookie, answer), params)).status).toBe(401);
    }
    // Past the passcode, these stop only because no database is connected here.
    const reachedDatabase = async (res: Response) => expect((await res.json()).error).toContain("no database is connected");
    await reachedDatabase(await save(request(createSession(), upload())));
    await reachedDatabase(await decide(request(createSession(), answer), params));
  });

  it.each([undefined, "", "short", " ".repeat(30)])("turns writing off when the passcode is %j", async (value) => {
    const session = createSession();
    vi.stubEnv("VERIDEX_PASSCODE", value);
    expect(await GET(request(session)).json()).toEqual({ access: "off" });
    for (const res of [await signIn(value ?? ""), await save(request(session, upload())), await decide(request(session, answer), params)]) {
      expect(res.status).toBe(503);
      expect(await res.text()).toContain("turned off");
    }
  });

  it("keeps the preview public", async () => {
    vi.stubEnv("VERIDEX_PASSCODE", undefined);
    expect((await preview(request(undefined, upload()))).status).toBe(200);
  });

  it("covers every route that can write, including ones added later", () => {
    const open = ["src/app/api/imports/preview/route.ts", "src/app/api/session/route.ts", "src/app/api/ask/route.ts"]; // None of them stores anything.
    const routes = globSync("src/app/**/route.ts").map((f) => f.replaceAll("\\", "/"));
    expect(routes.length).toBeGreaterThan(4);
    for (const file of routes.filter((f) => !open.includes(f))) {
      const handlers = readFileSync(file, "utf8").split(/export (?:async )?function /).slice(1).filter((h) => /^(POST|PUT|PATCH|DELETE)\b/.test(h));
      for (const handler of handlers) expect(handler, file).toMatch(/^\w+\([^\n]*\n {2}const refusal = refuseWithoutAccess\(request\);\n {2}if \(refusal\) return refusal;/);
    }
    for (const file of globSync("src/**/*.{ts,tsx}")) expect(readFileSync(file, "utf8"), file).not.toMatch(/^\s*["']use server["']/m);
  });

  it("gives the assistant nothing that can write", () => {
    const [route, gemini, engine] = ["src/app/api/ask/route.ts", "src/server/gemini.ts", "src/engine/ask.ts"].map((f) => readFileSync(f, "utf8"));
    const fromDatabase = [...route.matchAll(/import \{([^}]*)\} from "@\/db\//g)].flatMap((m) => m[1].split(",").map((n) => n.trim()));
    expect(fromDatabase).toEqual(["getPool", "loadImport", "type SavedImport", "loadForQuality"]);
    expect(route).not.toMatch(/\.(query|connect)\(/);
    for (const code of [gemini, engine]) expect(code).not.toMatch(/@\/db\/|from "pg"|\.query\(/);
  });
});
