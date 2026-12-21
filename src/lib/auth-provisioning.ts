import prisma from "./db";
import type { Prisma } from "@/generated/prisma/client";
import { COSTS } from "./credits";
import {ensureUniversalPico,summonPersistenceEnabled} from "./summons/server-ledger";

export class SignupConflictError extends Error {
  constructor(public readonly field: "email" | "username") {
    super(field === "email" ? "Email already taken" : "Username already taken");
    this.name = "SignupConflictError";
  }
}

export class OAuthLinkRequiredError extends Error {
  constructor() { super("Sign in with your existing method before linking Google."); this.name = "OAuthLinkRequiredError"; }
}

export class OAuthAccountMismatchError extends OAuthLinkRequiredError {}

export class OAuthEmailVerificationError extends Error {
  constructor() { super("Google must verify your email before sign-in."); this.name = "OAuthEmailVerificationError"; }
}

export const AUTH_UNAVAILABLE_MESSAGE = "Sign-in is temporarily unavailable. Please try again.";

/** NextAuth forwards callback error messages to clients; retain details server-side only. */
export async function authErrorBoundary<T>(phase: string, fn: () => Promise<T>, allowSignupConflict = false): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof OAuthLinkRequiredError || error instanceof OAuthEmailVerificationError) throw error;
    if (allowSignupConflict && error instanceof SignupConflictError) throw new Error(error.message);
    const code = error && typeof error === "object" && "code" in error && typeof error.code === "string"
      ? error.code : error instanceof Error ? error.name : "unknown";
    // Do not log credential values or raw Prisma/provider error text.
    console.error("[auth] operation failed", { phase, code });
    throw new Error(AUTH_UNAVAILABLE_MESSAGE);
  }
}

interface SignupInput {
  source: "credentials" | "google";
  email: string;
  username: string;
  id?: string;
  passwordHash?: string;
  name?: string | null;
  image?: string | null;
  /** Only the verified provider callback supplies these fields. */
  verifiedGoogleEmail?: boolean;
  googleAccount?: {
    providerAccountId: string;
    access_token?: string; refresh_token?: string; expires_at?: number;
    token_type?: string; scope?: string; id_token?: string; session_state?: string;
  };
  /** Server-authenticated current session, never an OAuth profile/client user ID. */
  authenticatedUserId?: string;
  /** An explicit link request bound to this session and OAuth state. */
  linkRequested?: boolean;
}

// Historical credential addresses can contain uppercase letters. Never pick an
// arbitrary owner if multiple legacy accounts normalize to the same address.
async function emailOwners(db: Pick<Prisma.TransactionClient, "$queryRaw">, email: string) {
  return db.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "User" WHERE lower(btrim(email)) = ${email} LIMIT 2
  `;
}

export async function findCredentialsUser(address: string) {
  const email = address.trim();
  const exact = await prisma.user.findUnique({ where: { email } });
  if (exact) return exact;
  const owners = await emailOwners(prisma, email.toLowerCase());
  if (owners.length !== 1) return null;
  return prisma.user.findUnique({ where: { id: owners[0].id } });
}

/** Provision the account, welcome balance, ledger receipt and activity as one commit. */
export async function provisionSignupUser(input: SignupInput) {
  const email = input.email.trim().toLowerCase();
  if (input.source === "google" && (!email || !input.verifiedGoogleEmail || !input.googleAccount?.providerAccountId)) {
    throw new OAuthEmailVerificationError();
  }
  if (!email) throw new Error("Email is required");
  try {
    return await prisma.$transaction(async (tx) => {
      // Concurrent callbacks for one email must converge on one account/bonus.
      // Username collisions across distinct emails remain guarded by its unique index.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${email}, 7121))`;
      // A stable verified provider identity outranks a changed email address.
      const account = input.source === "google" ? await tx.account.findUnique({
        where: { provider_providerAccountId: { provider: "google", providerAccountId: input.googleAccount!.providerAccountId } },
        select: { userId: true },
      }) : null;
      if (account) {
        if (input.authenticatedUserId && input.authenticatedUserId !== account.userId) throw new OAuthAccountMismatchError();
        return tx.user.update({ where: { id: account.userId }, data: { isOnline: true, lastSeenAt: new Date() } });
      }
      const linkGoogle = async (userId: string) => {
        if (input.source === "google") await tx.account.create({ data: {
          ...input.googleAccount!, userId, type: "oauth", provider: "google",
        } });
      };
      const owners = await emailOwners(tx, email);
      if (owners.length) {
        if (input.source === "credentials") throw new SignupConflictError("email");
        if (owners.length !== 1) throw new OAuthLinkRequiredError();
        const userId = owners[0].id;
        if (input.authenticatedUserId && input.authenticatedUserId !== userId) throw new OAuthAccountMismatchError();
        if (!input.authenticatedUserId || !input.linkRequested) throw new OAuthLinkRequiredError();
        // A re-verification must match the existing Google subject. A different
        // subject with a recycled email cannot become a second login method.
        if (await tx.account.findFirst({ where: { userId, provider: "google" }, select: { id: true } })) {
          throw new OAuthAccountMismatchError();
        }
        await linkGoogle(userId);
        return tx.user.update({ where: { id: userId }, data: { isOnline: true, lastSeenAt: new Date() } });
      }
      // NextAuth checks the existing session after signIn returns. Reject here
      // before it could leave behind a second user, bonus or activity event.
      if (input.source === "google" && (input.authenticatedUserId || input.linkRequested)) throw new OAuthAccountMismatchError();
      if (await tx.user.findUnique({ where: { username: input.username }, select: { id: true } })) {
        throw new SignupConflictError("username");
      }
      const user = await tx.user.create({ data: {
        id: input.id, email, username: input.username,
        passwordHash: input.passwordHash, name: input.name, image: input.image,
        ...(input.source === "google" ? { emailVerified: new Date() } : {}),
        credits: COSTS.SIGNUP_BONUS, isOnline: true,
      } });
      await linkGoogle(user.id);
      // Release-gated atomic starter grant: user, welcome receipt and Pico
      // either commit together or all roll back. Existing users can use the
      // idempotent authenticated claim endpoint after rollout.
      if(summonPersistenceEnabled()) await ensureUniversalPico(user.id,tx);
      await tx.creditTx.create({ data: {
        userId: user.id, type: "bonus", amount: COSTS.SIGNUP_BONUS,
        balanceAfter: COSTS.SIGNUP_BONUS, description: "Welcome bonus",
        idempotencyKey: `signup:bonus:${user.id}`,
      } });
      await tx.activityEvent.create({ data: {
        type: "user_joined", userId: user.id,
        message: input.source === "google" ? `${user.username} joined via Google` : `${user.username} joined ChallengeAI`,
      } });
      return user;
    }, { maxWait: 15_000, timeout: 15_000 });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      // A different email can race for the same username. The failed transaction
      // already rolled back its account/balance/ledger before this public result.
      const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
      throw new SignupConflictError(existing ? "email" : "username");
    }
    throw error;
  }
}
