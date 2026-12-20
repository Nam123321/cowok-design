// @story 18.4
// @implements AC-01, AC-03, AC-04 (Live Browser E2E: Tenant Advanced KV-Cache HUD, Cache-Miss Inspector, Counterfactual USD FinOps, Dark/Light/Mobile Visuals, 0 Console/5xx Errors)
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const STORY_18_4_EVIDENCE = path.resolve(
  process.cwd(),
  "_iwish-output/3. Development/1. Epic & Story/VS-05. cowok & advisor OPC Execution Fleet, Universal MCP & 4-Channel Distribution/Epic-18/Story-18.4/qa/evidence"
);

const DESKTOP_WIDTH = 1440;
const DESKTOP_HEIGHT = 900;
const MOBILE_WIDTH = 390;
const MOBILE_HEIGHT = 844;

async function setAppTheme(page: Page, theme: "warm" | "night") {
  await page.evaluate((nextTheme) => {
    document.documentElement.setAttribute("data-theme", nextTheme);
    document.documentElement.classList.remove("theme-warm", "theme-dim", "theme-night");
    document.documentElement.classList.add(`theme-${nextTheme}`);
    const shell = document.querySelector(".workbench-shell") as HTMLElement | null;
    if (shell) {
      shell.setAttribute("data-theme", nextTheme);
      shell.classList.remove("theme-warm", "theme-dim", "theme-night");
      shell.classList.add(`theme-${nextTheme}`);
    }
  }, theme);
  await page.waitForTimeout(250);
}

async function bootstrapAuthedSession(page: Page, baseUrl: string, targetPort: string, qaNonce: string) {
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 25000 });
  await expect(page.locator("#root")).not.toBeEmpty({ timeout: 15000 });

  const bootCap = (await page.locator('meta[name="cowok-boot-cap"]').first().getAttribute("content"))?.trim() || "";
  expect(bootCap.length).toBeGreaterThan(0);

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
    data: { role: "editor", userId: "qa-18-4-tenant-user" },
  });
  expect(authRes.ok()).toBeTruthy();
  const authJson = (await authRes.json()) as { sessionToken?: string };
  expect(authJson.sessionToken).toBeTruthy();

  const hdrs: Record<string, string> = {
    ...originHeaders,
    Authorization: `Bearer ${authJson.sessionToken}`,
    "X-Cowok-Session-Token": authJson.sessionToken || "",
  };

  await page.request.put(new URL("/api/agent-settings", baseUrl).toString(), {
    headers: hdrs,
    data: {
      providerId: "cowok-swarm",
      modelId: "cowok-swarm",
      vaultMode: "vault_0600",
      permissionMode: "auto_sandbox",
      onboardingDone: true,
    },
  });

  const projRes = await page.request.post(new URL("/api/projects", baseUrl).toString(), {
    headers: hdrs,
    data: {
      slug: `qa-18-4-${Date.now()}`,
      name: "QA 18.4 Harness Telemetry",
      product_brief: "Live E2E verification for Story 18.4 Tenant Advanced KV-Cache HUD & FinOps",
    },
  });
  expect(projRes.ok()).toBeTruthy();
  const projJson = (await projRes.json()) as { id: string };

  const sessRes = await page.request.post(new URL(`/api/projects/${projJson.id}/sessions`, baseUrl).toString(), {
    headers: hdrs,
    data: { title: "Wave 4 Telemetry QA Session", entryKind: "fe-dag" },
  });
  expect(sessRes.ok()).toBeTruthy();
  const sessJson = (await sessRes.json()) as { id: string };

  return { projectId: projJson.id, sessionId: sessJson.id, hdrs };
}

test.describe("Story 18.4: Tenant Advanced KV-Cache HUD & Harness Telemetry Live E2E", () => {
  test("verifies opt-in HUD, no-session zero-404 guard, live session API tabs, Dark/Light/Mobile visuals, and 0 console/5xx errors", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    fs.mkdirSync(STORY_18_4_EVIDENCE, { recursive: true });
    const videoDir = path.join(STORY_18_4_EVIDENCE, "videos");
    fs.mkdirSync(videoDir, { recursive: true });

    const qaNonce = process.env.WATCHMEN_NONCE || process.env.QA_NONCE_TOKEN || crypto.randomBytes(16).toString("hex");
    const targetPort = process.env.TARGET_PORT || process.env.PORT || "4173";
    const baseUrl = `http://127.0.0.1:${targetPort}/`;

    const context = await browser.newContext({
      viewport: { width: DESKTOP_WIDTH, height: DESKTOP_HEIGHT },
      recordVideo: { dir: videoDir, size: { width: DESKTOP_WIDTH, height: DESKTOP_HEIGHT } },
    });
    const page = await context.newPage();

    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const server500s: string[] = [];
    const harness404s: string[] = [];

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
      if (resp.status() >= 500) {
        server500s.push(`${resp.status()} ${resp.url()}`);
      }
      if (resp.status() === 404 && resp.url().includes("/api/v1/harness/")) {
        harness404s.push(`${resp.status()} ${resp.url()}`);
      }
    });

    try {
      const { projectId, sessionId, hdrs } = await bootstrapAuthedSession(page, baseUrl, targetPort, qaNonce);

      // Verify live backend API contracts directly against running Rust daemon + Vite BFF
      const metricsResp = await page.request.get(
        new URL(`/api/v1/harness/session-metrics/${encodeURIComponent(sessionId)}`, baseUrl).toString(),
        { headers: hdrs }
      );
      expect(metricsResp.status(), "session-metrics must return 200 OK").toBe(200);
      const metricsJson = await metricsResp.json();
      expect(metricsJson?.data?.sessionId).toBe(sessionId);
      expect(metricsJson?.data?.telemetrySchemaVersion).toBe(2);

      const missesResp = await page.request.get(
        new URL(`/api/v1/harness/cache-miss-inspector/${encodeURIComponent(sessionId)}`, baseUrl).toString(),
        { headers: hdrs }
      );
      expect(missesResp.status(), "cache-miss-inspector must return 200 OK").toBe(200);

      const finopsResp = await page.request.get(
        new URL(`/api/v1/harness/finops-counterfactual?sessionId=${encodeURIComponent(sessionId)}`, baseUrl).toString(),
        { headers: hdrs }
      );
      expect(finopsResp.status(), "finops-counterfactual must return 200 OK").toBe(200);
      const finopsJson = await finopsResp.json();
      expect(finopsJson?.data?.sourceNote).toBe("provider_actual_only");

      // Clear bootstrap noise before live UI assertions
      pageErrors.length = 0;
      consoleErrors.length = 0;
      server500s.length = 0;
      harness404s.length = 0;

      // Remove stale rejected Workbench HUD drawer screenshot if present
      const staleDrawerShot = path.join(STORY_18_4_EVIDENCE, "story-18.4-workbench-drawer.png");
      if (fs.existsSync(staleDrawerShot)) {
        fs.rmSync(staleDrawerShot, { force: true });
      }

      // Step 1: Visit /plugins?tab=telemetry WITHOUT sessionId -> unified 7-tab Settings Shell renders cleanly, opt-in collapsed by default, 0 404s!
      await page.evaluate(() => {
        try {
          for (const key of Object.keys(window.localStorage)) {
            if (key.startsWith("cowok.activeSessionId") || key === "cowok:active-session-id") {
              window.localStorage.removeItem(key);
            }
          }
          window.localStorage.removeItem("cowok.tenantAdvancedHud.enabled");
        } catch {
          // ignore
        }
      });
      await page.goto(new URL("/plugins?tab=telemetry", baseUrl).toString(), {
        waitUntil: "domcontentloaded",
        timeout: 25000,
      });

      await expect(page.getByTestId("settings-workspace-page")).toBeVisible({ timeout: 15000 });
      for (const tabId of ["general", "ai", "extensions", "observability", "privacy", "license", "support"]) {
        await expect(page.getByTestId(`settings-nav-${tabId}`)).toBeVisible({ timeout: 10000 });
      }
      await expect(page.getByTestId("settings-subtab-bar")).toBeVisible({ timeout: 10000 });
      await expect(page.getByTestId("settings-observability-overview")).toBeVisible({ timeout: 10000 });

      // Click horizontal sub-tab "Phân tích phiên & Chi phí" -> collapsed by default, toggling shows no-session cleanly with 0 404s
      await page.getByTestId("settings-subtab-session").click();
      const hudPanel = page.getByTestId("tenant-harness-hud-panel");
      await expect(hudPanel).toBeVisible({ timeout: 15000 });
      await expect(page.getByTestId("tenant-advanced-hud-collapsed")).toBeVisible({ timeout: 5000 });

      const hudToggle = page.getByTestId("tenant-advanced-hud-toggle");
      await hudToggle.click();
      await expect(
        page
          .getByTestId("tenant-advanced-hud-no-session")
          .or(page.getByTestId("tenant-advanced-hud-empty"))
          .or(page.getByTestId("tenant-hud-metric-line"))
      ).toBeVisible({ timeout: 10000 });
      expect(harness404s, `Opt-in HUD must never trigger /api/v1/harness 404s: ${harness404s.join(", ")}`).toEqual([]);

      // Step 2: Privacy tab opt-in toggle -> link points directly to /settings?tab=observability&sub=session
      await page.getByTestId("settings-nav-privacy").click();
      const settingsHudToggle = page.getByTestId("settings-tenant-advanced-hud-toggle");
      await expect(settingsHudToggle).toBeVisible({ timeout: 15000 });
      if ((await settingsHudToggle.getAttribute("aria-checked")) !== "true") {
        await settingsHudToggle.click();
      }
      await expect(settingsHudToggle).toHaveAttribute("aria-checked", "true");
      await expect(page.getByTestId("settings-open-observability-link")).toHaveAttribute(
        "href",
        "/settings?tab=observability&sub=session"
      );

      // Verify Workbench Chat Header has ZERO HUD drawer clutter
      await page.evaluate(
        ({ pid, sid }) => {
          try {
            window.localStorage.setItem(`cowok.activeSessionId.${pid}`, sid);
          } catch {
            // ignore
          }
        },
        { pid: projectId, sid: sessionId }
      );
      await page.goto(
        new URL(`/?projectId=${encodeURIComponent(projectId)}`, baseUrl).toString(),
        { waitUntil: "domcontentloaded", timeout: 25000 }
      );
      await expect(page.locator("#root")).not.toBeEmpty({ timeout: 15000 });
      await expect(page.getByTestId("chat-header-open-hud-btn")).toHaveCount(0);

      // Step 3: Navigate directly to Settings -> Extensions (Tiện ích & Tự động hóa) with 4 horizontal sub-tabs
      await page.goto(
        new URL(`/settings?tab=extensions&sub=plugins&projectId=${encodeURIComponent(projectId)}`, baseUrl).toString(),
        { waitUntil: "domcontentloaded", timeout: 25000 }
      );
      await expect(page.getByTestId("settings-pane-extensions")).toBeVisible({ timeout: 15000 });
      for (const subId of ["plugins", "mcp", "automations", "lessons"]) {
        await expect(page.getByTestId(`settings-subtab-${subId}`)).toBeVisible({ timeout: 10000 });
      }
      await setAppTheme(page, "night");
      await page.screenshot({
        path: path.join(STORY_18_4_EVIDENCE, "story-18.4-extensions-settings.png"),
        fullPage: false,
      });
      await page.getByTestId("settings-subtab-mcp").click();
      await expect(page.getByTestId("settings-pane-mcp")).toBeVisible({ timeout: 10000 });
      await page.getByTestId("settings-subtab-automations").click();
      await expect(page.getByTestId("settings-pane-automations")).toBeVisible({ timeout: 10000 });
      await page.getByTestId("settings-subtab-lessons").click();
      await expect(page.getByTestId("settings-pane-lessons")).toBeVisible({ timeout: 10000 });

      // Step 4: Navigate to Settings -> Observability Overview, open non-tech "?" metric guide popover & capture Desktop Dark
      await page.getByTestId("settings-nav-observability").click();
      await expect(page.getByTestId("settings-observability-overview")).toBeVisible({ timeout: 15000 });
      const infoBtn = page.getByTestId("metric-info-btn-first-try-hit");
      await expect(infoBtn).toBeVisible({ timeout: 10000 });
      await infoBtn.click();
      await expect(page.getByTestId("metric-info-popover-first-try-hit")).toBeVisible({ timeout: 5000 });

      await setAppTheme(page, "night");
      await page.screenshot({ path: path.join(STORY_18_4_EVIDENCE, "story-18.4-desktop-dark.png"), fullPage: false });
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("metric-info-popover-first-try-hit")).toHaveCount(0);

      // Step 5: Switch horizontally to "Phân tích phiên & Chi phí" -> verify Session Picker + 3 tabs + capture Desktop Light
      await page.getByTestId("settings-subtab-session").click();
      await expect(hudPanel).toBeVisible({ timeout: 15000 });

      const isChecked = await hudToggle.isChecked().catch(() => false);
      if (!isChecked) {
        await hudToggle.click();
      }
      await expect(page.getByTestId("tenant-hud-session-select")).toBeVisible({ timeout: 10000 });
      await expect(page.getByTestId("tenant-hud-tab-hud")).toBeVisible({ timeout: 10000 });

      await expect(
        page.getByTestId("tenant-hud-metric-line").or(page.getByTestId("tenant-advanced-hud-empty"))
      ).toBeVisible({ timeout: 10000 });

      await page.getByTestId("tenant-hud-tab-misses").click();
      await expect(
        page.getByTestId("tenant-hud-misses-table").or(page.getByTestId("tenant-hud-misses-empty"))
      ).toBeVisible({ timeout: 10000 });

      await page.getByTestId("tenant-hud-tab-finops").click();
      await expect(
        page.getByTestId("tenant-hud-finops-metrics").or(page.getByTestId("tenant-hud-finops-empty"))
      ).toBeVisible({ timeout: 10000 });

      await page.getByTestId("tenant-hud-tab-hud").click();
      await page.getByTestId("tenant-hud-refresh-btn").click();
      await page.waitForTimeout(400);

      await setAppTheme(page, "warm");
      await page.screenshot({ path: path.join(STORY_18_4_EVIDENCE, "story-18.4-desktop-light.png"), fullPage: false });

      // Step 6: Mobile Dark responsive screenshot
      await setAppTheme(page, "night");
      await page.setViewportSize({ width: MOBILE_WIDTH, height: MOBILE_HEIGHT });
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(STORY_18_4_EVIDENCE, "story-18.4-mobile-dark.png"), fullPage: false });

      expect(pageErrors, `Unexpected pageerror: ${pageErrors.join(" | ")}`).toEqual([]);
      expect(consoleErrors, `Unexpected console.error: ${consoleErrors.join(" | ")}`).toEqual([]);
      expect(server500s, `Unexpected 5xx responses: ${server500s.join(" | ")}`).toEqual([]);
      expect(harness404s, `Unexpected harness 404s: ${harness404s.join(" | ")}`).toEqual([]);
    } finally {
      const recordedVideo = page.video();
      await context.close();
      if (recordedVideo) {
        const videoPath = await recordedVideo.path();
        if (fs.existsSync(videoPath)) {
          fs.copyFileSync(videoPath, path.join(videoDir, "story-18.4-live-e2e.webm"));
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
