import { cookies } from "next/headers";
import { decode, encode } from "next-auth/jwt";

// Keep a link request separate from the session and bind it to this OAuth
// attempt. A subsequent anonymous sign-in cannot reuse an old link request.
const salt = "summon.google-link.v1";
const secure = () => Boolean(process.env.VERCEL || process.env.NEXTAUTH_URL?.startsWith("https://"));
const name = () => secure() ? "__Host-summon-google-link" : "summon-google-link";
const maxAge = 15 * 60;

export async function googleLinkCookie(userId: string | null, state?: string) {
  const secret = process.env.NEXTAUTH_SECRET;
  if (userId && !secret) throw new Error("Google link configuration unavailable");
  return {
    name: name(), path: "/", httpOnly: true, secure: secure(), sameSite: "lax" as const,
    maxAge: userId ? maxAge : 0,
    value: userId ? await encode({ secret: secret!, salt, maxAge, token: { userId, state } }) : "",
  };
}

export async function googleLinkIntent(): Promise<string | null> {
  const jar = await cookies();
  const token = jar.get(name())?.value;
  if (!token) return null;
  const secret = process.env.NEXTAUTH_SECRET;
  const state = jar.get("__Secure-next-auth.state")?.value ?? jar.get("next-auth.state")?.value;
  const intent = secret && await decode({ token, secret, salt });
  if (!state || !intent || typeof intent.userId !== "string" || intent.state !== state) {
    throw new Error("Invalid Google link request");
  }
  return intent.userId;
}
