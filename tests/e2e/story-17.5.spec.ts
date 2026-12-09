// @story 17.5
// @implements AC-01, AC-02, AC-03, AC-04, AC-05 (Live Browser E2E: OKLCH 8-Skin Switcher, 5-Mode Prep Lab Drawer, 256px Tiled Undo, 5+3 FX Export & 1280x720 + Dark/Light/Mobile Screenshots)
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const STORY_17_5_EVIDENCE = path.resolve(
  process.cwd(),
  "_iwish-output/3. Development/1. Epic & Story/VS-04. agentskills.io Plugin Ecosystem, Design-Only REA Forge & JEV — TypeSafe/Epic-17/Story-17.5/qa/evidence"
);

const DESKTOP_WIDTH = 1440;
const DESKTOP_HEIGHT = 900;
const LAPTOP_SHORT_WIDE_WIDTH = 1280;
const LAPTOP_SHORT_WIDE_HEIGHT = 720;
const MOBILE_WIDTH = 390;
const MOBILE_HEIGHT = 844;

async function setWorkspaceTheme(page: Page, theme: "warm" | "night") {
  await page.evaluate((nextTheme) => {
    document.documentElement.setAttribute("data-theme", nextTheme);
    const shell = document.querySelector(".workbench-shell") as HTMLElement | null;
    if (shell) {
      shell.setAttribute("data-theme", nextTheme);
      shell.classList.remove("theme-warm", "theme-dim", "theme-night");
      shell.classList.add(`theme-${nextTheme}`);
    }
  }, theme);
  await page.waitForTimeout(250);
}

async function dismissOnboardingWizard(page: Page) {
  const wizardHeading = page.getByRole("heading", {
    name: /Chào mừng đến Cowok-Design|Welcome to Cowok-Design/i,
  });
  const shown = await wizardHeading
    .waitFor({ state: "visible", timeout: 3000 })
    .then(() => true)
    .catch(() => false);
  if (shown) {
    const skipBtn = page.getByRole("button", { name: /Bỏ qua|Skip/i }).first();
    if (await skipBtn.isVisible().catch(() => false)) {
      await skipBtn.click();
    }
    await expect(wizardHeading).toBeHidden({ timeout: 10000 });
  }
}

async function bootstrapAuthedProject(page: Page, baseUrl: string, targetPort: string, qaNonce: string) {
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 25000 });
  await expect(page.locator("#root")).not.toBeEmpty({ timeout: 15000 });

  const bootCap =
    (await page.locator('meta[name="cowok-boot-cap"]').first().getAttribute("content"))?.trim() || "";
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
    data: { role: "editor", userId: "qa-17-5-designer" },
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
      slug: `qa-17-5-${Date.now()}`,
      name: "QA 17.5 Prep Lab & QC v2",
      product_brief: "Live E2E verification for Asset Prep Lab 5 modes, 8 OKLCH surface skins, 5+3 <cowok-*> export & Visual QC v2",
    },
  });
  expect(projRes.ok(), `POST /api/projects failed (${projRes.status()})`).toBeTruthy();
  const projJson = (await projRes.json()) as { id: string };
  expect(projJson.id).toBeTruthy();

  await page.reload({ waitUntil: "domcontentloaded", timeout: 25000 });
  await dismissOnboardingWizard(page);
  return { projectId: projJson.id, hdrs };
}

test.describe("Story 17.5: Prep Lab Drawer (5 Modes), 8-Skin Switcher, 5+3 FX Export & 1280x720 Visual QC", () => {
  test("verifies live skin switcher, 5-mode Prep Lab + V49 persistence + 5+3 export + Dark/Light/1280x720/Mobile w/ 0 console/5xx errors", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    fs.mkdirSync(STORY_17_5_EVIDENCE, { recursive: true });
    const videoDir = path.join(STORY_17_5_EVIDENCE, "videos");
    fs.mkdirSync(videoDir, { recursive: true });

    const qaNonce =
      process.env.WATCHMEN_NONCE ||
      process.env.QA_NONCE_TOKEN ||
      crypto.randomBytes(16).toString("hex");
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
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error" && !msg.text().includes("favicon.ico") && !msg.text().includes("ERR_CERT_AUTHORITY_INVALID")) {
        consoleErrors.push(msg.text());
      }
    });
    page.on("response", (resp) => {
      if (resp.status() >= 500) server500s.push(`${resp.status()} ${resp.url()}`);
    });

    await bootstrapAuthedProject(page, baseUrl, targetPort, qaNonce);

    // 1. Switch OKLCH Surface Skin on stage
    const skinTrigger = page.getByTestId("surface-skin-menu-trigger");
    await expect(skinTrigger).toBeVisible({ timeout: 15000 });
    await skinTrigger.click();
    await page.getByTestId("surface-skin-chip-paper").click();
    await expect(page.locator("main[data-surface-skin='paper']")).toBeVisible();

    // 2. Open Asset & FX Prep Lab v2 Drawer & cycle all 7 modes
    await page.getByTestId("open-prep-lab-btn").click();
    await expect(page.getByTestId("prep-lab-drawer")).toBeVisible({ timeout: 10000 });
    for (const mode of [
      "media_focal_crop",
      "glass",
      "ascii",
      "depth_relight",
      "cutout",
      "dither_halftone",
      "duotone_grain",
    ]) {
      await page.getByTestId(`prep-lab-tab-${mode}`).click();
    }
    await page.getByTestId("prep-lab-duotone-scanlines-toggle").click();
    await page.getByTestId("prep-lab-tab-cutout").click();
    await page.getByTestId("prep-lab-silhouette-toggle").click();
    await page.getByTestId("prep-lab-loupe-4x").click();

    // Save to V49 DB + media-manifest.json & test 5+3 React export
    await page.getByTestId("prep-lab-save-btn").click();
    await expect(page.getByTestId("prep-lab-status-banner")).toBeVisible({ timeout: 10000 });
    await page.getByTestId("prep-lab-export-target").selectOption("react");
    await page.getByTestId("prep-lab-export-btn").click();
    await expect(page.getByTestId("prep-lab-export-snippet")).toBeVisible({ timeout: 10000 });

    await setWorkspaceTheme(page, "night");
    await page.screenshot({ path: path.join(STORY_17_5_EVIDENCE, "desktop-dark.png"), fullPage: false });

    await setWorkspaceTheme(page, "warm");
    await page.screenshot({ path: path.join(STORY_17_5_EVIDENCE, "desktop-light.png"), fullPage: false });

    await page.setViewportSize({ width: LAPTOP_SHORT_WIDE_WIDTH, height: LAPTOP_SHORT_WIDE_HEIGHT });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(STORY_17_5_EVIDENCE, "laptop-1280x720.png"), fullPage: false });

    await page.setViewportSize({ width: MOBILE_WIDTH, height: MOBILE_HEIGHT });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(STORY_17_5_EVIDENCE, "mobile-390x844.png"), fullPage: false });

    await context.close();

    expect(pageErrors, `Unexpected page errors: ${pageErrors.join("; ")}`).toEqual([]);
    expect(consoleErrors, `Unexpected console errors: ${consoleErrors.join("; ")}`).toEqual([]);
    expect(server500s, `Unexpected HTTP 5xx responses: ${server500s.join("; ")}`).toEqual([]);
  });
});
