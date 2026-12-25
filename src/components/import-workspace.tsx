"use client";

import { useRef, useState } from "react";
import type { Preview } from "@/engine/types";
import { ImportPreview } from "./import-preview";
import { SaveImport } from "./save-import";

type State =
  | { step: "choose"; error?: string }
  | { step: "reading"; name: string }
  | { step: "done"; name: string; preview: Preview; file: Blob };

/** Phones label CSV files in different ways, and hide the ones that do not match. */
const CSV_TYPES = ".csv,text/csv,text/comma-separated-values,application/csv,application/vnd.ms-excel,text/plain";

export function ImportWorkspace() {
  const [state, setState] = useState<State>({ step: "choose" });
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function send(name: string, getFile: () => Promise<Blob>) {
    setState({ step: "reading", name });
    try {
      const body = new FormData();
      const file = await getFile();
      body.set("file", file, name);
      const res = await fetch("/api/imports/preview", { method: "POST", body });
      const data = await res.json().catch(() => null);
      if (res.ok && data) setState({ step: "done", name, preview: data, file });
      else if (res.status === 413) setState({ step: "choose", error: "This file is larger than the 2 MB limit." });
      else setState({ step: "choose", error: data?.error ?? "The file could not be read. Try again." });
    } catch {
      setState({ step: "choose", error: "The upload did not go through. Check your connection and try again." });
    }
  }

  const sendFile = (file: File | undefined) => {
    if (file) void send(file.name, async () => file);
  };
  const sendSample = () =>
    send("messy-properties.csv", async () => {
      const res = await fetch("/sample.csv");
      if (!res.ok) throw new Error("Sample unavailable");
      return res.blob();
    });

  if (state.step === "done") {
    return (
      <ImportPreview
        name={state.name} preview={state.preview} note="Preview only. Nothing has been saved yet."
        action={
          <button type="button" onClick={() => setState({ step: "choose" })} className="rounded-md border border-muted px-4 py-2 font-medium">
            Check another file
          </button>
        }
      >
        <SaveImport name={state.name} file={state.file} />
      </ImportPreview>
    );
  }

  const reading = state.step === "reading";
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="text-3xl font-semibold tracking-tight text-balance">Check a property file</h1>
      <p className="mt-3 leading-relaxed text-muted">
        Upload a CSV to see what can be fixed automatically and what needs a person to decide. Nothing is saved until you choose to.
      </p>

      <div
        onDragOver={(e) => { e.preventDefault(); if (!reading) setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (!reading) sendFile(e.dataTransfer.files[0]);
        }}
        className={`mt-8 rounded-lg border border-dashed px-6 py-12 text-center ${dragging ? "border-accent bg-background" : "border-muted bg-panel"}`}
      >
        <p role="status" className="text-muted">
          {reading ? `Checking ${state.name}…` : "Drop a CSV here, or choose one from your device."}
        </p>
        <input
          ref={input} type="file" accept={CSV_TYPES} className="sr-only" tabIndex={-1} aria-label="CSV file"
          onChange={(e) => { sendFile(e.target.files?.[0]); e.target.value = ""; }}
        />
        <button
          type="button" disabled={reading} onClick={() => input.current?.click()}
          className="mt-5 rounded-md bg-accent px-5 py-2.5 font-medium text-on-accent disabled:opacity-50"
        >
          Choose a CSV
        </button>
      </div>

      {state.step === "choose" && state.error && (
        <p role="alert" className="mt-4 rounded-md border border-bad px-4 py-3 text-bad">{state.error}</p>
      )}

      <p className="mt-6 text-sm text-muted">
        No file handy?{" "}
        <button type="button" disabled={reading} onClick={sendSample} className="tap-inline py-1 font-medium text-accent underline underline-offset-4 disabled:opacity-50">
          Try the sample file
        </button>{" "}
        with 187 messy records.
      </p>
      <p className="mt-2 text-sm text-muted">
        Needs address, city, state and price columns. Up to 3,000 records or 2 MB.
      </p>
    </div>
  );
}
