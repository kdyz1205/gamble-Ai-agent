import { getToken } from "next-auth/jwt";
import type { NextRequest } from "next/server";
import type { AuthUser } from "./auth";

// Read the signed provider claim server-side only. getAuthUser independently
// confirms the session still belongs to this exact database identity.
export async function recentGoogleSubject(req: NextRequest, owner: AuthUser) {
  const token = await getToken({ req });
  if (!token || token.userId !== owner.userId || token.sub !== owner.userId ||
      token.email !== owner.email || typeof token.googleSubject !== "string" ||
      typeof token.googleVerifiedAt !== "number") return null;
  const age = Date.now() - token.googleVerifiedAt;
  return age >= 0 && age < 5 * 60_000 ? token.googleSubject : null;
}
