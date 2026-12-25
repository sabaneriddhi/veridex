"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { AccessPanel, useAccess } from "./access";

export function RolledBackNotice({ by, when, reason }: { by: string; when: string; reason: string | null }) {
  return (
    <div role="status" className="mt-6 max-w-2xl border-l-2 border-bad pl-4 leading-relaxed">
      <p className="font-medium text-bad">This import was rolled back and no longer counts.</p>
      <p className="text-sm">By {by} on {when} Eastern.{reason && ` Reason: ${reason}`}</p>
      <p className="text-sm text-muted">Everything below is kept as a record. The same file can be imported again.</p>
    </div>
  );
}

export function RollbackImport({ importId }: { importId: string }) {
  const router = useRouter();
  const [access, setAccess] = useAccess();
  const [saving, setSaving] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const busy = saving || refreshing;

  async function rollBack(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/imports/${importId}/rollback`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ by: form.get("by"), reason: form.get("reason") }),
      });
      const data = await res.json().catch(() => null);
      if (res.status === 401) setAccess("locked");
      if (res.ok || res.status === 409) startRefresh(() => router.refresh());
      else setError(data?.error ?? "The import could not be rolled back. Try again.");
    } catch {
      setError("The connection was lost. Refresh the page to see whether the import was rolled back.");
    }
    setSaving(false);
  }

  const field = "mt-1 block w-full rounded-md border border-muted bg-background px-3 py-2 text-base font-normal";
  return (
    <details id="rollback" className="mt-6 max-w-2xl rounded-lg border border-line bg-panel">
      <summary className="cursor-pointer px-4 py-3 text-sm font-medium -outline-offset-2">Roll back this import</summary>
      <div className="border-t border-line px-4 py-4">
        {access === "unlocked" && (
          <form onSubmit={rollBack} className="mb-3 space-y-3 text-sm">
            <p className="leading-relaxed">
              Its values stop counting for every home. The file, its records and its decisions are kept.
              This cannot be undone, but the same file can be imported again.
            </p>
            <label className="block font-medium">Your name<input name="by" required maxLength={80} autoComplete="name" className={field} /></label>
            <label className="block font-medium">Reason<input name="reason" required maxLength={300} className={field} /></label>
            <button type="submit" disabled={busy} className="rounded-md border border-bad px-4 py-2.5 font-medium text-bad disabled:opacity-50">
              {busy ? "Rolling back…" : "Roll back import"}
            </button>
          </form>
        )}
        <AccessPanel access={access} onChange={setAccess} purpose="roll back this import" />
        {error && <p role="alert" className="mt-3 text-sm font-medium text-bad">{error}</p>}
      </div>
    </details>
  );
}
