import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

describe("GET /api/health", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("reports the short hash of the deployed commit", async () => {
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "0123456789abcdef");
    const res = GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", commit: "0123456" });
  });

  it("says local when not running on Vercel", async () => {
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", undefined);
    expect(await GET().json()).toEqual({ status: "ok", commit: "local" });
  });
});
