import { analyzeCsv } from "@/engine/analyze";
import { ImportError } from "@/engine/parse";

const MAX_BYTES = 2 * 1024 * 1024;

const refuse = (error: string, status: number) => Response.json({ error }, { status });

/** Analyzes an uploaded CSV and returns a preview. Nothing is stored. */
export async function POST(request: Request) {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES + 10_000) {
    return refuse("This file is larger than the 2 MB limit.", 413);
  }
  let file: FormDataEntryValue | null;
  try {
    file = (await request.formData()).get("file");
  } catch {
    return refuse("No file was received.", 400);
  }
  if (!(file instanceof File)) return refuse("No file was received.", 400);
  if (file.size > MAX_BYTES) return refuse("This file is larger than the 2 MB limit.", 413);

  try {
    return Response.json(analyzeCsv(decode(await file.arrayBuffer()), usToday()));
  } catch (error) {
    if (error instanceof ImportError) return refuse(error.message, 422);
    console.error("Preview failed", error);
    return refuse("Something went wrong while reading this file.", 500);
  }
}

/** Older Excel exports are often Windows-1252 rather than UTF-8. */
function decode(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** The listings are in the US, so "in the future" is judged by US Eastern time. */
function usToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
}
