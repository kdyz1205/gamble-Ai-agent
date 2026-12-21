"use client";
import {interfaceCopy} from "@/lib/interface-copy";
import {nativeApp} from "@/lib/native-permissions";
import { CANONICAL_SITE_ORIGIN } from "@/lib/canonical-host";
import {SumText,SumLanguageSwitch,useSumLanguage} from "@/components/locale/SumLanguage";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { getSession, signIn, useSession } from "next-auth/react";
import { createPortal } from "react-dom";
import PicoFamiliar from "@/components/familiar/PicoFamiliar";
import { createAuthAttemptController, credentialsSignInSucceeded, googleCompletionUrl, isBlockedWebview, matchesLoginSession } from "@/lib/auth-client-flow";

interface Props {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
  onBeforeRedirect?: () => void;
  initialMode?: "login" | "register";
  returnTo?: string;
  signInError?: string;
}

// Shared Summoners World storybook palette — also used by /enter and /app.
const NAVY = "var(--sum-ink)";
const NAVY_DIM = "var(--sum-muted)";
const NAVY_FAINT = "var(--sum-border)";
const PEACH = "var(--storybook-forest)";
const PEACH_HOVER = "#467b65";
const PEACH_TEXT = "#FFFFFF";
const MINT = "var(--sum-mint)";
const MINT_TEXT = "var(--storybook-forest)";
const PINK = "var(--storybook-blush)";
const ROSE_BG = "#fff0ed";
const ROSE_TEXT = "#94473E";

export default function AuthModal({ open, onClose, onSuccess, onBeforeRedirect, initialMode = "login", returnTo, signInError }: Props) {
  const fieldId=useId();
  const { data: existingSession } = useSession();
  const uiLanguage=useSumLanguage();
  const t=(text:string)=>interfaceCopy(uiLanguage,text);
  const [mode, setMode] = useState<"login" | "register">(initialMode);
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [webviewWarning, setWebviewWarning] = useState(false);
  const [webviewCopyNotice, setWebviewCopyNotice] = useState("");
  const [google, setGoogle] = useState<"loading" | "available" | "unavailable" | "offline">("loading");
  const [retryProviders, setRetryProviders] = useState(0);
  const [attempts] = useState(createAuthAttemptController);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelPending = useCallback(() => {
    attempts.invalidate();
    if (closeTimer.current !== null) clearTimeout(closeTimer.current);
    closeTimer.current = null;
  }, [attempts]);
  const closeDialog = useCallback(() => {
    cancelPending();
    onClose();
  }, [cancelPending, onClose]);

  // Portals must render nothing on both the server and the first client render.
  // Showing the dialog only after hydration avoids React hydration error #418.
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!open || nativeApp()) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
      setGoogle("offline");
    }, 8000);
    setGoogle("loading");
    fetch("/api/auth/providers", { signal: controller.signal, cache: "no-store", redirect: "error" })
      .then(async response => {
        if (!response.ok) throw new Error("Sign-in methods unavailable");
        const methods = await response.json();
        if (!controller.signal.aborted) {
          setGoogle(methods?.google?.id === "google" && methods.google.type === "oauth" ? "available" : "unavailable");
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setGoogle("offline");
      })
      .finally(() => clearTimeout(timeout));
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [open, retryProviders]);

  // Reset transient state whenever modal closes so re-opening gives a clean slate
  // (fixes "modal closed but stuck" — old success/error/loading flags could keep
  // the overlay visible).
  useEffect(() => {
    cancelPending();
    if (!open) {
      setError("");
      setLoading(false);
      setSuccess(false);
      setWebviewWarning(false);
      setWebviewCopyNotice("");
      setGoogle("loading");
    } else {
      setMode(initialMode);
    }
    return cancelPending;
  }, [open, initialMode, cancelPending]);

  useEffect(() => {
    if (!open) return;
    const onEscape = (event: KeyboardEvent) => { if (event.key === "Escape") closeDialog(); };
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [open, closeDialog]);

  const handleGoogleLogin = async () => {
    if (!open || nativeApp() || google !== "available") return;
    if (isBlockedWebview()) {
      setWebviewWarning(true);
      return;
    }
    const attempt = attempts.begin();
    if (attempt === null) return;
    setError("");
    setLoading(true);
    try {
      // NextAuth owns state and PKCE cookies. Do not try to clear them from JS.
      onBeforeRedirect?.();
      const fromAuthPage = window.location.pathname.startsWith("/auth/");
      const fallback = fromAuthPage ? "/app/today" : window.location.href;
      const callbackUrl = googleCompletionUrl(returnTo ?? fallback, window.location.origin);
      await signIn("google", { callbackUrl }, { prompt: "select_account" });
      // signIn resolves before navigation finishes. Keep the button locked so
      // a second tap cannot overwrite state or PKCE ahead of the first return.
      if (attempts.current(attempt)) closeTimer.current = setTimeout(() => {
        if (!attempts.current(attempt)) return;
        attempts.finish(attempt);
        setLoading(false);
        setError(t("Google sign-in could not start. Please try again."));
      }, 15000);
    } catch {
      if (attempts.current(attempt)) {
        setError(t("Google sign-in could not start. Please try again."));
        attempts.finish(attempt);
        setLoading(false);
      }
    }
  };

  const copySiteLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setWebviewCopyNotice("Link copied. Open it in Safari or Chrome.");
    } catch {
      setWebviewCopyNotice("Copy this URL and open it in Safari or Chrome.");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!open) return;
    const attempt = attempts.begin();
    if (attempt === null) return;
    setError("");
    setLoading(true);
    try {
      const res = await signIn("credentials", {
        redirect: false,
        // NextAuth parses ?error from its returned URL, even on a successful
        // login. Never pass through the previous Google error or Quest params.
        // The caller handles navigation after verifying the actual session.
        callbackUrl: "/app/today",
        email: email.trim(),
        password,
        username: mode === "register" ? username : undefined,
        action: mode,
      });
      if (!attempts.current(attempt)) return;
      if (!credentialsSignInSucceeded(res)) {
        setError(t(res?.error === "CredentialsSignin" ? "Invalid credentials"
          : res?.error || "Sign-in did not complete. Please try again."));
        return;
      }
      const session = await getSession({ broadcast: false });
      if (!attempts.current(attempt)) return;
      if (!matchesLoginSession(session, email)) {
        setError(t("Sign-in did not complete. Please try again."));
        return;
      }
      setSuccess(true);
      closeTimer.current = setTimeout(() => {
        if (!attempts.current(attempt)) return;
        setSuccess(false);
        closeDialog();
      }, 900);
      onSuccess();
    } catch {
      if (attempts.current(attempt)) setError(t("Sign-in did not complete. Please try again."));
    } finally {
      if (attempts.current(attempt)) {
        attempts.finish(attempt);
        setLoading(false);
      }
    }
  };

  const inputClass =
    "w-full px-4 py-3 text-base sm:text-sm font-medium bg-white placeholder:text-slate-400 placeholder:font-normal focus:outline-none transition-colors";
  const inputStyle: React.CSSProperties = {
    color: NAVY,
    borderRadius: "16px",
    border: `1.5px solid ${NAVY_FAINT}`,
    caretColor: PEACH_HOVER,
  };

  if (!mounted) return null;
  const preview = window.location.hostname.endsWith(".vercel.app");
  const native = nativeApp();
  const googleUnavailable = google === "unavailable" || (preview && signInError === "OAuthSignin");

  return createPortal(
    <AnimatePresence>
      {open && (
        <>
          {/* Backdrop — soft sky blur, not dark tribunal */}
          <motion.div
            className="fixed inset-0 z-[1000]"
            style={{
              background: "rgba(39, 60, 56, 0.34)",
              backdropFilter: "blur(10px)",
              WebkitBackdropFilter: "blur(10px)",
            }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={closeDialog}
          />

          <motion.div
            className="fixed inset-0 z-[1000] flex items-center justify-center overflow-y-auto p-3 py-5 sm:p-6"
            onClick={closeDialog}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <motion.div
              className="auth-portal relative w-full max-w-sm max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain"
              initial={{ scale: 0.92, y: 24, opacity: 0 }}
              animate={{ scale: 1, y: 0, opacity: 1 }}
              exit={{ scale: 0.92, y: 24, opacity: 0 }}
              transition={{ type: "spring", damping: 22, stiffness: 400 }}
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-labelledby="summon-auth-title"
            >
              <div className="relative p-6 pt-3 sm:p-7 sm:pt-4">
                <button type="button" className="sum-auth-close" aria-label={t("Close sign-in")} onClick={closeDialog}>×</button>
                <div className="sum-auth-language"><SumLanguageSwitch surface="auth"/></div>
                {/* Success overlay */}
                <AnimatePresence>
                  {success && (
                    <motion.div
                      className="absolute inset-0 z-10 flex flex-col items-center justify-center"
                      style={{
                        background: "rgba(255,253,250,0.96)",
                        backdropFilter: "blur(8px)",
                        borderRadius: "28px",
                      }}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                    >
                      <motion.div
                        className="w-20 h-20 rounded-full flex items-center justify-center mb-4"
                        style={{
                          background: MINT,
                          boxShadow: "0 8px 24px rgba(49,94,82,0.14)",
                        }}
                        initial={{ scale: 0 }}
                        animate={{ scale: 1 }}
                        transition={{ type: "spring", damping: 14, stiffness: 260 }}
                      >
                        <PicoFamiliar className="h-20 w-20" mood="celebrate" />
                      </motion.div>
                      <p className="text-base font-bold" style={{ color: MINT_TEXT }}> <SumText en="You're in! Your quest world is ready." zh="登录成功，你的 Quest 世界已准备好。"/> </p>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Header */}
                <div className="text-center mb-5">
                  <motion.div
                    className="inline-flex w-16 h-16 rounded-full items-center justify-center mb-3"
                    style={{
                      background: `linear-gradient(135deg, ${PEACH} 0%, ${PINK} 100%)`,
                      boxShadow: "0 4px 14px 0 rgba(251,146,60,0.39)",
                    }}
                    whileHover={{ scale: 1.06, rotate: -6 }}
                    animate={{ y: [0, -4, 0] }}
                    transition={{
                      y: { duration: 3, repeat: Infinity, ease: "easeInOut" },
                    }}
                  >
                    <PicoFamiliar className="h-16 w-16" mood="guide" />
                  </motion.div>

                  <AnimatePresence mode="wait">
                    <motion.div
                      key={mode}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      transition={{ duration: 0.25 }}
                    >
                      <h2 id="summon-auth-title" className="text-2xl font-bold" style={{ color: NAVY }}>
                        {mode === "register" ? t("Join Summoners World") : t("Welcome back, Summoner")}
                      </h2>
                      <p className="text-sm mt-1.5" style={{ color: NAVY_DIM }}>
                        {mode === "register"
                          ? t("Make your first quest a reality")
                          : t("Pick up your next quest")}
                      </p>
                    </motion.div>
                  </AnimatePresence>
                </div>

                {existingSession?.user?.id && !loading && !success && (
                  <button type="button" onClick={onSuccess} className="mb-4 w-full rounded-full px-3 py-3 text-sm font-bold"
                    style={{ background: MINT, color: MINT_TEXT }}>
                    <SumText en="Continue as" zh="继续使用当前账号"/> {existingSession.user.username || existingSession.user.name}
                  </button>
                )}
                {/* In-app webview warning — Google blocks OAuth here.
                    Appears only when the user tapped the link from Messages /
                    WeChat / Slack / Instagram / similar embedded browsers. */}
                {webviewWarning && (
                  <div className="mb-4 px-4 py-3 rounded-2xl text-xs font-semibold leading-relaxed"
                    style={{ background: ROSE_BG, color: ROSE_TEXT, border: `1px solid ${ROSE_TEXT}33` }}>
                    <p className="mb-2">
                      <SumText en="Open this page in Safari or Chrome for Google sign-in, or use email below." zh="请用 Safari 或 Chrome 打开此页进行 Google 登录，也可以在下方用邮箱登录。"/>
                    </p>
                    <button
                      type="button"
                      onClick={copySiteLink}
                      className="px-3 py-1.5 text-[11px] font-black rounded-full active:scale-95 transition-transform"
                      style={{ color: ROSE_TEXT, background: "#FFFFFF", border: `1px solid ${ROSE_TEXT}` }}> <SumText en="Copy link" zh="复制链接"/> </button>
                    {webviewCopyNotice && <p className="mt-2 text-xs">{t(webviewCopyNotice)}</p>}
                  </div>
                )}

                {native && mode === "login" && (
                  <details data-testid="native-password-help" className="mb-4 rounded-2xl bg-white px-4 text-sm leading-relaxed" style={{ color: NAVY }}>
                    <summary className="cursor-pointer py-3 font-semibold">
                      <SumText en="Usually sign in with Google?" zh="平时用 Google 登录？"/>
                    </summary>
                    <p className="pb-3" style={{ color: NAVY_DIM }}>
                      <SumText en="In Safari, open summoner.world/app/settings and sign in with Google. Set a Summon password, then use it here with the same email."
                        zh="用 Safari 打开 summoner.world/app/settings，使用 Google 登录并设置 Summon 密码。回到这里，用同一邮箱和新密码登录。"/>
                    </p>
                  </details>
                )}

                {!native && googleUnavailable && (
                  <div data-testid="google-unavailable" className="mb-4 text-center text-sm leading-relaxed" style={{color:NAVY}}>
                    {preview ? <>
                      <a className="block rounded-full border py-3 font-semibold" style={{background:"white",borderColor:NAVY_FAINT}}
                        href={CANONICAL_SITE_ORIGIN + "/auth/signin"} referrerPolicy="no-referrer">
                        <SumText en="Use Google on summoner.world" zh="前往 summoner.world 使用 Google 登录"/>
                      </a>
                      <p className="mt-2 text-xs"><SumText en="Google opens the live site. To stay in this preview, use email below." zh="Google 登录会打开正式站。留在预览版请用下方邮箱登录。"/></p>
                    </> : <SumText en="Google sign-in is unavailable here. Use email below." zh="本站暂时无法使用 Google 登录，请使用下方邮箱。"/>}
                  </div>
                )}
                {!native && !googleUnavailable && google === "offline" && (
                  <button type="button" className="mb-4 w-full py-3 text-sm font-semibold" onClick={() => setRetryProviders(n => n+1)}>
                    <SumText en="Couldn't load sign-in options. Retry" zh="加载登录方式失败，点此重试"/>
                  </button>
                )}
                {!native && !googleUnavailable && google === "available" && <>
                <motion.button
                  type="button"
                  onClick={handleGoogleLogin}
                  disabled={loading || success}
                  whileHover={{ scale: 1.02, background: "#F8FCF8" }}
                  whileTap={{ scale: 0.97 }}
                  transition={{ type: "spring", stiffness: 400, damping: 22 }}
                  className="w-full flex items-center justify-center gap-3 py-3 text-sm font-semibold mb-4"
                  style={{
                    color: NAVY,
                    background: "#FFFFFF",
                    border: `1.5px solid ${NAVY_FAINT}`,
                    borderRadius: "9999px",
                  }}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24">
                    <path
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
                      fill="#4285F4"
                    />
                    <path
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                      fill="#34A853"
                    />
                    <path
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                      fill="#FBBC05"
                    />
                    <path
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                      fill="#EA4335"
                    />
                  </svg> <SumText en="Continue with Google" zh="使用 Google 继续"/> </motion.button>

                {/* Divider */}
                <div className="flex items-center gap-3 mb-4">
                  <div className="flex-1 h-px" style={{ background: NAVY_FAINT }} />
                  <span className="text-xs font-medium" style={{ color: NAVY_DIM }}> <SumText en="or" zh="或"/> </span>
                  <div className="flex-1 h-px" style={{ background: NAVY_FAINT }} />
                </div>

                </>}
                {/* Error */}
                {signInError && !error && !success && !loading && (
                  <p role="alert" className="mb-4 rounded-2xl px-4 py-3 text-sm" style={{color:ROSE_TEXT,background:ROSE_BG}}>
                    {signInError === "OAuthSignin"
                      ? <SumText en="Google sign-in could not start. You are still signed out." zh="无法启动 Google 登录，当前尚未登录。"/>
                      : signInError === "OAuthAccountNotLinked"
                      ? <SumText en="This email already has an account. Sign in with your password, then open Profile → Settings → Connect Google." zh="此邮箱已有账号。先用原密码登录，再到「个人资料 → 设置 → 绑定 Google」。"/>
                      : signInError === "GoogleEmailUnverified"
                      ? <SumText en="Verify your email with Google before trying again." zh="请先在 Google 验证邮箱，再重试。"/>
                      : signInError === "GoogleAccountMismatch"
                      ? <SumText en="This Google account does not match your signed-in account. Return to Settings and choose the same email." zh="所选 Google 账号和当前账号不一致。请回到设置，选择相同的邮箱。"/>
                      : signInError === "SessionRequired"
                      ? <SumText en="Your session was not saved. Allow cookies for this site and retry in the same browser." zh="登录状态未保存。请允许此网站使用 Cookie，并在同一浏览器中重试。"/>
                      : signInError === "OAuthCallback" || signInError === "Callback"
                      ? <SumText en="Google sign-in could not finish. Retry here and keep this tab open." zh="Google 登录未完成。请保留当前页面，在这里重新登录。"/>
                      : <SumText en="Sign-in did not finish. Try again or use email." zh="登录未完成，请重试或使用邮箱。"/>}
                  </p>
                )}
                <AnimatePresence>
                  {error && (
                    <motion.div
                      role="alert"
                      className="animate-error-shake mb-4 px-4 py-2.5 text-xs font-semibold"
                      style={{
                        background: ROSE_BG,
                        color: ROSE_TEXT,
                        borderRadius: "16px",
                      }}
                      initial={{ opacity: 0, y: -8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                    >
                      {error}
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Form */}
                <form onSubmit={handleSubmit} className="space-y-3">
                  <div>
                    <label htmlFor={fieldId+"-email"} className="block text-xs font-semibold mb-1.5" style={{ color: NAVY_DIM }}> <SumText en="Email" zh="邮箱"/> </label>
                    <input
                      type="email"
                      autoComplete="username"
                      autoCapitalize="none"
                      spellCheck={false}
                      id={fieldId+"-email"}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@email.com"
                      required
                      className={inputClass}
                      style={inputStyle}
                    />
                  </div>

                  {/* Username field with expand/collapse animation */}
                  <AnimatePresence>
                    {mode === "register" && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
                        className="overflow-hidden"
                      >
                        <div>
                          <label htmlFor={fieldId+"-username"} className="block text-xs font-semibold mb-1.5" style={{ color: NAVY_DIM }}> <SumText en="Nickname" zh="昵称"/> </label>
                          <input
                            type="text"
                            id={fieldId+"-username"}
                      value={username}
                            onChange={(e) => setUsername(e.target.value)}
                            placeholder={t("What should we call you?")}
                            required
                            className={inputClass}
                            style={inputStyle}
                          />
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <div>
                    <label htmlFor={fieldId+"-password"} className="block text-xs font-semibold mb-1.5" style={{ color: NAVY_DIM }}> <SumText en="Password" zh="密码"/> </label>
                    <input
                      type="password"
                      autoComplete={mode === "register" ? "new-password" : "current-password"}
                      id={fieldId+"-password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={mode === "register" ? t("At least 6 characters") : t("Password")}
                      required
                      minLength={mode === "register" ? 6 : undefined}
                      className={inputClass}
                      style={inputStyle}
                    />
                  </div>

                  <motion.button
                    type="submit"
                    disabled={loading || success}
                    whileHover={!loading ? { scale: 1.02 } : {}}
                    whileTap={!loading ? { scale: 0.96 } : {}}
                    transition={{ type: "spring", stiffness: 400, damping: 22 }}
                    className="w-full py-3.5 text-sm font-bold disabled:opacity-60 mt-2"
                    style={{
                      color: PEACH_TEXT,
                      background: PEACH,
                      borderRadius: "9999px",
                      boxShadow: "0 4px 14px 0 rgba(251,146,60,0.39)",
                    }}
                  >
                    {loading ? (
                      <span className="flex items-center justify-center gap-2">
                        <motion.span
                          className="w-4 h-4 rounded-full border-2 inline-block"
                          style={{
                            borderColor: `${PEACH_TEXT}40`,
                            borderTopColor: PEACH_TEXT,
                          }}
                          animate={{ rotate: 360 }}
                          transition={{ duration: 0.8, repeat: Infinity, ease: "linear" }}
                        />
                        {mode === "register" ? t("Creating…") : t("Signing in…")}
                      </span>
                    ) : mode === "register" ? (
                      t("Enter the Quest World")
                    ) : (
                      t("Sign In")
                    )}
                  </motion.button>
                </form>

                {/* Toggle mode */}
                <div className="mt-5 text-center">
                  <button
                    type="button"
                    disabled={loading || success}
                    onClick={() => {
                      cancelPending();
                      setMode(mode === "register" ? "login" : "register");
                      setError("");
                    }}
                    className="text-xs font-medium transition-colors"
                    style={{ color: NAVY_DIM }}
                    onMouseEnter={(e) => (e.currentTarget.style.color = PEACH_TEXT)}
                    onMouseLeave={(e) => (e.currentTarget.style.color = NAVY_DIM)}
                  >
                    {mode === "register"
                      ? t("Already have an account? Sign in")
                      : t("New here? Create an account")}
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        </>
      )}
    </AnimatePresence>,
    document.body,
  );
}
