import { databaseStatus, schemaVersion } from "@/db/client";

export const dynamic = "force-dynamic";

/** Deployment check: which commit is running, whether the database answers, and its schema version. */
export async function GET() {
  const database = await databaseStatus();
  const healthy = database !== "unreachable";
  return Response.json(
    {
      status: healthy ? "ok" : "degraded",
      commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "local",
      database,
      ...(database === "ok" && { schema: await schemaVersion() }),
    },
    { status: healthy ? 200 : 503 },
  );
}
