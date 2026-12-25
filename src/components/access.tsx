"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { Access } from "@/server/access";

export type AccessState = Access | "checking";

/** Whether this browser may make changes. The server checks again on every write. */
export function useAccess() {
  const [access, setAccess] = useState<AccessState>("checking");
  useEffect(() => {
    let current = true;
    fetch("/api/session", { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => { if (current) setAccess(data.access ?? "locked"); })
      .catch(() => { if (current) setAccess("locked"); });
    return () => { current = false; };
  }, []);
  return [access, setAccess] as const;
}

type Props = { access: AccessState; onChange: (access: Access) => void; purpose: string };

/** Asks for the passcode, or offers to lock again. */
export function AccessPanel({ access, onChange, purpose }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const passcode = new FormData(event.currentTarget).get("passcode");
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/session", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ passcode }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) onChange("unlocked");
      else setError(data?.error ?? "The passcode could not be checked. Try again.");
    } catch {
      setError("The connection was lost. Try again.");
    }
    setBusy(false);
  }

  async function lock() {
    const res = await fetch("/api/session", { method: "DELETE" }).catch(() => null);
    if (res?.ok) onChange("locked");
  }

  if (access === "checking") return <p className="text-sm text-muted">Checking whether you can make changes…</p>;
  if (access === "off") return <p className="text-sm text-muted">This site is read-only. Saving is turned off.</p>;
  if (access === "unlocked") {
    return (
      <p className="text-sm text-muted">
        You can make changes.{" "}
        <button type="button" onClick={lock} className="tap-inline py-1 font-medium text-accent underline underline-offset-4">Lock again</button>
      </p>
    );
  }
  return (
    <form onSubmit={unlock}>
      <p className="text-sm">You are in read-only mode. Enter the team passcode to {purpose}.</p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="min-w-0 flex-1 basis-56 text-sm font-medium">
          Passcode
          <input
            name="passcode" type="password" required maxLength={200} autoComplete="current-password"
            className="mt-1 block w-full rounded-md border border-muted bg-background px-3 py-2 text-base font-normal"
          />
        </label>
        <button type="submit" disabled={busy} className="rounded-md bg-accent px-5 py-2.5 font-medium text-on-accent disabled:opacity-50">
          {busy ? "Checking…" : "Unlock"}
        </button>
      </div>
      {error && <p role="alert" className="mt-3 text-sm font-medium text-bad">{error}</p>}
    </form>
  );
}
