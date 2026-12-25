import { getPool } from "@/db/client";
import { rollBackImport } from "@/db/rollback";
import { refuseWithoutAccess } from "@/server/access";
import { plainText, refuse } from "../../upload";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Rolls back an import. Nothing is deleted. */
export async function POST(request: Request, { params }: RouteContext<"/api/imports/[id]/rollback">) {
  const refusal = refuseWithoutAccess(request);
  if (refusal) return refusal;
  const { id } = await params;
  const text = await request.text().catch(() => "");
  let body: { by?: unknown; reason?: unknown } | null = null;
  try {
    body = text.length > 10_000 ? null : JSON.parse(text);
  } catch {}
  const by = plainText(typeof body?.by === "string" ? body.by : null, 80);
  const reason = plainText(typeof body?.reason === "string" ? body.reason : null, 300);
  if (!by || !reason) return refuse("Enter your name and the reason, so others can see why.", 400);
  if (!UUID.test(id)) return refuse("This import does not exist.", 404);
  if (!process.env.DATABASE_URL) return refuse("Saving is not available, because no database is connected.", 503);

  try {
    const result = await rollBackImport(getPool(), id, by, reason);
    if (result === "missing") return refuse("This import does not exist.", 404);
    if (result === "already") return refuse("This import was already rolled back.", 409);
    return Response.json({ ok: true });
  } catch (error) {
    // The full message can name the host or contain a person's data, so only the code is logged.
    console.error("Rollback failed", (error as { code?: string }).code ?? "unknown");
    return refuse("The import could not be rolled back, and nothing changed. Try again.", 503);
  }
}
