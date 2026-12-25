import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { POST } from "./route";

const upload = (content: BlobPart | null) => {
  const body = new FormData();
  if (content !== null) body.set("file", new File([content], "test.csv"));
  return POST(new Request("http://test/api/imports/preview", { method: "POST", body }));
};

describe("POST /api/imports/preview", () => {
  it("previews the challenge file", async () => {
    const res = await upload(readFileSync("data/messy-properties.csv", "utf8"));
    expect(res.status).toBe(200);
    expect((await res.json()).totals).toMatchObject({ records: 187, homes: 120 });
  });

  it("reads Windows-1252 files", async () => {
    const text = "address,city,state,list_price\n5 Oak St,Ca\u00f1on City,CO,200000";
    const res = await upload(Uint8Array.from(text, (c) => c.charCodeAt(0)));
    expect((await res.json()).records[0].clean.city).toBe("Ca\u00f1on City");
  });

  it("explains what is wrong with a bad upload", async () => {
    expect((await upload(null)).status).toBe(400);
    expect((await upload("a,b\n1,2")).status).toBe(422);
    const large = await upload("x".repeat(2 * 1024 * 1024 + 1));
    expect(large.status).toBe(413);
    expect((await large.json()).error).toContain("2 MB");
  });
});
