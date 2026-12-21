const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {spawnSync} = require("node:child_process");
const test = require("node:test");
const workflow = require("js-yaml").load(readFileSync(join(__dirname, "../.github/workflows/ios-release.yml"), "utf8"));
const archive = workflow.jobs["unsigned-ios-archive"];
const signing = workflow.jobs["signed-app-store-export"];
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
const dispatch = {GITHUB_EVENT_NAME:"workflow_dispatch", GITHUB_REF:"refs/heads/" + branch, TARGET:"preview"};

// Exercise the workflow's exact JavaScript. Stub only GitHub's read API and runner output file.
function execute(changes = {}, overrides = {}) {
  const root = "https://api.github.com/repos/" + env.GITHUB_REPOSITORY;
  const path = "/environments/Summon-iOS-Release";
  const ref = changes.GITHUB_REF || env.GITHUB_REF;
  const replies = {
    ["/git/ref/heads/" + branch]: {object:{type:"commit",sha}},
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
    encoding:"utf8",input:fixture+script,env:{...env,...changes,GITHUB_OUTPUT:"runner-output"},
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
    assert.equal(r.stdout, production ? "target=production\nurl=https://summoner.world/app\n" : "target=preview\nurl="+preview+"\n");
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
test("signed export alone receives the four Apple secrets after the verified archive", () => {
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
  for(const name of ["APP_STORE_CONNECT_API_KEY_BASE64","APP_STORE_CONNECT_KEY_ID","APP_STORE_CONNECT_ISSUER_ID","APPLE_TEAM_ID"]) {
    assert.equal(secretSteps[0].env[name],"${{ secrets."+name+" }}");
    assert.ok(secretSteps[0].run.includes("${"+name+":?"));
  }
});
