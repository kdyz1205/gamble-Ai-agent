import SignInPortal from "@/components/auth/SignInPortal";

export default async function SignInPage({ searchParams }: {
  searchParams: Promise<{ callbackUrl?: string | string[]; error?: string | string[] }>;
}) {
  const { callbackUrl, error } = await searchParams;
  return <SignInPortal callbackUrl={typeof callbackUrl === "string" ? callbackUrl : undefined}
    signInError={typeof error === "string" ? error : undefined} />;
}
