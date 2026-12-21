"use client";

import { useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import AuthModal from "@/components/AuthModal";
import { IosArt, IosFrame, IosIcon, IosQuestCard, visuals } from "./IOSAppUI";
import { useOwnQuests } from "./IOSAppData";
import { questStatusText } from "@/lib/interface-language";
import IOSDailyRituals from "./IOSDailyRituals";
import {SumText,useSumLanguage,translated} from "@/components/locale/SumLanguage";

const terminalStatuses = new Set(["settled", "cancelled", "refunded"]);

/** A player's command deck, not a promotional gateway. Every statistic comes from their real account. */
export function TodayScreen({quizEnabled=false}:{quizEnabled?:boolean}) {
  const language=useSumLanguage();
  const { data: session } = useSession();
  const { quests, total, loading, error, signedIn, refresh, userId } = useOwnQuests();
  const [authOpen, setAuthOpen] = useState(false);
  const active = quests.filter(q => !terminalStatuses.has(q.status));
  const complete = quests.filter(q => q.status === "settled");
  const proofReady = active.find(q => q.status === "live" && q.participants.some(p =>
    p.user.id === userId && p.status === "accepted" && (p.role === "creator" || p.role === "opponent")));
  const limited = total > quests.length;
  const nextQuest = proofReady ?? active[0];
  const name = session?.user?.name || session?.user?.username || "Summoner";

  return <IosFrame title="Quest HQ" eyebrow="YOUR LIVE GAME">
    <section className="ios-command-hud" aria-label="Quest command deck">
      <div className="ios-command-hud__eyebrow">
        <span className="ios-command-hud__welcome">{signedIn ? translated(language,"Hi, ","你好，") + name : "SUMMON WORLD"}</span>
        <span className="ios-command-hud__status">
          <span className="ios-command-hud__status-dot" aria-hidden="true"/>
          {loading ? translated(language,"Syncing","同步中") : signedIn ? error ? translated(language,"Sync failed","同步失败") : translated(language,"Signed in","已登录") : translated(language,"Guest mode","访客模式")}
        </span>
      </div>
      <div className="ios-command-hud__content">
        <div>
          <h1><SumText en={<>Your world.<br/>Your move.</>} zh={<>你的世界。<br/>由你开启。</>}/></h1>
          <p className="ios-command-hud__hint"><SumText en="Invite a friend and prove who wins." zh="邀请好友，用证据决出胜负。"/></p>
        </div>
        <div className="ios-command-hud__familiar">
          <span className="ios-command-hud__halo" aria-hidden="true"/>
          <IosArt src={visuals.mascot} alt="Pico, your Quest companion" className="ios-command-hud__pico"/>
          <span className="ios-command-hud__pico-label">PICO / 001</span>
        </div>
      </div>
      <Link href="/app/create" className="ios-command-hud__primary" data-testid="ios-start-quest">
        <IosIcon name="spark" size={20}/><SumText en="Start a Quest" zh="创建 Quest"/><IosIcon name="arrow" size={18}/>
      </Link>
    </section>

    <section className="ios-command-quests" aria-label="Your real Quests">
      {signedIn && <div className="ios-command-section-header">
        <div><h2><SumText en="Your Quests" zh="我的 Quest"/></h2></div>
        <button className="ios-text-action" type="button" onClick={refresh}><SumText en="Refresh" zh="刷新"/></button>
      </div>}
      {limited && <Link href="/quests" className="ios-text-action">
        {translated(language, "Latest 50 · View all ", "最近 50 条 · 查看全部 ")}{total}
      </Link>}
      {signedIn && !loading && !error && <div className="ios-command-counters" aria-label="Real Quest counts">
        <div><strong>{active.length}</strong><span><SumText en="Active" zh="进行中"/></span></div>
        <div><strong>{complete.length}</strong><span><SumText en="Settled" zh="已结算"/></span></div>
        <div><strong>{quests.length}</strong><span><SumText en="Shown" zh="当前记录"/></span></div>
      </div>}
      {loading ? <p role="status" className="ios-message">{translated(language,"Syncing your Quests…","正在同步 Quest…")}</p>
        : !signedIn ? <div className="ios-command-empty">
            <IosIcon name="shield" size={24}/>
            <div><strong><SumText en="Already playing?" zh="已有挑战？"/></strong><p><SumText en="Find your invites and results." zh="登录查看邀请与结果。"/></p></div>
            <button className="ios-command-signin" type="button" onClick={() => setAuthOpen(true)}><SumText en="Sign in" zh="登录"/></button>
          </div>
        : error
            ? <p role="alert" className="ios-message ios-message--error">{error}</p>
            : nextQuest
              ? <div className="ios-command-next">
                  <span className="ios-command-next__status">{questStatusText(language, nextQuest.status)}</span>
                  <IosQuestCard challenge={nextQuest}/>
                  <Link href={"/app/quest?id=" + encodeURIComponent(nextQuest.id)} className="ios-command-next__open">
                    {proofReady ? translated(language,"Open Quest / Check Proof","打开 Quest / 查看证据") : translated(language,"Continue Quest","继续 Quest")} <IosIcon name="arrow" size={16}/>
                  </Link>
                  {active.filter(q => q.id !== nextQuest.id).slice(0, 3).map(q =>
                    <IosQuestCard challenge={q} compact key={q.id}/>)}
                </div>
              : <div className="ios-command-empty">
                  <IosIcon name="spark" size={24}/>
                  <div><strong><SumText en="No active Quests" zh="暂无进行中的 Quest"/></strong><p><SumText en="New challenges and invitations appear here." zh="新的挑战与邀请会显示在这里。"/></p></div>
                  <Link className="ios-command-signin" href="/app/create"><SumText en="Create" zh="创建"/></Link>
                </div>}
    </section>

    <nav className="ios-command-modes" aria-label="Choose a game mode">
      {quizEnabled ? <Link href="/app/quiz" className="ios-command-mode">
        <span className="ios-command-mode__icon"><IosIcon name="trophy"/></span>
        <strong>1v1 Quiz</strong><small><SumText en="Challenge a friend" zh="邀请朋友对决"/></small>
      </Link> : <Link href="/quests" className="ios-command-mode">
        <span className="ios-command-mode__icon"><IosIcon name="calendar"/></span>
        <strong><SumText en="Quest history" zh="挑战记录"/></strong>
        <small><SumText en="Invites and results" zh="查看邀请和结果"/></small>
      </Link>}
      <Link href="/app/discover" className="ios-command-mode">
        <span className="ios-command-mode__icon"><IosIcon name="discover"/></span>
        <strong><SumText en="Find a Duel" zh="寻找对决"/></strong><small><SumText en="Open challenges" zh="探索公开挑战"/></small>
      </Link>
      <Link href="/app/evidence" className="ios-command-mode">
        <span className="ios-command-mode__icon"><IosIcon name="camera"/></span>
        <strong><SumText en="Proof Vault" zh="证据库"/></strong><small><SumText en="Your evidence" zh="你的证据记录"/></small>
      </Link>
      <Link href="/app/picos" className="ios-command-mode">
        <span className="ios-command-mode__icon"><IosIcon name="pico"/></span>
        <strong><SumText en="Familiars" zh="召唤兽"/></strong><small><SumText en="Your companions" zh="你的冒险伙伴"/></small>
      </Link>
    </nav>

    {complete.length > 0 && <section className="ios-command-quests" aria-label="Recent settled Quest receipts">
      <div className="ios-command-section-header">
        <div><h2><SumText en="Recent results" zh="最近结果"/></h2></div>
      </div>
      <div className="ios-list">
        {complete.slice(0, 3).map(q => <IosQuestCard challenge={q} compact key={q.id}/>)}
      </div>
      <p className="ios-footer-note"><SumText en="Results shown here come from the server. Rewards appear only after their own verified grant." zh="这里的结果来自服务器记录。奖励仅在符合条件并通过核验后显示。"/></p>
    </section>}

    <section className="ios-pico-story-entry" aria-label="Play the first Pico chapter"
      data-testid="pico-story-home-entry">
      <div className="ios-pico-story-entry__chapter">
        <span><SumText en="PLAYABLE CHAPTER / PICO 001" zh="可玩序章 / PICO 001"/></span>
        <small><SumText en="01 · FIRST STAR" zh="01 · 第一颗星"/></small>
      </div>
      <div className="ios-pico-story-entry__body">
        <div>
          <h2><SumText en="Before the first star" zh="第一颗星升起之前"/></h2>
          <p><SumText en="Meet Pico. Perform one spell. See where your story begins." zh="认识 Pico，释放第一道星辉，开启你的冒险。"/></p>
        </div>
        <Link href="/app/story" data-testid="pico-story-open">
          <SumText en="Play chapter" zh="进入序章"/> <IosIcon name="arrow" size={15}/>
        </Link>
      </div>
      <small className="ios-pico-story-entry__note">
        <SumText en="A local story preview · No XP, credits, tickets or inventory changes" zh="本地序章试玩 · 不变更 XP、积分、召唤券或背包"/>
      </small>
    </section>

    <details className="ios-command-daily">
      <summary><IosIcon name="calendar" size={18}/><span><SumText en="Daily rituals" zh="日常习惯"/></span><small><SumText en="Optional on-device check-ins" zh="设备内的可选打卡"/></small><IosIcon name="arrow" size={16}/></summary>
      <IOSDailyRituals/>
    </details>
    <AuthModal open={authOpen} onClose={() => setAuthOpen(false)} onSuccess={() => { setAuthOpen(false); refresh(); }}/>
  </IosFrame>;
}
