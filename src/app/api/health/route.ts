import { databaseStatus } from "@/db/client";

export const dynamic = "force-dynamic";

/** Deployment check: which commit is running, and whether the database answers. */
export async function GET() {
  const database = await databaseStatus();
  const healthy = database !== "unreachable";
  return Response.json(
    {
      status: healthy ? "ok" : "degraded",
      commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "local",
      database,
    },
    { status: healthy ? 200 : 503 },
  );
}
