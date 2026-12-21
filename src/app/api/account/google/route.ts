import { getAuthUser } from "@/lib/auth";
import { authOptions } from "@/lib/auth-options";
import prisma from "@/lib/db";
import type { NextRequest } from "next/server";
import { recentGoogleSubject } from "@/lib/google-password";

export async function GET(req: NextRequest) {
  const headers = { "Cache-Control": "private, no-store" };
  const user = await getAuthUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  const enabled = authOptions.providers.some(p => p.id === "google");
  const links = enabled ? await prisma.account.findMany({
    where: { userId: user.userId, provider: "google" }, select: { providerAccountId: true },
  }) : [];
  const linked = links.length > 0;
  const canSetPassword = linked && Boolean(await prisma.user.findFirst({
    where: { id: user.userId, email: user.email, passwordHash: null }, select: { id: true },
  }));
  const subject = canSetPassword && await recentGoogleSubject(req, user);
  return Response.json({
    enabled, linked, canSetPassword, email: user.email,
    recentGoogle: links.some(link => link.providerAccountId === subject),
  }, { headers });
}
