import { randomUUID } from "node:crypto";
import { test, expect, type BrowserContext } from "@playwright/test";
import { Pool } from "pg";

const base = process.env.TEST_BASE_URL || "http://localhost:3000";
const dbUrl = new URL(process.env.DATABASE_URL || "postgresql://invalid/none");
test.use({ baseURL: base, video: "off", viewport: { width: 390, height: 844 } });

test("native sign-in and declining AI disclosure do not send content",async({page})=>{
  await page.addInitScript(()=>Object.defineProperty(window,"Capacitor",{value:{isNativePlatform:()=>true}}));
  await page.goto("/auth/signin");
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.locator('input[type="email"]').first()).toBeVisible();
  await expect(page.getByRole("button",{name:"Continue with Google"})).toHaveCount(0);
  const writes:string[]=[];
  page.on("request",r=>{if(r.method()==="POST"&&r.url().includes("/api/agent"))writes.push(r.url());});
  await page.goto("/app/create");
  const form=page.getByTestId("pact-composer");
  const input=form.locator("textarea").first();
  await input.fill("First to 3 rallies wins");
  const prompts:string[]=[];
  page.on("dialog",async d=>{prompts.push(d.message());await d.dismiss();});
  await form.locator('button[type="submit"]').first().click();
  await expect.poll(()=>prompts.length).toBe(1);
  expect(prompts[0]).toContain("OpenAI");
  await expect(input).toHaveValue("First to 3 rallies wins");
  expect(writes).toEqual([]);
});

test("account removal requests and user blocks are private, durable and retry-safe",async({browser})=>{
  test.skip(!["localhost","127.0.0.1"].includes(dbUrl.hostname) || dbUrl.pathname!=="/summoner_verification" || dbUrl.searchParams.has("host") ||
    !["localhost","127.0.0.1"].includes(new URL(base).hostname) || process.env.AI_ENABLED!=="false","Local QA only");
  const db=new Pool({connectionString:process.env.DATABASE_URL});
  const contexts:BrowserContext[]=[];
  const owners:string[]=[];
  const register=async()=>{
    const context=await browser.newContext({baseURL:base,viewport:{width:390,height:844},hasTouch:true,isMobile:true});
    contexts.push(context);
    const username="safe_"+randomUUID().replaceAll("-","").slice(0,12);
    const csrfToken=(await (await context.request.get("/api/auth/csrf")).json()).csrfToken;
    const response=await context.request.post("/api/auth/callback/credentials",{form:{
      csrfToken,username,email:username+"@example.invalid",password:randomUUID()+"aA9!",action:"register",json:"true",callbackUrl:base+"/app",
    }});
    expect(response.status()).toBe(200);
    const {user}=await (await context.request.get("/api/auth/session")).json();
    expect(user?.email).toBe(username+"@example.invalid");
    owners.push(user.id);
    return {username,context,id:user.id as string};
  };
  try{
    const a=await register(),b=await register();
    const page=await a.context.newPage();
    const url="/api/account/deletion";
    const post=(data:object,origin=base)=>a.context.request.post(url,{data,headers:{Origin:origin}});
    const payload={action:"request",confirm:"DELETE",revision:null};
    expect((await post({...payload,userId:b.id})).status()).toBe(400);
    expect((await post(payload,"https://other.invalid")).status()).toBe(403);
    expect((await post({...payload,confirm:""})).status()).toBe(400);
    await page.goto("/app/settings");
    const section=page.getByTestId("account-deletion");
    await section.getByRole("button",{name:"Request account deletion"}).tap();
    const submit=section.getByRole("button",{name:"Submit deletion request"});
    await expect(submit).toBeDisabled();
    await section.locator("input").fill("DELETE");
    const save=page.waitForResponse(r=>r.url()===base+url&&r.request().method()==="POST");
    await submit.tap();
    expect((await save).status()).toBe(202);
    await page.reload();
    await expect(section.getByRole("status")).toContainText("Deletion requested");
    const pending=await (await a.context.request.get(url)).json();
    expect((await (await b.context.request.get(url)).json()).state).toBe("none");
    const retries=await Promise.all([post(payload),post(payload)]);
    for(const res of retries)expect((await res.json()).revision).toBe(pending.revision);
    await section.getByRole("button",{name:"Withdraw request"}).tap();
    await expect(section.getByRole("button",{name:"Request account deletion"})).toBeVisible();
    expect((await post(payload)).status()).toBe(409);
    const events=await db.query('SELECT action FROM "AuditLog" WHERE "actorUserId"=$1 AND action LIKE $2 ORDER BY "createdAt"',[a.id,"account.deletion_%"]);
    expect(events.rows.map(x=>x.action)).toEqual(["account.deletion_requested","account.deletion_withdrawn"]);
    const create=await b.context.request.post("/api/challenges",{data:{title:"Private QA controls "+b.username,
      visibility:"public",isPublic:true,type:"General",stake:0,evidenceType:"text",deadline:"2 hours",
      rules:"Both players submit their own written proof for a friendly challenge."}});
    expect(create.status(),await create.text()).toBe(201);
    const id=(await create.json()).challenge.id;
    await page.goto("/app/discover");
    const block=page.getByRole("button",{name:"Block @"+b.username,exact:true});
    await expect(block).toBeVisible();
    page.once("dialog",d=>d.accept());
    await block.tap();
    await expect(page.getByText("User blocked.",{exact:true})).toBeVisible();
    await page.reload();
    await expect(page.locator('[data-testid="ios-tabbar"]')).toBeVisible();
    const list=await (await a.context.request.get("/api/challenges?status=open&limit=50")).json();
    expect(list.challenges.some((c:{id:string})=>c.id===id)).toBe(false);
    await expect(block).toHaveCount(0);
    await page.goto("/support");
    await page.getByLabel("Request type").selectOption("block_user");
    await page.getByLabel("Exact username").fill(b.username);
    await page.getByRole("button",{name:"Block user",exact:true}).click();
    await expect(page.getByText(/User blocked\. Existing/)).toBeVisible();
    const blocks=await db.query('SELECT id FROM "AuditLog" WHERE "actorUserId"=$1 AND "targetUserId"=$2 AND action=$3',[a.id,b.id,"support.block_user"]);
    expect(blocks.rowCount).toBe(1);
    expect((await db.query('SELECT credits FROM "User" WHERE id=ANY($1::text[])',[[a.id,b.id]])).rows.map(x=>x.credits)).toEqual([50,50]);
  }finally{
    for(const c of contexts)await c.close();
    try {
      if(owners.length){
        await db.query('DELETE FROM "AuditLog" WHERE "actorUserId"=ANY($1::text[])',[owners]);
        await db.query('DELETE FROM "ActivityEvent" WHERE "userId"=ANY($1::text[])',[owners]);
        await db.query('DELETE FROM "CreditTx" WHERE "userId"=ANY($1::text[])',[owners]);
        await db.query('DELETE FROM "Challenge" WHERE "creatorId"=ANY($1::text[])',[owners]);
        await db.query('DELETE FROM "User" WHERE id=ANY($1::text[])',[owners]);
      }
    }finally{await db.end();}
  }
});
