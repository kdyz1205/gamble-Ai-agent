const assert=require("node:assert/strict");
const test=require("node:test");
const {generateKeyPairSync,verify}=require("node:crypto");
const {validate}=require("./ios-verify-target.cjs");
const {buildNumber,checkDeployment,checkBundle,token,inspect,inspectTestFlight,waitForProcessing}=require("./ios-upload.cjs");

const production=validate("production","https://summoner.world/app");
const sha="f".repeat(40);
const bundleId="com.summonworld.app";
test("sign the deployed environment and exact commit only",()=>{
  checkDeployment(production,sha,{environment:"production",commit:sha});
  assert.throws(()=>checkDeployment(production,sha,{environment:"preview",commit:sha}));
  assert.throws(()=>checkDeployment(production,sha,{environment:"production",commit:"0".repeat(40)}));
});
test("bundle and build identifiers match the archived and exported iOS binary",()=>{
  const number=buildNumber("",Date.UTC(2026,11,20,23,59,59));
  assert.equal(number,"2545.86.39");
  assert.equal(buildNumber("12.2"),"12.2");
  for(const invalid of ["0","12345","1.2.3.4","2.XX","1.00","2\n0"])assert.throws(()=>buildNumber(invalid));
  const plist={CFBundleIdentifier:bundleId,CFBundleVersion:number,CFBundleShortVersionString:"1.0",
    DTPlatformName:"iphoneos",DTSDKName:"iphoneos26.2",DTXcode:"2630"};
  checkBundle(plist,"1.0",number);
  assert.throws(()=>checkBundle({...plist,DTSDKName:"iphoneos18.5"},"1.0",number));
  assert.throws(()=>checkBundle({...plist,DTXcode:"1640"},"1.0",number));
  for (const field of Object.keys(plist))assert.throws(()=>checkBundle({...plist,[field]:"wrong"},"1.0",number));
});
test("App Store Connect requests use a short-lived ES256 team token",()=>{
  const {publicKey,privateKey}=generateKeyPairSync("ec",{namedCurve:"P-256"});
  const [header,body,sig]=token(privateKey,"key","issuer",100).split(".");
  const decode=s=>JSON.parse(Buffer.from(s,"base64url"));
  assert.deepEqual(decode(header),{alg:"ES256",kid:"key",typ:"JWT"});
  assert.deepEqual(decode(body),{iss:"issuer",iat:100,exp:400,aud:"appstoreconnect-v1"});
  assert.ok(verify("sha256",Buffer.from(header+"."+body),{key:publicKey,dsaEncoding:"ieee-p1363"},Buffer.from(sig,"base64url")));
});
const response={data:[{type:"builds",id:"build",attributes:{version:"12",expired:false,processingState:"VALID"},
  relationships:{preReleaseVersion:{data:{id:"train"}}}}],
  included:[{type:"preReleaseVersions",id:"train",attributes:{version:"1.0",platform:"IOS"}}]};
const read=reply=>inspect(async path=>{
  if(path.startsWith("/v1/apps?"))return {data:[{id:"123",attributes:{bundleId}}]};
  const query=new URL(path,"https://api.appstoreconnect.apple.com").searchParams;
  assert.equal(query.get("filter[app]"),"123");
  assert.equal(query.get("filter[version]"),"12");
  assert.equal(query.get("filter[preReleaseVersion.version]"),"1.0");
  assert.equal(query.get("filter[preReleaseVersion.platform]"),"IOS");
  return reply;
},"1.0","12");
test("only one exact non-expired build can satisfy Apple processing",async()=>{
  assert.equal((await read(response)).state,"VALID");
  assert.equal((await read({data:[]})).state,"NOT_VISIBLE");
  for(const change of [
    v=>v.data.push(v.data[0]),v=>v.data[0].attributes.expired=true,
    v=>v.data[0].attributes.version="13",v=>v.included[0].attributes.platform="TV_OS",
    v=>v.included[0].attributes.version="1.1",v=>v.data[0].attributes.processingState="UNKNOWN",
  ]){
    const v=structuredClone(response);change(v);await assert.rejects(read(v));
  }
});
test("processing retries reads only and reports terminal errors or timeout",async()=>{
  const records=[];
  const run=states=>waitForProcessing(async()=>{
    const state=states.shift();
    if(state==="offline")throw new Error("network",{cause:"temporary"});
    return state==="VALID"?{state,internalBuildState:"READY_FOR_BETA_TESTING"}:{state};
  },v=>records.push(v.state),states.length,async()=>{});
  await run(["NOT_VISIBLE","PROCESSING","offline","VALID"]);
  assert.deepEqual(records,["NOT_VISIBLE","PROCESSING","READ_RETRY","VALID"]);
  for(const state of ["FAILED","INVALID"])await assert.rejects(run([state,"VALID"]),/rejected/);
  await assert.rejects(run(["PROCESSING"]),/unconfirmed/);
});

test("Apple processing alone never confirms TestFlight access",async()=>{
  const build={appId:"123",buildId:"exact-build",state:"VALID"};
  await assert.rejects(waitForProcessing(async()=>build,()=>{},1),/unconfirmed/);
  const inspectBeta=state=>inspectTestFlight(async path=>{
    assert.equal(path,"/v1/builds/exact-build/buildBetaDetail");
    return {data:{type:"buildBetaDetails",attributes:{internalBuildState:state}}};
  },build);
  for(const state of ["READY_FOR_BETA_TESTING","IN_BETA_TESTING"]) {
    const result=await inspectBeta(state);
    assert.equal(result.internalBuildState,state);
    await waitForProcessing(async()=>result,()=>{},1);
  }
  for(const state of ["MISSING_EXPORT_COMPLIANCE","EXPIRED","PROCESSING_EXCEPTION","IN_EXPORT_COMPLIANCE_REVIEW"]) {
    const receipt=[];
    await assert.rejects(waitForProcessing(()=>inspectBeta(state),r=>receipt.push(r),1),new RegExp(state));
    assert.equal(receipt[0].internalBuildState,state);
  }
  await assert.rejects(inspectBeta("unknown"));
  await assert.rejects(inspectBeta(undefined));
  await assert.rejects(waitForProcessing(()=>inspectBeta("PROCESSING"),()=>{},1),/unconfirmed/);
  const pending={...build,state:"PROCESSING"};
  assert.deepEqual(await inspectTestFlight(()=>assert.fail("too early"),pending),pending);
});
