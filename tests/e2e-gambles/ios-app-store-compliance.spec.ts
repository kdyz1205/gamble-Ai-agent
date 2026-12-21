import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();

test.use({
  baseURL: process.env.TEST_BASE_URL ?? "http://localhost:3000",
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
  locale: "en-US",
  video: "off",
  ...(process.env.TEST_BROWSER_CHANNEL ? { channel: process.env.TEST_BROWSER_CHANNEL } : {}),
});

async function readText(relativePath: string) {
  return readFile(path.join(root, relativePath), "utf8");
}

test.describe("iOS App Store compliance artifacts", () => {
  test("exposes in-app privacy, terms, and support surfaces for App Review", async () => {
    const [rootLayout, legalPage, entryPolicyLinks, privacyPage, termsPage, supportPage, supportForm, supportRoute] = await Promise.all([
      readText("src/app/layout.tsx"),
      readText("src/components/legal/LegalPage.tsx"),
      readText("src/components/legal/EntryPolicyLinks.tsx"),
      readText("src/app/privacy/page.tsx"),
      readText("src/app/terms/page.tsx"),
      readText("src/app/support/page.tsx"),
      readText("src/components/support/SupportReportForm.tsx"),
      readText("src/app/api/support/report/route.ts"),
    ]);

    expect(rootLayout).toContain("<EntryPolicyLinks />");
    expect(legalPage).toContain('href="/privacy"');
    expect(legalPage).toContain('href="/terms"');
    expect(legalPage).toContain('href="/support"');
    expect(entryPolicyLinks).toContain('href="/privacy"');
    expect(entryPolicyLinks).toContain('href="/terms"');
    expect(entryPolicyLinks).toContain('href="/support"');

    expect(privacyPage).toContain('href="/support"');
    expect(privacyPage).toContain("Support request");
    expect(privacyPage).not.toContain("support@summoner.world");
    expect(privacyPage).toContain("submitted proof");
    expect(privacyPage).toContain("AI-refereed results");

    expect(termsPage).toContain("No real-money gambling");
    expect(termsPage).toContain("Credits are in-app points");
    expect(termsPage).toContain("dangerous challenges");

    expect(supportPage).toContain("Report content");
    expect(supportPage).toContain("Block a user");
    expect(supportPage).toContain("SupportReportForm");
    expect(supportPage).toContain("Support request");
    expect(supportPage).not.toContain("support@summoner.world");
    expect(supportForm).toContain('fetch("/api/support/report"');
    expect(supportRoute).toContain("prisma.auditLog.create");
    expect(supportRoute).toContain("support.report_content");
    expect(supportRoute).toContain("await blockUser(");
    const blocks = await readText("src/lib/user-blocks.ts");
    expect(blocks).toContain("support.block_user");
    expect(blocks).toContain("targetUserId: target.id");
    expect(await readText("src/app/api/challenges/discover/route.ts")).toContain("excludeBlockedQuests(");
    expect(await readText("src/lib/challenge-acceptance.ts")).toContain("await blockedForNewMatch(");
  });

  test("keeps App Store Connect metadata aligned with the native shell", async () => {
    const metadata = JSON.parse(await readText("app-store/app-store-connect.json")) as {
      appName?: string;
      appleId?: string;
      bundleId?: string;
      privacyPolicyUrl?: string;
      supportUrl?: string;
      reviewNotes?: string;
      moderation?: Record<string, unknown>;
      demoAccount?: Record<string, unknown>;
      localizations: Record<string, { name: string; subtitle: string; description: string; keywords: string }>;
      submission?: { status: string; pendingChecks: string[] };
    };

    expect(metadata.appName).toBe("Summon World");
    expect(metadata.appleId).toBe("6850142910");
    expect(metadata.bundleId).toBe("com.summonworld.app");
    expect(metadata.privacyPolicyUrl).toBe("https://summoner.world/privacy");
    expect(metadata.supportUrl).toBe("https://summoner.world/support");
    expect(metadata.reviewNotes).toContain("demo account");
    expect(metadata.reviewNotes).toContain("No real-money gambling");
    expect(metadata.reviewNotes).toContain("creating Quests with friends");
    expect(metadata.reviewNotes).toContain("AI-assisted result");
    expect(metadata.demoAccount).not.toHaveProperty("password");
    expect(metadata.demoAccount).not.toHaveProperty("email");
    expect(metadata.submission?.pendingChecks).toContainEqual(expect.stringMatching(/privacy answers/));
    if (metadata.demoAccount?.status !== "verified") {
      expect(metadata.submission?.status).toBe("draft");
    }
    expect(metadata.moderation).toMatchObject({
      reportContent: true,
      blockUser: true,
      supportContact: metadata.supportUrl,
    });
    for (const language of ["en-US", "zh-Hans"]) {
      const listing = metadata.localizations[language];
      expect(listing.name).toMatch(/^Summon World – .+/);
      expect(listing.name.length).toBeLessThanOrEqual(30);
      expect(listing.subtitle.length).toBeGreaterThan(0);
      expect(listing.subtitle.length).toBeLessThanOrEqual(30);
      expect(listing.description.length).toBeGreaterThan(50);
      expect(listing.description.length).toBeLessThanOrEqual(4000);
      expect(Buffer.byteLength(listing.keywords)).toBeLessThanOrEqual(100);
      expect(listing.description).not.toMatch(/quiz|wager|beta|preview release/i);
    }
  });

  test("defines a macOS iOS release workflow for archive verification", async () => {
    const packageJson = JSON.parse(await readText("package.json")) as {
      scripts?: Record<string, string>;
    };
    const workflow = await readText(".github/workflows/ios-release.yml");

    expect(packageJson.scripts?.["ios:archive:unsigned"]).toContain("CODE_SIGNING_ALLOWED=NO");
    expect(packageJson.scripts?.["ios:export"]).toContain("-exportArchive");

    expect(workflow).toContain("runs-on: macos-15");
    expect(workflow).toContain("npm run ios:sync");
    expect(workflow).toContain("npm run ios:archive:unsigned");
    expect(workflow).toContain("if: github.event_name == 'workflow_dispatch'");
    expect(workflow).toContain("needs: unsigned-ios-archive");
    expect(workflow).toContain("bash scripts/ios-upload.sh");
    expect(workflow).toContain("--sign-prepared");
    expect(workflow).toContain("actions/upload-artifact");
    const upload = await readText("scripts/ios-upload.sh");
    let offset = 0;
    for (const step of [
      "node scripts/ios-upload.cjs preflight",
      "npm run ios:archive --",
      "source scripts/ios-sign.sh",
      "npm run ios:export",
      "codesign --verify --strict",
      "xcrun altool --validate-app",
      "node scripts/ios-upload.cjs target",
      "xcrun altool --upload-app",
      "node scripts/ios-upload.cjs status",
    ]) {
      const start = upload.indexOf(step, offset);
      expect(start, `Missing or out of sequence: ${step}`).toBeGreaterThanOrEqual(offset);
      offset = start + step.length;
    }
    expect(workflow).toContain("node --test scripts/test-ios-upload.cjs");
  });

  test("browser checks deployment identity and signed-out privacy boundaries", async ({ request }) => {
    const release = await request.get("/api/version");
    expect(release.status()).toBe(200);
    expect(release.headers()["cache-control"]).toContain("no-store");
    const version = await release.json();
    expect(["production", "preview", "development"]).toContain(version.environment);
    if (version.environment !== "development" || version.commit !== null) {
      expect(version.commit).toMatch(/^[0-9a-f]{40}$/);
    }
    expect((await request.get("/api/account/deletion")).status()).toBe(401);
  });

  test("browser opens account settings and the report and block forms from the privacy policy", async ({ page }) => {
    const settings = await page.goto("/app/settings");
    expect(settings?.status()).toBe(200);
    await expect(page.getByTestId("account-deletion")).toHaveCount(0);
    const privacy = page.locator('.ios-setting[href="/privacy"]');
    await privacy.tap();
    await expect(page.getByRole("heading", { name: "Privacy Policy", exact: true })).toBeVisible();
    await expect(page.locator("article")).toContainText("withdraw a pending request");
    await page.getByRole("link", { name: "Manage account or request deletion" }).tap();
    await expect(page).toHaveURL(/\/app\/settings$/);
    await privacy.tap();
    await page.getByRole("link", { name: "Open support form" }).tap();
    await expect(page.getByRole("heading", { name: "Support and Safety" })).toBeVisible();
    const kind = page.getByRole("combobox", { name: "Request type" });
    await kind.selectOption("support_request");
    await expect(page.getByLabel("What happened?")).toBeVisible();
    await expect(page.getByLabel("Contact email")).toBeVisible();
    await expect(page.getByText(/save the report ID/i)).toBeVisible();
    await kind.selectOption("block_user");
    await expect(page.getByLabel("Exact username")).toBeVisible();
    await kind.selectOption("report_content");
    await expect(page.getByLabel("What happened?")).toBeVisible();
    await page.getByRole("navigation", { name: "App policies" }).getByRole("link", { name: "Terms" }).tap();
    await expect(page.getByRole("heading", { name: "Terms of Use" })).toBeVisible();
  });
});
