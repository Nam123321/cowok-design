// @story 16.5, 16.6
// Exhaustive Full-App Live Browser E2E Crawl: SuperAdmin (/admin) -> User Workbench (/) -> Plugin Center (/plugins) -> Settings (/settings) -> Presenter (/presenter/:id)
import { test, expect, type Page, type Response as PwResponse } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const REPORT_PATH = path.resolve(
  "_iwish-output/adhoc-workspace/scratch/full-app-crawl-report.json"
);
const EVIDENCE_DIR = path.resolve(
  "_iwish-output/adhoc-workspace/scratch/full-app-crawl-evidence"
);

const SUPERADMIN_SECTIONS = [
  "executive-overview",
  "helpdesk",
  "clusters",
  "funnel",
  "crashes",
  "plugin-catalog",
  "ab-experiments",
  "harness-diagnostics",
  "distribution",
  "quarantine",
  "licensing",
  "governance",
] as const;

const SETTINGS_TABS = [
  "agents",
  "general",
  "appearance",
  "performance",
  "automations",
  "mcp",
  "privacy",
  "usage",
  "license",
  "updates",
] as const;

interface CrawlSectionReport {
  portal: string;
  screensVisited: string[];
  buttonsClicked: string[];
  pageErrors: Array<{ route: string; message: string }>;
  consoleErrors: Array<{ route: string; text: string }>;
  consoleWarnings: Array<{ route: string; text: string }>;
  http5xx: Array<{ route: string; status: number; url: string; body: string }>;
  http4xx: Array<{ route: string; status: number; url: string; body: string }>;
}

const SKIP_CLICK_PATTERNS = [
  /sign\s*out|đăng\s*xuất/i,
  /delete|xóa|thu\s*hồi|revoke|kill|ngắt|reset\s*to\s*default|đặt\s*lại\s*mặc\s*định|clear\s*all/i,
  /đóng\s*tab|close\s*tab/i,
  /export\s*support\s*bundle|xuất\s*support|download/i,
  /mở\s*trình\s*duyệt|open\s*browser|login\s*browser|cài\s*đặt\s*cli|install\s*cli/i,
];

function shouldSkipGenericClick(label: string, testId: string): boolean {
  const combined = `${label} ${testId}`;
  if (
    testId === "superadmin-signout-btn" ||
    testId === "settings-back-btn" ||
    testId === "plugin-center-back-btn" ||
    testId.startsWith("canvas-tab-close-") ||
    testId.includes("disconnect") ||
    testId.includes("delete") ||
    testId.includes("kill") ||
    testId.includes("reset") ||
    testId.includes("signout")
  ) {
    return true;
  }
  return SKIP_CLICK_PATTERNS.some((re) => re.test(combined));
}

function appendPortalReport(entry: CrawlSectionReport): void {
  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  let existing: CrawlSectionReport[] = [];
  if (fs.existsSync(REPORT_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(REPORT_PATH, "utf8"));
      if (Array.isArray(parsed)) existing = parsed;
    } catch {
      existing = [];
    }
  }
  const filtered = existing.filter((item) => item.portal !== entry.portal);
  filtered.push(entry);
  fs.writeFileSync(REPORT_PATH, JSON.stringify(filtered, null, 2), "utf8");
}

function attachTelemetry(page: Page, portal: string) {
  let currentScreen = portal;
  const report: CrawlSectionReport = {
    portal,
    screensVisited: [],
    buttonsClicked: [],
    pageErrors: [],
    consoleErrors: [],
    consoleWarnings: [],
    http5xx: [],
    http4xx: [],
  };
  const recordScreen = (name: string) => {
    currentScreen = name;
    if (!report.screensVisited.includes(name)) report.screensVisited.push(name);
  };
  page.on("pageerror", (err) => {
    report.pageErrors.push({ route: currentScreen, message: err.message });
  });
  page.on("console", (msg) => {
    const text = msg.text();
    if (text.includes("ERR_CERT_AUTHORITY_INVALID")) return;
    if (msg.type() === "error") {
      report.consoleErrors.push({ route: currentScreen, text });
    } else if (msg.type() === "warning") {
      report.consoleWarnings.push({ route: currentScreen, text });
    }
  });
  page.on("response", async (resp: PwResponse) => {
    const status = resp.status();
    if (status >= 400) {
      const body = await resp
        .text()
        .then((t) => t.slice(0, 260))
        .catch(() => "");
      const item = { route: currentScreen, status, url: resp.url(), body };
      if (status >= 500) report.http5xx.push(item);
      else report.http4xx.push(item);
    }
  });
  return { report, recordScreen };
}

async function dismissBlockingDialogIfAny(page: Page): Promise<void> {
  for (let i = 0; i < 3; i++) {
    const closeBtn = page
      .locator(
        '[role="dialog"] button[aria-label*="Close" i], [role="dialog"] button[aria-label*="Đóng" i], [role="dialog"] button:has-text("Đóng"), [role="dialog"] button:has-text("Close"), [role="dialog"] button:has-text("Bỏ qua"), [role="dialog"] button:has-text("Cancel"), [role="dialog"] button:has-text("Hủy")'
      )
      .first();
    if (await closeBtn.isVisible({ timeout: 200 }).catch(() => false)) {
      await closeBtn.click({ timeout: 1500 }).catch(() => undefined);
      await page.waitForTimeout(120);
    } else {
      break;
    }
  }
  await page.keyboard.press("Escape").catch(() => undefined);
}

async function crawlVisibleButtonsInScope(
  page: Page,
  scopeSelector: string,
  screenName: string,
  report: CrawlSectionReport,
  maxClicks = 30
): Promise<void> {
  const visitedKeys = new Set<string>();
  let clicks = 0;
  const scope = page.locator(scopeSelector).first();
  if (!(await scope.isVisible({ timeout: 1200 }).catch(() => false))) return;

  const buttons = scope.locator('button:visible:not([disabled]), [role="tab"]:visible');
  const count = await buttons.count();
  for (let i = 0; i < count && clicks < maxClicks; i++) {
    const btn = buttons.nth(i);
    if (!(await btn.isVisible().catch(() => false))) continue;
    if (await btn.isDisabled().catch(() => true)) continue;

    const testId = (await btn.getAttribute("data-testid").catch(() => null)) || "";
    const aria = (await btn.getAttribute("aria-label").catch(() => null)) || "";
    const text = ((await btn.innerText().catch(() => "")) || "").replace(/\s+/g, " ").trim();
    const label = text || aria || testId || `btn-${i}`;
    const key = `${screenName}::${testId || label}`;
    if (visitedKeys.has(key)) continue;
    if (shouldSkipGenericClick(label, testId)) continue;
    if (testId.startsWith("superadmin-tab-") || testId.startsWith("settings-nav-")) continue;

    visitedKeys.add(key);
    clicks++;
    const beforeUrl = page.url();
    await btn.scrollIntoViewIfNeeded().catch(() => undefined);
    await btn.click({ timeout: 2000 }).catch(() => undefined);
    report.buttonsClicked.push(`${screenName} -> [${testId || label.slice(0, 48)}]`);
    await page.waitForTimeout(150);

    const dialogVisible = await page
      .locator('[role="dialog"]')
      .first()
      .isVisible({ timeout: 120 })
      .catch(() => false);
    if (dialogVisible && !scopeSelector.includes('[role="dialog"]')) {
      await dismissBlockingDialogIfAny(page);
    }
    if (page.url() !== beforeUrl && !beforeUrl.includes("/settings")) {
      await page.goto(beforeUrl, { waitUntil: "domcontentloaded" }).catch(() => undefined);
      await page.waitForTimeout(200);
    }
  }
}

async function saveVideo(page: Page, context: { close: () => Promise<void> }, fileName: string) {
  const video = page.video();
  await context.close();
  if (video) {
    const p = await video.path();
    if (fs.existsSync(p)) {
      fs.copyFileSync(p, path.join(EVIDENCE_DIR, fileName));
    }
  }
  for (const entry of fs.readdirSync(EVIDENCE_DIR)) {
    if (/^[0-9a-f]{32}\.webm$/i.test(entry)) {
      fs.rmSync(path.join(EVIDENCE_DIR, entry), { force: true });
    }
  }
}

const DEFAULT_CRAWL_PROJECT_ID =
  process.env.COWOK_DEFAULT_PROJECT_ID || "11111111-1111-4111-8111-111111111111";

const DEFAULT_RESTORED_TABS = [
  {
    id: "tab-userflow",
    title: "app-flow.html",
    iconName: "globe",
    format: "dag",
    defaultLens: "userflow",
    filePath: "src/pages/app-flow.html",
    isClosable: false,
  },
  {
    id: "tab-slide",
    title: "presentation-deck.html",
    iconName: "layers",
    format: "slide-cms",
    defaultLens: "slide-cms",
    filePath: "presentations/presentation-deck.html",
    isClosable: true,
  },
  {
    id: "tab-prd",
    title: "DESIGN.md",
    iconName: "wiki",
    format: "md",
    filePath: "DESIGN.md",
    isClosable: true,
  },
  {
    id: "tab-code",
    title: "Screen.tsx",
    iconName: "code",
    format: "code",
    filePath: "src/components/Screen.tsx",
    isClosable: true,
  },
];

test.describe("Exhaustive Full-App E2E Crawl (All 5 Portals & Every Button)", () => {
  test.beforeAll(() => {
    fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
    fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  });

  test.afterAll(async ({ request }) => {
    const baseUrl = `http://127.0.0.1:${process.env.TARGET_PORT || "5173"}`;
    try {
      const homeRes = await request.get(`${baseUrl}/`);
      const html = await homeRes.text();
      const capMatch = html.match(/<meta\s+name=["']cowok-boot-cap["']\s+content=["']([^"']+)["']/i);
      const bootCap = capMatch?.[1] ?? "";
      const sessRes = await request.post(`${baseUrl}/api/auth/local-session`, {
        headers: { Origin: baseUrl, "X-Cowok-Boot-Cap": bootCap },
        data: { role: "editor" },
      });
      if (!sessRes.ok()) return;
      const { sessionToken } = (await sessRes.json()) as { sessionToken: string };
      const headers = {
        Origin: baseUrl,
        "X-Cowok-Session-Token": sessionToken,
        "x-tenant-id": "local-default",
      };

      await request.put(`${baseUrl}/api/v1/projects/${DEFAULT_CRAWL_PROJECT_ID}/workspace-tabs`, {
        headers,
        data: {
          tabs: DEFAULT_RESTORED_TABS,
          activeTabId: "tab-userflow",
        },
      });

      const mcpRes = await request.get(`${baseUrl}/api/v1/mcp/external-activity`, { headers });
      if (mcpRes.ok()) {
        const mcpJson = (await mcpRes.json()) as {
          data?: { policies?: Array<{ toolName: string; permissionTier: string; enabled: boolean; lockedHumanOnly?: boolean }> };
        };
        const policies = mcpJson.data?.policies ?? [];
        for (const p of policies) {
          if (p.permissionTier !== "HUMAN_ONLY" && !p.lockedHumanOnly && !p.enabled) {
            await request.post(`${baseUrl}/api/v1/mcp/tools/toggle`, {
              headers,
              data: { toolName: p.toolName, enabled: true, mcpCallable: true },
            });
          }
        }
      }
    } catch {
      // ignore cleanup failures
    }
  });

  test("1. SuperAdmin Portal (/admin) — all 12 tabs, inner controls, RBAC preview & signout", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const baseUrl = `http://127.0.0.1:${process.env.TARGET_PORT || "5173"}`;
    const mfaCode = process.env.COWOK_CLOUD_ADMIN_MFA_CODE || "314159";
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      recordVideo: { dir: EVIDENCE_DIR, size: { width: 1280, height: 720 } },
    });
    const page = await context.newPage();
    const { report, recordScreen } = attachTelemetry(page, "superadmin");

    try {
      recordScreen("/admin (login-gate)");
      await page.goto(`${baseUrl}/admin`, { waitUntil: "domcontentloaded" });
      await expect(page.getByTestId("oidc-mfa-input")).toBeVisible({ timeout: 15000 });
      await page.getByTestId("oidc-mfa-input").fill(mfaCode);
      await page.getByTestId("oidc-signin-btn").click();
      await expect(page.getByTestId("superadmin-operator-badge")).toBeVisible({ timeout: 15000 });
      report.buttonsClicked.push("/admin -> [oidc-signin-btn]");

      for (const sectionId of SUPERADMIN_SECTIONS) {
        recordScreen(`/admin#${sectionId}`);
        const tab = page.getByTestId(`superadmin-tab-${sectionId}`);
        await expect(tab).toBeVisible({ timeout: 8000 });
        await tab.click();
        report.buttonsClicked.push(`/admin -> [superadmin-tab-${sectionId}]`);
        await page.waitForTimeout(250);
        await crawlVisibleButtonsInScope(
          page,
          '[data-testid="superadmin-scroll-frame"]',
          `/admin#${sectionId}`,
          report,
          25
        );
      }

      recordScreen("/admin (topbar-controls)");
      await page.getByTestId("superadmin-refresh-btn").click();
      report.buttonsClicked.push("/admin -> [superadmin-refresh-btn]");
      await page.waitForTimeout(250);
      await page.screenshot({
        path: path.join(EVIDENCE_DIR, "crawl-01-superadmin.png"),
        animations: "disabled",
      });

      // Verify Zero-Trust role downgrade hides role-switcher (no self-promotion)
      const roleSelect = page.getByTestId("superadmin-role-switcher");
      await expect(roleSelect).toBeVisible();
      await roleSelect.selectOption("ANALYST_READONLY");
      report.buttonsClicked.push("/admin -> [superadmin-role-switcher:ANALYST_READONLY]");
      await expect(roleSelect).toHaveCount(0, { timeout: 8000 });

      await page.getByTestId("superadmin-signout-btn").click();
      report.buttonsClicked.push("/admin -> [superadmin-signout-btn]");
      await expect(page.getByTestId("oidc-signin-btn")).toBeVisible({ timeout: 10000 });
    } finally {
      appendPortalReport(report);
      await saveVideo(page, context, "crawl-01-superadmin.webm");
    }

    expect(report.pageErrors, JSON.stringify(report.pageErrors, null, 2)).toEqual([]);
    expect(report.consoleErrors, JSON.stringify(report.consoleErrors, null, 2)).toEqual([]);
    expect(report.http5xx, JSON.stringify(report.http5xx, null, 2)).toEqual([]);
  });

  test("2. User Workbench (/) — Sidebar, Footer Popovers, TopNav Modals/Drawers, Canvas, Stages & Chat", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const baseUrl = `http://127.0.0.1:${process.env.TARGET_PORT || "5173"}`;
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      recordVideo: { dir: EVIDENCE_DIR, size: { width: 1280, height: 720 } },
    });
    const page = await context.newPage();
    const { report, recordScreen } = attachTelemetry(page, "workbench");

    try {
      recordScreen("/ (workbench-initial)");
      await page.goto(`${baseUrl}/`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(900);

      // Walk through ALL 4 steps of Day-0 Onboarding Wizard if displayed
      const skipOnboardingBtn = page.getByRole("button", { name: /Bỏ qua \(Dùng mặc định\)|Skip/i });
      if (await skipOnboardingBtn.isVisible({ timeout: 2500 }).catch(() => false)) {
        recordScreen("/ (onboarding-step-1)");
        // Toggle Decision Engine tabs on Step 1
        for (const deName of [/TypeSafe JEV/i, /Google Decision Engine/i, /Chỉ cục bộ/i]) {
          const deBtn = page.getByRole("button", { name: deName }).first();
          if (await deBtn.isVisible({ timeout: 800 }).catch(() => false)) {
            await deBtn.click({ timeout: 2000 }).catch(() => undefined);
            report.buttonsClicked.push(`/onboarding -> [${deName.source}]`);
            await page.waitForTimeout(120);
          }
        }
        // Step through Steps 1 -> 2 -> 3 -> 4
        for (let step = 1; step <= 4; step++) {
          recordScreen(`/ (onboarding-step-${step})`);
          const nextBtn = page
            .getByRole("button", { name: /Tiếp tục|Hoàn tất|Bắt đầu thiết kế|Continue|Finish/i })
            .first();
          if (await nextBtn.isVisible({ timeout: 1000 }).catch(() => false)) {
            await nextBtn.click({ timeout: 2000 }).catch(() => undefined);
            report.buttonsClicked.push(`/onboarding-step-${step} -> [next/finish]`);
            await page.waitForTimeout(250);
          } else {
            break;
          }
        }
        // If still open, click Skip cleanly
        if (await skipOnboardingBtn.isVisible({ timeout: 500 }).catch(() => false)) {
          await skipOnboardingBtn.click({ timeout: 2000 }).catch(() => undefined);
          report.buttonsClicked.push("/onboarding -> [skip-default]");
          await page.waitForTimeout(250);
        }
      }

      // Sidebar Footer Theme (all 4 modes) + Locale switch
      recordScreen("/ (sidebar-footer-popovers)");
      const themeBtn = page.getByTestId("sidebar-footer-theme-btn");
      if (await themeBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
        for (const theme of ["dim", "night", "monochrome", "warm"] as const) {
          await themeBtn.click();
          const opt = page.getByTestId(`sidebar-theme-option-${theme}`);
          if (await opt.isVisible({ timeout: 1500 }).catch(() => false)) {
            await opt.click();
            report.buttonsClicked.push(`/ -> [sidebar-theme-option-${theme}]`);
            await page.waitForTimeout(100);
          }
        }
      }
      const localeBtn = page.getByTestId("sidebar-footer-locale-btn");
      if (await localeBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
        await localeBtn.click();
        const enOpt = page.getByTestId("sidebar-locale-option-en-US");
        if (await enOpt.isVisible({ timeout: 1500 }).catch(() => false)) {
          await enOpt.click();
          report.buttonsClicked.push("/ -> [sidebar-locale-option-en-US]");
          await page.waitForTimeout(120);
        }
        await localeBtn.click();
        const viOpt = page.getByTestId("sidebar-locale-option-vi-VN");
        if (await viOpt.isVisible({ timeout: 1500 }).catch(() => false)) {
          await viOpt.click();
          report.buttonsClicked.push("/ -> [sidebar-locale-option-vi-VN]");
          await page.waitForTimeout(120);
        }
      }

      // Crawl MainSidebar buttons
      recordScreen("/ (main-sidebar)");
      await crawlVisibleButtonsInScope(page, "aside", "/ (main-sidebar)", report, 20);
      await dismissBlockingDialogIfAny(page);

      // Crawl WorkbenchTopNav buttons & open each drawer/modal deeply
      recordScreen("/ (workbench-topnav)");
      const topNavButtons = page.locator('[data-testid="workbench-top-nav"] button:visible:not([disabled])');
      const topCount = await topNavButtons.count();
      for (let i = 0; i < topCount; i++) {
        const btn = topNavButtons.nth(i);
        if (!(await btn.isVisible().catch(() => false))) continue;
        const testId = (await btn.getAttribute("data-testid").catch(() => null)) || "";
        const text = ((await btn.innerText().catch(() => "")) || "").replace(/\s+/g, " ").trim();
        if (shouldSkipGenericClick(text, testId)) continue;
        await btn.click({ timeout: 2000 }).catch(() => undefined);
        report.buttonsClicked.push(`/topnav -> [${testId || text}]`);
        await page.waitForTimeout(250);
        const hasDialog = await page.locator('[role="dialog"]').first().isVisible({ timeout: 200 }).catch(() => false);
        if (hasDialog) {
          recordScreen(`/ (modal:${testId || text})`);
          await crawlVisibleButtonsInScope(page, '[role="dialog"]', `/modal:${testId || text}`, report, 10);
          await dismissBlockingDialogIfAny(page);
        }
      }

      // Crawl Workbench canvas tabs, viewport switches, stage toolbar, chat panel
      recordScreen("/ (workbench-body-all-buttons)");
      await crawlVisibleButtonsInScope(page, "#cowok-app-container", "/ (workbench-body)", report, 55);
      await dismissBlockingDialogIfAny(page);

      await page.screenshot({
        path: path.join(EVIDENCE_DIR, "crawl-02-workbench.png"),
        animations: "disabled",
      });
    } finally {
      appendPortalReport(report);
      await saveVideo(page, context, "crawl-02-workbench.webm");
    }

    expect(report.pageErrors, JSON.stringify(report.pageErrors, null, 2)).toEqual([]);
    expect(report.consoleErrors, JSON.stringify(report.consoleErrors, null, 2)).toEqual([]);
    expect(report.http5xx, JSON.stringify(report.http5xx, null, 2)).toEqual([]);
  });

  test("3. Plugin Center (/plugins) — Installed, Marketplace 3-Tier Governance & Lesson Library", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const baseUrl = `http://127.0.0.1:${process.env.TARGET_PORT || "5173"}`;
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      recordVideo: { dir: EVIDENCE_DIR, size: { width: 1280, height: 720 } },
    });
    const page = await context.newPage();
    const { report, recordScreen } = attachTelemetry(page, "plugins");

    try {
      recordScreen("/plugins");
      await page.goto(`${baseUrl}/plugins`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(700);
      await crawlVisibleButtonsInScope(page, "#cowok-app-container", "/plugins", report, 40);
      await dismissBlockingDialogIfAny(page);
      await page.screenshot({
        path: path.join(EVIDENCE_DIR, "crawl-03-plugins.png"),
        animations: "disabled",
      });
    } finally {
      appendPortalReport(report);
      await saveVideo(page, context, "crawl-03-plugins.webm");
    }

    expect(report.pageErrors, JSON.stringify(report.pageErrors, null, 2)).toEqual([]);
    expect(report.consoleErrors, JSON.stringify(report.consoleErrors, null, 2)).toEqual([]);
    expect(report.http5xx, JSON.stringify(report.http5xx, null, 2)).toEqual([]);
  });

  test("4. Production Settings Workspace (/settings) — all 10 sub-tabs, BYOS drawer & Diagnostics", async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const baseUrl = `http://127.0.0.1:${process.env.TARGET_PORT || "5173"}`;
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      recordVideo: { dir: EVIDENCE_DIR, size: { width: 1280, height: 720 } },
    });
    const page = await context.newPage();
    const { report, recordScreen } = attachTelemetry(page, "settings");

    try {
      recordScreen("/settings");
      await page.goto(`${baseUrl}/settings`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(700);

      for (const tabId of SETTINGS_TABS) {
        recordScreen(`/settings?tab=${tabId}`);
        const navBtn = page.getByTestId(`settings-nav-${tabId}`);
        if (await navBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
          await navBtn.click();
          report.buttonsClicked.push(`/settings -> [settings-nav-${tabId}]`);
          await page.waitForTimeout(250);
        }
        await crawlVisibleButtonsInScope(
          page,
          '[data-testid="settings-workspace-main"], main',
          `/settings?tab=${tabId}`,
          report,
          12
        );
        await dismissBlockingDialogIfAny(page);
      }

      await page.screenshot({
        path: path.join(EVIDENCE_DIR, "crawl-04-settings.png"),
        animations: "disabled",
      });
    } finally {
      appendPortalReport(report);
      await saveVideo(page, context, "crawl-04-settings.webm");
    }

    expect(report.pageErrors, JSON.stringify(report.pageErrors, null, 2)).toEqual([]);
    expect(report.consoleErrors, JSON.stringify(report.consoleErrors, null, 2)).toEqual([]);
    expect(report.http5xx, JSON.stringify(report.http5xx, null, 2)).toEqual([]);
  });

  test("5. Presenter Console (/presenter/demo-deck) — all controls & console audit", async ({
    browser,
  }) => {
    test.setTimeout(60_000);
    const baseUrl = `http://127.0.0.1:${process.env.TARGET_PORT || "5173"}`;
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      recordVideo: { dir: EVIDENCE_DIR, size: { width: 1280, height: 720 } },
    });
    const page = await context.newPage();
    const { report, recordScreen } = attachTelemetry(page, "presenter");

    try {
      recordScreen("/presenter/demo-deck");
      await page.goto(`${baseUrl}/presenter/demo-deck`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(600);
      await crawlVisibleButtonsInScope(page, "#cowok-app-container", "/presenter/demo-deck", report, 20);
      await page.screenshot({
        path: path.join(EVIDENCE_DIR, "crawl-05-presenter.png"),
        animations: "disabled",
      });
    } finally {
      appendPortalReport(report);
      await saveVideo(page, context, "crawl-05-presenter.webm");
    }

    expect(report.pageErrors, JSON.stringify(report.pageErrors, null, 2)).toEqual([]);
    expect(report.consoleErrors, JSON.stringify(report.consoleErrors, null, 2)).toEqual([]);
    expect(report.http5xx, JSON.stringify(report.http5xx, null, 2)).toEqual([]);
  });
});
