import { expect, test } from "@playwright/test";

/**
 * Focused layout checks for the three entry surfaces of Summoners World.
 * They require a running local Next server; no account or DB mutation.
 */
test.use({
  baseURL: process.env.TEST_BASE_URL ?? "http://127.0.0.1:3000",
  channel: process.env.SUM_AUTH_SYSTEM_CHROME === "1" ? "chrome" : undefined,
});

test.describe("Summoners World entry, auth and recovery", () => {
  test("signed-out Safari visitors can start sign-in directly from the Settings address shown in the app", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/app/settings");
    const login = page.getByRole("link", { name: "Sign in to manage your account" });
    await expect(login).toBeInViewport();
    await login.click();
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(new URL(page.url()).searchParams.get("callbackUrl")).toBe("/app/settings");
    await expect(page.locator('input[type="email"]')).toBeVisible();
  });

  test("native Google users can find first-password instructions without opening embedded OAuth", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      Object.assign(window, { Capacitor: { isNativePlatform: () => true } });
    });
    await page.goto("/auth/signin");
    const help = page.getByTestId("native-password-help");
    await help.locator("summary").click();
    await expect(help.locator("p")).toContainText("summoner.world/app/settings");
    await expect(page.getByRole("button", { name: "Continue with Google" })).toHaveCount(0);
    await expect(page.locator('input[type="email"]')).toBeVisible();
    await expect(page.locator('input[type="password"]')).toBeVisible();
  });

  test("landing page exposes a consistent sign-in portal", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/enter");
    await expect(page.getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(/\/auth\/signin$/);
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Welcome back, Summoner" })).toBeVisible();
    const providers = await (await page.request.get("/api/auth/providers")).json();
    if (providers.google) {
      await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
    } else {
      await expect(page.getByTestId("google-unavailable")).toBeVisible();
      await expect(page.getByRole("button", { name: "Continue with Google" })).toHaveCount(0);
    }
    await expect(page.locator('input[type="email"]')).toBeVisible();
  });

  test("NextAuth startup errors stay visible without restarting Google or losing email login", async ({ page }) => {
    const attempts: string[] = [];
    page.on("request", r => { if (r.url().includes("/api/auth/signin/google")) attempts.push(r.method()); });
    await page.goto("/auth/signin?error=OAuthSignin&callbackUrl=%2Fapp%2Fprofile");
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Google sign-in could not start");
    await expect(page.locator('input[type="password"]')).toBeVisible();
    expect(attempts).toEqual([]);
  });

  test("mobile guest Sign in opens the returning-user form and keeps registration available", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await page.goto("/enter");
    await expect(page.locator(".sum-scene-account")).toHaveAttribute("href", "/auth/signin");
    await expect(page.locator(".sum-scene-account")).toBeInViewport();
    expect(await page.locator(".quest-hud").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/app/today");
    await page.getByRole("button", { name: "Sign in", exact: true }).first().click();
    const form = page.getByRole("dialog");
    await expect(form.getByRole("heading", { name: "Welcome back, Summoner" })).toBeVisible();
    await expect(form.getByLabel("Nickname")).toHaveCount(0);
    await expect(form.locator('input[type="password"]')).toHaveAttribute("autocomplete", "current-password");
    await form.getByRole("button", { name: "New here? Create an account" }).click();
    await expect(form.getByLabel("Nickname")).toBeVisible();
  });

  test("a missing callback cookie keeps the Quest destination and explains the retry", async ({ page }) => {
    const destination = "/app/profile?from=quest&tab=proof#receipt";
    await page.goto("/auth/complete?" + new URLSearchParams({ returnTo: destination }));
    const url = new URL(page.url());
    expect(url.pathname).toBe("/auth/signin");
    expect(url.searchParams.get("error")).toBe("SessionRequired");
    expect(url.searchParams.get("callbackUrl")).toBe(destination);
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Your session was not saved");
    expect((await page.request.get("/api/account/google")).status()).toBe(401);
  });

  test("callback errors keep the email form usable without automatically retrying Google", async ({ page }) => {
    const attempts: string[] = [];
    page.on("request", r => { if (r.url().includes("/api/auth/signin/google")) attempts.push(r.method()); });
    await page.goto("/auth/signin?error=Callback");
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Google sign-in could not finish");
    await page.goto("/auth/signin?error=OAuthAccountNotLinked");
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Sign in with your password");
    await expect(page.getByRole("dialog").getByLabel("Email", { exact:true })).toBeEditable();
    expect(attempts).toEqual([]);
  });

  test("unavailable Google never sends a preview sign-in attempt or transfers invitation data", async ({ page }) => {
    await page.route("**/api/auth/providers", route => route.fulfill({json:{ credentials:{id:"credentials"} }}));
    await page.goto("/auth/signin?callbackUrl=%2Fjoin%2Fprivate%3Finvite%3Dprivate-test");
    await expect(page.getByTestId("google-unavailable")).toBeVisible();
    await expect(page.getByRole("button", {name:"Continue with Google"})).toHaveCount(0);
    await expect(page.locator('input[type="email"]')).toBeEditable();
    if (new URL(page.url()).hostname.endsWith(".vercel.app")) {
      await expect(page.getByRole("link",{name:/Google.*summoner\.world/})).toHaveAttribute("href","https://summoner.world/auth/signin");
    }
  });

  test("retries a failed provider lookup without clearing the email", async ({ page }) => {
    let checks = 0;
    await page.route("**/api/auth/providers", route => ++checks === 1
      ? route.fulfill({status:503, json:{}})
      : route.fulfill({json:{google:{id:"google",type:"oauth"}}}));
    await page.goto("/auth/signin");
    const email = page.locator('input[type="email"]');
    await email.fill("keep-me@example.invalid");
    await page.getByRole("button",{name:/load sign-in options/}).click();
    await expect(page.getByRole("button",{name:"Continue with Google"})).toBeVisible();
    await expect(email).toHaveValue("keep-me@example.invalid");
    expect(checks).toBe(2);
  });

  test("mobile login does not show the application dock over the modal", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/auth/signin");
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.locator(".sum-app-dock")).toHaveCount(0);
    await expect(page.locator(".auth-portal")).toHaveCSS("border-radius", "28px");
    const bounds = await page.getByRole("dialog").boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.width).toBeLessThanOrEqual(390);
    await page.getByRole("button", { name: "Close sign-in" }).click();
    await expect(page).toHaveURL(/\/enter$/);
    expect(pageErrors).toEqual([]);
  });

  test("failed Google callback renders branded recovery, not an empty or generic error", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/auth/error?error=OAuthCallback");
    await expect(page.getByRole("heading", { name: "Google sign-in could not finish." })).toBeVisible();
    await expect(page.getByRole("link", { name: "Try signing in again" })).toHaveAttribute("href", "/auth/signin");
    await expect(page.locator(".sum-app-dock")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});
