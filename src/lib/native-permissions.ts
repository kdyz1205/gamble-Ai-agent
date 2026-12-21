/** Only the native runtime needs device-specific login and disclosure handling. */
export function nativeApp() {
  if (typeof window === "undefined") return false;
  return (window as Window & { Capacitor?: { isNativePlatform?(): boolean } })
    .Capacitor?.isNativePlatform?.() === true;
}

// Ask before touching the microphone, uploading content or starting a job.
// Never carry permission across people, operations or successive submissions.
export function allowNativeProcessing(kind:"draft"|"voice"|"proof"|"review",language:string) {
  if (!nativeApp()) return true;
  const zh = language === "zh";
  if (kind === "voice") return window.confirm(zh
    ? "允许由设备语音服务或 OpenAI 处理这次录音以转成文字吗？取消后可改用键盘输入。"
    : "Allow your device’s speech service or OpenAI to process this recording for transcription? You can cancel and type instead.");
  const content = {
    draft: zh ? "本次对话和规则，用于整理挑战" : "this conversation and rules to prepare your Quest",
    proof: zh ? "这份文字、照片或视频证据，用于后续判定" : "this written, photo or video proof for later judging",
    review: zh ? "对局规则与双方提交的证据，用于本次判定" : "the rules and both players’ proof for judging",
  }[kind];
  return window.confirm(zh
    ? `是否允许将${content}？可能会发给隐私政策中列出的第三方 AI 服务商（如 OpenAI、Google 或 Anthropic）。请勿提交他人未授权的资料。取消则不发送。`
    : `Allow sharing ${content} with a third-party AI provider listed in Privacy, such as OpenAI, Google or Anthropic? Only include content you may share. Cancel to send nothing.`);
}
