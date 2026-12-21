import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { safeAuthReturnTo } from "@/lib/auth-client-flow";

export async function GET(request: Request) {
  const returnTo = safeAuthReturnTo(new URL(request.url).searchParams.get("returnTo"));
  const session = await getServerSession(authOptions).catch(() => null);
  const path = session?.user?.id && session.user.email ? returnTo :
    "/auth/signin?" + new URLSearchParams({ error: "SessionRequired", callbackUrl: returnTo });
  return new Response(null, {
    status: 303,
    headers: { Location: path, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
  });
}
