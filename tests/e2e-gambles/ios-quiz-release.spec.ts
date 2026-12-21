import { expect, test } from "@playwright/test";

test.use({
  baseURL: process.env.TEST_BASE_URL ?? "http://localhost:3000",
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
  locale: "en-US",
  video: "off",
  ...(process.env.TEST_BROWSER_CHANNEL ? { channel: process.env.TEST_BROWSER_CHANNEL } : {}),
});

// Match the target's deployment flag. Production defaults to off while CI
// runs against a migrated database with VERIFIED_QUIZ_ENABLED=true.
const enabled = process.env.VERIFIED_QUIZ_ENABLED === "true";

test("Home and Create only offer Quiz when it is open", async ({ page }) => {
  await page.goto("/app/today");
  await expect(page.getByText("Guest mode", { exact: true })).toBeVisible();
  const quizLink = page.locator('a[href="/app/quiz"]');
  const modes = page.getByRole("navigation", { name: "Choose a game mode" });
  await expect(modes.getByRole("link")).toHaveCount(4);
  if (enabled) {
    await expect(quizLink).toContainText("1v1 Quiz");
  } else {
    await expect(quizLink).toHaveCount(0);
    await modes.getByRole("link", { name: /Quest history/ }).tap();
    await expect(page).toHaveURL(/\/quests$/);
    await expect(page.getByRole("heading", { name: "Sign in to see your quests" })).toBeVisible();
    await page.goto("/app/today");
  }
  await page.getByTestId("ios-start-quest").tap();
  await expect(page.getByTestId("ios-real-quest-composer")).toBeVisible();
  if (enabled) await expect(quizLink).toBeVisible();
  else await expect(quizLink).toHaveCount(0);
});

test("a direct Quiz link keeps the arena and offers a playable route", async ({ page }) => {
  await page.goto("/app/quiz");
  await expect(page.getByTestId("ios-quiz-arena")).toBeVisible();
  await expect(page.getByTestId("toggle-pico-3d")).toBeVisible();
  await expect(page.locator("main")).not.toContainText(/paid wagers|preview release|AI provider routing/i);
  if (enabled) {
    await expect(page.getByRole("heading", { name: "Sign in to play a real Quiz" })).toBeVisible();
    await expect(page.getByTestId("quiz-pilot-disabled")).toHaveCount(0);
    return;
  }
  await expect(page.getByRole("heading", { name: "Quiz is unavailable" })).toBeVisible();
  await expect(page.getByText("Sign in to play a real Quiz")).toHaveCount(0);
  await page.getByTestId("sum-lang-zh").tap();
  await expect(page.getByRole("heading", { name: "Quiz 暂未开放" })).toBeVisible();
  await page.getByTestId("quiz-pilot-disabled").getByRole("link", { name: "创建 Quest" }).tap();
  await expect(page).toHaveURL(/\/app\/create$/);
  await expect(page.getByTestId("ios-real-quest-composer")).toBeVisible();
});

test("a closed runtime preserves a room link without reading or changing a match", async ({ page }) => {
  const room = "/app/quiz?id=closed-room-fixture";
  const quizRequests: string[] = [];
  await page.route("**/api/auth/session", route => route.fulfill({ json: {
    user: { id: "quiz-release-fixture", email: "fixture@example.invalid" },
  }}));
  await page.route("**/api/ai/runtime", route => route.fulfill({ json: {
    capabilities: { quiz: { enabled: false } },
  }}));
  await page.route(/\/api\/quiz(?:[/?]|$)/, route => {
    quizRequests.push(route.request().method());
    return route.abort();
  });
  const runtime = page.waitForResponse("**/api/ai/runtime");
  await page.goto(room);
  await runtime;
  await expect(page).toHaveURL(room);
  await expect(page.getByTestId("quiz-pilot-disabled")).toBeVisible();
  await expect(page.getByTestId("quiz-create-form")).toHaveCount(0);
  await expect(page.getByTestId("quiz-duel-room")).toHaveCount(0);
  await expect(page.locator(".ios-quiz-runtime")).toHaveCount(0);
  await page.getByTestId("quiz-pilot-disabled").getByRole("link", { name: "Start a Quest" }).tap();
  await expect(page.getByTestId("ios-real-quest-composer")).toBeVisible();
  expect(quizRequests).toEqual([]);
});
