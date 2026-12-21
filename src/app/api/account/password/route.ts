import type { NextRequest } from "next/server";
import bcrypt from "bcryptjs";
import { getAuthUser } from "@/lib/auth";
import prisma from "@/lib/db";
import { recentGoogleSubject } from "@/lib/google-password";
import { readJsonObject } from "@/lib/request-input";

const reply = (status: number) =>
  Response.json({ ok: status === 200 }, { status, headers: { "Cache-Control": "private, no-store" } });

// Add a first password to a Google-only account. This cannot reset or replace
// an existing password, choose a different owner, or create a second account.
export async function POST(req: NextRequest) {
  if (req.headers.get("origin") !== new URL(req.url).origin ||
      req.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return reply(403);
  const owner = await getAuthUser();
  if (!owner) return reply(401);
  const subject = await recentGoogleSubject(req, owner);
  if (!subject) return reply(403);
  if (Number(req.headers.get("content-length")) > 4096) return reply(400);
  const body = await readJsonObject(req);
  if (!body || Object.keys(body).some(key => key !== "password" && key !== "email") ||
      typeof body.email !== "string" || typeof body.password !== "string" ||
      Buffer.byteLength(body.password, "utf8") > 72 || Array.from(body.password.replace(/\s/gu, "")).length < 12) return reply(400);
  if (body.email !== owner.email) return reply(409);
  const where = {
    id: owner.userId, email: owner.email, passwordHash: null,
    accounts: { some: { provider: "google", providerAccountId: subject } },
  };
  if (!await prisma.user.findFirst({ where, select: { id: true } })) return reply(409);
  const passwordHash = await bcrypt.hash(body.password, 12);
  const saved = await prisma.$transaction(async tx => {
    const result = await tx.user.updateMany({ where, data: { passwordHash } });
    if (result.count !== 1) return false;
    await tx.auditLog.create({ data: {
      action: "account.password_added", actorUserId: owner.userId, targetUserId: owner.userId,
    } });
    return true;
  });
  return reply(saved ? 200 : 409);
}
