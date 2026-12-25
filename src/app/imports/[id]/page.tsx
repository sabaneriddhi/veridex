import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ImportPreview } from "@/components/import-preview";
import { getPool } from "@/db/client";
import { loadImport } from "@/db/imports";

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
  return (
    <ImportPreview
      name={saved.filename}
      preview={saved.preview}
      others={saved.others}
      note={`Saved by ${saved.importedBy} on ${WHEN.format(saved.importedAt)} Eastern.`}
      action={<Link href="/" className="rounded-md border border-muted px-4 py-2 font-medium">Check another file</Link>}
    />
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
