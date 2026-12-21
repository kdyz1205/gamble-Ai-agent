"use client";

import { useEffect, useState } from "react";
import { signIn } from "next-auth/react";
import { SumText } from "@/components/locale/SumLanguage";
import { googleCompletionUrl, isBlockedWebview } from "@/lib/auth-client-flow";
import { nativeApp } from "@/lib/native-permissions";

export default function GoogleAccountSetting() {
  const [state, setState] = useState<"hidden" | "linked" | "available" | "pending" | "error">("hidden");
  useEffect(() => {
    if (nativeApp() || isBlockedWebview()) return;
    const controller = new AbortController();
    void fetch("/api/account/google", { signal: controller.signal, cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw new Error();
        const account = await response.json();
        if (!controller.signal.aborted && account.enabled === true) {
          setState(account.linked ? "linked" : "available");
        }
      }).catch(() => { if (!controller.signal.aborted) setState("error"); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (state !== "pending") return;
    const timer = setTimeout(() => setState("error"), 15000);
    return () => clearTimeout(timer);
  }, [state]);
  if (state === "hidden") return null;
  if (state === "linked") return <p className="ios-setting" role="status">
    <SumText en="Google connected" zh="已绑定 Google"/>
  </p>;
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
