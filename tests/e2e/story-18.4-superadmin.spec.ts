// @story 18.4
// @implements AC-02, AC-04 (Isolated SuperAdmin Plane 2 Live E2E: TTFT p50/p95/p99, H24/<k=5 Shield, k-Violations=0, Anti-Goodhart Canary A/B Auto-Rollback)
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const SUPERADMIN_EVIDENCE_DIR = path.resolve(
  process.cwd(),
  "_iwish-output/3. Development/1. Epic & Story/VS-05. cowok & advisor OPC Execution Fleet, Universal MCP & 4-Channel Distribution/Epic-18/Story-18.4/qa/evidence/superadmin"
);

const DESKTOP_WIDTH = 1440;
const DESKTOP_HEIGHT = 900;
const MOBILE_WIDTH = 390;
const MOBILE_HEIGHT = 844;

async function setPortalTheme(page: Page, theme: "warm" | "night") {
  await page.evaluate((nextTheme) => {
    document.documentElement.setAttribute("data-theme", nextTheme);
    document.documentElement.classList.remove("theme-warm", "theme-dim", "theme-night");
    document.documentElement.classList.add(`theme-${nextTheme}`);
    const shell = document.querySelector(".workbench-shell, .plugin-eco-shell") as HTMLElement | null;
    if (shell) {
      shell.setAttribute("data-theme", nextTheme);
      shell.classList.remove("theme-warm", "theme-dim", "theme-night");
      shell.classList.add(`theme-${nextTheme}`);
    }
  }, theme);
  await page.waitForTimeout(250);
}

async function seedHeartbeatsAndVerifyBoundary(page: Page, baseUrl: string, targetPort: string) {
  await page.goto(new URL("/admin", baseUrl).toString(), {
    waitUntil: "domcontentloaded",
    timeout: 25000,
  });
  await expect(page.getByTestId("superadmin-oidc-gate")).toBeVisible({ timeout: 15000 });

  const bootCap =
    (await page.locator('meta[name="cowok-boot-cap"]').first().getAttribute("content"))?.trim() || "";
  expect(bootCap.length).toBeGreaterThan(0);

  const qaNonce =
    process.env.WATCHMEN_NONCE ||
    process.env.QA_NONCE_TOKEN ||
    crypto.randomBytes(16).toString("hex");
  const originHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    Origin: `http://127.0.0.1:${targetPort}`,
    "Sec-Fetch-Site": "same-origin",
    "x-iwish-qa-nonce": qaNonce,
    "x-tenant-id": "local-default",
    "X-Cowok-Boot-Cap": bootCap,
  };

  const authRes = await page.request.post(new URL("/api/auth/local-session", baseUrl).toString(), {
    headers: originHeaders,
    data: { role: "editor", userId: "qa-18-4-superadmin-seeder" },
  });
  expect(authRes.ok()).toBeTruthy();
  const authJson = (await authRes.json()) as { sessionToken?: string };
  const hdrs = {
    ...originHeaders,
    ...(authJson.sessionToken ? { "X-Cowok-Session-Token": authJson.sessionToken } : {}),
  };

  // Unauthenticated /api/superadmin call MUST fail closed
  const unauthRes = await page.request.get(
    new URL("/api/superadmin/analytics/executive?window=7d", baseUrl).toString(),
    { headers: hdrs }
  );
  expect([401, 403]).toContain(unauthRes.status());

  // Seed 6 distinct installs (>= k=5) so TTFT percentiles + executive KPIs populate safely
  const runTag = Date.now().toString().slice(-6);
  for (let i = 0; i < 6; i += 1) {
    const hbRes = await page.request.post(
      new URL("/api/telemetry/activity-heartbeat", baseUrl).toString(),
      {
        headers: hdrs,
        data: {
          installId: `inst_qa184_${runTag}_${i}`,
          authState: i < 2 ? "licensed" : "byos_connected",
          planTier: i < 2 ? "pro" : "free",
          transactionType: "chat_turn",
          transactionsCount: 4 + i,
          turnsCount: 8 + i * 2,
          activeDurationMs: 180_000,
          sessionsCount: 2,
          errorCount: 0,
          p95LatencyMs: 220 + i * 45,
          appVersion: "2.1.0",
          hostClient: "desktop",
        },
      }
    );
    expect(hbRes.status()).toBe(200);
  }
}

test.describe("Story 18.4: Isolated SuperAdmin Plane 2 Analytics & Anti-Goodhart Canary E2E", () => {
  test("verifies TTFT p50/p95/p99, k-Violations=0, H24 privacy shield, Anti-Goodhart Canary A/B auto-rollback & Dark/Light/Mobile visuals", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    fs.mkdirSync(SUPERADMIN_EVIDENCE_DIR, { recursive: true });
    const videoDir = path.join(SUPERADMIN_EVIDENCE_DIR, "videos");
    fs.mkdirSync(videoDir, { recursive: true });

    const targetPort = process.env.TARGET_PORT || process.env.COWOK_ADMIN_PORT || "4390";
    const baseUrl = `http://127.0.0.1:${targetPort}/`;
    const mfaCode = process.env.COWOK_CLOUD_ADMIN_MFA_CODE || "314159";

    const context = await browser.newContext({
      viewport: { width: DESKTOP_WIDTH, height: DESKTOP_HEIGHT },
      recordVideo: { dir: videoDir, size: { width: DESKTOP_WIDTH, height: DESKTOP_HEIGHT } },
    });
    const page = await context.newPage();

    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const server500s: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (
        msg.type() === "error" &&
        !msg.text().includes("favicon.ico") &&
        !msg.text().includes("ERR_CERT_AUTHORITY_INVALID")
      ) {
        consoleErrors.push(msg.text());
      }
    });
    page.on("response", (resp) => {
      if (resp.status() >= 500) server500s.push(`${resp.status()} ${resp.url()}`);
    });

    try {
      await seedHeartbeatsAndVerifyBoundary(page, baseUrl, targetPort);

      // Clear bootstrap 401 noise before SuperAdmin session
      pageErrors.length = 0;
      consoleErrors.length = 0;
      server500s.length = 0;

      // Authenticate via OIDC + MFA as SUPER_ADMIN
      await page.getByTestId("oidc-mfa-input").fill(mfaCode);
      await page.getByTestId("oidc-signin-btn").click();
      await expect(page.getByTestId("superadmin-operator-badge")).toBeVisible({ timeout: 15000 });

      // Part 1: Executive Overview — TTFT p50/p95/p99 + k-Violations = 0 + H24 window switch
      await expect(page.getByTestId("superadmin-panel-executive-overview")).toBeVisible({ timeout: 15000 });
      await expect(page.getByTestId("exec-kpi-ttft-percentiles")).toBeVisible({ timeout: 10000 });
      await expect(page.getByTestId("exec-kpi-ttft-percentiles")).toContainText("ms");
      await expect(page.getByTestId("executive-k-violations-badge")).toContainText("0");

      await setPortalTheme(page, "night");
      await page.screenshot({
        path: path.join(SUPERADMIN_EVIDENCE_DIR, "story-18.4-superadmin-exec-desktop-dark.png"),
        fullPage: false,
      });
      await setPortalTheme(page, "warm");
      await page.screenshot({
        path: path.join(SUPERADMIN_EVIDENCE_DIR, "story-18.4-superadmin-exec-desktop-light.png"),
        fullPage: false,
      });

      // Switch to 24h window to verify H24 differencing guard preserves k-Violations = 0
      await page.getByTestId("executive-window-btn-24h").click();
      await expect(page.getByTestId("executive-k-violations-badge")).toContainText("0", { timeout: 10000 });

      // Part 2: Harness Diagnostics — Canary Upsert with tenantId + Anti-Goodhart A/B Auto-Rollback
      await page.getByTestId("superadmin-tab-harness-diagnostics").click();
      await expect(page.getByTestId("superadmin-panel-harness-diagnostics")).toBeVisible({ timeout: 15000 });

      const expKey = `exp-ag-${Date.now().toString().slice(-5)}`;
      await page.getByTestId("superadmin-canary-key-input").fill(expKey);
      await page.getByTestId("superadmin-canary-tenant-input").fill("tenant-qa-alpha");
      await page.getByTestId("superadmin-canary-treatment-input").fill("v18.4-kvcache");
      await page.getByTestId("superadmin-canary-control-input").fill("v18.3-base");
      await page.getByTestId("superadmin-canary-samples-input").fill("10");
      await page.getByTestId("superadmin-canary-upsert-btn").click();

      const canaryRow = page.getByTestId(`superadmin-canary-row-${expKey}`);
      await expect(canaryRow).toBeVisible({ timeout: 15000 });
      await canaryRow.scrollIntoViewIfNeeded();

      // Trigger Anti-Goodhart paired evaluation (Cache Hit UP, Drift & QC Retry REGRESSED -> Auto-Rollback!)
      await page.getByTestId(`superadmin-canary-ag-toggle-${expKey}`).click();
      await expect(page.getByTestId(`superadmin-canary-ag-panel-${expKey}`)).toBeVisible({ timeout: 5000 });
      await page.getByTestId(`superadmin-canary-ag-submit-${expKey}`).click();

      await expect(canaryRow).toContainText("rolled_back", { timeout: 15000 });
      await expect(page.getByTestId(`superadmin-canary-anti-goodhart-badge-${expKey}`)).toBeVisible({
        timeout: 10000,
      });

      // Capture Harness Diagnostics Desktop Dark, Desktop Light & Mobile Dark screenshots
      await setPortalTheme(page, "night");
      await canaryRow.scrollIntoViewIfNeeded();
      await page.waitForTimeout(250);
      await page.screenshot({
        path: path.join(SUPERADMIN_EVIDENCE_DIR, "story-18.4-superadmin-harness-desktop-dark.png"),
        fullPage: false,
      });

      await setPortalTheme(page, "warm");
      await page.screenshot({
        path: path.join(SUPERADMIN_EVIDENCE_DIR, "story-18.4-superadmin-harness-desktop-light.png"),
        fullPage: false,
      });

      await setPortalTheme(page, "night");
      await page.setViewportSize({ width: MOBILE_WIDTH, height: MOBILE_HEIGHT });
      await canaryRow.scrollIntoViewIfNeeded();
      await page.waitForTimeout(250);
      await page.screenshot({
        path: path.join(SUPERADMIN_EVIDENCE_DIR, "story-18.4-superadmin-mobile-dark.png"),
        fullPage: false,
      });

      expect(pageErrors, `Unexpected pageerror: ${pageErrors.join(" | ")}`).toEqual([]);
      expect(consoleErrors, `Unexpected console.error: ${consoleErrors.join(" | ")}`).toEqual([]);
      expect(server500s, `Unexpected 5xx responses: ${server500s.join(" | ")}`).toEqual([]);
    } finally {
      const recordedVideo = page.video();
      await context.close();
      if (recordedVideo) {
        const videoPath = await recordedVideo.path();
        if (fs.existsSync(videoPath)) {
          fs.copyFileSync(videoPath, path.join(videoDir, "story-18.4-superadmin-live-e2e.webm"));
        }
      }
      for (const entry of fs.readdirSync(videoDir)) {
        if (entry.startsWith("page@") && entry.endsWith(".webm")) {
          fs.rmSync(path.join(videoDir, entry), { force: true });
        }
      }
    }
  });
});
