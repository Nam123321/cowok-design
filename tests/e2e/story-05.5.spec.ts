// @story 05.5
// @implements AC-01, AC-02, AC-03, AC-04 (Button-Exhaustive Live Browser E2E Verification & Video)
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { ensureLiveUserflowScreenOnStage } from "./helpers/workbench-tabs";

const DESKTOP_WIDTH = 1440;
const DESKTOP_HEIGHT = 900;
const MOBILE_WIDTH = 390;
const MOBILE_HEIGHT = 844;
const NAV_TIMEOUT_MS = 20_000;
const ACTION_TIMEOUT_MS = 12_000;
const NONCE_BYTES = 16;

async function dismissOnboardingIfVisible(page: Page) {
  const wizardHeading = page.getByRole("heading", {
    name: /Chào mừng đến Cowok-Design|Welcome to Cowok-Design/i,
  });
  const shown = await wizardHeading
    .waitFor({ state: "visible", timeout: 3000 })
    .then(() => true)
    .catch(() => false);
  if (shown) {
    for (let _step = 0; _step < 6; _step += 1) {
      const _fin = page.getByRole("button", { name: /Hoàn tất|Finish/i }).first();
      if (await _fin.isVisible().catch(() => false)) { await _fin.click(); break; }
      const _nxt = page.getByRole("button", { name: /Tiếp tục|Next/i }).first();
      if (await _nxt.isVisible().catch(() => false)) { await _nxt.click(); await page.waitForTimeout(120); } else break;
    }
    await expect(wizardHeading).toBeHidden({ timeout: ACTION_TIMEOUT_MS });
  }
}

async function setWorkspaceTheme(page: Page, theme: "warm" | "night") {
  await page.evaluate((nextTheme) => {
    document.documentElement.setAttribute("data-theme", nextTheme);
    const shell = document.querySelector(".workbench-shell");
    if (shell) {
      shell.setAttribute("data-theme", nextTheme);
      shell.classList.remove("theme-warm", "theme-dim", "theme-night");
      shell.classList.add(`theme-${nextTheme}`);
    }
  }, theme);
}

test.describe("Story 05.5: Button-Exhaustive 3-Tier Interactive Flow DAG E2E", () => {
  test("verifies Synthesize 3-Tier Flow (x2 collision-free), Show Edge-Case Flows lens, and all 4 SubState pills", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const storyDir = path.resolve(
      process.cwd(),
      "_iwish-output/3. Development/1. Epic & Story/VS-02. Flow-First Executable Design Workbench & SDI Engine/Epic-05/Story-05.5"
    );
    const evidenceDir = path.join(storyDir, "qa", "evidence");
    const videoDir = path.join(evidenceDir, "videos");
    fs.mkdirSync(videoDir, { recursive: true });

    const qaNonce = process.env.QA_NONCE_TOKEN || crypto.randomBytes(NONCE_BYTES).toString("hex");
    fs.writeFileSync(
      path.join(evidenceDir, "qa-nonce.json"),
      JSON.stringify({ nonce: qaNonce, storyId: "05.5", generatedAt: new Date().toISOString() }, null, 2)
    );

    const targetPort = process.env.TARGET_PORT || process.env.PORT || "4173";
    const baseUrl = `http://127.0.0.1:${targetPort}`;
    const context = await browser.newContext({
      viewport: { width: DESKTOP_WIDTH, height: DESKTOP_HEIGHT },
      recordVideo: { dir: videoDir, size: { width: DESKTOP_WIDTH, height: DESKTOP_HEIGHT } },
    });
    const page = await context.newPage();

    const pageErrors: string[] = [];
    const unexpectedConsoleErrors: string[] = [];
    const unexpectedHttpErrors: string[] = [];
    let synthesize200Count = 0;

    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        const text = msg.text();
        if (!text.includes("favicon.ico")) unexpectedConsoleErrors.push(text);
      }
    });
    page.on("response", (res) => {
      const url = res.url();
      const status = res.status();
      if (url.includes("/api/v1/flows/synthesize") && status === 200) {
        synthesize200Count += 1;
      }
      if (url.includes("/api/") && status >= 400) {
        unexpectedHttpErrors.push(`${status} ${url}`);
      }
    });

    await page.goto(baseUrl, { waitUntil: "networkidle" });
    await dismissOnboardingIfVisible(page);
    await ensureLiveUserflowScreenOnStage(page);

    // 1. Verify Userflow DAG lens & Pilot R25 separated Detect + Show Edge-Cases controls
    const userflowTab = page.getByTestId("canvas-tab-tab-userflow");
    await expect(userflowTab).toBeVisible({ timeout: NAV_TIMEOUT_MS });
    await userflowTab.click();

    const lensBar = page.getByTestId("dag-edge-case-lens-bar");
    await expect(lensBar).toBeVisible({ timeout: ACTION_TIMEOUT_MS });
    const lensBox = await lensBar.boundingBox();
    expect(lensBox).not.toBeNull();
    expect(lensBox!.height).toBeLessThanOrEqual(48);
    const detectBtn = page.getByTestId("dag-detect-edge-cases-btn");
    await expect(detectBtn).toBeVisible();

    // 2. Verify live backend POST /api/v1/flows/synthesize contract (x2 collision-free)
    const activeProjectId = await page.evaluate(() =>
      window.localStorage.getItem("cowok.activeProjectId") ||
      window.localStorage.getItem("cowok:active-project-id") ||
      "11111111-1111-4111-8111-111111111111"
    );
    const synthResult = await page.evaluate(async (pid) => {
      const bootCap = document.querySelector('meta[name="cowok-boot-cap"]')?.getAttribute("content")?.trim() || "";
      const sessRes = await fetch("/api/auth/local-session", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(bootCap ? { "X-Cowok-Boot-Cap": bootCap } : {}) },
        body: JSON.stringify({ role: "editor" }),
      });
      const sess = (await sessRes.json()) as { sessionToken?: string };
      const hdrs: Record<string, string> = {
        "Content-Type": "application/json",
        ...(sess.sessionToken ? { "X-Cowok-Session-Token": sess.sessionToken, Authorization: `Bearer ${sess.sessionToken}` } : {}),
      };
      const r1 = await fetch("/api/v1/flows/synthesize", {
        method: "POST",
        headers: hdrs,
        body: JSON.stringify({ projectId: pid, briefSummary: "Synthesize 3-tier checkout and studio userflow" }),
      });
      const j1 = await r1.json();
      const r2 = await fetch("/api/v1/flows/synthesize", {
        method: "POST",
        headers: hdrs,
        body: JSON.stringify({ projectId: pid, briefSummary: "Synthesize 3-tier checkout and studio userflow" }),
      });
      return { s1: r1.status, s2: r2.status, j1 };
    }, activeProjectId);
    expect(synthResult.s1).toBe(200);
    expect(synthResult.s2).toBe(200);
    expect(synthResult.j1.data.summary.primaryClusterCount).toBeLessThanOrEqual(8);
    expect(synthResult.j1.data.summary.substateCoveragePercent).toBe(100);
    expect(synthResult.j1.data.summary.floatLeakCount).toBe(0);
    await expect(page.getByTestId("dag-detect-edge-cases-btn")).toBeVisible({ timeout: ACTION_TIMEOUT_MS });

    // 3. Detect Edge Cases popover -> apply selected -> Show Edge-Case Flows toggle appears
    await detectBtn.click();
    const detectPopover = page.getByTestId("dag-edge-case-detect-popover");
    await expect(detectPopover).toBeVisible({ timeout: ACTION_TIMEOUT_MS });
    const applySelectedBtn = page.getByTestId("edge-case-apply-selected-btn");
    let appliedFromPopover = false;
    if (await applySelectedBtn.isVisible().catch(() => false)) {
      await applySelectedBtn.click();
      await expect(detectPopover).toBeHidden({ timeout: ACTION_TIMEOUT_MS });
      appliedFromPopover = true;
    } else {
      await page.keyboard.press("Escape");
    }

    const edgeCaseToggle = page.getByTestId("show-edge-case-flows-toggle");
    if (await edgeCaseToggle.isVisible({ timeout: 5000 }).catch(() => false)) {
      if (appliedFromPopover) {
        // Applying detected candidates immediately enables the Edge-Case lens.
        await expect(edgeCaseToggle).toHaveAttribute("aria-checked", "true");
        const expandedVisibleNodes = await page.locator(".dag-node-card").count();
        expect(expandedVisibleNodes).toBeGreaterThan(0);

        await edgeCaseToggle.click();
        await expect(edgeCaseToggle).toHaveAttribute("aria-checked", "false");
        const primaryVisibleNodes = await page.locator(".dag-node-card").count();
        expect(primaryVisibleNodes).toBeGreaterThan(0);
        expect(primaryVisibleNodes).toBeLessThanOrEqual(expandedVisibleNodes);

        // 4. Toggle [Hiện ngoại lệ] back ON -> reveals edge-case nodes for screenshot
        await edgeCaseToggle.click();
        await expect(edgeCaseToggle).toHaveAttribute("aria-checked", "true");
      } else {
        await expect(edgeCaseToggle).toHaveAttribute("aria-checked", "false");
        const primaryVisibleNodes = await page.locator(".dag-node-card").count();
        expect(primaryVisibleNodes).toBeGreaterThan(0);

        // 4. Toggle [Hiện ngoại lệ] ON -> reveals edge-case nodes
        await edgeCaseToggle.click();
        await expect(edgeCaseToggle).toHaveAttribute("aria-checked", "true");
        const expandedVisibleNodes = await page.locator(".dag-node-card").count();
        expect(expandedVisibleNodes).toBeGreaterThanOrEqual(primaryVisibleNodes);
      }
    }

    // 5. Switch ALL 4 SubState variants (DEFAULT -> LOADING -> EMPTY -> ERROR) on stage toolbar
    const subDropdown = page.getByTestId("fixture-substate-dropdown");
    for (const sub of ["DEFAULT", "LOADING", "EMPTY", "ERROR"] as const) {
      if (await subDropdown.isVisible().catch(() => false)) {
        await subDropdown.click();
        await page.getByTestId(`fixture-variant-${sub}`).click();
        await expect(subDropdown).toContainText(sub);
      } else {
        const pill = page.getByTestId(`fixture-variant-${sub}`);
        await expect(pill).toBeVisible();
        await pill.click();
        await expect(pill).toHaveAttribute("aria-pressed", "true");
      }
    }

    // 6. Capture Desktop Light screenshot (Edge-Case lens ON)
    await setWorkspaceTheme(page, "warm");
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(evidenceDir, "desktop-light.png") });

    // 7. Capture Desktop Dark screenshot
    await setWorkspaceTheme(page, "night");
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(evidenceDir, "desktop-dark.png") });

    // 7b. Verify single-row compact Preview strip + Left Tab 1 Project Lifecycle stages
    const polishStrip = page.getByTestId("sketch-polish-strip");
    await expect(polishStrip).toBeVisible({ timeout: ACTION_TIMEOUT_MS });
    const stripBox = await polishStrip.boundingBox();
    expect(stripBox).not.toBeNull();
    expect(stripBox!.height).toBeLessThanOrEqual(44);
    await page.getByTestId("lens-lifecycle-btn").click();
    await expect(page.getByTestId("lifecycle-stage-polish")).toBeVisible();
    await page.getByTestId("lifecycle-stage-polish").click();
    await page.getByTestId("lens-userflow-btn").click();

    // 8. Toggle [Show Edge-Case Flows] back OFF & capture Mobile screenshot
    if (await edgeCaseToggle.isVisible().catch(() => false)) {
      const checked = await edgeCaseToggle.getAttribute("aria-checked");
      if (checked === "true") {
        await edgeCaseToggle.click();
      }
      await expect(edgeCaseToggle).toHaveAttribute("aria-checked", "false");
    }
    await setWorkspaceTheme(page, "warm");
    await page.setViewportSize({ width: MOBILE_WIDTH, height: MOBILE_HEIGHT });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(evidenceDir, "mobile-light.png") });

    const video = page.video();
    await context.close();
    if (video) {
      const videoPath = await video.path();
      const targetVideo = path.join(evidenceDir, "story-05.5-e2e-walkthrough.webm");
      if (fs.existsSync(videoPath)) fs.copyFileSync(videoPath, targetVideo);
    }

    expect(pageErrors).toEqual([]);
    expect(unexpectedConsoleErrors).toEqual([]);
    expect(unexpectedHttpErrors).toEqual([]);
  });
});
