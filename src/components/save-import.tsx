"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AccessPanel, useAccess } from "./access";

type State = { step: "ready"; error?: string; existing?: string } | { step: "saving" };

export function SaveImport({ name, file }: { name: string; file: Blob }) {
  const router = useRouter();
  const [state, setState] = useState<State>({ step: "ready" });
  const [access, setAccess] = useAccess();
  const saving = state.step === "saving";

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const body = new FormData(event.currentTarget);
    body.set("file", file, name);
    setState({ step: "saving" });
    try {
      const res = await fetch("/api/imports", { method: "POST", body });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.id) router.push(`/imports/${data.id}`);
      else if (res.status === 401) {
        setState({ step: "ready" });
        setAccess("locked");
      } else setState({ step: "ready", error: data?.error ?? "The file could not be saved. Try again.", existing: data?.id });
    } catch {
      // The save may have finished before the connection dropped. Saving again is safe: it finds the first copy.
      setState({ step: "ready", error: "The connection was lost. Try again; the file will not be saved twice." });
    }
  }

  const panel = <AccessPanel access={access} onChange={setAccess} purpose="save this file" />;
  if (access !== "unlocked") return <div className="card mt-8 px-5 py-5">{panel}</div>;
  return (
    <div className="card mt-8 px-5 py-5">
      <form onSubmit={save}>
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-0 flex-1 basis-56 text-sm font-medium">
            Your name
            <input
              name="importedBy" required maxLength={80} autoComplete="name"
              className="field mt-1.5"
            />
          </label>
          <button type="submit" disabled={saving} className="btn btn-gold">
            {saving ? "Saving…" : "Save import"}
          </button>
        </div>
        <p className="mt-3 text-sm text-muted">
          Keeps the original file, every row and each change. Anyone with the link can open a saved import, and its homes are compared with other saved files.
        </p>
        {state.step === "ready" && state.error && (
          <p role="alert" className="mt-3 text-sm text-bad">
            {state.error}{" "}
            {state.existing && <Link href={`/imports/${state.existing}`} className="link tap-inline">Open the saved import</Link>}
          </p>
        )}
      </form>
      <div className="mt-2">{panel}</div>
    </div>
  );
}
