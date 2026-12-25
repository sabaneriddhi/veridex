const MAX_BYTES = 2 * 1024 * 1024;

export const refuse = (error: string, status: number) => Response.json({ error }, { status });

export type Upload = { name: string; bytes: Uint8Array; text: string; form: FormData };

/** Reads the uploaded file, or returns the response that explains why it cannot be used. */
export async function readUpload(request: Request): Promise<Upload | Response> {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES + 10_000) {
    return refuse("This file is larger than the 2 MB limit.", 413);
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return refuse("No file was received.", 400);
  }
  const file = form.get("file");
  if (!(file instanceof File)) return refuse("No file was received.", 400);
  if (file.size > MAX_BYTES) return refuse("This file is larger than the 2 MB limit.", 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  return { name: plainText(file.name, 200) || "import.csv", bytes, text: decode(bytes), form };
}

/** One tidy line of text, without control characters, for names a person typed. */
export function plainText(value: FormDataEntryValue | null, maxLength: number): string {
  return typeof value === "string" ? value.replace(/[\p{Cc}\s]+/gu, " ").trim().slice(0, maxLength).trim() : "";
}

/** Older Excel exports are often Windows-1252 rather than UTF-8. */
function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** The listings are in the US, so "in the future" is judged by US Eastern time. */
export function usToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
}
