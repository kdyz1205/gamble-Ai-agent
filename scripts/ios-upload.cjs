// The App Store Connect team key is used only for read-only build checks.
// Xcode and altool handle signing and binary upload in ios-upload.sh.
const assert = require("node:assert/strict");
const { createPrivateKey, sign } = require("node:crypto");
const fs = require("node:fs");
const { configuredTarget } = require("./ios-verify-target.cjs");

const bundle = "com.summonworld.app";
function buildNumber(value, now = Date.now()) {
  // A sortable ten-second slot, independent of CI rerun counters.
  const day = Math.floor(now / 86400000) - 18262;
  const slot = Math.floor(now / 10000) % 8640;
  const number = value || [day, Math.floor(slot / 100), slot % 100].join(".");
  assert.match(number, /^[1-9]\d{0,3}(?:\.(?:0|[1-9]\d?)){0,2}$/);
  return number;
}

function checkDeployment(target, expected, data) {
  assert.match(expected, /^[0-9a-f]{40}$/);
  assert.equal(data.environment, target.mode, "Wrong deployment environment");
  assert.equal(data.commit, expected, "Web deployment does not match the signed source");
}

function checkBundle(info, version, number) {
  assert.equal(info.CFBundleIdentifier, bundle);
  assert.equal(info.CFBundleVersion, number);
  assert.equal(info.CFBundleShortVersionString, version);
  assert.equal(info.DTPlatformName, "iphoneos");
  assert.match(info.DTSDKName, /^iphoneos26\.\d+(?:\.\d+)?$/, "Use the iOS 26 SDK");
  assert.match(info.DTXcode, /^26\d{2}$/, "Use Xcode 26 for the release");
}

function token(key, kid, issuer, now = Math.floor(Date.now()/1000)) {
  const enc = object => Buffer.from(JSON.stringify(object)).toString("base64url");
  const data = enc({alg:"ES256",kid,typ:"JWT"}) + "." +
    enc({iss:issuer,iat:now,exp:now+300,aud:"appstoreconnect-v1"});
  return data + "." + sign("sha256", Buffer.from(data), {key,dsaEncoding:"ieee-p1363"}).toString("base64url");
}

async function read(path, auth) {
  const url = new URL(path, "https://api.appstoreconnect.apple.com");
  assert.equal(url.origin, "https://api.appstoreconnect.apple.com");
  let response;
  try {
    response = await fetch(url, {redirect:"error",signal:AbortSignal.timeout(15000),
      headers:{Authorization:"Bearer "+auth(),Accept:"application/json"}});
  } catch {
    throw new Error("Apple connection failed", {cause:"temporary"});
  }
  if (!response.ok) throw new Error("App Store Connect HTTP "+response.status,
    {cause:response.status===429 || response.status>=500 ? "temporary" : "rejected"});
  return response.json();
}

async function inspect(get, version, number) {
  const apps = await get("/v1/apps?filter[bundleId]="+bundle+"&limit=2");
  assert.equal(apps.data.length, 1, "Expected one registered Summon World app");
  const app = apps.data[0];
  assert.equal(app.attributes.bundleId, bundle);
  assert.match(app.id, /^\d+$/);
  const query = new URLSearchParams({
    "filter[app]":app.id, "filter[version]":number,
    "filter[preReleaseVersion.version]":version, "filter[preReleaseVersion.platform]":"IOS",
    include:"preReleaseVersion", limit:"2",
  });
  const { data, included } = await get("/v1/builds?"+query);
  if (!data.length) return {appId:app.id,state:"NOT_VISIBLE"};
  assert.equal(data.length, 1, "Ambiguous Apple build");
  const build = data[0];
  assert.ok(build.id && build.type==="builds");
  assert.equal(build.attributes.version, number);
  assert.equal(build.attributes.expired, false, "Build is expired");
  const train = included?.find(x=>x.type==="preReleaseVersions" &&
    x.id===build.relationships?.preReleaseVersion?.data?.id);
  assert.equal(train?.attributes.platform,"IOS");
  assert.equal(train?.attributes.version,version);
  const state=build.attributes.processingState;
  assert.ok(["PROCESSING","FAILED","INVALID","VALID"].includes(state),"Unknown Apple processing state");
  return {appId:app.id,buildId:build.id,state};
}

// Processing and internal testing eligibility are separate Apple decisions.
// An eligible build still needs a specific tester assignment and installation.
const eligible = ["READY_FOR_BETA_TESTING","IN_BETA_TESTING"];
const blocked = ["EXPIRED","PROCESSING_EXCEPTION","MISSING_EXPORT_COMPLIANCE","IN_EXPORT_COMPLIANCE_REVIEW"];
async function inspectTestFlight(get, build) {
  if(build.state!=="VALID")return build;
  const {data}=await get("/v1/builds/"+encodeURIComponent(build.buildId)+"/buildBetaDetail");
  assert.equal(data?.type,"buildBetaDetails","Apple beta details are missing");
  const internalBuildState=data.attributes?.internalBuildState;
  assert.ok([...eligible,...blocked,"PROCESSING"].includes(internalBuildState),"Unknown TestFlight state");
  return {...build,internalBuildState};
}

async function waitForProcessing(check, record, attempts = 60, delay = ms=>new Promise(r=>setTimeout(r,ms))) {
  for(let i=0;i<attempts;i++){
    let result;
    try { result=await check(); }
    catch(e) {
      if(e.cause!=="temporary") throw e;
      result={state:"READ_RETRY"};
    }
    record(result);
    if(result.state==="VALID" && eligible.includes(result.internalBuildState))return;
    if(blocked.includes(result.internalBuildState))throw new Error("TestFlight unavailable: "+result.internalBuildState+". Check this build in App Store Connect before re-uploading.");
    if(["FAILED","INVALID"].includes(result.state)) throw new Error("Apple rejected build: "+result.state);
    if(i+1<attempts) await delay(30000);
  }
  throw new Error("Processing unconfirmed. Use --status with the same build number before another upload.");
}

async function main() {
  const [command,argument]=process.argv.slice(2);
  const env=process.env;
  const number=buildNumber(env.SUM_IOS_BUILD_NUMBER);
  if(command==="number")return console.log(number);
  const target=configuredTarget();
  const commit=env.SUM_IOS_COMMIT;
  const version=env.SUM_IOS_VERSION;
  assert.match(version,/^\d+(?:\.\d+){1,2}$/);
  if(command==="target"){
    const origin=new URL(target.url).origin;
    const options={redirect:"error",cache:"no-store",signal:AbortSignal.timeout(20000)};
    const release=await fetch(origin+"/api/version",options);
    assert.equal(release.status,200);
    checkDeployment(target,commit,await release.json());
    const page=await fetch(target.url+"/today",options);
    assert.equal(page.status,200);
    assert.ok((await page.text()).includes("ios-start-quest"),"Quest creation entry not found");
    return;
  }
  if(command==="bundle")return checkBundle(JSON.parse(fs.readFileSync(argument,"utf8")),version,number);
  assert.ok(["preflight","status"].includes(command));
  const key=createPrivateKey(fs.readFileSync(argument));
  const auth=()=>token(key,env.APP_STORE_CONNECT_KEY_ID,env.APP_STORE_CONNECT_ISSUER_ID);
  const get=path=>read(path,auth);
  const check=()=>inspect(get,version,number);
  const meta={bundle,version,number};
  if(command==="preflight"){
    const found=await check();
    assert.equal(found.state,"NOT_VISIBLE","Build already exists. Use --status to verify instead of re-uploading.");
    return;
  }
  await waitForProcessing(async()=>inspectTestFlight(get,await check()),result=>{
    const receipt={...meta,...result,checkedAt:new Date().toISOString()};
    if(env.SUM_IOS_IPA_SHA256)Object.assign(receipt,{commit,target:target.mode,sha256:env.SUM_IOS_IPA_SHA256});
    fs.writeFileSync("ios/build/processing-"+number+".json",JSON.stringify(receipt,null,2)+"\n");
    console.log("APPLE_BUILD_PROCESSING",number,result.state,result.internalBuildState??"");
  });
}
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={buildNumber,checkDeployment,checkBundle,token,inspect,inspectTestFlight,waitForProcessing};
