import { getPool } from "@/db/client";
import { loadImport, type SavedImport } from "@/db/imports";
import { loadForQuality } from "@/db/quality";
import { factsFor, homesNamed } from "@/engine/ask";
import { accessOf } from "@/server/access";
import { answer, AskError, isConfigured, type Problem, type Turn } from "@/server/gemini";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BODY = 60_000;
const MAX_TURNS = 12;
const MAX_QUESTION = 1_000;
const MAX_ANSWER = 6_000;

const PROBLEMS: Record<Problem, [status: number, message: string]> = {
  "not configured": [503, "Ask Veridex is not set up on this site yet. Everything else works as usual."],
  "bad key": [503, "Ask Veridex is not set up correctly on this site. Everything else works as usual."],
  "daily limit": [429, "Ask Veridex has used up its free questions for today. They come back at midnight Pacific time."],
  busy: [429, "Ask Veridex is busy right now. Wait a minute and try again."],
  "no answer": [502, "No answer came back for that question. Try asking it another way."],
  unavailable: [502, "Gemini could not be reached. Try again in a moment."],
};

const reply = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Answers a question about saved records. It reads the database and never writes to it. */
export async function POST(request: Request) {
  if (!isConfigured()) return fail("not configured");
  const text = await request.text().catch(() => "");
  const asked = text.length > MAX_BODY ? null : read(text);
  if (!asked) return reply({ error: `Ask a question of up to ${MAX_QUESTION.toLocaleString("en-US")} characters.` }, 400);
  // Vercel sets this header itself, so a visitor cannot fake it there.
  if (tooMany(request.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "unknown")) {
    return reply({ error: "That is a lot of questions at once. Wait a few minutes and try again." }, 429);
  }

  let imports: SavedImport[];
  try {
    if (asked.importId === null) imports = (await loadForQuality(getPool())).imports;
    else {
      const one = await loadImport(getPool(), asked.importId);
      if (!one) return reply({ error: "This import does not exist." }, 404);
      if (one.rolledBack) return reply({ error: "This import was rolled back, so its records no longer count. Open another page to ask about the rest." }, 409);
      imports = [one];
    }
  } catch (error) {
    // The full message can name the database host, so only the code is logged.
    console.error("Loading records for a question failed", (error as { code?: string }).code ?? "unknown");
    return reply({ error: "The saved records could not be loaded right now. Try again in a moment." }, 503);
  }
  if (imports.length === 0) return reply({ answer: "No files have been saved yet, so there is nothing to answer from. Check a file and save it first.", homes: [] });

  // The same rule as the map: whoever has an import's link can already read it, and everything else needs the passcode.
  const showPrivate = asked.importId !== null || accessOf(request) === "unlocked";
  const facts = factsFor(imports.map((i) => ({ id: i.id, filename: i.filename, importedAt: i.importedAt, records: i.preview.records, others: i.others })), showPrivate);
  try {
    const said = await answer(asked.turns, facts, asked.importId === null ? "all" : "import");
    return reply({ answer: said, homes: homesNamed(facts, said) });
  } catch (error) {
    if (error instanceof AskError) return fail(error.problem);
    console.error("Answering a question failed", (error as Error).name);
    return fail("unavailable");
  }
}

function fail(problem: Problem) {
  const [status, error] = PROBLEMS[problem];
  return reply({ error }, status);
}

/** The conversation so far, ending with a question. Null if it is anything else. */
function read(text: string): { turns: Turn[]; importId: string | null } | null {
  let body: { messages?: unknown; importId?: unknown } | null;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  const { messages, importId = null } = body ?? {};
  if (!Array.isArray(messages) || (importId !== null && typeof importId !== "string")) return null;
  const turns: Turn[] = [];
  for (const m of messages.slice(-MAX_TURNS)) {
    if ((m?.role !== "user" && m?.role !== "assistant") || typeof m.text !== "string" || m.text.trim() === "") return null;
    if (m.role === "user" && m.text.length > MAX_QUESTION) return null;
    turns.push({ role: m.role, text: m.text.trim().slice(0, MAX_ANSWER) });
  }
  while (turns[0]?.role === "assistant") turns.shift();
  return turns.at(-1)?.role === "user" ? { turns, importId } : null;
}

/** Keeps one visitor from using up the free quota. Each server counts on its own, so this is only a brake. */
const WINDOW = 10 * 60_000;
const MAX_QUESTIONS = 20;
const asks = new Map<string, { count: number; until: number }>();
function tooMany(who: string, now = Date.now()): boolean {
  if (asks.size > 10_000) asks.clear();
  const entry = asks.get(who);
  if (!entry || entry.until <= now) {
    asks.set(who, { count: 1, until: now + WINDOW });
    return false;
  }
  return ++entry.count > MAX_QUESTIONS;
}
