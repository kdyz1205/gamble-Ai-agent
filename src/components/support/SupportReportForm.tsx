"use client";

import type { FormEvent } from "react";
import { useRef, useState, useSyncExternalStore } from "react";
import { sceneTokens } from "@/lib/scene/scene-tokens";

const supportKinds = [
  { value: "report_content", label: "Report content" },
  { value: "block_user", label: "Block a user" },
  { value: "support_request", label: "Support request" },
];

const subscribe = () => () => {};

export default function SupportReportForm() {
  // Keep the server-rendered form inert until React can preserve input and
  // prevent a native form submission during a slow first load.
  const interactive = useSyncExternalStore(subscribe, () => true, () => false);
  const [kind, setKind] = useState(supportKinds[0].value);
  const [target, setTarget] = useState("");
  const [reason, setReason] = useState("");
  const [contact, setContact] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [message, setMessage] = useState("");
  const submitting = useRef(false);
  const disabled = !interactive || status === "sending";
  const blocking = kind === "block_user";

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!interactive || submitting.current) return;
    submitting.current = true;
    setStatus("sending");
    setMessage("");

    try {
      const response = await fetch("/api/support/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(blocking ? { kind, target:target.trim() } : { kind, target, reason, contact }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; ok?: boolean; reportId?: string; blocked?: boolean };
      if (blocking && data?.blocked !== true) {
        throw new Error(response.status === 401 ? "Sign in to block a user." : data?.error || "Block was not confirmed. Please retry.");
      }

      if (!response.ok || data?.ok !== true || typeof data.reportId !== "string" || !data.reportId.trim()) {
        throw new Error(typeof data?.error === "string" ? data.error : "Your report was not confirmed. Please retry.");
      }

      setStatus("sent");
      setMessage(blocking ? "User blocked. Existing match records are preserved." : `Report received for review: ${data.reportId}`);
      setTarget("");
      setReason("");
      setContact("");
    } catch (error) {
      setStatus("error");
      setMessage(error instanceof Error ? error.message : "Could not send report");
    } finally {
      submitting.current = false;
    }
  }

  const fieldClass = "w-full rounded-md bg-transparent px-3 py-2 text-sm outline-none";
  const fieldStyle = { border: `1px solid ${sceneTokens.color.line}`, color: sceneTokens.color.text };

  return (
    <form
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
      className="mt-6 space-y-4 rounded-md p-4"
      style={{ background: sceneTokens.color.panelStrong, border: `1px solid ${sceneTokens.color.line}` }}
    >
      <label className="block space-y-2 text-sm font-semibold" style={{ color: sceneTokens.color.text }}>
        Request type
        <select disabled={disabled} className={fieldClass} style={fieldStyle} value={kind} onChange={(event) => {setKind(event.target.value);setMessage("");setStatus("idle");setTarget("");}}>
          {supportKinds.map((option) => (
            <option key={option.value} value={option.value} style={{ color: "#050508" }}>
              {option.label}
            </option>
          ))}
        </select>
      </label>

      <label className="block space-y-2 text-sm font-semibold" style={{ color: sceneTokens.color.text }}>
        {blocking ? "Exact username" : "Quest, profile, or proof link"}
        <input
          className={fieldClass}
          style={fieldStyle}
          disabled={disabled}
          maxLength={500}
          value={target}
          onChange={(event) => setTarget(event.target.value)}
          required={blocking}
          placeholder={blocking ? "@username" : "https://summoner.world/join/..."}
        />
      </label>

      {blocking ? <p className="text-sm">This prevents new matches and hides their open Quests from your signed-in discovery list. Current matches are unaffected.</p> : <>
      <label className="block space-y-2 text-sm font-semibold" style={{ color: sceneTokens.color.text }}>
        What happened?
        <textarea
          className={`${fieldClass} min-h-28 resize-none`}
          style={fieldStyle}
          disabled={disabled}
          maxLength={2000}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder="Describe the unsafe content, user, proof issue, or result concern."
          required
          minLength={10}
        />
      </label>

      <label className="block space-y-2 text-sm font-semibold" style={{ color: sceneTokens.color.text }}>
        Contact email
        <input
          className={fieldClass}
          style={fieldStyle}
          type="email"
          disabled={disabled}
          maxLength={320}
          value={contact}
          onChange={(event) => setContact(event.target.value)}
          placeholder="you@example.com"
        />
      </label>

      </>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role={status === "error" ? "alert" : "status"} aria-live="polite" className="text-xs" style={{ color: status === "error" ? "#fecaca" : sceneTokens.color.textMuted }}>
          {!interactive ? "Loading the support form…" : message || (blocking ? "Sign in to use this control." : "Save the report ID after sending. Include a contact email if you need a reply.")}
        </p>
        <button
          type="submit"
          disabled={disabled}
          className="min-h-11 rounded-md px-4 text-sm font-semibold disabled:opacity-50"
          style={{ background: sceneTokens.color.gold, color: "#050508" }}
        >
          {status === "sending" ? "Sending" : blocking ? "Block user" : "Send report"}
        </button>
      </div>
    </form>
  );
}
