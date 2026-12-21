"use client";
import {SumLanguageSwitch,SumText,useSumLanguage,translated} from "@/components/locale/SumLanguage";
import {hasInformationalNavigation} from "@/lib/app-navigation";
import Link from "next/link";
import { useSession } from "next-auth/react";
import PicoFamiliar from "@/components/familiar/PicoFamiliar";
import QuestGlyph from "@/components/world/QuestGlyph";
import { sceneBrand } from "@/lib/scene/scene-brand";

interface SceneTopBarProps {
  /** Compatibility with the routed SUM scene shell. */
  activePath?: string;
  title?: string;
  rightSlot?: React.ReactNode;
}

export default function SceneTopBar({ title = sceneBrand.world, rightSlot, activePath }: SceneTopBarProps) {
  const language=useSumLanguage();
  const { data: session, status } = useSession();
  const signedIn = !!session?.user?.id;
  const informational=hasInformationalNavigation(activePath??"");
  return (
    <header className="quest-hud">
      <Link href="/enter" className="group quest-hud__cluster sum-scene-brand min-w-0" aria-label="Summoner.world home">
        <PicoFamiliar className="h-11 w-11 shrink-0 transition-transform group-hover:-translate-y-0.5" />
        <span className="min-w-0 pr-1">
          <span className="sum-scene-brand-compact" aria-hidden="true">SUM</span>
          <span className="sum-scene-brand-full block truncate text-sm font-black leading-tight text-[color:var(--sum-ink)] sm:text-base">
            Summoner<span className="text-[#e85f4e]">.world</span>
          </span>
          <span className="sum-scene-brand-subtitle mt-0.5 block truncate text-[8px] font-black uppercase tracking-[0.22em] text-[color:var(--sum-muted)]">{title}</span>
        </span>
      </Link>

      <div className="sum-scene-controls flex shrink-0 items-center gap-2 text-xs font-extrabold text-[color:var(--sum-muted)]">
        <SumLanguageSwitch surface="site"/>
        {rightSlot ?? (
          <>
            <span className="hidden items-center gap-2 rounded-full border-2 border-white/80 bg-white/60 px-3 py-2 shadow-[0_5px_0_rgba(23,53,75,0.06)] sm:inline-flex">
              <span className="grid h-6 w-6 place-items-center rounded-lg bg-[rgba(112,214,165,0.2)] text-[#157b58]"><QuestGlyph className="h-3.5 w-3.5" kind="spark" /></span>
              <SumText en="Pico ready" zh="Pico 已准备好"/>
            </span>
            {status !== "loading" && (
              <Link className="sum-scene-account inline-flex min-h-11 min-w-11 items-center justify-center whitespace-nowrap font-bold text-[color:var(--sum-ink)] transition-opacity hover:opacity-65 sm:px-3"
                href={signedIn ? "/app/profile" : "/auth/signin"}>
                {signedIn ? <SumText en="Profile" zh="个人资料"/> : <SumText en="Sign in" zh="登录"/>}
              </Link>
            )}
            <Link aria-label={translated(language,informational?"Open SUM web app":"New quest",informational?"返回 SUM 客户端":"创建 Quest")} className="sum-world-button inline-flex min-h-11 items-center gap-2 px-4 py-2 font-black" href={informational?"/app":"/app/create"}>
              <QuestGlyph className="h-4 w-4" kind="spark" />
              <span className="inline">{translated(language,informational?"Open app":"New quest",informational?"进入客户端":"新建挑战")}</span>
            </Link>
          </>
        )}
      </div>
    </header>
  );
}
