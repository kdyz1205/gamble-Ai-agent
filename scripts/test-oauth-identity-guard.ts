/** Actual PG + installed NextAuth adapter/handler contracts; no external OAuth or invented provider tokens. */
import { authRequest } from './auth-callback-request';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import bcrypt from 'bcryptjs';
import { encode } from 'next-auth/jwt';
import { googleLinkCookie } from '../src/lib/google-link-intent';
import prisma from '../src/lib/db';
import { authOptions, googleProviders } from '../src/lib/auth-options';
import { provisionSignupUser, OAuthLinkRequiredError, OAuthEmailVerificationError } from '../src/lib/auth-provisioning';

async function main() {
  const url=new URL(process.env.DATABASE_URL??'');assert(['localhost','127.0.0.1'].includes(url.hostname)&&url.pathname==='/summoner_verification'&&!url.searchParams.has('host'));
  process.env.NEXTAUTH_SECRET = authOptions.secret ?? randomUUID();
  process.env.NEXTAUTH_URL = 'http://127.0.0.1';
  const run=randomUUID().replaceAll('-','');const email=(label:string)=>`${label}_${run}@example.invalid`;
  const password=randomUUID();const passwordHash=await bcrypt.hash(password,8);
  let passed=0;const pass=(s:string)=>{passed++;console.log(`PASS ${s}`);};
  for (const empty of [undefined, "", "   "]) {
    assert.deepEqual(googleProviders(empty,"test-secret"),[]);
    assert.deepEqual(googleProviders("test-client",empty),[]);
  }
  assert.equal(authOptions.providers.some(p=>p.id==="google"),
    Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim()));
  const [googleProvider] = googleProviders("test-client","test-secret");
  assert.equal(googleProvider.id,"google");
  assert.equal(googleProvider.options?.allowDangerousEmailAccountLinking,false);
  const pre=await provisionSignupUser({source:'credentials',email:email('preregistered'),username:`pre_${run}`,passwordHash});
  const state=async()=>({user:await prisma.user.findUniqueOrThrow({where:{id:pre.id}}),accounts:await prisma.account.findMany({where:{userId:pre.id}}),credits:await prisma.creditTx.findMany({where:{userId:pre.id}})});
  const before=await state();
  const googleInput={source:'google' as const,email:pre.email,username:`google_${run}`,verifiedGoogleEmail:true,googleAccount:{providerAccountId:`google_pre_${run}`}};
  await assert.rejects(provisionSignupUser(googleInput),OAuthLinkRequiredError);assert.deepEqual(await state(),before);
  await assert.rejects(provisionSignupUser({...googleInput,authenticatedUserId:'not-the-owner'}),OAuthLinkRequiredError);assert.deepEqual(await state(),before);
  assert(await bcrypt.compare(password,(await state()).user.passwordHash!));
  pass('credential preregistration cannot silently merge with Google or another session; password/balance/ledger/accounts unchanged');
  const callback=authOptions.callbacks!.signIn!;
  const signIn=(input:Parameters<typeof callback>[0], cookies:string[]=[]) =>
    authRequest(()=>callback(input),cookies);
  const googleProfile=(email:string,email_verified=true)=>({email,email_verified});
  const denied='/auth/signin?error=OAuthAccountNotLinked';
  const unverified='/auth/signin?error=GoogleEmailUnverified';
  const mismatch='/auth/signin?error=GoogleAccountMismatch';
  const google=(email:string,id:string,cookies:string[]=[])=>signIn({
    user:{id,email},account:{provider:'google',type:'oauth',providerAccountId:id},profile:googleProfile(email),
  },cookies);
  assert.equal(await google(pre.email,googleInput.googleAccount.providerAccountId),denied);
  assert.deepEqual(await state(),before);
  assert.equal(await signIn({user:{id:`unverified_${run}`,email:email('not-verified')},account:{provider:'google',type:'oauth',providerAccountId:`not_verified_${run}`},profile:googleProfile(email('not-verified'),false)}),unverified);
  assert.equal(await prisma.user.findUnique({where:{email:email('not-verified')}}),null);
  assert.equal(await signIn({user:{id:`missing_claim_${run}`,email:email('missing-claim')},account:{provider:'google',type:'oauth',providerAccountId:`missing_claim_${run}`},profile:{email:email('missing-claim')}}),unverified);
  assert.equal(await signIn({user:{id:`missing_email_${run}`},account:{provider:'google',type:'oauth',providerAccountId:`missing_email_${run}`},profile:googleProfile(email('unmapped'))}),unverified);
  await assert.rejects(provisionSignupUser({...googleInput,verifiedGoogleEmail:false,authenticatedUserId:pre.id}),OAuthEmailVerificationError);
  pass('unverified Google profile rejected even when an existing session owns the account');
  const freshEmail=email('fresh');const googleId=`google_fresh_${run}`;
  const user={id:`oauth_user_${run}`,email:freshEmail,name:'Verified callback fixture'};
  const account={provider:'google',type:'oauth' as const,providerAccountId:googleId};
  assert.equal(await signIn({user,account,profile:googleProfile(freshEmail)}),true);
  const fresh=await prisma.user.findUniqueOrThrow({where:{email:freshEmail}});
  assert(fresh.emailVerified);assert.equal(fresh.passwordHash,null);assert.equal(await prisma.account.count({where:{userId:fresh.id,provider:'google',providerAccountId:googleId}}),1);
  // Exercise the installed next-auth callback handler after our production signIn
  // callback. This catches fresh signup failing AccountNotLinked after we disable
  // automatic linking. Adapter/database calls are real and unmodified.
  const require=createRequire(join(process.cwd(),'package.json'));
  const installed=require(join(dirname(require.resolve('next-auth')),'core/lib/callback-handler.js')) as {default:(params:Record<string,unknown>)=>Promise<{user:{id:string}}>};
  const sdk=await installed.default({profile:user,account,options:{...authOptions,jwt:{},events:{},session:{strategy:'jwt',generateSessionToken:randomUUID}}});
  assert.equal(sdk.user.id,fresh.id);
  const repeat={id:googleId,email:freshEmail};assert.equal(await signIn({user:repeat,account,profile:googleProfile(freshEmail)}),true);assert.equal(repeat.id,fresh.id);
  assert.equal(await prisma.creditTx.count({where:{userId:fresh.id,type:'bonus'}}),1);assert.equal(await prisma.account.count({where:{userId:fresh.id}}),1);
  pass('fresh verified Google signup atomically links identity and installed NextAuth handler completes with autolink disabled; repeat idempotent');
  const token=await authOptions.callbacks!.jwt!({token:{sub:pre.id,email:pre.email},user:pre,account:null});
  const session='next-auth.session-token='+await encode({secret:process.env.NEXTAUTH_SECRET,token});
  const stateValue=randomUUID();
  const link=await googleLinkCookie(pre.id,stateValue);
  const intent=[link.name+'='+link.value,'next-auth.state='+stateValue];
  const valid=[session,...intent];
  const notCreated=email('wrong-google');
  const wrongId='wrong_'+run;
  const initialFresh=await prisma.user.findUniqueOrThrow({where:{id:fresh.id}});
  for(const cookies of [[session],intent,valid,[session,intent[0],'next-auth.state=another-attempt']]){
    assert.equal(await google(notCreated,wrongId,cookies),mismatch);
    assert.equal(await google(freshEmail,googleId,cookies),mismatch);
  }
  assert.equal(await prisma.user.count({where:{email:notCreated}}),0);
  assert.equal(await prisma.account.count({where:{providerAccountId:wrongId}}),0);
  assert.equal(await prisma.creditTx.count({where:{userId:wrongId}}),0);
  assert.equal(await prisma.activityEvent.count({where:{userId:wrongId}}),0);
  assert.deepEqual(await prisma.user.findUniqueOrThrow({where:{id:fresh.id}}),initialFresh);
  assert.equal(await google(freshEmail,'different_subject_'+run),denied);
  assert.equal(await prisma.account.count({where:{userId:fresh.id}}),1);
  pass('wrong Google subject, mismatched session, lost session and stale link state never create accounts or issue credits');
  assert.equal(await google(pre.email,googleInput.googleAccount.providerAccountId,[session]),denied);
  assert.deepEqual(await state(),before);
  assert.equal(await google(pre.email.toUpperCase(),googleInput.googleAccount.providerAccountId,valid),true);
  assert.equal(await google(pre.email,googleInput.googleAccount.providerAccountId,[session]),true);
  assert.equal((await state()).user.passwordHash,before.user.passwordHash);assert.equal((await state()).user.credits,before.user.credits);assert.equal((await state()).credits.length,before.credits.length);assert.equal((await state()).accounts.length,1);
  const existing={id:googleInput.googleAccount.providerAccountId,email:pre.email};
  assert.equal(await signIn({user:existing,account:{provider:'google',type:'oauth',providerAccountId:googleInput.googleAccount.providerAccountId},profile:googleProfile(pre.email)}),true);assert.equal(existing.id,pre.id);
  pass('only matching server-owned identity can explicitly link; historical linked credential account continues Google login');
  const legacyEmail=email('legacy');
  const legacy=await prisma.user.create({data:{email:legacyEmail.toUpperCase(),username:'legacy_'+run,passwordHash}});
  assert.equal(await google(legacyEmail,'other_'+run),denied);
  assert.equal(await prisma.account.count({where:{userId:legacy.id}}),0);
  assert.equal(await prisma.user.count({where:{email:legacyEmail}}),0);
  assert.equal(await prisma.creditTx.count({where:{userId:legacy.id}}),0);
  pass('existing mixed-case address is protected against duplicate Google signup');
  const race=email('case-race');
  const results=await Promise.allSettled([race,race.toUpperCase()].map((address,i)=>
    provisionSignupUser({source:'credentials',email:address,username:'case_'+i+run,passwordHash})));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  const one=await prisma.user.findUniqueOrThrow({where:{email:race}});
  assert.equal(await prisma.user.count({where:{email:race.toUpperCase()}}),0);
  assert.equal(await prisma.creditTx.count({where:{userId:one.id,type:'bonus'}}),1);
  pass('concurrent mixed-case registrations converge to a single identity and bonus');
  const changed=await provisionSignupUser({source:'google',email:email('changed'),username:`changed_${run}`,verifiedGoogleEmail:true,googleAccount:{providerAccountId:googleId}});assert.equal(changed.id,fresh.id);assert.equal(await prisma.user.findUnique({where:{email:email('changed')}}),null);
  pass('linked stable Google subject preserves identity if provider email changes');
  console.log(`${passed} OAuth identity guard contracts passed; fixtures retained; external OAuth/2FA not exercised`);
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>prisma.$disconnect());

