import { analyzeCsv } from "@/engine/analyze";
import { ImportError } from "@/engine/parse";
import { readUpload, refuse, usToday } from "../upload";

/** Analyzes an uploaded CSV and returns a preview. Nothing is stored. */
export async function POST(request: Request) {
  const upload = await readUpload(request);
  if (upload instanceof Response) return upload;
  try {
    return Response.json(analyzeCsv(upload.text, usToday()));
  } catch (error) {
    if (error instanceof ImportError) return refuse(error.message, 422);
    console.error("Preview failed", error);
    return refuse("Something went wrong while reading this file.", 500);
  }
}
