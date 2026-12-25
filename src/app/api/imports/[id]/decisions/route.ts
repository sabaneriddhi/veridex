import { getPool } from "@/db/client";
import { saveAnswer, type Answer } from "@/db/decisions";
import { refuseWithoutAccess } from "@/server/access";
import { plainText, refuse } from "../../upload";

const ACTIONS = ["approve", "edit", "reject", "reopen"];

/** Saves a reviewer's answer to one question. */
export async function POST(request: Request, { params }: RouteContext<"/api/imports/[id]/decisions">) {
  const refusal = refuseWithoutAccess(request);
  if (refusal) return refusal;
  const { id } = await params;
  const text = await request.text().catch(() => "");
  if (text.length > 100_000) return refuse("This request is too large.", 413);
  let body: Partial<Record<keyof Answer, unknown>> | null = null;
  try {
    body = JSON.parse(text);
  } catch {}
  const { row, field, action, value, note, by, issueIds } = body ?? {};
  if (
    !Number.isInteger(row) || typeof field !== "string" || !ACTIONS.includes(action as string) ||
    !(value === null || value === undefined || typeof value === "string") ||
    !Array.isArray(issueIds) || !issueIds.every((i) => typeof i === "string" && /^\d{1,18}$/.test(i))
  ) return refuse("This request is not complete.", 400);
  const name = plainText(typeof by === "string" ? by : null, 80);
  if (!name) return refuse("Enter your name first, so others can see who decided.", 400);
  if (!process.env.DATABASE_URL) return refuse("Saving is not available, because no database is connected.", 503);

  try {
    const result = await saveAnswer(getPool(), id, {
      row: row as number, field, action: action as Answer["action"], by: name, issueIds,
      value: typeof value === "string" ? value.slice(0, 200) : null,
      note: plainText(typeof note === "string" ? note : null, 500) || null,
    });
    if (result.ok) return Response.json({ ok: true }, { status: 201 });
    return refuse(result.error, { missing: 404, changed: 409, invalid: 422 }[result.reason]);
  } catch (error) {
    // The full message can name the host or contain a person's data, so only the code is logged.
    console.error("Saving a decision failed", (error as { code?: string }).code ?? "unknown");
    return refuse("Your decision could not be saved. Try again.", 503);
  }
}
