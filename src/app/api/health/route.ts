export const dynamic = "force-dynamic";

/** Deployment check: confirms the app is up and which commit is running. */
export function GET() {
  return Response.json({
    status: "ok",
    commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "local",
  });
}
