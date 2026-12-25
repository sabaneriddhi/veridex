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
          <button type="button" onClick={() => setState({ step: "choose" })} className="btn btn-secondary">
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
    <div>
      <div className="relative overflow-hidden rounded-2xl border border-line bg-gold-soft">
        <Streets />
        <div className="relative grid items-center gap-10 px-5 py-10 sm:px-10 sm:py-14 lg:grid-cols-[1.1fr_1fr] lg:gap-14 lg:px-14 lg:py-20">
          <div>
            <h1 className="text-4xl leading-[1.08] font-semibold tracking-tighter text-balance sm:text-5xl lg:text-6xl">Property records you can trust</h1>
            <p className="mt-5 max-w-lg text-lg leading-relaxed text-pretty">
              Upload a messy CSV. Veridex fixes what is certain, combines duplicate listings into one record per home, and asks a person about the rest.
            </p>
            <p className="mt-6 text-sm">
              No file handy?{" "}
              <button type="button" disabled={reading} onClick={sendSample} className="link tap-inline py-1 disabled:opacity-50">
                Try the sample file
              </button>{" "}
              with 187 messy records.
            </p>
          </div>

          <div>
            <div
              onDragOver={(e) => { e.preventDefault(); if (!reading) setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                if (!reading) sendFile(e.dataTransfer.files[0]);
              }}
              className="rounded-xl bg-panel p-3 shadow-float"
            >
              <div className={`rounded-lg border-2 border-dashed px-5 py-10 text-center transition-colors sm:py-14 ${dragging ? "border-gold bg-gold-soft" : "border-line"}`}>
                <svg aria-hidden viewBox="0 0 48 48" className="mx-auto size-12">
                  <path d="M13 5h16l9 9v29H13z" className="fill-background stroke-foreground" strokeWidth="2" strokeLinejoin="round" />
                  <path d="M29 5v9h9" fill="none" className="stroke-foreground" strokeWidth="2" strokeLinejoin="round" />
                  <path d="M25.5 35V22m-5.5 5l5.5-5.5L31 27" fill="none" className="stroke-gold" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <p role="status" className="mt-4 font-medium">
                  {reading ? `Checking ${state.name}…` : "Drop a CSV here, or choose one from your device."}
                </p>
                <input
                  ref={input} type="file" accept={CSV_TYPES} className="sr-only" tabIndex={-1} aria-label="CSV file"
                  onChange={(e) => { sendFile(e.target.files?.[0]); e.target.value = ""; }}
                />
                <button type="button" disabled={reading} onClick={() => input.current?.click()} className="btn btn-primary mt-5 px-7">Choose a CSV</button>
                <p className="mt-5 text-sm text-muted">Needs address, city, state and price columns. Up to 3,000 records or 2 MB.</p>
              </div>
            </div>
            {state.step === "choose" && state.error && (
              <p role="alert" className="mt-4 rounded-md border border-bad bg-bad-soft px-4 py-3 font-medium text-bad">{state.error}</p>
            )}
          </div>
        </div>
      </div>

      <ul className="mt-12 grid gap-8 sm:grid-cols-3 sm:gap-10">
        {STEPS.map(({ title, text }) => (
          <li key={title} className="border-t-2 border-gold pt-5">
            <h2 className="section-title">{title}</h2>
            <p className="mt-2 leading-relaxed text-muted">{text}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

const STEPS = [
  { title: "See every change", text: "Each fix shows the original value, the new one and the reason. Your file is never altered." },
  { title: "Settle what conflicts", text: "When sources disagree, you see their values side by side and decide which one stands." },
  { title: "Know what to rely on", text: "Every home gets a trust score out of 100, with the reason for each point it lost." },
];

/** A faint street plan behind the heading. Only decoration, and not a real place. */
function Streets() {
  return (
    <svg aria-hidden viewBox="0 0 1200 600" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 size-full stroke-gold opacity-30 [mask-image:linear-gradient(to_bottom,transparent_45%,black)] lg:[mask-image:linear-gradient(to_right,transparent_35%,black_75%)]" fill="none">
      <path strokeWidth="1.5" d="M-20 90L1220 10M-20 190L1220 110M-20 300L1220 220M-20 420L1220 340M-20 540L1220 460M90 -20L190 620M250 -20L350 620M420 -20L520 620M560 -20L660 620M740 -20L840 620M900 -20L1000 620M1060 -20L1160 620" />
      <path strokeWidth="5" d="M-20 360C200 330 330 420 560 350S900 160 1220 190M640 -20C610 160 720 300 690 620" />
    </svg>
  );
}
