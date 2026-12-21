import { getAuthUser, unauthorized } from "@/lib/auth";
import prisma from "@/lib/db";
import { readJsonObject } from "@/lib/request-input";

export const runtime = "nodejs";
const requested = "account.deletion_requested";
const withdrawn = "account.deletion_withdrawn";
const where = (userId: string) => ({
  actorUserId: userId, targetUserId: userId, action: { in: [requested, withdrawn] },
});
const latest = {
  orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }],
  select: { id: true, action: true, createdAt: true },
};
function response(row: { id: string; action: string; createdAt: Date } | null, status = 200) {
  return Response.json({
    state: row?.action === requested ? "pending" : "none",
    revision: row?.id ?? null,
    requestedAt: row?.action === requested ? row.createdAt : null,
  }, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET() {
  const actor = await getAuthUser();
  if (!actor) return unauthorized();
  return response(await prisma.auditLog.findFirst({ where: where(actor.userId), ...latest }));
}

// A request starts a manual erasure review. It cannot delete another person's
// proof, cancel matches, move credits, or disable login before the review.
export async function POST(req: Request) {
  const actor = await getAuthUser();
  if (!actor) return unauthorized();
  if (req.headers.get("origin") !== new URL(req.url).origin ||
      req.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return Response.json({ error: "Same-origin JSON required" }, { status: 403 });
  }
  const body = await readJsonObject(req);
  if (!body || Object.keys(body).some(key => !["action","revision","confirm"].includes(key)) ||
      (body.action !== "request" && body.action !== "withdraw") ||
      (body.revision !== null && typeof body.revision !== "string") ||
      (body.action === "request" && body.confirm !== "DELETE")) {
    return Response.json({ error: "Confirm your own request" }, { status: 400 });
  }
  const id = actor.userId;
  const action = body.action === "request" ? requested : withdrawn;
  return prisma.$transaction(async tx => {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "User" WHERE id = ${id} FOR UPDATE`;
    if (!rows.length) return unauthorized();
    const last = await tx.auditLog.findFirst({ where: where(id), ...latest });
    if (last?.action === action) return response(last);
    if ((last?.id ?? null) !== body.revision || (!last && action === withdrawn)) {
      return response(last, 409);
    }
    // DB transaction start times may precede a concurrent lock holder's commit.
    const createdAt = new Date(Math.max(Date.now(), (last?.createdAt.getTime() ?? 0) + 1));
    const row = await tx.auditLog.create({
      data: { action, actorUserId: id, targetUserId: id, createdAt,
        payload: JSON.stringify({ previous: last?.id ?? null }) },
      select: latest.select,
    });
    return response(row, action === requested ? 202 : 200);
  });
}
