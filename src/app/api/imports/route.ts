import { getPool } from "@/db/client";
import { saveImport } from "@/db/imports";
import { ImportError } from "@/engine/parse";
import { refuseWithoutAccess } from "@/server/access";
import { plainText, readUpload, refuse, usToday } from "./upload";

/** Saves an uploaded CSV. The file is analyzed again here, so nothing the browser computed is trusted. */
export async function POST(request: Request) {
  const refusal = refuseWithoutAccess(request);
  if (refusal) return refusal;
  const upload = await readUpload(request);
  if (upload instanceof Response) return upload;
  const importedBy = plainText(upload.form.get("importedBy"), 80);
  if (!importedBy) return refuse("Enter your name, so others can see who saved this file.", 400);
  if (!process.env.DATABASE_URL) return refuse("Saving is not available, because no database is connected.", 503);

  try {
    const { id, created } = await saveImport(getPool(), {
      filename: upload.name, bytes: upload.bytes, text: upload.text, importedBy, today: usToday(),
    });
    return created ? Response.json({ id }, { status: 201 }) : Response.json({ id, error: "This file is already saved." }, { status: 409 });
  } catch (error) {
    if (error instanceof ImportError) return refuse(error.message, 422);
    // The full message can name the host or contain a person's data, so only the code is logged.
    console.error("Import failed", (error as { code?: string }).code ?? "unknown");
    return refuse("The file could not be saved, and nothing was stored. Try again.", 503);
  }
}
