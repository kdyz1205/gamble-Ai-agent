import NextAuth, { getServerSession } from "next-auth";
import { NextResponse, type NextRequest } from "next/server";
import { authOptions } from "@/lib/auth-options";
import { googleLinkCookie } from "@/lib/google-link-intent";

const handler = NextAuth(authOptions);
type Context = { params: Promise<{ nextauth: string[] }> };

async function auth(req: NextRequest, context: Context) {
  const [action, provider] = (await context.params).nextauth;
  if (provider !== "google" || (action !== "signin" && action !== "callback")) {
    return handler(req, context);
  }
  const start = action === "signin" && req.method === "POST";
  const link = start && req.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")
    && new URLSearchParams(await req.clone().text()).get("linkGoogle") === "true";
  const owner = link ? (await getServerSession(authOptions))?.user?.id : null;
  if (link && !owner) {
    return Response.json({ url: "/auth/signin?error=SessionRequired&callbackUrl=%2Fapp%2Fsettings" },
      { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  const response: Response = await handler(req, context);
  // NextAuth issues state only after checking CSRF and starting OAuth.
  // Keep its own cookies intact and expire any intent on a retry or return.
  const state = response.headers.getSetCookie()
    .map(value => /^(?:__Secure-)?next-auth\.state=([^;]+)/.exec(value)?.[1]).find(Boolean);
  const intent = await googleLinkCookie(owner && state ? owner : null, state);
  if (intent.value || req.cookies.has(intent.name)) {
    // Mutating the request cookie jar would re-serialize and double-decode
    // NextAuth's callback URL, splitting embedded invitation query parameters.
    const extra = new NextResponse(null);
    extra.cookies.set(intent);
    response.headers.append("Set-Cookie", extra.headers.get("Set-Cookie")!);
  }
  return response;
}

export { auth as GET, auth as POST };
