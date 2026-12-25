import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ImportPreview } from "@/components/import-preview";
import { RollbackImport, RolledBackNotice } from "@/components/rollback-import";
import { getPool } from "@/db/client";
import { loadImport } from "@/db/imports";
import { trustedHomes } from "@/engine/trust";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Saved import | Veridex", robots: { index: false } };

const WHEN = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium", timeStyle: "short", timeZone: "America/New_York",
});

export default async function SavedImportPage({ params }: PageProps<"/imports/[id]">) {
  const { id } = await params;
  const saved = await load(id);
  if (saved === null) notFound();
  if (saved === "unavailable") {
    return <p role="alert" className="text-bad">This import could not be loaded right now. Refresh the page to try again.</p>;
  }
  const { rolledBack } = saved;
  const open = rolledBack ? 0 : trustedHomes(saved.preview.records, saved.others).reduce((n, h) => n + h.open.length, 0);
  return (
    <ImportPreview
      name={saved.filename}
      preview={saved.preview}
      others={saved.others}
      importId={id}
      hideHomes={rolledBack !== null}
      note={`Saved by ${saved.importedBy} on ${WHEN.format(saved.importedAt)} Eastern.`}
      action={
        <div className="flex flex-wrap gap-2">
          <Link href={`/imports/${id}/review`} className="inline-flex min-h-11 items-center rounded-md bg-accent px-4 py-2 font-medium text-on-accent">
            {rolledBack ? "See history" : open > 0 ? `Review ${open} question${open === 1 ? "" : "s"}` : "See decisions"}
          </Link>
          {!rolledBack && (
            <Link href={`/map?import=${id}`} className="inline-flex min-h-11 items-center rounded-md border border-muted px-4 py-2 font-medium">See on a map</Link>
          )}
          <Link href="/" className="inline-flex min-h-11 items-center rounded-md border border-muted px-4 py-2 font-medium">Check another file</Link>
        </div>
      }
    >
      {rolledBack
        ? <RolledBackNotice by={rolledBack.by} when={WHEN.format(rolledBack.at)} reason={rolledBack.reason} />
        : <RollbackImport importId={id} />}
    </ImportPreview>
  );
}

async function load(id: string) {
  try {
    return await loadImport(getPool(), id);
  } catch (error) {
    // The full message can name the database host, so only the code is logged.
    console.error("Loading an import failed", (error as { code?: string }).code ?? "unknown");
    return "unavailable" as const;
  }
}
