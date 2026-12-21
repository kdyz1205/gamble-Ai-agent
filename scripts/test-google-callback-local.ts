/** Local OpenID Connect only. Requires DATABASE_URL for the isolated summoner_verification database. */
import "next/dist/server/node-environment-baseline";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type RequestListener } from "node:http";
import { once } from "node:events";
import { SignJWT } from "jose";
import { request } from "@playwright/test";
import { NextRequest } from "next/server";
import type { RouteKind } from "next/dist/server/route-kind";
import { AppRouteRouteModule, type AppRouteUserlandModule } from "next/dist/server/route-modules/app-route/module";
import { googleCompletionUrl } from "../src/lib/auth-client-flow";
import { authRenderOpts } from "./auth-callback-request";

async function body(req: IncomingMessage) {
  let data = "";
  for await (const chunk of req) data += chunk;
  return data;
}

async function listen(handler: RequestListener) {
  const server = createServer((req, res) => {
    Promise.resolve(handler(req, res)).catch(error => {
      console.error(error);
      res.writeHead(500).end();
    });
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  assert(addr && typeof addr !== "string");
  return { origin: "http://127.0.0.1:" + addr.port, close: () => server.close() };
}

function route(pathname: string, userland: AppRouteUserlandModule) {
  const page = pathname + "/route";
  return new AppRouteRouteModule({
    definition: { kind: "APP_ROUTE" as RouteKind.APP_ROUTE, pathname, page, bundlePath: "app" + page, filename: page + ".js" },
    userland: Object.assign(() => userland, userland),
    distDir: ".next", relativeProjectDir: ".", resolvedPagePath: "src/app" + page + ".ts", nextConfigOutput: undefined,
  });
}

async function main() {
  const db = new URL(process.env.DATABASE_URL ?? "");
  assert(db.protocol === "postgresql:" && ["127.0.0.1", "localhost"].includes(db.hostname)
    && db.pathname === "/summoner_verification" && (!db.search || db.search === "?schema=public"));
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const client = randomUUID(), secret = randomUUID();
  const codes = new Map<string, string>();
  const profile = (tag: string) => ({ sub: randomUUID(), email: tag + randomUUID() + "@example.invalid", name: tag, email_verified: true });
  let identity = profile("fresh");
  const issuer = await listen(async (req, res) => {
    const url = new URL(req.url!, issuer.origin);
    const json = (value: unknown) => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(value));
    const callback = app.origin + "/api/auth/callback/google";
    if (url.pathname === "/.well-known/openid-configuration") return json({
      issuer: issuer.origin, authorization_endpoint: issuer.origin + "/authorize", token_endpoint: issuer.origin + "/token",
      jwks_uri: issuer.origin + "/keys", id_token_signing_alg_values_supported: ["RS256"],
    });
    if (url.pathname === "/keys") return json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "local", alg: "RS256", use: "sig" }] });
    if (url.pathname === "/authorize") {
      const query = url.searchParams;
      assert.equal(query.get("client_id"), client);
      assert.equal(query.get("redirect_uri"), callback);
      assert.equal(query.get("code_challenge_method"), "S256");
      assert(query.get("state") && query.get("code_challenge"));
      const code = randomUUID();
      codes.set(code, query.get("code_challenge")!);
      return res.writeHead(302, { Location: callback + "?" + new URLSearchParams({ code, state: query.get("state")! }) }).end();
    }
    assert.equal(url.pathname, "/token");
    const form = new URLSearchParams(await body(req));
    assert(req.headers.authorization === "Basic " + Buffer.from(client + ":" + secret).toString("base64"));
    assert.equal(form.get("redirect_uri"), callback);
    const code = form.get("code")!;
    assert.equal(codes.get(code), createHash("sha256").update(form.get("code_verifier")!).digest("base64url"));
    codes.delete(code);
    const id_token = await new SignJWT(identity).setProtectedHeader({ alg: "RS256", kid: "local" })
      .setIssuer(issuer.origin).setAudience(client).setIssuedAt().setExpirationTime("2m").sign(privateKey);
    return json({ token_type: "Bearer", access_token: randomUUID(), expires_in: 120, id_token });
  });
  const app = await listen(async (req, res) => {
    const url = new URL(req.url!, app.origin);
    const nextAuth = url.pathname.startsWith("/api/auth/");
    const endpoint = nextAuth ? auth : routes.get(url.pathname);
    assert(endpoint);
    const request = new NextRequest(url, {
      headers: req.headers as Record<string, string>, method: req.method, body: req.method === "POST" ? await body(req) : undefined,
    });
    const result = await endpoint.handle(request, {
      params: nextAuth ? { nextauth: url.pathname.slice(10).split("/") } : undefined,
      sharedContext: { buildId: "test", deploymentId: "test" },
      previewProps: { previewModeId: "", previewModeSigningKey: "", previewModeEncryptionKey: "" },
      renderOpts: { ...authRenderOpts },
    });
    result.headers.forEach((value, key) => { if (key !== "set-cookie") res.setHeader(key, value); });
    res.setHeader("set-cookie", result.headers.getSetCookie());
    res.writeHead(result.status).end(await result.text());
  });
  Object.assign(process.env, { NEXTAUTH_URL: app.origin, NEXTAUTH_SECRET: randomUUID(), GOOGLE_CLIENT_ID: client, GOOGLE_CLIENT_SECRET: secret });
  const { authOptions } = await import("../src/lib/auth-options");
  const google = authOptions.providers.find(p => p.id === "google");
  assert(google?.type === "oauth");
  google.wellKnown = issuer.origin + "/.well-known/openid-configuration";
  const handlers = await import("../src/app/api/auth/[...nextauth]/route");
  const auth = route("/api/auth/[...nextauth]", handlers as AppRouteUserlandModule);
  const routes = new Map([
    ["/auth/complete", route("/auth/complete", { ...await import("../src/app/auth/complete/route"), generateStaticParams: undefined })],
    ["/api/account/deletion", route("/api/account/deletion", { ...await import("../src/app/api/account/deletion/route"), generateStaticParams: undefined })],
    ["/api/account/google", route("/api/account/google", { ...await import("../src/app/api/account/google/route"), generateStaticParams: undefined })],
    ["/api/account/password", route("/api/account/password", { ...await import("../src/app/api/account/password/route"), generateStaticParams: undefined })],
  ]);
  const { prisma } = await import("../src/lib/db");
  const web = await request.newContext({ baseURL: app.origin, maxRedirects: 0 });
  const destination = "/app/today?questId=local&tab=proof";
  const callbackUrl = app.origin + googleCompletionUrl(destination, app.origin);
  // NextRequest canonicalizes the loopback address to localhost.
  const headers = { Origin: new NextRequest(app.origin).nextUrl.origin };
  const form = async () => ({ csrfToken: (await (await web.get("/api/auth/csrf")).json()).csrfToken, callbackUrl, json: "true" });
  const session = async () => (await (await web.get("/api/auth/session")).json()).user;
  const logout = async () => {
    await web.post("/api/auth/signout", { form: await form() });
    assert.equal(await session(), undefined);
  };
  async function login(link = false) {
    const start = await web.post("/api/auth/signin/google", { form: { ...await form(), linkGoogle: String(link) } });
    const authorize = new URL((await start.json()).url, app.origin);
    assert.equal(authorize.origin, issuer.origin);
    const redirect = await fetch(authorize, { redirect: "manual" });
    assert.equal(redirect.status, 302);
    const callback = new URL(redirect.headers.get("location")!);
    assert.equal(callback.origin, app.origin);
    const response = await web.get(callback.href);
    assert.equal(response.status(), 302);
    const location = new URL(response.headers().location, app.origin);
    assert.equal(location.origin, app.origin);
    if (location.href !== callbackUrl) return location.pathname + location.search;
    const end = await web.get(location.href);
    assert.equal(end.status(), 303);
    return end.headers().location;
  }
  try {
    assert.equal(await login(), destination);
    const first = await session();
    assert(first.id && first.email === identity.email);
    await logout();
    assert.equal(await login(), destination);
    assert.deepEqual(await session(), first);
    const owner = await prisma.user.findUniqueOrThrow({ where: { email: identity.email } });
    assert.equal(first.id, owner.id);
    assert.equal(first.credits, owner.credits);
    assert.equal(await prisma.account.count({ where: { userId: owner.id, providerAccountId: identity.sub } }), 1);
    assert.equal(await prisma.creditTx.count({ where: { userId: owner.id, type: "bonus" } }), 1);
    console.log("PASS fresh and returning Google profile via local OIDC, PKCE, session, quest redirect, one account and one bonus");
    const password = randomUUID();
    const passwordPath = "/api/account/password";
    const setup = async () => (await web.get("/api/account/google")).json();
    const save = (value: string = password, email = owner.email) =>
      web.post(passwordPath, { headers, data: { email, password: value } });
    const details = await setup();
    assert.equal(details.email, owner.email);
    assert.equal(details.canSetPassword, true);
    assert.equal(details.recentGoogle, true);
    assert.equal(first.googleSubject, undefined);
    assert.equal((await save("hello    world")).status(), 400);
    assert.equal((await save("界".repeat(25))).status(), 400);
    assert.equal((await save(password, "different@example.invalid")).status(), 409);
    assert.equal((await web.post(passwordPath, {
      headers: { Origin: "https://other.invalid" }, data: { password, email: owner.email },
    })).status(), 403);
    const now = Date.now;
    try {
      Date.now = () => now() + 301_000;
      const csrf = await form();
      await web.post("/api/auth/session", { data: { csrfToken: csrf.csrfToken, data: { googleVerifiedAt: Date.now() } } });
      assert.equal((await setup()).recentGoogle, false);
      assert.equal((await save()).status(), 403);
    } finally { Date.now = now; }
    const original = identity;
    identity = { ...original, sub: randomUUID() };
    assert.equal(await login(true), "/auth/signin?error=GoogleAccountMismatch");
    assert.equal(await prisma.account.count({ where: { userId: owner.id } }), 1);
    identity = original;
    assert.equal(await login(true), destination);
    const results = await Promise.all([save(), save()]);
    assert.deepEqual(results.map(r => r.status()).sort(), [200, 409]);
    assert.equal((await save(randomUUID())).status(), 409);
    assert.equal((await setup()).canSetPassword, false);
    assert.equal(await prisma.auditLog.count({ where: { actorUserId: owner.id, action: "account.password_added" } }), 1);
    const mobile = await request.newContext({ baseURL: app.origin, maxRedirects: 0 });
    try {
      assert.equal((await mobile.post(passwordPath, { headers, data: { password, email: owner.email } })).status(), 401);
      const csrfToken = (await (await mobile.get("/api/auth/csrf")).json()).csrfToken;
      const credentials = await mobile.post("/api/auth/callback/credentials", { form: {
        csrfToken, email: owner.email, password, action: "login", callbackUrl: app.origin + "/app/today", json: "true",
      } });
      assert.equal(credentials.status(), 200);
      const signedIn = (await (await mobile.get("/api/auth/session")).json()).user;
      assert.equal(signedIn.id, owner.id);
      assert.equal(signedIn.credits, owner.credits);
      assert.equal((await mobile.post(passwordPath, { headers, data: { password, email: owner.email } })).status(), 403);
      assert.equal(await prisma.creditTx.count({ where: { userId: owner.id, type: "bonus" } }), 1);
    } finally { await mobile.dispose(); }
    console.log("PASS recent verified Google sets one first password, rejects stale, mismatched and duplicate requests, independent credentials login retains original ID and bonus");
    identity = profile("other");
    assert.equal(await login(), "/auth/signin?error=GoogleAccountMismatch");
    assert.equal(await prisma.user.count({ where: { email: identity.email } }), 0);
    assert.deepEqual(await session(), first);
    await logout();
    const missing = await web.get(callbackUrl);
    assert.equal(missing.status(), 303);
    const retry = new URL(missing.headers().location, app.origin);
    assert.equal(retry.searchParams.get("error"), "SessionRequired");
    assert.equal(retry.searchParams.get("callbackUrl"), destination);
    identity.email_verified = false;
    assert.equal(await login(), "/auth/signin?error=GoogleEmailUnverified");
    assert.equal(await prisma.user.count({ where: { email: identity.email } }), 0);
    assert.equal(await session(), undefined);
    console.log("PASS wrong identity, lost cookie and unverified email rejected without creating users");

    identity = profile("credential");
    const registration = await web.post("/api/auth/callback/credentials", { form: {
      ...await form(), action: "register", username: "qa" + randomUUID().slice(0, 12), password: randomUUID(), email: identity.email,
    } });
    assert.equal(registration.status(), 200);
    const credential = await session();
    assert(credential.id && credential.email === identity.email);
    const links = () => prisma.account.count({ where: { userId: credential.id, provider: "google" } });
    assert.equal(await login(), "/auth/signin?error=OAuthAccountNotLinked");
    assert.equal(await links(), 0);
    assert.equal(await login(true), destination);
    assert.equal(await links(), 1);
    assert.equal((await session()).id, credential.id);
    await logout();
    assert.equal(await login(), destination);
    assert.equal((await session()).id, credential.id);
    assert.equal(await prisma.creditTx.count({ where: { userId: credential.id, type: "bonus" } }), 1);
    assert.equal(await links(), 1);
    assert.equal(codes.size, 0);
    console.log("PASS implicit credential link refused, explicit owner link and subsequent Google login retain same account and bonus");

    const deletion = "/api/account/deletion";
    const pending = await web.post(deletion, { headers, data: { action: "request", confirm: "DELETE", revision: null } });
    assert.equal(pending.status(), 202);
    assert.equal((await session()).id, credential.id);
    const revision = (await pending.json()).revision;
    assert.equal((await web.post(deletion, { headers, data: { action: "withdraw", revision } })).status(), 200);
    assert.equal((await session()).id, credential.id);
    const saved = await web.storageState();
    const stale = await request.newContext({ baseURL: app.origin, storageState: saved });
    try {
      // Isolated local fixture only. Keep ledger rows while removing the login identity.
      await prisma.user.update({ where: { id: credential.id }, data: {
        email: randomUUID() + "@example.invalid", passwordHash: null, accounts: { deleteMany: {} },
      } });
      assert.equal((await stale.get(deletion)).status(), 401);
      assert.equal((await stale.post(deletion, { headers, data: { action: "request", confirm: "DELETE", revision: null } })).status(), 401);
      assert.equal(await session(), undefined);
      assert(!(await web.storageState()).cookies.some(c => c.name.endsWith("session-token")));
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: credential.id } })).credits, credential.credits);
      assert.equal(await prisma.auditLog.count({ where: { actorUserId: credential.id, action: "account.deletion_requested" } }), 1);
      console.log("PASS pending and withdrawn requests retain access, removed identity cannot read or write using retained cookies");
    } finally { await stale.dispose(); }
  } finally {
    await web.dispose();
    await prisma.$disconnect();
    app.close();
    issuer.close();
  }
}
main().catch(error => { console.error(error); process.exit(1); });
