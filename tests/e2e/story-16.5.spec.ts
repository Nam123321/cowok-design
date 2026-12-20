import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const STORY_16_5_EVIDENCE = path.resolve(
  process.cwd(),
  "_iwish-output/3. Development/1. Epic & Story/VS-04. agentskills.io Plugin Ecosystem, Design-Only REA Forge & JEV — TypeSafe/Epic-16/Story-16.5/qa/evidence"
);

async function setWorkspaceTheme(page: Page, theme: "warm" | "night") {
  await page.evaluate((nextTheme) => {
    document.documentElement.setAttribute("data-theme", nextTheme);
    const shell = document.querySelector(".workbench-shell, .plugin-eco-shell") as HTMLElement | null;
    if (shell) {
      shell.setAttribute("data-theme", nextTheme);
      shell.classList.remove("theme-warm", "theme-dim", "theme-night");
      shell.classList.add(`theme-${nextTheme}`);
    }
  }, theme);
}

async function seedHeartbeatsAndVerifyGuard(page: Page, baseUrl: string, targetPort: string) {
  await page.goto(new URL("/admin", baseUrl).toString(), {
    waitUntil: "domcontentloaded",
    timeout: 20000,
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
    data: { role: "editor", userId: "qa-16-5-seeder" },
  });
  expect(authRes.ok()).toBeTruthy();
  const authJson = (await authRes.json()) as { sessionToken?: string };
  const hdrs = {
    ...originHeaders,
    ...(authJson.sessionToken ? { "X-Cowok-Session-Token": authJson.sessionToken } : {}),
  };

  // Unauthenticated /admin analytics call must fail closed (401)
  const unauthExec = await page.request.get(
    new URL("/api/superadmin/analytics/executive?window=7d", baseUrl).toString(),
    { headers: hdrs }
  );
  expect([401, 403]).toContain(unauthExec.status());

  // Zero-PII rejection on heartbeat
  const piiRes = await page.request.post(
    new URL("/api/telemetry/activity-heartbeat", baseUrl).toString(),
    {
      headers: hdrs,
      data: {
        installId: "inst_qa165_bad_01",
        authState: "anonymous",
        planTier: "free",
        transactionType: "chat_turn",
        transactionsCount: 1,
        turnsCount: 1,
        activeDurationMs: 1000,
        sessionsCount: 1,
        errorCount: 0,
        p95LatencyMs: 100,
        appVersion: "2.0.0",
        hostClient: "desktop",
        email: "leaked@example.com",
      },
    }
  );
  expect(piiRes.status()).toBe(400);

  // Seed 6 distinct installs (>= k=5) + 1 hidden canary install (< k=5)
  const runTag = Date.now().toString().slice(-6);
  for (let i = 0; i < 6; i += 1) {
    const hbRes = await page.request.post(
      new URL("/api/telemetry/activity-heartbeat", baseUrl).toString(),
      {
        headers: hdrs,
        data: {
          installId: `inst_qa165_${runTag}_${i}`,
          authState: i < 2 ? "licensed" : i < 4 ? "byos_connected" : "anonymous",
          planTier: i < 2 ? "pro" : "free",
          transactionType: "ui_generate",
          transactionsCount: 5 + i,
          turnsCount: 12 + i * 2,
          activeDurationMs: 240_000,
          sessionsCount: 2,
          errorCount: i === 0 ? 1 : 0,
          p95LatencyMs: 310 + i * 15,
          appVersion: "2.0.0",
          hostClient: "desktop",
        },
      }
    );
    expect(hbRes.status()).toBe(200);
    const hbJson = (await hbRes.json()) as { ok: boolean; data: { accepted: boolean } };
    expect(hbJson.ok).toBe(true);
    expect(hbJson.data.accepted).toBe(true);
  }

  const canaryHb = await page.request.post(
    new URL("/api/telemetry/activity-heartbeat", baseUrl).toString(),
    {
      headers: hdrs,
      data: {
        installId: `inst_qa165_canary_${runTag}`,
        authState: "byos_connected",
        planTier: "team",
        transactionType: "export_artifact",
        transactionsCount: 3,
        turnsCount: 0,
        activeDurationMs: 90_000,
        sessionsCount: 1,
        errorCount: 0,
        p95LatencyMs: 220,
        appVersion: `0.0.1-hidden-${runTag}`,
        hostClient: "cursor",
      },
    }
  );
  expect(canaryHb.status()).toBe(200);
  return { hiddenVersion: `0.0.1-hidden-${runTag}` };
}

test.describe("Story 16.5: SuperAdmin Executive Overview & Activity Time-Series E2E", () => {
  test("verifies default executive-overview tab, window/series filters, SVG tooltip, k>=5 folding, Dark/Light & Mobile views", async ({
    browser,
  }) => {
    fs.mkdirSync(STORY_16_5_EVIDENCE, { recursive: true });
    const videoDir = path.join(STORY_16_5_EVIDENCE, "videos");
    fs.mkdirSync(videoDir, { recursive: true });

    const targetPort = process.env.TARGET_PORT || process.env.PORT || "4173";
    const baseUrl = `http://127.0.0.1:${targetPort}/`;
    const mfaCode = process.env.COWOK_CLOUD_ADMIN_MFA_CODE || "314159";

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      recordVideo: { dir: videoDir, size: { width: 1440, height: 900 } },
    });
    const page = await context.newPage();

    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const server500s: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error" && !msg.text().includes("ERR_CERT_AUTHORITY_INVALID")) {
        consoleErrors.push(msg.text());
      }
    });
    page.on("response", (resp) => {
      if (resp.status() >= 500) server500s.push(`${resp.status()} ${resp.url()}`);
    });

    try {
      const { hiddenVersion } = await seedHeartbeatsAndVerifyGuard(page, baseUrl, targetPort);

      await page.getByTestId("oidc-mfa-input").fill(mfaCode);
      await page.getByTestId("oidc-signin-btn").click();
      await expect(page.getByTestId("superadmin-operator-badge")).toBeVisible({ timeout: 15000 });

      // Default tab MUST be executive-overview
      await expect(page.getByTestId("superadmin-tab-executive-overview")).toBeVisible();
      await expect(page.getByTestId("superadmin-panel-executive-overview")).toBeVisible({
        timeout: 15000,
      });
      await expect(page.getByTestId("executive-window-filter")).toBeVisible();
      await expect(page.getByTestId("executive-series-selector")).toBeVisible();
      await expect(page.getByTestId("executive-activity-chart")).toBeVisible();
      await expect(page.getByTestId("executive-retention-strip")).toBeVisible();
      await expect(page.getByTestId("executive-tx-breakdown-table")).toBeVisible();

      // k-anonymity >= 5: hidden canary version (<5) must never appear; if `"other"` appears because
      // cumulative test runs accumulated >= 5 distinct suppressed installs, verify rendered row obeys k >= 5.
      const verTable = page.getByTestId("executive-version-breakdown-table");
      await expect(verTable).toContainText("2.0.0 (desktop)", { timeout: 10000 });
      await expect(verTable).not.toContainText(hiddenVersion);
      const cohortRows = verTable.locator("tbody tr");
      const rowCount = await cohortRows.count();
      expect(rowCount).toBeGreaterThanOrEqual(1);
      for (let i = 0; i < rowCount; i += 1) {
        const installsText = (await cohortRows.nth(i).locator("td").nth(1).textContent())?.trim() || "0";
        const installsNum = Number(installsText.replace(/[^\d]/g, ""));
        expect(installsNum).toBeGreaterThanOrEqual(5);
      }

      const privacyBanner = page.getByTestId("executive-privacy-banner");
      await expect(privacyBanner).toContainText("(<k=5):");
      const suppressedCountText =
        (await privacyBanner.locator("strong").first().textContent())?.trim() || "0";
      expect(Number(suppressedCountText.replace(/[^\d]/g, ""))).toBeGreaterThanOrEqual(1);

      // Switch chart series & hover bucket to verify interactive tooltip
      await page.getByTestId("executive-series-btn-users").click();
      await expect(page.getByTestId("executive-series-btn-users")).toHaveAttribute(
        "aria-selected",
        "true"
      );
      await page.getByTestId("executive-series-btn-transactions").click();
      await page.getByTestId("executive-chart-bucket-6").hover();
      await expect(page.getByTestId("executive-chart-tooltip")).toBeVisible();

      // Switch window 7d -> 24h -> 30d
      const h24RespPromise = page.waitForResponse(
        (res) =>
          res.url().includes("/api/superadmin/analytics/executive") &&
          res.url().includes("window=24h") &&
          res.request().method() === "GET",
        { timeout: 10000 }
      );
      await page.getByTestId("executive-window-btn-24h").click();
      const h24Resp = await h24RespPromise;
      expect(h24Resp.status()).toBe(200);
      const h24Json = (await h24Resp.json()) as {
        ok: boolean;
        data: {
          window: string;
          granularity: string;
          kAnonymityViolationCount?: number;
          userLifecycle: { suppressed?: boolean };
          timeSeries: Array<{ activeUsers: number }>;
        };
      };
      expect(h24Json.ok).toBe(true);
      expect(h24Json.data.window).toBe("24h");
      expect(h24Json.data.granularity).toBe("hour");
      expect(h24Json.data.timeSeries).toHaveLength(24);
      expect(h24Json.data.kAnonymityViolationCount ?? 0).toBe(0);
      const hasVisibleH24Bucket = h24Json.data.timeSeries.some((pt) => pt.activeUsers >= 5);
      if (hasVisibleH24Bucket) {
        await expect(page.getByTestId("executive-chart-bucket-23")).toBeVisible({ timeout: 10000 });
      } else {
        expect(h24Json.data.userLifecycle.suppressed).toBe(true);
        await expect(page.getByTestId("executive-chart-empty")).toBeVisible({ timeout: 10000 });
      }
      await page.getByTestId("executive-window-btn-7d").click();
      await expect(page.getByTestId("executive-chart-bucket-6")).toBeVisible({ timeout: 10000 });

      // Verify viewport-framed layout with internal rolling-down scroll container (no infinite outer page pull)
      const frameMetrics = await page.evaluate(() => {
        const scrollFrame = document.querySelector('[data-testid="superadmin-scroll-frame"]') as HTMLElement | null;
        return {
          docScrollHeight: document.documentElement.scrollHeight,
          winInnerHeight: window.innerHeight,
          frameScrollHeight: scrollFrame?.scrollHeight ?? 0,
          frameClientHeight: scrollFrame?.clientHeight ?? 0,
        };
      });
      expect(frameMetrics.docScrollHeight).toBeLessThanOrEqual(frameMetrics.winInnerHeight + 2);
      expect(frameMetrics.frameScrollHeight).toBeGreaterThan(frameMetrics.frameClientHeight);

      // Desktop Light & Dark screenshots (framed viewport + rolled-down bottom section)
      await setWorkspaceTheme(page, "warm");
      await page.screenshot({
        path: path.join(STORY_16_5_EVIDENCE, "story-16.5-executive-desktop-light.png"),
        fullPage: false,
        animations: "disabled",
      });
      await page.evaluate(() => {
        const scrollFrame = document.querySelector('[data-testid="superadmin-scroll-frame"]') as HTMLElement | null;
        if (scrollFrame) scrollFrame.scrollTop = scrollFrame.scrollHeight;
      });
      await page.screenshot({
        path: path.join(STORY_16_5_EVIDENCE, "story-16.5-executive-desktop-light-scrolled.png"),
        fullPage: false,
        animations: "disabled",
      });
      await page.evaluate(() => {
        const scrollFrame = document.querySelector('[data-testid="superadmin-scroll-frame"]') as HTMLElement | null;
        if (scrollFrame) scrollFrame.scrollTop = 0;
      });
      await setWorkspaceTheme(page, "night");
      await page.screenshot({
        path: path.join(STORY_16_5_EVIDENCE, "story-16.5-executive-desktop-dark.png"),
        fullPage: false,
        animations: "disabled",
      });

      // Mobile (390x844) screenshot
      await setWorkspaceTheme(page, "warm");
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(page.getByTestId("superadmin-panel-executive-overview")).toBeVisible();
      await page.screenshot({
        path: path.join(STORY_16_5_EVIDENCE, "story-16.5-executive-mobile.png"),
        fullPage: false,
        animations: "disabled",
      });

      expect(pageErrors, `Unexpected pageerror: ${pageErrors.join(" | ")}`).toEqual([]);
      expect(consoleErrors, `Unexpected console errors: ${consoleErrors.join(" | ")}`).toEqual([]);
      expect(server500s, `Unexpected 5xx responses: ${server500s.join(" | ")}`).toEqual([]);
    } finally {
      const recordedVideo = page.video();
      await context.close();
      if (recordedVideo) {
        const videoPath = await recordedVideo.path();
        if (fs.existsSync(videoPath)) {
          fs.copyFileSync(videoPath, path.join(videoDir, "story-16.5-live-e2e.webm"));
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
