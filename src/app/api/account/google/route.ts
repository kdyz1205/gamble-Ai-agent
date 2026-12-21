import { getAuthUser } from "@/lib/auth";
import { authOptions } from "@/lib/auth-options";
import prisma from "@/lib/db";

export async function GET() {
  const headers = { "Cache-Control": "private, no-store" };
  const user = await getAuthUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  const enabled = authOptions.providers.some(p => p.id === "google");
  const linked = enabled && await prisma.account.findFirst({
    where: { userId: user.userId, provider: "google" }, select: { id: true },
  });
  return Response.json({ enabled, linked: Boolean(linked) }, { headers });
}
