const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {spawnSync} = require("node:child_process");
const test = require("node:test");
const workflow = require("js-yaml").load(readFileSync(join(__dirname, "../.github/workflows/ios-release.yml"), "utf8"));
test("install on the selected simulator without re-enumerating devices after boot", () => {
  const steps = workflow.jobs["simulator-smoke"].steps;
  const select = steps.find(step => step.run?.includes("simctl list devices"));
  const smoke = steps.find(step => step.run?.includes('"bootstatus"'));
  assert.ok(steps.indexOf(select) < steps.indexOf(smoke));
  assert.match(select.run, /IOS_SIMULATOR_UDID=/);
  assert.doesNotMatch(smoke.run, /(?:simctl|simctl_checked)\s+list\b/);
  let offset = 0;
  for (const action of ['sim="$IOS_SIMULATOR_UDID"', '"bootstatus"', 'install "$sim" "$app"',
    'launch "$sim" "$bundle"', 'io "$sim" screenshot "$shot"', 'verify-screen" "$shot"']) {
    const position = smoke.run.indexOf(action, offset);
    assert.ok(position >= offset, "Missing or reordered simulator verification: " + action);
    offset = position + action.length;
  }
});
const archive = workflow.jobs["unsigned-ios-archive"];
const signing = workflow.jobs["signed-app-store-export"];
const appleSecrets = ["APP_STORE_CONNECT_API_KEY_BASE64","APP_STORE_CONNECT_KEY_ID","APP_STORE_CONNECT_ISSUER_ID","APPLE_TEAM_ID"];
const distributionSecrets = ["SUMMON_DISTRIBUTION_P12","SUMMON_DISTRIBUTION_PASSWORD","SUMMON_APPSTORE_PROFILE"];
const entry = archive.steps.find(step => step.id === "release");
const branch = "codex/summoner-mobile-app-20261220";
const sha = "a".repeat(40);
const preview = "https://stubborn-git-codex-summoner-mobile-ap-960f07-kdyz1205s-projects.vercel.app/app";
const tags = ["summon-ios-preview-*", "summon-ios-production-*"];
const env = {
  GITHUB_REPOSITORY:"kdyz1205/gamble-Ai-agent", GITHUB_REPOSITORY_ID:"1196938128",
  GITHUB_ACTOR_ID:"222716559", GITHUB_ACTOR:"kdyz1205", GITHUB_TRIGGERING_ACTOR:"kdyz1205",
  GITHUB_REF_PROTECTED:"true", GITHUB_SHA:sha, GITHUB_EVENT_NAME:"push",
  GITHUB_REF:"refs/tags/summon-ios-preview-" + sha, CREATED:"true", DELETED:"false", AFTER_SHA:sha,
};
const dispatch = {GITHUB_EVENT_NAME:"workflow_dispatch", GITHUB_REF:"refs/heads/" + branch, TARGET:"preview", STATUS_ONLY:"false"};
const policies = "/environments/Summon-iOS-Release/deployment-branch-policies";
const tagOnly = {[policies]:{total_count:2,branch_policies:tags.map(name=>({type:"tag",name}))}};

// Exercise the workflow's exact JavaScript. Stub only GitHub's read API and runner output file.
function execute(changes = {}, overrides = {}) {
  const root = "https://api.github.com/repos/" + env.GITHUB_REPOSITORY;
  const path = "/environments/Summon-iOS-Release";
  const ref = changes.GITHUB_REF || env.GITHUB_REF;
  const replies = {
    ["/git/ref/heads/" + branch]: {object:{type:"commit",sha}},
    ["/git/ref/tags/summon-ios-production-" + sha]: {object:{type:"commit",sha}},
    ["/git/ref/tags/summon-ios-preview-" + sha]: {object:{type:"commit",sha}},
    ["/git/ref/" + ref.slice(5)]: {object:{type:"commit",sha}},
    [path]: {deployment_branch_policy:{custom_branch_policies:true}},
    [path + "/deployment-branch-policies"]: {total_count:3,branch_policies:[
      ...tags.map(name => ({type:"tag",name})), {type:"branch",name:branch},
    ]},
    ...overrides,
  };
  const script = entry.run.match(/<<'JS'\n([\s\S]+)\nJS\s*$/)[1];
  const fixture = `
    import fs from "node:fs";
    import {syncBuiltinESMExports} from "node:module";
    fs.appendFileSync = (file, data) => { if (file !== "runner-output") throw Error("unexpected path"); process.stdout.write(data); };
    syncBuiltinESMExports();
    const replies = ${JSON.stringify(replies)};
    globalThis.fetch = async url => {
      if(!url.startsWith("${root}")) throw Error("unexpected host");
      const result = replies[url.slice(${root.length})];
      return {status: result ? 200 : 404, json: async () => result};
    };
  `;
  const r = spawnSync(process.execPath,["--input-type=module"],{
    cwd:join(__dirname,".."),encoding:"utf8",input:fixture+script,env:{...env,...changes,GITHUB_OUTPUT:"runner-output"},
  });
  if (r.error) throw r.error;
  return r;
}
test("release tags and protected manual dispatch select only the fixed deployment URLs", () => {
  for(const options of [{}, {...dispatch,PREVIEW_URL:preview},
    {GITHUB_REF:"refs/tags/summon-ios-production-" + sha}, {...dispatch,TARGET:"production"}]) {
    const r = execute(options);
    assert.equal(r.status,0,r.stderr);
    const production = options.TARGET === "production" || options.GITHUB_REF?.includes("production-");
    const destination = production ? "target=production\nurl=https://summoner.world/app\n" : "target=preview\nurl="+preview+"\n";
    assert.equal(r.stdout, destination + "operation=--sign-prepared\nbuild_number=\n");
  }
});
test("protected status tags recover the exact requested build under tag-only policies", () => {
  for (const [target,number] of [["production","2546.34.12"],["preview","2545.1.9"]]) {
    const ref = "refs/tags/summon-ios-"+target+"-status-"+number+"-"+sha;
    const r = execute({GITHUB_REF:ref},tagOnly);
    assert.equal(r.status,0,r.stderr);
    const url = target==="production" ? "https://summoner.world/app" : preview;
    assert.equal(r.stdout,"target="+target+"\nurl="+url+"\noperation=--status\nbuild_number="+number+"\n");
    const original = "/git/ref/tags/summon-ios-"+target+"-"+sha;
    for (const invalid of [null,{object:{type:"tag",sha}},{object:{type:"commit",sha:"b".repeat(40)}}]) {
      assert.equal(execute({GITHUB_REF:ref},{...tagOnly,[original]:invalid}).status,1);
    }
    assert.equal(execute({GITHUB_REF:ref,GITHUB_REF_PROTECTED:"false"},tagOnly).status,1);
    assert.equal(execute({GITHUB_REF:ref},{[policies]:{total_count:1,branch_policies:[
      {type:"tag",name:tags.find(tag=>!tag.includes(target))},
    ]}}).status,1);
  }
  const status = {...dispatch,STATUS_ONLY:"true",BUILD_NUMBER:"12.3"};
  assert.equal(execute(status,tagOnly).status,1);
  assert.match(execute(status).stdout,/operation=--status\nbuild_number=12\.3\n$/);
  assert.equal(execute({...status,BUILD_NUMBER:""}).status,1);
  for (const bad of ["","0","1.00","bad","1.2.3.4","12345","1.222","12\noperation=--sign-prepared"]) {
    const r = execute({GITHUB_REF:"refs/tags/summon-ios-production-status-"+bad+"-"+sha},tagOnly);
    assert.equal(r.status,1,bad);
    assert.equal(r.stdout,"");
  }
});

test("the signing job blocks upload retries even when a rerun reuses the archive outputs", () => {
  const prepare = signing.steps.find(step=>step.run?.includes("ios-upload.sh --prepare"));
  const upload = signing.steps.find(step=>step.run?.includes('ios-upload.sh "$SUM_IOS_OPERATION"'));
  assert.equal(prepare.if,undefined);
  assert.ok(signing.steps.indexOf(prepare)<signing.steps.indexOf(upload));
  for (const [key,output] of [["SUM_IOS_OPERATION","operation"],["SUM_IOS_BUILD_NUMBER","build_number"]]) {
    assert.equal(archive.outputs[output],"${{ steps.release.outputs."+output+" }}");
    assert.equal(signing.env[key],"${{ needs.unsigned-ios-archive.outputs."+output+" }}");
  }
  // Run the workflow shell verbatim. Replace only macOS tools and the upload subprocess.
  const shell = process.platform==="win32" ? join(process.env.ProgramFiles,"Git","bin","bash.exe") : "bash";
  const stub = 'xcrun() { echo 26.3; }\nbash() { echo "$* build=$SUM_IOS_BUILD_NUMBER"; }\n';
  function run(step, operation, attempt, number="", missing=[]) {
    const r=spawnSync(shell,["--noprofile","--norc","-s"],{
      encoding:"utf8",input:stub+step.run,
      env:{...env, GITHUB_RUN_ATTEMPT:String(attempt), SUM_IOS_OPERATION:operation,
        SUM_IOS_TARGET:"production", SUM_IOS_BUILD_NUMBER:number,
        ...Object.fromEntries(Object.keys(step.env ?? {}).map(k=>[k,missing.includes(k) ? "" : "fixture"]))},
    });
    if (r.error) throw r.error;
    return r;
  }
  assert.match(run(prepare,"--sign-prepared",1).stdout,/ios-upload\.sh --prepare/);
  assert.match(run(upload,"--sign-prepared",1,"2546.5.8").stdout,/--sign-prepared build=2546\.5\.8/);
  for (const name of [...appleSecrets,...distributionSecrets]) {
    const r=run(upload,"--sign-prepared",1,"2546.5.8",[name]);
    assert.equal(r.status,1,"Signing must require "+name);
    assert.doesNotMatch(r.stdout,/ios-upload\.sh/);
  }
  for (const name of appleSecrets) {
    const r=run(upload,"--status",1,"2546.5.8",[name,...distributionSecrets]);
    assert.equal(r.status,1,"Status checks must require "+name);
    assert.doesNotMatch(r.stdout,/ios-upload\.sh/);
  }
  for (const [op,attempt] of [["--sign-prepared",2],["--sign-prepared",3],["--status",1],["",1],["--upload",1]]) {
    for (const step of [prepare,upload]) {
      const r=run(step,op,attempt,op==="--status"?"":"2546.5.8");
      assert.equal(r.status,1,JSON.stringify({step:step.name,op,attempt,stderr:r.stderr}));
      assert.doesNotMatch(r.stdout,/ios-upload\.sh/);
    }
  }
  for (const attempt of [1,2]) {
    const r=run(prepare,"--status",attempt,"2546.5.8");
    assert.equal(r.status,0,r.stderr);
    assert.equal(r.stdout,"");
    const status=run(upload,"--status",attempt,"2546.5.8",distributionSecrets);
    assert.equal(status.status,0,status.stderr);
    assert.equal(status.stdout,"scripts/ios-upload.sh --status build=2546.5.8\n");
  }
});
test("wrong source, pull requests, unprotected refs and access-policy drift cannot authorize signing", () => {
  const path = "/environments/Summon-iOS-Release";
  for(const [event,api] of [
    [{GITHUB_REPOSITORY:"fork/gamble-Ai-agent"}], [{GITHUB_TRIGGERING_ACTOR:"other"}], [{GITHUB_ACTOR_ID:"1"}],
    [{GITHUB_REF_PROTECTED:"false"}], [{GITHUB_EVENT_NAME:"pull_request"}], [{CREATED:"false"}], [{DELETED:"true"}],
    [{GITHUB_REF:env.GITHUB_REF+"0"}], [{GITHUB_REF:env.GITHUB_REF.replace(sha,"b".repeat(40))}],
    [{...dispatch,GITHUB_REF:"refs/heads/main"}], [{...dispatch,PREVIEW_URL:"https://example.org/app"}],
    [{},{["/git/ref/heads/"+branch]:{object:{sha:"b".repeat(40)}}}],
    [{},{["/git/ref/"+env.GITHUB_REF.slice(5)]:{object:{type:"tag",sha}}}],
    [{},{[path]:null}], [{},{[path]:{deployment_branch_policy:null}}],
    [{},{[path+"/deployment-branch-policies"]:{total_count:1,branch_policies:[{type:"tag",name:"*"}]}}],
  ]) {
    const r = execute(event,api);
    assert.equal(r.status,1,JSON.stringify(event));
    assert.equal(r.stdout,"");
  }
});
test("App Store export uses manual distribution signing without requesting a development profile or registered phone", () => {
  const script = readFileSync(join(__dirname, "ios-upload.sh"), "utf8").replace(/\r\n/g,"\n");
  const start = script.indexOf("npm run ios:archive --");
  const end = script.indexOf("ipas=(", start);
  assert.ok(start > 0 && end > start);
  const commands = script.slice(start, end);
  const shell = process.platform === "win32" ? join(process.env.ProgramFiles, "Git", "bin", "bash.exe") : "bash";
  const input = [
    "set -eu",
    'key="fake key.p8"; tmp="private path"; APPLE_TEAM_ID=FIXTURE123; SUM_IOS_BUILD_NUMBER=123.4.5',
    "APP_STORE_CONNECT_KEY_ID=FIXTURE456; APP_STORE_CONNECT_ISSUER_ID=issuer",
    'node() { echo "$*"; }; plutil() { :; }',
    'source() { echo "source $*"; }',
    'npm() { echo "$* options=${SUM_IOS_EXPORT_OPTIONS:-}"; }',
    commands,
  ].join("\n");
  const run = spawnSync(shell, ["--noprofile","--norc","-s"], {encoding:"utf8",input,env:{}});
  assert.equal(run.status, 0, run.stderr);
  const [archiveArgs,...steps] = run.stdout.trimEnd().split("\n");
  assert.match(archiveArgs, /^run ios:archive -- /);
  assert.match(archiveArgs, /CODE_SIGNING_ALLOWED=NO/);
  assert.match(archiveArgs, /CODE_SIGNING_REQUIRED=NO/);
  assert.match(archiveArgs, /CURRENT_PROJECT_VERSION=123\.4\.5/);
  assert.deepEqual(steps,[
    "scripts/ios-check-bundle.cjs ios/build/SummonWorld.xcarchive/Products/Applications/App.app",
    "scripts/ios-upload.cjs bundle private path/info.json",
    "source scripts/ios-sign.sh",
    "run ios:export options=private path/ExportOptions.plist",
  ]);
  const scripts = require("../package.json").scripts;
  for (const value of [commands,run.stdout,scripts["ios:archive"],scripts["ios:export"]]) {
    assert.doesNotMatch(value, /allowProvisioningUpdates|authenticationKey|fake key/);
  }
  assert.ok(scripts["ios:export"].includes('"${SUM_IOS_EXPORT_OPTIONS:-ios/App/ExportOptions.plist}"'));
});
test("signed export alone receives the Apple API and distribution secrets after the verified archive", () => {
  assert.deepEqual(workflow.on.push,{tags});
  assert.ok(workflow.on.workflow_dispatch);
  assert.equal(signing.needs,"unsigned-ios-archive");
  assert.equal(signing.environment,"Summon-iOS-Release");
  assert.match(signing.if,/github\.ref_protected/);
  assert.match(signing.if,/github\.triggering_actor == 'kdyz1205'/);
  assert.doesNotMatch(signing.if,/pull_request/);
  const secretSteps = Object.values(workflow.jobs).flatMap(j=>j.steps).filter(s=>JSON.stringify(s).includes("secrets."));
  assert.equal(secretSteps.length,1);
  assert.ok(signing.steps.indexOf(secretSteps[0]) > signing.steps.findIndex(s=>s.run?.includes("git ls-remote")));
  assert.deepEqual(Object.keys(secretSteps[0].env).sort(),[...appleSecrets,...distributionSecrets].sort());
  for(const name of [...appleSecrets,...distributionSecrets]) {
    assert.equal(secretSteps[0].env[name],"${{ secrets."+name+" }}");
    assert.ok(secretSteps[0].run.includes("${"+name+":?"));
  }
});
