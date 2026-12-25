import { accessOf, createSession, isPasscode, recordFailure, sessionCookie, switchedOff, tooManyFailures } from "@/server/access";

export const dynamic = "force-dynamic";

const reply = (body: object, status: number, cookie?: string) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...(cookie && { "Set-Cookie": cookie }) } });

/** Says whether this browser may make changes. */
export function GET(request: Request) {
  return reply({ access: accessOf(request) }, 200);
}

/** Exchanges the passcode for a session cookie. */
export async function POST(request: Request) {
  if (accessOf(request) === "off") return switchedOff();
  // Vercel sets this header itself, so a visitor cannot fake it there.
  const who = request.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "unknown";
  if (tooManyFailures(who)) return reply({ error: "Too many wrong passcodes. Wait ten minutes and try again." }, 429);
  const text = await request.text().catch(() => "");
  let passcode: unknown;
  try {
    passcode = text.length > 1_000 ? null : JSON.parse(text)?.passcode;
  } catch {}
  if (typeof passcode !== "string" || !isPasscode(passcode)) {
    recordFailure(who);
    return reply({ error: "That passcode is not right." }, 401);
  }
  return reply({ access: "unlocked" }, 200, sessionCookie(createSession()));
}

/** Locks this browser again. */
export function DELETE() {
  return reply({ access: "locked" }, 200, sessionCookie(null));
}
