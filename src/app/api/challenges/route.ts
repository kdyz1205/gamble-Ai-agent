import { pageInteger } from "@/lib/request-input";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { blockedPeerIds, excludeBlockedQuests, personalQuests } from "@/lib/user-blocks";
import { getAuthUser, unauthorized, noCredits } from "@/lib/auth";
import { createChallengeForUser, ChallengeCreationInputError, ChallengeCreationCreditsError } from "@/lib/challenge-creation";

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const status = url.searchParams.get("status");
  const type   = url.searchParams.get("type");
  const mine   = url.searchParams.get("mine") === "true";
  const limit = pageInteger(url.searchParams.get("limit"), 20, 1, 50, true);
  const offset = pageInteger(url.searchParams.get("offset"), 0, 0, 2_147_483_647);
  if (limit === null || offset === null) return Response.json({ error: "Invalid pagination" }, { status: 400 });

  const user = await getAuthUser();
  if (mine && !user) return unauthorized();

  const blocked = user ? await blockedPeerIds(user.userId) : [];
  const where = {
    ...(mine && user
      ? personalQuests(user.userId, blocked)
      : { isPublic: true, visibility: "public", ...excludeBlockedQuests(blocked) }),
    ...(status ? { status } : {}),
    ...(type ? { type } : {}),
  };

  const [challenges, total] = await Promise.all([
    prisma.challenge.findMany({
      where,
      include: {
        creator: { select: { id: true, username: true, image: true } },
        participants: {
          include: { user: { select: { id: true, username: true, image: true } } },
        },
        _count: { select: { evidence: true, judgments: true } },
      },
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    }),
    prisma.challenge.count({ where }),
  ]);

  return Response.json({ challenges, total, limit, offset }, {
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function POST(req: NextRequest) {
  const user = await getAuthUser();
  if (!user) return unauthorized();
  let body: unknown;
  try { body = await req.json(); }
  catch { return Response.json({ error: "Invalid JSON body" }, { status: 400 }); }
  try {
    const challenge = await createChallengeForUser(user, body);
    return Response.json({ challenge }, { status: 201 });
  } catch (error) {
    if (error instanceof ChallengeCreationInputError) return Response.json({ error: error.message }, { status: 400 });
    if (error instanceof ChallengeCreationCreditsError) return noCredits(error.needed, error.balance);
    console.error("[create-challenge] transaction failed", { type: error instanceof Error ? error.name : "UnknownError" });
    return Response.json({ error: "Challenge could not be created. Please retry." }, { status: 500 });
  }
}
