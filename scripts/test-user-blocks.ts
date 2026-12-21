import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import prisma from "../src/lib/db";
import { blockUser, blockedPeerIds, excludeBlockedQuests, MATCH_UNAVAILABLE, personalQuests } from "../src/lib/user-blocks";
import { acceptChallengeAtomic } from "../src/lib/challenge-acceptance";
import { createChallengeForUser } from "../src/lib/challenge-creation";
import { submitChallengeEvidence } from "../src/lib/evidence-submission";
import { UNSAFE_CONTENT_MESSAGE } from "../src/lib/quest-content";
import { findNearbyUsers } from "../src/lib/nearby-users";
import { executeAgentTool } from "../src/lib/agent/tools";
import { emptyDraftState } from "../src/lib/agent/types";
import {
  acceptQuizDuel, createQuizDuel, getQuizDuelView, QuizDuelError, submitQuizAnswers,
} from "../src/lib/quiz/quiz-duel";

const database = new URL(process.env.DATABASE_URL || "postgresql://invalid/");
if (!["127.0.0.1", "localhost"].includes(database.hostname) ||
    database.pathname !== "/summoner_verification" || database.searchParams.has("host")) {
  throw new Error("Run user block checks only on isolated local summoner_verification");
}
const prefix = "block_" + randomUUID().replaceAll("-", "").slice(0, 12);
const users: string[] = [];
const player = async (suffix: string) => {
  const username = prefix + suffix;
  const row = await prisma.user.create({ data: {
    username, email: username + "@example.invalid", credits: 50,
    latitude: -72.25, longitude: 178.5,
  } });
  users.push(row.id);
  return row;
};
const unavailable = (e: unknown) => e instanceof QuizDuelError &&
  e.statusCode === 403 && e.message === MATCH_UNAVAILABLE;
const invite = (id: string, opponentUsername?: string) =>
  createQuizDuel(id, { topic: "science", requestKey: randomUUID(), opponentUsername });
const balances = () => prisma.user.findMany({
  where: { id: { in: users } }, select: { id: true, credits: true }, orderBy: { id: "asc" },
});

async function main() {
  const a = await player("a"), b = await player("b"), c = await player("c");
  const author = { userId: a.id, username: a.username };
  await assert.rejects(createChallengeForUser(author, { title: "Friendly race", stake: 5,
    rules: "Chug\nbeer" }), { message: UNSAFE_CONTENT_MESSAGE });
  const blockedDraft = await executeAgentTool("createChallenge", {
    userId: a.id, baseUrl: "http://localhost:3000", draftState: emptyDraftState(),
    requestId: randomUUID(),
  }, { title: "Friendly race", judgeRule: "一口气喝完一瓶啤酒", stake: 5 });
  assert.deepEqual(blockedDraft, { ok: false, error: UNSAFE_CONTENT_MESSAGE });
  assert.equal(await prisma.challenge.count({ where: { creatorId: a.id } }), 0);
  assert.equal(await prisma.creditTx.count({ where: { userId: a.id } }), 0);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: a.id } })).credits, 50);
  assert.equal((await blockUser(a.id, { targetUserId: a.id })).ok, false);
  assert.equal((await blockUser(a.id, { targetUserId: "missing-" + prefix })).ok, false);
  assert.equal((await blockUser(a.id, { targetUserId: b.id, target: c.username })).ok, false);
  assert.equal((await blockUser(a.id, { target: "https://example.invalid" })).ok, false);
  // The previous support form only queued ticket text. Never trust old free text as consent.
  await prisma.auditLog.create({ data: { action: "support.block_user", actorUserId: a.id,
    payload: JSON.stringify({ target: b.username }) } });
  assert.deepEqual(await blockedPeerIds(a.id), []);
  const quest = (actor: typeof a) => createChallengeForUser({ userId: actor.id, username: actor.username },
    { title: prefix, type: prefix, stake: 5, visibility: "public" });
  const accepted = await quest(a);
  assert.ok((await acceptChallengeAtomic(accepted.id, b.id)).ok);
  await assert.rejects(submitChallengeEvidence(author, accepted.id, { type: "text",
    description: "KILL\u200B    yourself" }), { message: UNSAFE_CONTENT_MESSAGE });
  assert.equal(await prisma.evidence.count({ where: { challengeId: accepted.id } }), 0);
  console.log("CONTENT_GUARDS_PASS direct, agent, proof, no stake or evidence persisted");
  const forward = await quest(a), reverse = await quest(b);
  const pending = await invite(a.id, b.username);
  const open = await invite(b.id);
  const live = await invite(b.id, a.username);
  await acceptQuizDuel(live.challengeId, a.id);
  const mine = async (userId: string) => {
    const rows = await prisma.challenge.findMany({
      where: { ...personalQuests(userId, await blockedPeerIds(userId)) }, select: { id: true },
    });
    return rows.map(row => row.id).sort();
  };
  assert.deepEqual(await mine(b.id), [accepted.id, reverse.id, pending.challengeId, open.challengeId, live.challengeId].sort());
  const before = await balances();
  const ledgerCount = await prisma.creditTx.count({ where: { userId: { in: users } } });
  const ctx = { userId: b.id, baseUrl: "http://localhost:3000", draftState: emptyDraftState() };
  const find = async () => (await executeAgentTool("findOpenMarkets", ctx, { type: prefix })).data;
  assert.equal((await find() as {count: number}).count, 1);
  const receipts = await Promise.all(Array.from({ length: 6 }, (_, i) =>
    blockUser(a.id, i % 2 ? { targetUserId: b.id } : { target: "@" + b.username })));
  assert.equal(receipts.filter(x => x.ok && !x.reused).length, 1);
  assert.equal(new Set(receipts.map(x => x.ok && x.reportId)).size, 1);
  assert.deepEqual(await blockedPeerIds(a.id), [b.id]);
  assert.deepEqual(await blockedPeerIds(b.id), [a.id]);
  assert.deepEqual(await blockedPeerIds(c.id), []);
  const aHistory = [accepted.id, forward.id, pending.challengeId, live.challengeId].sort();
  const bHistory = [accepted.id, reverse.id, open.challengeId, live.challengeId].sort();
  assert.deepEqual(await mine(a.id), aHistory);
  assert.deepEqual(await mine(b.id), bHistory);
  for (const [actor, peer, otherQuest] of [[a, b, reverse], [b, a, forward]] as const) {
    const visible = await prisma.challenge.count({ where: {
      id: otherQuest.id, ...excludeBlockedQuests(await blockedPeerIds(actor.id)),
    } });
    assert.equal(visible, 0);
    const nearby = await findNearbyUsers(actor.id, { latitude: -72.25, longitude: 178.5, radiusMiles: 1 });
    assert.ok(!nearby.some(row => row.id === peer.id));
    assert.ok(nearby.some(row => row.id === c.id));
    assert.deepEqual(await acceptChallengeAtomic(otherQuest.id, actor.id),
      { ok: false, status: 403, error: MATCH_UNAVAILABLE });
    await assert.rejects(invite(actor.id, peer.username), unavailable);
  }
  assert.equal((await find() as {count: number}).count, 0);
  const match = await executeAgentTool("matchMe", ctx, { type: prefix });
  assert.equal((match.data as { matched: boolean }).matched, false);
  await assert.rejects(getQuizDuelView(pending.challengeId, b.id), unavailable);
  await assert.rejects(acceptQuizDuel(pending.challengeId, b.id), unavailable);
  await assert.rejects(acceptQuizDuel(open.challengeId, a.id), unavailable);
  assert.ok((await acceptQuizDuel(live.challengeId, a.id)).reused);
  const retry = await acceptChallengeAtomic(accepted.id, b.id);
  assert.ok(retry.ok && retry.reused && retry.creditsDebited === 0);
  await submitQuizAnswers(live.challengeId, a.id, [0, 1, 2]);
  await submitQuizAnswers(live.challengeId, b.id, [3, 2, 1]);
  assert.equal((await getQuizDuelView(live.challengeId, a.id)).status, "completed");
  assert.deepEqual(await mine(a.id), aHistory);
  assert.deepEqual(await mine(b.id), bHistory);
  assert.deepEqual(await balances(), before);
  assert.equal(await prisma.creditTx.count({ where: { userId: { in: users } } }), ledgerCount);
  assert.equal(await prisma.challenge.count({ where: { creatorId: { in: users } } }), 6);
  assert.ok((await acceptChallengeAtomic(forward.id, c.id)).ok);
  assert.equal((await acceptQuizDuel(open.challengeId, c.id)).reused, false);
  console.log("USER_BLOCKS_PASS PostgreSQL concurrent retry, symmetric discovery and seat denial, existing play, no lost credits");
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  const owned = { in: users };
  try {
    await prisma.auditLog.deleteMany({ where: { OR: [{ actorUserId: owned }, { challenge: { creatorId: owned } }] } });
    await prisma.activityEvent.deleteMany({ where: { userId: owned } });
    await prisma.creditTx.deleteMany({ where: { userId: owned } });
    await prisma.challenge.deleteMany({ where: { creatorId: owned } });
    await prisma.user.deleteMany({ where: { id: owned } });
  } finally { await prisma.$disconnect(); }
});
