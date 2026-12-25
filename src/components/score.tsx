import type { Band } from "@/engine/map";

/** How each trust band looks, everywhere. `mark` is for shapes and `text` is dark enough to read. */
export const BANDS: Record<Band, { label: string; range: string; text: string; mark: string; soft: string; color: string }> = {
  high: { label: "High", range: "90 to 100", text: "text-good", mark: "bg-good", soft: "bg-good-soft", color: "var(--good)" },
  fair: { label: "Fair", range: "70 to 89", text: "text-warn", mark: "bg-warn-mark", soft: "bg-warn-soft", color: "var(--warn-mark)" },
  low: { label: "Low", range: "under 70", text: "text-bad", mark: "bg-bad", soft: "bg-bad-soft", color: "var(--bad)" },
};
export const BAND_ORDER: Band[] = ["high", "fair", "low"];

export function ScoreTile({ score, band }: { score: number; band: Band }) {
  const { label, text, soft } = BANDS[band];
  return (
    <span className={`block h-fit w-14 shrink-0 rounded-md py-1.5 text-center ${soft} ${text}`}>
      <span className="sr-only">Trust score </span>
      <span className="block text-2xl leading-7 font-semibold tabular-nums">{score}</span>
      <span className="sr-only"> out of 100, </span>
      <span className="block text-xs leading-4 font-medium">{label}</span>
    </span>
  );
}

/** Points down, and up once the row it belongs to is open. */
export function Chevron() {
  return (
    <svg aria-hidden viewBox="0 0 20 20" className="size-5 shrink-0 text-muted transition-transform group-open:rotate-180">
      <path d="M5 7.5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Large numbers in a row, each with a short gold rule. */
export function Figures({ items }: { items: [label: string, value: number][] }) {
  return (
    <dl className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
      {items.map(([label, value]) => (
        <div key={label} className="card flex flex-col-reverse justify-end px-5 py-5">
          <dt className="mt-1 text-sm text-muted">{label}</dt>
          <dd className="text-4xl font-semibold tracking-tight before:mb-4 before:block before:h-0.5 before:w-8 before:bg-gold">{value.toLocaleString("en-US")}</dd>
        </div>
      ))}
    </dl>
  );
}
