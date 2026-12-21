"use client";

import { useEffect, useRef, useState } from "react";
import { useSumLanguage, translated } from "@/components/locale/SumLanguage";

type Receipt = { state: "none" | "pending"; revision: string | null; requestedAt: string | null };

async function loadReceipt(payload?: object, signal?: AbortSignal): Promise<Receipt> {
  const response = await fetch("/api/account/deletion", {
    cache: "no-store", signal,
    ...(payload && { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload) }),
  });
  if (!response.ok) throw new Error("Account request unavailable");
  const data = await response.json();
  if (data?.state !== "none" && data?.state !== "pending") throw new Error("No receipt");
  if (data.state === "pending" && (!data.revision || !data.requestedAt)) throw new Error("No receipt");
  return data;
}

export default function AccountDeletion() {
  const language = useSumLanguage();
  const t = (en:string, zh:string) => translated(language, en, zh);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [prompt, setPrompt] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const lock = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    loadReceipt(undefined,controller.signal).then(data => {
      if (!controller.signal.aborted) setReceipt(data);
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  },[attempt]);
  async function submit() {
    if (!receipt || lock.current || (receipt.state === "none" && confirm !== "DELETE")) return;
    lock.current = true;
    setBusy(true);
    const pending = receipt.state === "pending";
    try {
      const next = await loadReceipt({action:pending ? "withdraw" : "request",revision:receipt.revision,
        ...(!pending && {confirm})});
      if (next.state === receipt.state) throw new Error("Transition unconfirmed");
      setReceipt(next);
    } catch {
      setReceipt(null);
      setError(true);
    } finally {
      setBusy(false);
      setConfirm("");
      setPrompt(false);
      lock.current = false;
    }
  }
  return <section className="ios-settings-group" data-testid="account-deletion">
    <h2>{t("Delete account","删除账号")}</h2>
    {error ? <><p role="alert">{t("Could not confirm the status. Refresh before trying again.","无法确认处理状态，请先刷新。")}</p>
      <button type="button" className="ios-secondary-button" onClick={()=>{setError(false);setAttempt(a=>a+1);}}>{t("Refresh","刷新")}</button></>
    : !receipt ? <p role="status">{t("Checking status…","查询中…")}</p>
    : receipt.state === "pending" ? <>
      <p role="status">{t("Deletion requested. Your account is still active pending manual review.","删除申请已提交。人工处理期间账号仍然可用。")}</p>
      <p className="ios-helper">{new Date(receipt.requestedAt!).toLocaleDateString()} · {receipt.revision}</p>
      <button type="button" className="ios-secondary-button" disabled={busy} onClick={()=>void submit()}>{t("Withdraw request","撤回申请")}</button>
    </> : !prompt ? <button type="button" className="ios-secondary-button" onClick={()=>setPrompt(true)}>
      {t("Request account deletion","申请删除账号")}</button> :
    <form onSubmit={e=>{e.preventDefault();void submit();}}>
      <p>{t("This asks support to permanently remove your account and personal content. Active disputes and credit records require manual review. Check the request here or withdraw it before processing.",
        "申请永久删除账号及个人内容。未结争议和积分记录需人工核查。处理前可在此查看状态或撤回。")}</p>
      <label className="ios-setting">{t("Type DELETE to confirm","输入 DELETE 确认")}
        <input value={confirm} disabled={busy} onChange={e=>setConfirm(e.target.value)} maxLength={6} autoComplete="off" placeholder="DELETE" style={{width:"7em",padding:"10px",border:"1px solid currentColor",borderRadius:10}}/></label>
      <button type="submit" className="ios-primary" disabled={busy||confirm!=="DELETE"}>{t("Submit deletion request","提交删除申请")}</button>
      <button type="button" className="ios-secondary-button" disabled={busy} onClick={()=>{setPrompt(false);setConfirm("");}}>{t("Keep account","保留账号")}</button>
    </form>}
  </section>;
}
