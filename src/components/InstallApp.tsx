"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { SumText } from "./locale/SumLanguage";

type InstallPrompt = Event & { prompt(): Promise<unknown> };
type Offer = { ios: boolean; prompt?: InstallPrompt };
const InstallContext = createContext<Offer | null>(null);

export function InstallProvider({ children }: { children: ReactNode }) {
  const [offer, setOffer] = useState<Offer | null>(null);
  const path = usePathname();
  const inApp = path === "/app" || path.startsWith("/app/");

  useEffect(() => {
    const native = (window as Window & { Capacitor?: { isNativePlatform?(): boolean } })
      .Capacitor?.isNativePlatform?.();
    if (native || !window.isSecureContext) return;
    if (inApp && process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sum-sw.js").catch(() => {
        // Private browsing can disallow registration. Keep online navigation usable.
      });
    }
    const standalone = window.matchMedia("(display-mode: standalone)");
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent)
      || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    function update() {
      const installed = standalone.matches || (navigator as Navigator & { standalone?: boolean }).standalone;
      setOffer(previous => installed ? null : previous ?? { ios });
    }
    function available(event: Event) {
      if (!inApp || standalone.matches) return;
      event.preventDefault();
      setOffer({ ios, prompt: event as InstallPrompt });
    }
    function installed() { setOffer(null); }
    update();
    standalone.addEventListener("change", update);
    window.addEventListener("beforeinstallprompt", available);
    window.addEventListener("appinstalled", installed);
    return () => {
      standalone.removeEventListener("change", update);
      window.removeEventListener("beforeinstallprompt", available);
      window.removeEventListener("appinstalled", installed);
    };
  }, [inApp]);

  return <InstallContext.Provider value={offer}>{children}</InstallContext.Provider>;
}

export function InstallApp() {
  const offer = useContext(InstallContext);
  const [used, setUsed] = useState<InstallPrompt>();
  if (!offer) return null;
  const { prompt, ios } = offer;
  const label = <SumText en="Add Summon to Home Screen" zh="把 Summon 添加到主屏幕"/>;
  if (prompt && prompt !== used) {
    return <button type="button" className="sum-install" data-testid="app-install" onClick={() => {
      setUsed(prompt);
      void prompt.prompt().catch(() => { /* Manual instructions remain available. */ });
    }}>{label}</button>;
  }
  return <details className="sum-install" data-testid="app-install">
    <summary>{label}</summary>
    <p>{ios
      ? <SumText en="Open this page in Safari. Tap Share, then Add to Home Screen and Add." zh="在 Safari 打开此页，点「分享」→「添加到主屏幕」→「添加」。"/>
      : <SumText en="In Chrome or Edge, open the browser menu and choose Install app or Add to Home screen if available." zh="在 Chrome 或 Edge 的浏览器菜单中选择「安装应用」或「添加到主屏幕」（若可用）。"/>}</p>
  </details>;
}
