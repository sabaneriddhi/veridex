import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "postgresql://user:hunter2@127.0.0.1:1/secret_db";

describe("GET /api/health", () => {
  beforeEach(() => {
    vi.resetModules(); // The connection pool is shared, so each test needs a fresh one.
    vi.stubEnv("DATABASE_URL", undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });
  const get = async () => (await import("./route")).GET();

  it("reports the short hash of the deployed commit", async () => {
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "0123456789abcdef");
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", commit: "0123456", database: "not configured" });
  });

  it("reports an unreachable database without leaking its address or password", async () => {
    vi.stubEnv("DATABASE_URL", SECRET);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await get();
    const body = await res.text();
    expect(res.status).toBe(503);
    expect(JSON.parse(body)).toMatchObject({ status: "degraded", database: "unreachable" });
    for (const output of [body, JSON.stringify(log.mock.calls)]) {
      expect(output).not.toMatch(/hunter2|127\.0\.0\.1|secret_db/);
    }
  });
});
