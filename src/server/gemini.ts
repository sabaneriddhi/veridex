import { GoogleGenAI, type Interactions } from "@google/genai";
import { instructions, LOOKUPS, lookUp, type Facts } from "@/engine/ask";

/** Never import this from a client component: it reads the API key. */

/** Both are free of charge on Google's free tier, and each has its own quota. The second is used only when the first is busy. */
const MODELS = ["gemini-3.8-flash", "gemini-3.5-flash-lite"];
const MAX_LOOKUP_ROUNDS = 4;
const TOTAL_MS = 50_000;
/** Short enough that the second model still gets a turn when the first hangs. */
const REQUEST_MS = 25_000;

export type Turn = { role: "user" | "assistant"; text: string };
export type Problem = "not configured" | "bad key" | "daily limit" | "busy" | "no answer" | "unavailable";

export class AskError extends Error {
  constructor(readonly problem: Problem) {
    super(problem);
  }
}

const apiKey = () => process.env.GEMINI_API_KEY?.trim() || null;
export const isConfigured = () => apiKey() !== null;

/** Answers the last question in the conversation. Nothing is stored for later at Google's end (`store: false`). */
export async function answer(turns: Turn[], facts: Facts, scope: "all" | "import"): Promise<string> {
  const key = apiKey();
  if (!key) throw new AskError("not configured");
  const mistake = mistakeIn(key);
  if (mistake) {
    console.error("GEMINI_API_KEY cannot be used:", mistake);
    throw new AskError("bad key");
  }
  const ai = new GoogleGenAI({ apiKey: key });
  const system = instructions(facts, scope);
  const deadline = Date.now() + TOTAL_MS;
  let problem: AskError | undefined;
  for (const model of MODELS) {
    try {
      return await converse(ai, model, system, turns, facts, deadline);
    } catch (error) {
      const next = error instanceof AskError ? error : new AskError(problemOf(error));
      // Only the kind and status are logged. The error itself holds the request, with the key and the question.
      console.error("Gemini did not answer", model, next.problem, (error as { status?: number }).status ?? "");
      // The daily limit is worth telling the reader about, even if the second model fails in another way.
      if (problem?.problem !== "daily limit") problem = next;
      if (next.problem === "bad key" || next.problem === "no answer") break;
    }
  }
  throw problem;
}

async function converse(ai: GoogleGenAI, model: string, system: string, turns: Turn[], facts: Facts, deadline: number): Promise<string> {
  const steps: Interactions.Step[] = turns.map(({ role, text }) => ({
    type: role === "user" ? "user_input" : "model_output", content: [{ type: "text", text }],
  }));
  for (let round = 0; ; round++) {
    const left = deadline - Date.now();
    if (left < 1_000) throw new AskError("unavailable");
    const reply = await ai.interactions.create({
      model, input: steps, store: false, system_instruction: system, tools: LOOKUPS,
      generation_config: { thinking_level: "low", tool_choice: round < MAX_LOOKUP_ROUNDS ? "auto" : "none" },
    }, { timeout_ms: Math.min(left, REQUEST_MS), retries: { strategy: "none" } });
    const calls = (reply.steps ?? []).filter((s) => s.type === "function_call");
    if (calls.length === 0 || round >= MAX_LOOKUP_ROUNDS) {
      const text = reply.output_text?.trim();
      if (!text) throw new AskError("no answer");
      return text;
    }
    // Google asks for its own steps back unchanged, followed by every result.
    steps.push(...reply.steps!, ...calls.map((call) => ({
      type: "function_result" as const, name: call.name, call_id: call.id, result: JSON.stringify(lookUp(facts, call.name, call.arguments)),
    })));
  }
}

/** What was pasted instead of a key, for the server log. It describes the value and never repeats it. */
function mistakeIn(key: string): string | null {
  if (key === "GEMINI_API_KEY") return "its value is its own name. Paste the key from Google AI Studio as the value.";
  if (key.includes("=")) return "its value contains '='. Paste only the key, without the name.";
  if (!/^[\w.-]+$/.test(key)) return "its value has quotes, spaces or other characters that keys do not have.";
  return null;
}

function problemOf(error: unknown): Problem {
  const { status, body } = error as { status?: number; body?: unknown };
  const details = typeof body === "string" ? body : "";
  if (status === 401 || status === 403 || (status === 400 && details.includes("API_KEY_INVALID"))) return "bad key";
  if (status === 429) return /quota_exceeded|PerDay/i.test(details) ? "daily limit" : "busy";
  return "unavailable";
}
