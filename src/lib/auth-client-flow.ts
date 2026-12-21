/** Client lifecycle guards only. Authentication and session creation remain in NextAuth. */
export function createAuthAttemptController() {
  let generation = 0;
  let pending = false;
  return {
    begin(): number | null {
      if (pending) return null;
      pending = true;
      return ++generation;
    },
    current(attempt: number): boolean { return attempt === generation; },
    finish(attempt: number): void { if (attempt === generation) pending = false; },
    invalidate(): void { generation++; pending = false; },
  };
}

/** Absence of an error is not proof that NextAuth established a session. */
export function credentialsSignInSucceeded(response: unknown): boolean {
  if (!response || typeof response !== "object") return false;
  const value = response as { ok?: unknown; status?: unknown; error?: unknown };
  return value.ok === true && typeof value.status === "number"
    && value.status >= 200 && value.status < 300 && !value.error;
}

export function matchesLoginSession(session: unknown, email: string): boolean {
  const user = (session as { user?: { id?: unknown; email?: unknown } } | null)?.user;
  return typeof user?.id === "string" && !!user.id && typeof user.email === "string"
    && !!email.trim() && user.email.trim().toLowerCase() === email.trim().toLowerCase();
}

/** Keep Google OAuth out of embedded browsers even during account linking. */
export function isBlockedWebview(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/FB_IAB|FBAN|FBAV|Instagram|Line\/|MicroMessenger|QQBrowser|Weibo|Twitter|TikTok|Snapchat/i.test(ua)) return true;
  if ((navigator as Navigator & { standalone?: boolean }).standalone === true) return false;
  return (/(iPhone|iPad|iPod)/i.test(ua) && !/Safari\//i.test(ua)) || /\bwv\b/.test(ua);
}

/** Preserve invitation/quest destinations without accepting an external redirect or auth loop. */
export function safeAuthReturnTo(value: unknown, origin?: string): string {
  const fallback = "/app/today";
  if (typeof value !== "string" || !value || /[\\\u0000-\u0020\u007f]/.test(value)) return fallback;
  try {
    const base = new URL(origin ?? "https://auth-return.invalid");
    const relative = value.startsWith("/") && !value.startsWith("//");
    if (!relative && !origin) return fallback;
    const target = new URL(value, base);
    if (!relative && !/^https?:\/\//i.test(value)) return fallback;
    if (target.origin !== base.origin || target.username || target.password) return fallback;
    const path = decodeURIComponent(target.pathname);
    if (path.startsWith("//") || path.includes("\\") || /[\u0000-\u001f\u007f]/.test(path)
      || /^\/(?:api\/)?auth(?:\/|$)/i.test(path)) return fallback;
    return `${target.pathname}${target.search}${target.hash}`;
  } catch { return fallback; }
}

// A second request after the Google callback confirms that this browser kept
// the session cookie. NextAuth may also pass this URL back on a failed attempt.
export function googleCompletionUrl(returnTo: string, origin: string): string {
  return "/auth/complete?" + new URLSearchParams({ returnTo: safeAuthReturnTo(returnTo, origin) });
}

export function authRetryDestination(value: unknown, origin: string): string {
  if (typeof value === "string" && (value.startsWith("/auth/complete?") || value.startsWith(origin + "/auth/complete?"))) {
    return safeAuthReturnTo(new URL(value, origin).searchParams.get("returnTo"), origin);
  }
  return safeAuthReturnTo(value, origin);
}
