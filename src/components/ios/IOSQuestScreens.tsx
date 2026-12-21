"use client";
import {allowNativeProcessing} from "@/lib/native-permissions";

import {useCallback,useEffect,useRef,useState,useSyncExternalStore} from "react";
import {isConfirmedEvidenceSubmission} from "@/lib/evidence-client";
import {SumText,useSumLanguage,translated} from "@/components/locale/SumLanguage";
import {useSession} from "next-auth/react";
import PactComposer from "@/components/summons/PactComposer";
import {questSeeds} from "@/components/universe/quest-seeds";
import * as api from "@/lib/api-client";
import {IosAction,IosArt,IosEmpty,IosFrame,IosIcon,visuals} from "./IOSAppUI";
import {useQuest} from "./IOSAppData";
import {AuthInvitation} from "./IOSPersonalScreens";
import IOSQuestJudgment from "./IOSQuestJudgment";
import EvidenceUploader from "@/components/EvidenceUploader";
import InvitationShare from "./InvitationShare";
import {questReturnTo,questRoute} from "@/lib/quest-navigation-context";
import {proofTypeText} from "@/lib/interface-language";

export function CreateScreen({seed,quizEnabled}: {seed?:string;quizEnabled:boolean}) {
  const starter=questSeeds.find(item=>item.id===seed);
  return <IosFrame title="Quest Forge" eyebrow="YOUR IDEA · PICO HELPS" back="/app/today">
    <section className="ios-forge-bar" aria-label="Quest creation">
      <IosArt src={visuals.mascotHappy} alt="Pico"/>
      <div><span className="ios-overline"><SumText en="PICO / RULE BUILDER" zh="PICO / 规则助手"/></span><h1><SumText en="New Quest" zh="创建 Quest"/></h1>
        <p><SumText en="Describe a challenge. Review its rules before you invite anyone." zh="描述你想发起的挑战。邀请朋友前请先核对规则。"/></p></div>
    </section>
    <section className="ios-composer" data-testid="ios-real-quest-composer">
      <PactComposer initialPrompt={starter?.prompt??""} initialStarterId={starter?.id}
        starterChoices={questSeeds.map(q=>({...q,labelZh:q.id==="move"?"行动":q.id==="craft"?"创造":"成长"}))} appMode/>
    </section>
    {quizEnabled && <IosAction href="/app/quiz" secondary><SumText en="Or start a voice Quiz" zh="或开始双人语音 Quiz"/></IosAction>}
    <p className="ios-footer-note"><SumText en="Publishing and any credit use require the existing confirmed Quest workflow. Pico does not publish on your behalf." zh="发布 Quest 或使用积分必须经过现有确认流程。Pico 不会替你发布挑战。"/></p>
  </IosFrame>;
}

const questStatusZh:Record<string,string>={
  draft:"草稿",open:"等待加入",live:"进行中",
  judging:"证据审核中",pending_settlement:"等待结算",
  settled:"已结算",cancelled:"已取消",
  disputed:"结果复核中",refunded:"已退款",
};
function QuestStatus({status}: {status:string}) {
  const language=useSumLanguage();
  const label=translated(language,status.replace(/_/g," "),questStatusZh[status]||status.replace(/_/g," "));
  return <span className={"ios-status ios-status--"+status.replace(/[^a-z]/g,"")}>{label}</span>;
}

function QuestMissing({loading,error,retry,returnTo}: {loading:boolean;error:string;id?:string;retry?:()=>void;returnTo?:string}) {
  const language=useSumLanguage();
  return loading ? <p role="status" className="ios-message"><SumText en="Loading the real Quest…" zh="正在读取真实 Quest…"/></p>
    : <><IosEmpty heading={error?translated(language,"We could not open this Quest.","无法打开该 Quest。"):translated(language,"Choose an actual Quest.","请选择一个真实 Quest。")}
      description={error||translated(language,"A Quest must exist before a receipt, result or evidence record can appear.","Quest 必须真实存在，才能显示对应的证据、结果或记录。")}
      action={translated(language,"Browse Quests","浏览 Quest")} href={questReturnTo(returnTo)||"/app/discover"}/>
      {retry&&error&&<button type="button" className="ios-secondary-button" onClick={retry}><SumText en="Try again" zh="重试"/></button>}</>;
}

// Wake once at the cutoff, including after a suspended mobile tab resumes.
// The server independently enforces its clock and the accepted player list.
function useProofClosed(deadline?: string | null) {
  const cutoff = deadline ? Date.parse(deadline) : NaN;
  const subscribe = useCallback((notify: () => void) => {
    if (!Number.isFinite(cutoff)) return () => {};
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      clearTimeout(timer);
      const remaining = cutoff - Date.now();
      if (remaining <= 0) notify();
      else timer = setTimeout(check, Math.min(remaining, 2_147_483_647));
    };
    check();
    document.addEventListener("visibilitychange", check);
    return () => { clearTimeout(timer); document.removeEventListener("visibilitychange", check); };
  }, [cutoff]);
  return useSyncExternalStore(subscribe, () => Date.now() >= cutoff, () => false);
}

function DeadlineDecision({quest, creator, refresh}: {
  quest: api.ChallengeData; creator: boolean; refresh: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  async function decide() {
    if (!creator || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await api.judgeChallenge(quest.id, 1, { deadlineOnly: true });
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Refresh the Quest and try again.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return <section className="ios-quest-judge">
    <h2><SumText en="Proof window closed" zh="证据提交已截止"/></h2>
    {creator ? <>
      <p><SumText en="Apply the deadline rule to the submitted proof. Both players can then accept the result or ask for review." zh="按截止规则判定已有证据。双方随后可确认结果或申请复核。"/></p>
      <button type="button" disabled={busy} className="ios-primary" data-testid="deadline-verdict" onClick={() => void decide()}>
        {busy ? <SumText en="Checking proof…" zh="正在核对证据…"/> : <SumText en="Apply deadline rule · 0 credits" zh="按截止规则判定 · 0 积分"/>}
      </button>
      {error && <p role="alert" className="ios-message ios-message--error">{error}</p>}
    </> : <p><SumText en="The creator can request a deadline ruling. Refresh to see the result." zh="发起人可请求按截止规则判定。刷新查看结果。"/></p>}
  </section>;
}

export function QuestDetailScreen({id,returnTo}: {id?:string;returnTo?:string}) {
  const language=useSumLanguage();
  const {quest,loading,error,refresh}=useQuest(id);
  const {data:session}=useSession();

  const me=session?.user?.id;
  const creator=Boolean(me&&quest?.creatorId===me);
  const closed=useProofClosed(quest?.deadline);
  const players=quest?.participants.filter(p=>p.status==="accepted"&&["creator","opponent"].includes(p.role))??[];
  const playing=players.some(p=>p.user.id===me);
  const deadlineDecision=closed && playing && players.length===2 &&
    players.some(p=>!quest?.evidence?.some(row=>row.userId===p.user.id)) &&
    !quest?.judgments?.length && quest?.proofAccess!=="players_only";
  return <IosFrame title="Quest Detail" eyebrow="YOUR REAL ADVENTURE" back={questReturnTo(returnTo)||"/app/today"} navigationContext={returnTo}>
    {!quest?<QuestMissing loading={loading} error={error} id={id} retry={refresh} returnTo={returnTo}/>:
    <>
      <div className="ios-quest-hero">
        <IosArt src={visuals.portal} alt="A glowing gateway to your next Quest"/>
        <QuestStatus status={quest.status}/>
      </div>
      <section className="ios-quest-description">
        <p className="ios-overline"><SumText en="THE QUEST" zh="当前 Quest"/></p><h1>{quest.title}</h1>
        {quest.description&&<p>{quest.description}</p>}
        {quest.proposition&&quest.proposition!==quest.title&&<p>{quest.proposition}</p>}
      </section>
      <div className="ios-quest-stats">
        <div><IosIcon name="people" size={19}/><strong>{quest.participants.filter(p=>p.status==="accepted").length}/{quest.maxParticipants}</strong><span><SumText en="Players" zh="玩家"/></span></div>
        <div><IosIcon name="star" size={19}/><strong>{quest.stake>0?quest.stake+" cr":translated(language,"Free","免费")}</strong><span><SumText en="Credits" zh="积分"/></span></div>
        <div><IosIcon name="camera" size={19}/><strong>{quest._count?.evidence??quest.evidence?.length??0}</strong><span><SumText en="Evidence" zh="证据"/></span></div>
      </div>
      <section className="ios-quest-detail-card">
        <h2><SumText en="Agreed Quest Details" zh="已确认的 Quest 规则"/></h2>
        <div><span><SumText en="Status" zh="状态"/></span><QuestStatus status={quest.status}/></div>
        <div><span><SumText en="Deadline" zh="截止时间"/></span><strong>{quest.deadline?new Date(quest.deadline).toLocaleString(language==="zh"?"zh-CN":"en-US"):translated(language,"Not specified","未指定")}</strong></div>
        <div><span><SumText en="Proof type" zh="证据形式"/></span><strong>{proofTypeText(language,quest.evidenceType)}</strong></div>
        {quest.rules&&<p>{quest.rules}</p>}
        <p className="ios-footer-note"><SumText en="Only the accepted rules and actual evidence can determine a Quest result." zh="Quest 结果只能依据双方接受的规则与真实证据确定。"/></p>
      </section>
      {quest.status==="open"&&<div className="ios-actions">
        {creator?<p className="ios-message"><SumText en="Waiting for another person to join your Quest." zh="正在等待另一位玩家加入 Quest。"/></p>:
          <IosAction href={questRoute("join",quest.id,returnTo)}><SumText en="Review and join Quest" zh="查看规则并加入 Quest"/></IosAction>}
        <InvitationShare id={quest.id} kind="quest" title={quest.title} label="Share invitation" labelZh="分享邀请"/>
      </div>}
      {quest.arbiter==="quiz-curated-mcq-v1"
        ? <IOSQuestJudgment quest={quest} userId={me} onUpdated={refresh}/>
        : <>
          {deadlineDecision && ["live","judging"].includes(quest.status) &&
            <DeadlineDecision key={quest.id} quest={quest} creator={creator} refresh={refresh}/>}
          {quest.status==="live" && !closed && playing && <IosAction href={questRoute("evidence-add",quest.id,returnTo)}>
            {quest.evidence?.some(row=>row.userId===me) ? translated(language,"View proof status","查看证据状态") : translated(language,"Submit your proof","提交证据")}
          </IosAction>}
          {quest.status==="settled"&&<IosAction href={questRoute("quest-complete",quest.id,returnTo)}><SumText en="View real result" zh="查看真实结果"/></IosAction>}
          {!(deadlineDecision && quest.status==="judging") && ["judging","pending_settlement","disputed"].includes(quest.status)&&
            <IOSQuestJudgment quest={quest} userId={me} onUpdated={refresh}/>}
        </>}
      <button type="button" className="ios-text-action ios-refresh" onClick={refresh}><SumText en="Refresh Quest status" zh="刷新 Quest 状态"/></button>
    </>}
  </IosFrame>;
}

export function EvidenceAddScreen({id,returnTo}:{id?:string;returnTo?:string}) {
  const {data:session}=useSession();
  return <EvidenceAddContent key={JSON.stringify([id,session?.user?.id??null])} id={id} returnTo={returnTo}/>;
}

function EvidenceAddContent({id,returnTo}:{id?:string;returnTo?:string}) {
  const language=useSumLanguage();
  const {quest,loading,error}=useQuest(id);
  const {data:session}=useSession();
  const [note,setNote]=useState("");
  const [busy,setBusy]=useState(false);
  const [submitError,setSubmitError]=useState("");
  const [success,setSuccess]=useState(false);
  const saving=useRef(false);
  const mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const closed=useProofClosed(quest?.deadline);
  const accepted=Boolean(quest&&session?.user?.id&&quest.participants.some(
    p=>p.user.id===session.user.id&&p.status==="accepted"&&["creator","opponent"].includes(p.role)
  ));
  const policy=(quest?.evidenceType||"").toLowerCase();
  const textAllowed=policy==="text"||policy==="self_report";
  const alreadySubmitted=Boolean(quest?.evidence?.some(p=>p.userId===session?.user?.id));
  const save=async()=>{
    if(!quest||closed||quest.status!=="live"||!accepted||!textAllowed||!note.trim()||saving.current||!mounted.current)return;
    if(!allowNativeProcessing("proof",language))return;
    saving.current=true;setBusy(true);setSubmitError("");
    try{
      const result=await api.submitEvidence(quest.id,{type:"text",description:note.trim()});
      if(!mounted.current)return;
      if(!isConfirmedEvidenceSubmission(result,quest.id,session?.user?.id))throw new Error(translated(language,
        "The server did not confirm this proof for the current account and Quest. Your input was kept.",
        "服务器未确认这份证据属于当前账号和 Quest，输入已保留。"));
      setSuccess(true);
    }catch(e){if(mounted.current)setSubmitError(e instanceof Error?e.message:translated(language,"Evidence was not saved.","证据未保存成功。"));}
    finally{saving.current=false;if(mounted.current)setBusy(false);}
  };
  return <IosFrame title="Add Evidence" eyebrow="THE PROOF CHAPTER" back={id?questRoute("quest",id,returnTo):"/app/today"} navigationContext={returnTo}>
    {!quest?<QuestMissing loading={loading} error={error} id={id}/>:
    <>
      <section className="ios-app-proof-heading" aria-label="Proof submission">
        <span className="ios-app-proof-heading__icon"><IosIcon name="camera" size={23}/></span>
        <div><span className="ios-overline"><SumText en="REQUIRED PROOF" zh="所需证据"/> / {proofTypeText(language,quest.evidenceType)}</span>
          <h1>{quest.title}</h1>
        </div>
      </section>
      {closed && !success && !alreadySubmitted ? <IosEmpty image={visuals.mascot}
        heading={translated(language,"Proof window closed","证据提交已截止")}
        description={translated(language,"Check the Quest for a deadline ruling or result.","返回挑战查看截止判定或结果。")}
        action={translated(language,"View Quest","查看 Quest")} href={questRoute("quest",quest.id,returnTo)}/>:
      quest.status!=="live"?<IosEmpty image={visuals.mascot} heading={translated(language,"Proof is not open yet.","暂时无法提交证据。")}
        description={translated(language,"Quest status: ","Quest 状态：")+quest.status+translated(language,". Evidence may only be changed while a Quest is live.","。只有 Quest 进行中才能修改证据。")} action={translated(language,"View Quest","查看 Quest")} href={questRoute("quest",quest.id,returnTo)}/>:
      !accepted?<AuthInvitation title={translated(language,"Only accepted players can submit proof.","只有正式加入的玩家才能提交证据。")} detail={translated(language,"Sign in with the account participating in this Quest.","请使用参与该 Quest 的账号登录。")}/>:
      success||alreadySubmitted?<IosEmpty image={visuals.mascotHappy} heading={translated(language,"Your proof was saved.","你的证据已保存。")}
        description={translated(language,"Proof recorded. Review starts after both players submit or the deadline passes.","证据已记录。双方提交后或截止后可请求判定。")} action={translated(language,"View Quest","查看 Quest")} href={questRoute("quest",quest.id,returnTo)}/>:
      <>
        <section className="ios-proof-form">
          <h2><SumText en="What happened?" zh="发生了什么？"/></h2><p><SumText en="Describe the real attempt and keep the agreed proof requirements in mind." zh="请如实描述这次行动，并遵守双方事先确认的证据要求。"/></p>
          {textAllowed?<><label htmlFor="ios-proof-note"><SumText en="Your written evidence" zh="书面证据"/></label>
            <textarea id="ios-proof-note" disabled={busy} value={note} onChange={e=>setNote(e.target.value)}
              placeholder={translated(language,"What did you do? What can the other player verify?","你做了什么？另一位玩家可以核实哪些内容？")}/>
            {submitError&&<p role="alert" className="ios-message ios-message--error">{submitError}</p>}
            <button className="ios-primary" type="button" disabled={!note.trim()||busy} onClick={()=>void save()}>
              {busy?translated(language,"Submitting…","正在提交…"):translated(language,"Save written evidence","保存书面证据")}
            </button></>:
            ["photo","video"].includes(policy) ?
              <div className="ios-app-media-proof" data-testid="ios-app-media-uploader">
                <EvidenceUploader
                  challengeId={quest.id}
                  evidenceType={quest.evidenceType}
                  onSubmitted={() => setSuccess(true)}
                />
                <details className="ios-proof-help" data-testid="proof-review-help">
                  <summary><SumText en="How proof is reviewed" zh="证据如何审核"/></summary>
                <p className="ios-message"><SumText en="Attach your own matching recording or photo. The upload service enforces file policy and participant access; review still depends on the actual accepted Quest rules." zh="请上传属于自己的、符合规则的视频或照片。上传服务会核查文件规则和参与权限；审核仍然依据双方认可的 Quest 规则。"/></p>
                </details>
              </div> :
              <IosAction href={"/challenge/"+encodeURIComponent(quest.id)+"/versus"}>
                <SumText en="Open policy-specific proof capture" zh="打开规定的证据采集流程"/>
              </IosAction>}
        </section>
      </>}
    </>}
  </IosFrame>;
}

export function QuestCompleteScreen({id,returnTo}:{id?:string;returnTo?:string}) {
  const language=useSumLanguage();
  const {quest,loading,error}=useQuest(id);
  return <IosFrame title="Quest Result" eyebrow="THE STORY YOU MADE" back={id?questRoute("quest",id,returnTo):"/app/today"} navigationContext={returnTo} tone="ios-result-screen">
    {!quest?<QuestMissing loading={loading} error={error} id={id}/>:
      quest.status!=="settled" ? <IosEmpty image={visuals.portal} heading={translated(language,"The result isn't final.","结果尚未最终确认。")}
        description={translated(language,"This Quest is currently ","当前 Quest 状态：")+quest.status.replace(/_/g," ")+translated(language,". Your real receipt will appear only after the required confirmation and settlement.","。完成必要确认及结算后才会显示真实的结果记录。")}
        action={translated(language,"View Quest status","查看 Quest 状态")} href={questRoute("quest",quest.id,returnTo)}/>:
      <>
        <div className="ios-complete-hero"><IosArt src={visuals.mascotHappy} alt="Pico celebrating a completed Quest"/></div>
        <h1 className="ios-page-title ios-center"><SumText en="Quest Complete!" zh="Quest 已完成！"/></h1>
        <p className="ios-centered-description"><SumText en="This Quest has a recorded settled outcome." zh="该 Quest 已记录最终结算结果。"/></p>
        <section className="ios-quest-detail-card"><h2>{quest.title}</h2>
          {quest.judgments?.[0] ? <>
            <div><span><SumText en="Recorded result" zh="已记录的结果"/></span><strong>{quest.judgments[0].winner?.username||translated(language,"No winner recorded","未记录胜者")}</strong></div>
            <p>{quest.judgments[0].reasoning||translated(language,"The result was recorded without a public explanation.","结果已记录，但没有公开说明。")}</p>
          </> : <p><SumText en="No detailed judgment was returned with this record." zh="该记录没有返回详细判定信息。"/></p>}
        </section>
        <IosAction href={questRoute("quest",quest.id,returnTo)}><SumText en="View result receipt" zh="查看结果记录"/></IosAction>
        <IosAction href="/app/create" secondary><SumText en="Create another Quest" zh="再创建一个 Quest"/></IosAction>
      </>}
  </IosFrame>;
}

export function QuestCreatedScreen({id}:{id?:string}) {
  const language=useSumLanguage();
  const {quest,loading,error}=useQuest(id);
  return <IosFrame title="New Quest" eyebrow="A NEW ADVENTURE" back="/app/today" tone="ios-result-screen">
    {!quest?<QuestMissing loading={loading} error={error} id={id}/>:
    <>
      <div className="ios-complete-hero"><IosArt src={visuals.mascotHappy} alt="Pico welcomes your new Quest"/></div>
      <h1 className="ios-page-title ios-center">{quest.status==="draft"||quest.status==="open"?translated(language,"Quest created!","Quest 已创建！"):translated(language,"Your Quest record","你的 Quest 记录")}</h1>
      <p className="ios-centered-description">{quest.title}</p>
      <IosAction href={"/app/quest?id="+encodeURIComponent(quest.id)}><SumText en="View real Quest" zh="查看真实 Quest"/></IosAction>
      <IosAction href="/app/create" secondary><SumText en="Create another" zh="继续创建"/></IosAction>
    </>}
  </IosFrame>;
}
