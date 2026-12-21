import { getServerSession, type NextAuthOptions } from "next-auth";
import GoogleProvider from "next-auth/providers/google";
import CredentialsProvider from "next-auth/providers/credentials";
import { PrismaAdapter } from "@auth/prisma-adapter";
import type { Adapter } from "next-auth/adapters";
import prisma from "./db";
import bcrypt from "bcryptjs";
import { authErrorBoundary, findCredentialsUser, provisionSignupUser, OAuthAccountMismatchError, OAuthEmailVerificationError, OAuthLinkRequiredError } from "./auth-provisioning";
import { googleLinkIntent } from "./google-link-intent";

// NextAuth lists every registered provider even when the client credentials
// are missing. In that case starting OAuth sends users back to the same form.
export function googleProviders(id?: string, secret?: string) {
  const clientId = id?.trim();
  const clientSecret = secret?.trim();
  if (!clientId || !clientSecret) return [];
  return [GoogleProvider({
    clientId, clientSecret,
    // Email equality never authorizes merging a credential identity.
    allowDangerousEmailAccountLinking: false,
  })];
}

export const authOptions: NextAuthOptions = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  adapter: PrismaAdapter(prisma as any) as Adapter,
  providers: [
    ...googleProviders(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET),
    CredentialsProvider({
      name: "credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
        username: { label: "Username", type: "text" },
        action: { label: "Action", type: "text" },
      },
      async authorize(credentials) {
        return authErrorBoundary("credentials", async () => {
          if (!credentials?.email?.trim() || !credentials?.password) return null;
          if (credentials.action === "register") {
            if (!credentials.username) return null;
            const passwordHash = await bcrypt.hash(credentials.password, 12);
            const user = await provisionSignupUser({
              source: "credentials", email: credentials.email, username: credentials.username, passwordHash,
            });
            return { id: user.id, email: user.email, name: user.username, image: user.image };
          }
          const user = await findCredentialsUser(credentials.email);
          if (!user || !user.passwordHash) return null;
          if (!await bcrypt.compare(credentials.password, user.passwordHash)) return null;
          await prisma.user.update({ where: { id: user.id }, data: { isOnline: true, lastSeenAt: new Date() } });
          return { id: user.id, email: user.email, name: user.username, image: user.image };
        }, true);
      },
    }),
  ],
  session: { strategy: "jwt" },
  callbacks: {
    async signIn({ user, account, profile }) {
      return authErrorBoundary("signIn", async () => {
        if (account?.provider === "google") {
          const verifiedGoogleEmail = Boolean(profile && "email_verified" in profile && profile.email_verified === true);
          if (!user.email || !verifiedGoogleEmail) throw new OAuthEmailVerificationError();
          // Read the current session even on first sign-in. An existing session
          // cannot start a new account or silently authorize a link.
          const session = await getServerSession(authOptions);
          const authenticatedUserId = session?.user?.id;
          const intent = await googleLinkIntent().catch(() => { throw new OAuthAccountMismatchError(); });
          if ((session && !authenticatedUserId) || (intent !== null && intent !== authenticatedUserId)) {
            throw new OAuthAccountMismatchError();
          }
          // Persist the verified provider link atomically with signup. NextAuth's
          // subsequent getUserByAccount must see it with automatic linking disabled.
          const created = await provisionSignupUser({
            source: "google", id: user.id, email: user.email,
            username: user.email.split("@")[0] + Math.random().toString(36).slice(2, 5),
            name: user.name, image: user.image, verifiedGoogleEmail,
            authenticatedUserId, linkRequested: intent !== null,
            googleAccount: {
              providerAccountId: account.providerAccountId,
              access_token: account.access_token, refresh_token: account.refresh_token,
              expires_at: account.expires_at, token_type: account.token_type,
              scope: account.scope, id_token: account.id_token,
              session_state: typeof account.session_state === "string" ? account.session_state : undefined,
            },
          });
          user.id = created.id;
        }
        return true;
      }).catch((error: unknown) => {
        // NextAuth forwards thrown messages to the generic error page verbatim.
        // Return only fixed local destinations for recoverable identity errors.
        if (error instanceof OAuthAccountMismatchError) return "/auth/signin?error=GoogleAccountMismatch";
        if (error instanceof OAuthLinkRequiredError) return "/auth/signin?error=OAuthAccountNotLinked";
        if (error instanceof OAuthEmailVerificationError) return "/auth/signin?error=GoogleEmailUnverified";
        throw error;
      });
    },
    async jwt({ token, user, account, profile }) {
      return authErrorBoundary("jwt", async () => {
        const id = user?.id ?? token.userId;
        const email = user?.email ?? token.email;
        if (!id || typeof id !== "string" || !email || typeof email !== "string" || (token.sub && token.sub !== id)) {
          throw new Error("Invalid session identity");
        }
        // A retained cookie must stop working after an identity is removed,
        // including on ordinary reads and client-initiated session updates.
        const owner = await prisma.user.findUnique({
          where: { id },
          select: { email: true, username: true, credits: true, image: true },
        });
        if (!owner || owner.email.trim().toLowerCase() !== email.trim().toLowerCase()) {
          // NextAuth v4 clears the cookie on rejection. Returning an empty JWT
          // would still populate the session from the previously decoded user.
          throw new Error("Session identity changed");
        }
        token.userId = id;
        token.email = owner.email;
        token.username = owner.username;
        token.credits = owner.credits;
        token.picture = owner.image;
        if (user) {
          // Only an actual verified Google callback can start this clock.
          // Cookie renewal and useSession().update() must never extend it.
          delete token.googleVerifiedAt;
          delete token.googleSubject;
          if (account?.provider === "google" && profile && "email_verified" in profile &&
              profile.email_verified === true && profile.email?.trim().toLowerCase() === owner.email.trim().toLowerCase()) {
            token.googleVerifiedAt = Date.now();
            token.googleSubject = account.providerAccountId;
          }
        }
        return token;
      });
    },
    async session({ session, token }) {
      if (session.user && token.userId) {
        session.user.id = token.userId;
        if (typeof token.email === "string") session.user.email = token.email;
        if (typeof token.username === "string") session.user.username = token.username;
        if (typeof token.credits === "number") session.user.credits = token.credits;
        session.user.image = token.picture ?? null;
      }
      return session;
    },
  },
  pages: { signIn: "/auth/signin", error: "/auth/error" },
  secret: process.env.NEXTAUTH_SECRET,
};
