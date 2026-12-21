// Check resources as packaged by Xcode. Only --prepare writes, and only to
// Capacitor's generated copy of the offline page before building a preview.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { gunzipSync } = require("node:zlib");
const { configuredTarget } = require("./ios-verify-target.cjs");

const appId = "com.summonworld.app";
const source = path.resolve(__dirname, "../ios-shell");
const generated = path.resolve(__dirname, "../ios/App/App");

function asset(bundle, name) {
  const file = path.join(bundle, "public", name);
  return fs.existsSync(file) ? fs.readFileSync(file) : gunzipSync(fs.readFileSync(file + ".gz"));
}

function checkResources(bundle, target, prepare = false) {
  const config = JSON.parse(fs.readFileSync(path.join(bundle, "capacitor.config.json"), "utf8"));
  assert.equal(config.appId, appId);
  assert.equal(config.server.url, target.url, "Unexpected launch URL");
  assert.deepEqual(config.server.allowNavigation, [target.hostname]);
  assert.equal(config.server.errorPath, "index.html");
  assert.equal(config.server.cleartext, false);
  assert.equal(config.ios.limitsNavigationsToAppBoundDomains, true);
  assert.equal(config.loggingBehavior, "debug");
  assert.equal(config.plugins.CapacitorHttp.enabled, false);

  const template = fs.readFileSync(path.join(source, "index.html"), "utf8");
  const retry = 'href="https://summoner.world/app"';
  assert.ok(template.includes(retry), "Missing official offline retry link");
  const expected = template.replace(retry, 'href="' + target.url + '"');
  if (prepare && target.mode === "preview") {
    assert.equal(bundle, generated, "Never modify a built bundle");
    fs.writeFileSync(path.join(generated, "public/index.html"), expected);
  }
  assert.equal(asset(bundle, "index.html").toString("utf8"), expected, "Wrong offline page or retry URL");
  assert.ok(asset(bundle, "pico-offline.webp").equals(fs.readFileSync(path.join(source, "pico-offline.webp"))),
    "Missing or changed offline artwork");
}

function checkPlist(info, target) {
  assert.equal(info.CFBundleIdentifier, appId);
  assert.deepEqual(info.WKAppBoundDomains, [target.hostname, "localhost"]);
  assert.equal(info.NSAppTransportSecurity.NSAllowsArbitraryLoads, false);
}

if (require.main === module) {
  const target = configuredTarget();
  const prepare = process.argv[2] === "--prepare";
  const bundle = prepare ? generated : path.resolve(process.argv[2]);
  checkResources(bundle, target, prepare);
  if (!prepare) {
    const plist = execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", path.join(bundle, "Info.plist")]);
    checkPlist(JSON.parse(plist), target);
  }
  console.log(prepare ? "IOS_RESOURCES_CHECKED" : "IOS_BUNDLE_CHECKED", target.mode, target.url, bundle);
}
module.exports = { checkResources, checkPlist };
