import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { History, ReviewQueue } from "@/components/review-queue";
import { getPool } from "@/db/client";
import { reviewHistory } from "@/db/decisions";
import { loadImport } from "@/db/imports";
import { trustedHomes } from "@/engine/trust";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Review | Veridex", robots: { index: false } };

export default async function ReviewPage({ params }: PageProps<"/imports/[id]/review">) {
  const { id } = await params;
  const data = await load(id);
  if (data === null) notFound();
  if (data === "unavailable") {
    return <p role="alert" className="text-bad">This review could not be loaded right now. Refresh the page to try again.</p>;
  }
  const { rolledBack } = data.saved;
  const homes = rolledBack ? [] : trustedHomes(data.saved.preview.records, data.saved.others);
  return (
    <div>
      <Link href={`/imports/${id}`} className="-mt-3 inline-flex min-h-11 items-center text-sm font-medium text-accent underline underline-offset-4">Back to the import</Link>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight break-words">Review {data.saved.filename}</h1>
      {rolledBack ? (
        <>
          <p className="mt-3 text-muted">This import was rolled back, so there is nothing left to decide.</p>
          <History entries={data.history} />
        </>
      ) : (
        <ReviewQueue importId={id} open={homes.flatMap((h) => h.open)} decided={homes.flatMap((h) => h.decided)} history={data.history} />
      )}
    </div>
  );
}

async function load(id: string) {
  try {
    const saved = await loadImport(getPool(), id);
    return saved && { saved, history: await reviewHistory(getPool(), id) };
  } catch (error) {
    // The full message can name the database host, so only the code is logged.
    console.error("Loading a review failed", (error as { code?: string }).code ?? "unknown");
    return "unavailable" as const;
  }
}
