import { getPool } from "@/db/client";
import { loadImport } from "@/db/imports";
import { homesToCsv } from "@/engine/export";
import { trustedHomes } from "@/engine/trust";
import { refuse } from "../../upload";

export const dynamic = "force-dynamic";

/** Downloads the homes in an import. Public like the page itself, because it holds the same values. */
export async function GET(request: Request, { params }: RouteContext<"/api/imports/[id]/export">) {
  const { id } = await params;
  const all = new URL(request.url).searchParams.get("homes") === "all";
  try {
    const saved = await loadImport(getPool(), id);
    if (!saved) return refuse("This import does not exist.", 404);
    if (saved.rolledBack) return refuse("This import was rolled back, so its records are no longer trusted.", 409);
    const homes = trustedHomes(saved.preview.records, saved.others).filter((h) => all || h.status === "trusted");
    const name = saved.filename.replace(/\.csv$/i, "").replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "import";
    return new Response(homesToCsv(homes), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${name}-${all ? "all-homes" : "trusted-homes"}.csv"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    // The full message can name the database host, so only the code is logged.
    console.error("Export failed", (error as { code?: string }).code ?? "unknown");
    return refuse("The file could not be prepared. Try again.", 503);
  }
}
