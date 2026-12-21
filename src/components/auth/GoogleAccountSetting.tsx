"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import { signIn, useSession } from "next-auth/react";
import { SumText } from "@/components/locale/SumLanguage";
import { googleCompletionUrl, isBlockedWebview } from "@/lib/auth-client-flow";
import { nativeApp } from "@/lib/native-permissions";

type Setup = { email: string; recentGoogle: boolean };

function SignInAgain() {
  return <a className="ios-secondary-button" href="/auth/signin?callbackUrl=%2Fapp%2Fsettings">
    <SumText en="Session expired. Sign in again" zh="登录已过期，请重新登录"/>
  </a>;
}

function PasswordSetup({ email, recentGoogle, onConflict }: Setup & { onConflict: () => void }) {
  const hint = useId();
  const [step, setStep] = useState<"verify" | "opening" | "form" | "saving" | "saved" | "expired">(recentGoogle ? "form" : "verify");
  const [error, setError] = useState<"invalid" | "mismatch" | "server" | "verify" | "timeout" | null>(null);
  useEffect(() => {
    if (step !== "opening") return;
    const timer = setTimeout(() => { setStep("verify"); setError("timeout"); }, 15000);
    return () => clearTimeout(timer);
  }, [step]);

  async function verify() {
    setError(null);
    setStep("opening");
    try {
      // Bind the verification to the signed-in owner through the server's OAuth intent.
      await signIn("google", {
        linkGoogle: "true", callbackUrl: googleCompletionUrl("/app/settings", window.location.origin),
      }, { prompt: "select_account" });
    } catch {
      setStep("verify");
      setError("timeout");
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step !== "form") return;
    const fields = new FormData(event.currentTarget);
    const password = String(fields.get("password") ?? "");
    if (Array.from(password.replace(/\s/gu, "")).length < 12 || new TextEncoder().encode(password).length > 72) {
      setError("invalid");
      return;
    }
    if (password !== fields.get("confirmPassword")) {
      setError("mismatch");
      return;
    }
    setError(null);
    setStep("saving");
    try {
      const response = await fetch("/api/account/password", {
        method: "POST", credentials: "same-origin", redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (response.status === 401) return setStep("expired");
      if (response.status === 403) {
        setError("verify");
        return setStep("verify");
      }
      if (response.status === 409) return onConflict();
      if (response.status === 400) {
        setError("invalid");
        return setStep("form");
      }
      if (response.status !== 200 || (await response.json()).ok !== true) throw new Error();
      setStep("saved");
    } catch {
      setError("server");
      setStep("form");
    }
  }

  if (step === "expired") return <SignInAgain/>;
  if (step === "saved") return <p role="status" className="rounded-2xl bg-emerald-50 p-4 text-sm leading-relaxed text-emerald-900">
    <SumText en="Password saved. Sign in to the iPhone app with your new password and this email."
      zh="密码已保存。现在可以用这个邮箱和新密码登录 iPhone 应用。"/>
    <bdi className="block break-all font-bold">{email}</bdi>
  </p>;

  const fieldClass = "block w-full min-w-0 rounded-xl border border-violet-200 bg-white px-3 py-3";
  const notice = error && <p role="alert" className="ios-message ios-message--error">
    {error === "invalid" ? <SumText en="Use at least 12 non-space characters and at most 72 UTF-8 bytes." zh="请至少使用 12 个非空白字符，总长度不能超过 72 个 UTF-8 字节。"/>
      : error === "mismatch" ? <SumText en="Passwords don’t match. Enter the same password twice." zh="两次输入的密码不一致，请重新确认。"/>
      : error === "verify" ? <SumText en="Verification expired. Verify with Google again." zh="验证已过期，请重新进行 Google 验证。"/>
      : error === "timeout" ? <SumText en="Couldn’t open Google. Try again." zh="无法打开 Google，请重试。"/>
      : <SumText en="Couldn’t confirm your password was saved. Please retry." zh="无法确认密码是否已保存，请重试。"/>}
  </p>;
  return <div data-testid="google-password-setup" className="grid min-w-0 gap-3 rounded-2xl bg-[#f5f2ff] p-4 text-sm text-[#393553]">
    <div className="grid gap-1">
      <h3 className="text-base font-bold"><SumText en="Set a Summon password" zh="设置 Summon 密码"/></h3>
      <p><SumText en="Use this account in the iPhone app." zh="在 iPhone 应用中登录同一账号。"/></p>
      <bdi className="break-all font-semibold">{email}</bdi>
    </div>
    {step === "verify" || step === "opening" ? <>
      <p><SumText en="Choose the Google account shown above." zh="请选择上方邮箱对应的 Google 账号。"/></p>
      {notice}
      <button type="button" className="ios-primary" disabled={step === "opening"} onClick={verify}>
        {step === "opening" ? <SumText en="Opening Google…" zh="正在打开 Google…"/> : <SumText en="Verify with Google" zh="使用 Google 验证"/>}
      </button>
    </> : <form method="post" className="grid min-w-0 gap-3" onSubmit={save} onInput={() => setError(null)}>
      <input type="text" readOnly autoComplete="username" value={email} name="username" hidden/>
      <label className="grid min-w-0 gap-1 text-base">
        <span className="text-sm font-semibold"><SumText en="New password" zh="新密码"/></span>
        <input name="password" type="password" autoComplete="new-password" className={fieldClass} required
          aria-describedby={hint} readOnly={step === "saving"}/>
      </label>
      <p id={hint} className="text-xs leading-relaxed"><SumText en="At least 12 characters excluding spaces. Maximum 72 UTF-8 bytes."
        zh="至少 12 个字符，空白字符不计入。最多 72 个 UTF-8 字节。"/></p>
      <label className="grid min-w-0 gap-1 text-base">
        <span className="text-sm font-semibold"><SumText en="Confirm password" zh="确认密码"/></span>
        <input name="confirmPassword" type="password" autoComplete="new-password" className={fieldClass} required readOnly={step === "saving"}/>
      </label>
      {notice}
      <button type="submit" className="ios-primary" disabled={step === "saving"}>
        {step === "saving" ? <SumText en="Saving…" zh="正在保存…"/> : <SumText en="Save password" zh="保存密码"/>}
      </button>
    </form>}
  </div>;
}

export default function GoogleAccountSetting() {
  const user = useSession().data?.user;
  const [state, setState] = useState<"hidden" | "linked" | "available" | "pending" | "error" | "expired" | "changed">("hidden");
  const [setup, setSetup] = useState<Setup | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!user?.id || nativeApp() || isBlockedWebview()) return;
    const controller = new AbortController();
    void fetch("/api/account/google", { signal: controller.signal, cache: "no-store", redirect: "error" })
      .then(async response => {
        if (controller.signal.aborted) return;
        if (response.status === 401) return setState("expired");
        if (!response.ok) throw new Error();
        const account = await response.json();
        if (!controller.signal.aborted && account.enabled === true) {
          if ((account.email && account.email !== user.email) || (revision > 0 && !account.linked)) {
            return setState("changed");
          }
          if (account.linked && account.canSetPassword === true) {
            if (typeof account.email !== "string" || !account.email.trim()) throw new Error();
            setSetup({ email: account.email, recentGoogle: account.recentGoogle === true });
          }
          setState(account.linked ? "linked" : "available");
        }
      }).catch(() => { if (!controller.signal.aborted) setState("error"); });
    return () => controller.abort();
  }, [user?.id, user?.email, revision]);
  useEffect(() => {
    if (state !== "pending") return;
    const timer = setTimeout(() => setState("error"), 15000);
    return () => clearTimeout(timer);
  }, [state]);
  if (state === "hidden") return null;
  if (state === "expired") return <SignInAgain/>;
  if (state === "changed") return <p className="ios-message ios-message--error" role="alert">
    <SumText en="Account changed. Sign out and sign in with the original Google account." zh="账号已更换。请退出后使用原 Google 账号登录。"/>
  </p>;
  if (state === "linked") return <>
    <p className="ios-setting" role="status"><SumText en="Google connected" zh="已绑定 Google"/></p>
    {revision > 0 && <p role="alert" className="ios-message">
      <SumText en="Password already set or account changed. Check your account details." zh="密码已设置或账号已变更，请核对账号信息。"/>
    </p>}
    {setup && <PasswordSetup {...setup} onConflict={() => {
      setSetup(null);
      setState("hidden");
      setRevision(n => n + 1);
    }}/>}
  </>;
  const connect = async () => {
    setState("pending");
    try {
      await signIn("google", {
        linkGoogle: "true", callbackUrl: googleCompletionUrl("/app/settings", window.location.origin),
      }, { prompt: "select_account" });
    } catch { setState("error"); }
  };
  return <>
    <button type="button" className="ios-setting ios-setting--link" disabled={state === "pending"}
      onClick={state === "error" ? () => window.location.reload() : connect}>
      {state === "error" ? <SumText en="Could not check Google. Retry" zh="无法确认 Google 绑定状态，点此重试"/>
        : state === "pending" ? <SumText en="Opening Google…" zh="正在打开 Google…"/>
        : <SumText en="Connect Google" zh="绑定 Google"/>}
    </button>
    <p className="ios-helper"><SumText en="Choose the same email you use for this account." zh="请选择和当前账号相同的邮箱。"/></p>
  </>;
}
