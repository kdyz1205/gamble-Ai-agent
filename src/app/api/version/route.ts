export const dynamic = "force-dynamic";

export function GET() {
  const sha = process.env.VERCEL_GIT_COMMIT_SHA;
  const env = process.env.VERCEL_ENV;
  return Response.json({
    commit: sha && /^[0-9a-f]{40}$/.test(sha) ? sha : null,
    environment: env === "production" || env === "preview" ? env : "development",
  }, { headers: { "Cache-Control": "no-store" } });
}
