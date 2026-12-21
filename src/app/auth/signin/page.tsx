import SignInPortal from "@/components/auth/SignInPortal";
import { cookies } from "next/headers";

export default async function SignInPage({ searchParams }: {
  searchParams: Promise<{ callbackUrl?: string | string[]; error?: string | string[] }>;
}) {
  const { callbackUrl, error } = await searchParams;
  const jar = await cookies();
  const previous = typeof error === "string"
    ? jar.get("__Secure-next-auth.callback-url")?.value ?? jar.get("next-auth.callback-url")?.value
    : undefined;
  return <SignInPortal callbackUrl={typeof callbackUrl === "string" ? callbackUrl : previous}
    signInError={typeof error === "string" ? error : undefined} />;
}
