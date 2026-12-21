import type { Prisma } from "@/generated/prisma/client";
import prisma from "./db";

// Old support tickets carried unverified free text only. A block is effective
// only when both IDs were resolved and stored as foreign keys by the server.
export const BLOCK_ACTION = "support.block_user";
export const MATCH_UNAVAILABLE = "This match is unavailable.";

type BlockTarget = { targetUserId?: unknown; target?: unknown };
type BlockResult = { ok: true; blocked: true; reportId: string; reused: boolean }
  | { ok: false; status: 400 | 401 | 404; error: string };

async function lockPair(tx: Prisma.TransactionClient, a: string, b: string) {
  const pair = JSON.stringify([a, b].sort());
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${pair}, 7123))`;
}

export async function blockUser(actorUserId: string, input: BlockTarget): Promise<BlockResult> {
  const explicitId = input.targetUserId !== undefined;
  const userId = typeof input.targetUserId === "string" ? input.targetUserId.trim() : "";
  const username = typeof input.target === "string" ? input.target.trim().replace(/^@/, "") : "";
  if (explicitId ? !/^[-_A-Za-z0-9]{1,128}$/.test(userId) || Boolean(username)
    : !username || username.length > 128 || /[@/\\]/.test(username) || username.includes("\0")) {
    return { ok: false, status: 400, error: "Choose one account or enter its exact username." };
  }
  return prisma.$transaction(async (tx): Promise<BlockResult> => {
    const actor = await tx.user.findUnique({ where: { id: actorUserId }, select: { id: true } });
    if (!actor) return { ok: false, status: 401, error: "Unauthorized" };
    const target = await tx.user.findUnique({
      where: explicitId ? { id: userId } : { username }, select: { id: true },
    });
    if (!target) return { ok: false, status: 404, error: "Account not found." };
    if (actor.id === target.id) return { ok: false, status: 400, error: "You cannot block yourself." };
    await lockPair(tx, actor.id, target.id);
    const data = { action: BLOCK_ACTION, actorUserId: actor.id, targetUserId: target.id };
    const existing = await tx.auditLog.findFirst({ where: data, select: { id: true } });
    const row = existing ?? await tx.auditLog.create({ data, select: { id: true } });
    return { ok: true, blocked: true, reportId: row.id, reused: Boolean(existing) };
  });
}

/** Acquire the same locks as blockUser before adding a seat or sending an invite. */
export async function blockedForNewMatch(tx: Prisma.TransactionClient, userId: string, players: string[]) {
  const others = [...new Set(players)].filter(id => id !== userId).sort();
  for (const other of others) await lockPair(tx, userId, other);
  return Boolean(await tx.auditLog.findFirst({
    where: { action: BLOCK_ACTION, OR: [
      { actorUserId: userId, targetUserId: { in: others } },
      { actorUserId: { in: others }, targetUserId: userId },
    ] },
    select: { id: true },
  }));
}

/** Internal query filter only. Never send the identities of blockers to a client. */
export async function blockedPeerIds(userId: string): Promise<string[]> {
  const rows = await prisma.auditLog.findMany({
    where: { action: BLOCK_ACTION, OR: [
      { actorUserId: userId, targetUserId: { not: null } },
      { targetUserId: userId, actorUserId: { not: null } },
    ] },
    select: { actorUserId: true, targetUserId: true },
  });
  const ids = new Set<string>();
  for (const row of rows) {
    const id = row.actorUserId === userId ? row.targetUserId : row.actorUserId;
    if (id && id !== userId) ids.add(id);
  }
  return [...ids];
}

export function excludeBlockedQuests(ids: string[]): Prisma.ChallengeWhereInput {
  return ids.length ? {
    creatorId: { notIn: ids },
    participants: { none: { userId: { in: ids } } },
  } : {};
}

/** Creators and confirmed players retain their history, proof and dispute access. */
export function personalQuests(userId: string, blocked: string[]): Prisma.ChallengeWhereInput {
  const membership = { participants: { some: { userId } } };
  if (!blocked.length) return { OR: [{ creatorId: userId }, membership] };
  return { OR: [
    { creatorId: userId },
    { participants: { some: { userId, status: { in: ["accepted", "completed"] } } } },
    { AND: [membership, excludeBlockedQuests(blocked)] },
  ] };
}
