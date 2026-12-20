import { expect, test } from "@playwright/test";

const baseURL = process.env.TEST_BASE_URL ?? "http://localhost:3000";
test.use({
  baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
  locale: "zh-CN", video: "off",
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1",
  ...(process.env.TEST_BROWSER_CHANNEL ? {channel:process.env.TEST_BROWSER_CHANNEL} : {}),
});

test("installed entry opens real actions and retains the same URL across network loss", async ({page, context, request}, info) => {
  test.setTimeout(90_000);
  const manifestResponse = await request.get("/manifest.webmanifest");
  expect(manifestResponse.ok()).toBeTruthy();
  const manifest = await manifestResponse.json();
  expect(manifest).toMatchObject({ id:"/enter", start_url:"/app/today", display:"standalone" });
  for (const size of [192,512]) {
    const icon = manifest.icons.find((i: {purpose:string;sizes:string}) => i.purpose === "any" && i.sizes === size+"x"+size);
    const response = await request.get(icon.src);
    expect(response.headers()["content-type"]).toContain("image/png");
    expect((await response.body()).readUInt32BE(16)).toBe(size);
  }
  const writes:string[] = [];
  page.on("request", req => { if (new URL(req.url()).pathname.startsWith("/api/") && req.method() === "POST") writes.push(req.url()); });
  await page.goto(manifest.start_url);
  const start = page.getByTestId("ios-start-quest");
  await expect(start).toHaveText("创建 Quest");
  await expect(page.locator(".ios-command-signin")).toBeVisible();
  for (const width of [320,390]) {
    await page.setViewportSize({width,height:844});
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(start).toBeInViewport({ratio:1});
    await expect(page.locator(".ios-command-signin")).toBeInViewport({ratio:1});
    await info.attach("home-"+width,{body:await page.screenshot(),contentType:"image/png"});
  }
  await start.tap();
  await expect(page).toHaveURL(baseURL+"/app/create");
  await page.getByTestId("ios-tabbar").locator('a[href="/app/profile"]').tap();
  const install = page.getByTestId("app-install");
  await expect(install).toBeVisible();
  // Chromium may offer a native install prompt even with mobile UA emulation.
  if (await install.evaluate(el => el.tagName === "DETAILS")) {
    await install.locator("summary").tap();
    await expect(install.locator("p")).toContainText("Safari");
  }
  await expect(page.locator('a[href="/reviews"]')).toHaveCount(0);
  await info.attach("profile",{body:await page.screenshot(),contentType:"image/png"});
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker?.controller?.scriptURL),{timeout:15000}).toBe(baseURL+"/sum-sw.js");
  const target=baseURL+"/app/today?returnTo=private-test-value";
  await context.setOffline(true);
  const offline = await page.goto(target);
  expect(offline?.status()).toBe(503);
  await expect(page.getByText("网络暂时断开")).toBeVisible();
  await expect(page.locator("body")).not.toContainText("private-test-value");
  expect(await page.evaluate(() => fetch("/api/tokens").then(()=>false,()=>true))).toBe(true);
  expect(await page.evaluate(() => caches.keys())).toEqual([]);
  await info.attach("offline",{body:await page.screenshot(),contentType:"image/png"});
  await context.setOffline(false);
  await page.getByRole("link",{name:/Retry/}).tap();
  await expect(start).toBeVisible();
  expect(page.url()).toBe(target);
  expect(writes).toEqual([]);
});

test("an expired personal session never receives public quests as its own", async ({request}) => {
  expect((await request.get("/api/challenges?mine=true")).status()).toBe(401);
  expect((await request.get("/api/reviews")).status()).toBe(401);
  const publicList = await request.get("/api/challenges?limit=1");
  expect(publicList.status()).toBe(200);
  expect(publicList.headers()["cache-control"]).toContain("no-store");
  for (const quest of (await publicList.json()).challenges) {
    expect(quest.creator).not.toHaveProperty("credits");
  }
});
