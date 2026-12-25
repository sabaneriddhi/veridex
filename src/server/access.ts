import { createHmac, scryptSync, timingSafeEqual } from "node:crypto";

/**
 * One shared passcode protects everything that writes. Reading stays public.
 * If the passcode is missing or too short, writing is off, so a setup mistake never leaves it open.
 */
const MIN_LENGTH = 16;
const HOURS = 12;
// The "__Host-" prefix makes browsers refuse the cookie from another domain or without HTTPS.
export const COOKIE = process.env.NODE_ENV === "production" ? "__Host-veridex" : "veridex";

const passcode = () => {
  const value = process.env.VERIDEX_PASSCODE?.trim() ?? "";
  return value.length >= MIN_LENGTH ? value : null;
};

/** Signs sessions. It comes from the passcode, so changing the passcode ends every session. */
let cached: { passcode: string; key: Buffer } | undefined;
function signingKey(secret: string): Buffer {
  if (cached?.passcode !== secret) cached = { passcode: secret, key: scryptSync(secret, "veridex session v1", 32) };
  return cached.key;
}
const sign = (key: Buffer, text: string) => createHmac("sha256", key).update(text).digest();

/** Compares in constant time, so response times say nothing about how close a guess was. */
export function isPasscode(guess: string): boolean {
  const secret = passcode();
  if (!secret) return false;
  const key = signingKey(secret);
  return timingSafeEqual(sign(key, `guess:${guess.trim()}`), sign(key, `guess:${secret}`));
}

export function createSession(now = Date.now()): string {
  const secret = passcode();
  if (!secret) throw new Error("No passcode is set.");
  const expires = String(now + HOURS * 3_600_000);
  return `${expires}.${sign(signingKey(secret), `session:${expires}`).toString("base64url")}`;
}

export type Access = "unlocked" | "locked" | "off";

export function accessOf(request: { headers: Pick<Headers, "get"> }, now = Date.now()): Access {
  const secret = passcode();
  if (!secret) return "off";
  const cookie = request.headers.get("cookie")?.split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  const [, expires, signature] = /^(\d{1,15})\.([\w-]{43})$/.exec(cookie ?? "") ?? [];
  if (!expires) return "locked";
  const valid = timingSafeEqual(Buffer.from(signature, "base64url"), sign(signingKey(secret), `session:${expires}`));
  return valid && Number(expires) > now ? "unlocked" : "locked";
}

const respond = (error: string, status: number) =>
  Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

export const switchedOff = () => respond("Saving is turned off on this site.", 503);

/** Every route that writes calls this first. Returns the refusal, or null if the request may go on. */
export function refuseWithoutAccess(request: Request): Response | null {
  const access = accessOf(request);
  if (access === "off") return switchedOff();
  return access === "locked" ? respond("Enter the passcode to make changes. You may have been signed out.", 401) : null;
}

export function sessionCookie(value: string | null): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${COOKIE}=${value ?? ""}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${value ? HOURS * 3600 : 0}${secure}`;
}

/**
 * Slows down guessing. Each server counts on its own, so the passcode's length is the real protection.
 */
const WINDOW = 10 * 60_000;
const MAX_FAILURES = 10;
const failures = new Map<string, { count: number; until: number }>();

export function tooManyFailures(who: string, now = Date.now()): boolean {
  const entry = failures.get(who);
  return entry !== undefined && entry.until > now && entry.count >= MAX_FAILURES;
}

export function recordFailure(who: string, now = Date.now()): void {
  if (failures.size > 10_000) failures.clear();
  const entry = failures.get(who);
  failures.set(who, entry && entry.until > now ? { ...entry, count: entry.count + 1 } : { count: 1, until: now + WINDOW });
}
