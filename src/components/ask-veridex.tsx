"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

type Message = { role: "user" | "assistant"; text: string; homes?: { label: string; href: string }[] };

const ASK = "veridex:ask";
const MAX_QUESTION = 1_000;
const IDEAS = {
  all: ["Which homes should I review first?", "Which source is the least reliable, and why?", "Which city has the most unresolved issues?"],
  import: ["What still needs a decision in this file?", "Which homes have the lowest trust scores, and why?", "What have reviewers decided so far?"],
};

/** Opens the chat and asks about one home. */
export function AskAboutHome({ address, place }: { address: string; place: string }) {
  const question = `What should I know about ${address}${place ? `, ${place}` : ""}, and why does it have its trust score?`;
  return (
    <button type="button" onClick={() => window.dispatchEvent(new CustomEvent(ASK, { detail: question }))} className="link min-h-11 text-left">
      Ask about this home
    </button>
  );
}

/** Reading the address needs a boundary, so that pages can still be built ahead of time. */
export function AskVeridex() {
  return <Suspense><Chat /></Suspense>;
}

/** The import the reader has open, if any. Its link already shows everything in it. */
function useOpenImport(): string | null {
  const path = usePathname();
  const only = useSearchParams().get("import");
  return /^\/imports\/([^/]+)/.exec(path)?.[1] ?? (path === "/map" ? only : null);
}

function Chat() {
  const importId = useOpenImport();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const request = useRef<AbortController | null>(null);

  const send = useCallback(async (thread: Message[]) => {
    request.current?.abort();
    const current = request.current = new AbortController();
    setMessages(thread);
    setError(null);
    setBusy(true);
    let failure = "The connection was lost. Try again.";
    try {
      const res = await fetch("/api/ask", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: current.signal,
        body: JSON.stringify({ importId, messages: thread.slice(-12).map(({ role, text }) => ({ role, text })) }),
      });
      const data = await res.json().catch(() => null);
      if (request.current !== current) return;
      if (res.ok && typeof data?.answer === "string") {
        setMessages([...thread, { role: "assistant", text: data.answer, homes: data.homes }]);
        setBusy(false);
        return;
      }
      failure = data?.error ?? "Something went wrong. Try again.";
    } catch {}
    if (request.current !== current) return;
    setError(failure);
    setBusy(false);
  }, [importId]);

  const ask = useCallback((question: string) => {
    const text = question.trim();
    if (!text) return;
    // A question that was never answered is replaced, not sent along.
    send([...(messages.at(-1)?.role === "user" ? messages.slice(0, -1) : messages), { role: "user", text }]);
  }, [messages, send]);

  useEffect(() => {
    const onAsk = (event: Event) => {
      setOpen(true);
      ask((event as CustomEvent<string>).detail);
    };
    window.addEventListener(ASK, onAsk);
    return () => window.removeEventListener(ASK, onAsk);
  }, [ask]);

  useEffect(() => { if (open) input.current?.focus({ preventScroll: true }); }, [open]);
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }); }, [messages, busy, error, open]);

  function close() {
    setOpen(false);
    // The button is not on the page until the panel has gone.
    requestAnimationFrame(() => opener.current?.focus());
  }
  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (busy || !draft.trim()) return;
    ask(draft);
    setDraft("");
  }
  function restart() {
    request.current?.abort();
    request.current = null;
    setMessages([]);
    setError(null);
    setBusy(false);
    input.current?.focus();
  }

  if (!open) {
    return (
      <button ref={opener} type="button" onClick={() => setOpen(true)} className="btn btn-primary fixed right-4 bottom-4 z-40 rounded-full shadow-float sm:right-6 sm:bottom-6">
        <Spark /> Ask Veridex
      </button>
    );
  }
  return (
    <section
      role="dialog" aria-label="Ask Veridex" onKeyDown={(e) => { if (e.key === "Escape") close(); }}
      className="fixed inset-0 z-40 flex flex-col bg-panel sm:inset-auto sm:right-6 sm:bottom-6 sm:h-[min(42rem,calc(100dvh-7rem))] sm:w-[26rem] sm:overflow-hidden sm:rounded-xl sm:border sm:border-line sm:shadow-float"
    >
      <header className="flex items-center gap-2 border-b border-line py-2 pr-2 pl-5">
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 font-semibold tracking-tight"><Spark /> Ask Veridex</h2>
          <p className="text-xs text-muted">{importId ? "Answers from this import" : "Answers from all saved imports"}</p>
        </div>
        {messages.length > 0 && <button type="button" onClick={restart} className="cursor-pointer px-3 text-sm font-semibold text-muted hover:text-foreground">New chat</button>}
        <button type="button" onClick={close} aria-label="Close" className="flex size-11 cursor-pointer items-center justify-center rounded-md hover:bg-sand">
          <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-none stroke-current" strokeWidth="1.75" strokeLinecap="round"><path d="M3 3l10 10M13 3L3 13" /></svg>
        </button>
      </header>

      <div ref={log} role="log" aria-label="Conversation" tabIndex={0} className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-5 text-sm leading-relaxed -outline-offset-2">
        {messages.length === 0 && !busy && (
          <>
            <p className="text-lg leading-snug font-semibold tracking-tight text-balance">Ask about homes, trust scores, sources and review decisions.</p>
            <ul className="space-y-2">
              {IDEAS[importId ? "import" : "all"].map((idea) => (
                <li key={idea}>
                  <button type="button" onClick={() => ask(idea)} className="w-full cursor-pointer rounded-md border border-line px-4 py-2.5 text-left font-medium transition-colors hover:border-foreground hover:bg-sand">{idea}</button>
                </li>
              ))}
            </ul>
            <p className="text-muted">It only reads. It cannot change a record or make a decision.</p>
          </>
        )}
        {messages.map((m, i) => m.role === "user" ? (
          <p key={i} className="ml-8 w-fit justify-self-end rounded-xl rounded-br-sm bg-accent px-4 py-2.5 whitespace-pre-wrap text-on-accent sm:ml-auto sm:max-w-[85%]">{m.text}</p>
        ) : (
          <div key={i}>
            <Answer text={m.text} />
            {m.homes && m.homes.length > 0 && (
              <ul aria-label="Check these homes" className="mt-3 flex flex-wrap gap-2">
                {m.homes.map((h) => (
                  <li key={h.label}><Link href={h.href} onClick={() => { if (window.matchMedia("(max-width: 639px)").matches) setOpen(false); }} className="inline-flex min-h-11 items-center rounded-md border border-line px-3 text-xs font-semibold hover:border-foreground hover:bg-sand sm:min-h-9">{h.label}</Link></li>
                ))}
              </ul>
            )}
          </div>
        ))}
        {busy && <p role="status" className="animate-pulse text-muted motion-reduce:animate-none">Checking the records…</p>}
        {error && (
          <div role="alert" className="note">
            <p>{error}</p>
            {messages.at(-1)?.role === "user" && <button type="button" onClick={() => send(messages)} className="link mt-1">Try again</button>}
          </div>
        )}
      </div>

      <form onSubmit={submit} className="border-t border-line px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="flex items-end gap-2">
          <textarea
            ref={input} value={draft} onChange={(e) => setDraft(e.target.value)} rows={1} maxLength={MAX_QUESTION}
            aria-label="Your question" placeholder="Ask a question"
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
            className="field field-sizing-content max-h-32 min-h-11 flex-1 resize-none"
          />
          <button type="submit" disabled={busy || !draft.trim()} className="btn btn-primary">Ask</button>
        </div>
        <p className="mt-2 text-xs text-muted">
          Answers are written by Google Gemini and can be wrong. Your questions and the records they need are sent to Google, which may use them to improve its products.
        </p>
      </form>
    </section>
  );
}

const Spark = () => <svg aria-hidden viewBox="0 0 16 16" className="size-4 shrink-0 fill-gold"><path d="M8 0c.7 4.6 3.4 7.3 8 8-4.6.7-7.3 3.4-8 8-.7-4.6-3.4-7.3-8-8 4.6-.7 7.3-3.4 8-8z" /></svg>;

/** Shows paragraphs, lists and bold text. Anything else stays plain text, so an answer can never add HTML or links. */
function Answer({ text }: { text: string }) {
  const blocks: { list: boolean; lines: string[] }[] = [];
  for (const line of text.split("\n")) {
    const item = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/.exec(line);
    const last = blocks.at(-1);
    if (line.trim() === "") blocks.push({ list: false, lines: [] });
    else if (last && last.list === (item !== null)) last.lines.push(item ? item[1] : line);
    else blocks.push({ list: item !== null, lines: [item ? item[1] : line] });
  }
  return (
    <div className="space-y-2.5">
      {blocks.filter((b) => b.lines.length > 0).map((b, i) => b.list
        ? <ul key={i} className="list-disc space-y-1 pl-5 marker:text-gold">{b.lines.map((l, j) => <li key={j}>{bold(l)}</li>)}</ul>
        : <p key={i}>{bold(b.lines.join(" "))}</p>)}
    </div>
  );
}
const bold = (line: string): ReactNode[] =>
  line.replace(/^#+\s+/, "").split(/\*\*(.+?)\*\*/).map((part, i) => (i % 2 === 1 ? <strong key={i} className="font-semibold">{part}</strong> : part));
