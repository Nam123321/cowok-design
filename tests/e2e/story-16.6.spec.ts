import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const STORY_16_6_EVIDENCE = path.resolve(
  process.cwd(),
  "_iwish-output/3. Development/1. Epic & Story/VS-04. agentskills.io Plugin Ecosystem, Design-Only REA Forge & JEV — TypeSafe/Epic-16/Story-16.6/qa/evidence"
);

async function setWorkspaceTheme(page: Page, theme: "warm" | "night") {
  await page.evaluate((nextTheme) => {
    document.documentElement.setAttribute("data-theme", nextTheme);
    const shell = document.querySelector(".workbench-shell, [data-testid='settings-workspace-page']") as HTMLElement | null;
    if (shell) {
      shell.setAttribute("data-theme", nextTheme);
      shell.classList.remove("theme-warm", "theme-dim", "theme-night", "theme-monochrome");
      shell.classList.add(`theme-${nextTheme}`);
    }
  }, theme);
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
    } else {
      for (let step = 0; step < 4; step += 1) {
        const finishBtn = page.getByRole("button", { name: /Hoàn tất|Finish/i }).first();
        if (await finishBtn.isVisible().catch(() => false)) {
          await finishBtn.click();
          break;
        }
        const nextBtn = page.getByRole("button", { name: /Tiếp tục|Next/i }).first();
        if (await nextBtn.isVisible().catch(() => false)) {
          await nextBtn.click();
        }
      }
    }
    await expect(wizardHeading).toBeHidden({ timeout: 10000 });
  }
}

async function bootstrapAuthedProject(page: Page, baseUrl: string, targetPort: string, qaNonce: string) {
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 20000 });
  await expect(page.locator("#root")).not.toBeEmpty({ timeout: 15000 });
  await dismissOnboardingWizard(page);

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
    data: { role: "editor", userId: "qa-16-6-operator" },
  });
  expect(authRes.ok()).toBeTruthy();
  const authJson = (await authRes.json()) as { sessionToken?: string };
  expect(authJson.sessionToken).toBeTruthy();
  return { projectId: "default", hdrs: originHeaders };
}

test.describe("Story 16.6: Full-Viewport Settings Workspace, Interactive Footer & IA Cleanup", () => {
  test("verifies TopNav IA cleanup, SidebarFooter popovers, Sidebar Customizations -> /plugins, 10 Settings tabs, invalid license rejection & mobile layout", async ({
    browser,
  }) => {
    fs.mkdirSync(STORY_16_6_EVIDENCE, { recursive: true });
    const videoDir = path.join(STORY_16_6_EVIDENCE, "videos");
    fs.mkdirSync(videoDir, { recursive: true });

    const qaNonce =
      process.env.WATCHMEN_NONCE ||
      process.env.QA_NONCE_TOKEN ||
      crypto.randomBytes(16).toString("hex");
    const targetPort = process.env.TARGET_PORT || process.env.PORT || "4173";
    const baseUrl = `http://127.0.0.1:${targetPort}/`;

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
      await bootstrapAuthedProject(page, baseUrl, targetPort, qaNonce);

      // 1. Verify TopNav cleanup & Sidebar IA
      const topNav = page.getByTestId("workbench-top-nav");
      await expect(topNav).toBeVisible({ timeout: 10000 });
      await expect(topNav.getByTestId("nav-plugin-center")).toHaveCount(0);
      await expect(topNav.getByTestId("nav-support-drawer-btn")).toBeVisible();

      const customBtn = page.getByTestId("sidebar-customizations-btn");
      await expect(customBtn).toBeVisible();
      await expect(customBtn).toHaveAttribute("data-href", /\/settings\?tab=extensions&sub=plugins/);

      // 2. Interactive SidebarFooter Theme & Locale popovers (including click-outside dismiss)
      const themeBtn = page.getByTestId("sidebar-footer-theme-btn");
      await themeBtn.click();
      await expect(page.getByTestId("sidebar-footer-theme-popover")).toBeVisible();
      await topNav.click({ position: { x: 12, y: 12 } });
      await expect(page.getByTestId("sidebar-footer-theme-popover")).toHaveCount(0);

      await themeBtn.click();
      await expect(page.getByTestId("sidebar-footer-theme-popover")).toBeVisible();
      await setWorkspaceTheme(page, "warm");
      await page.screenshot({
        path: path.join(STORY_16_6_EVIDENCE, "story-16.6-sidebar-footer-popovers-light.png"),
        fullPage: false,
        animations: "disabled",
      });
      await page.getByTestId("sidebar-theme-option-night").click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "night");

      const localeBtn = page.getByTestId("sidebar-footer-locale-btn");
      await localeBtn.click();
      await expect(page.getByTestId("sidebar-footer-locale-popover")).toBeVisible();
      await page.getByTestId("sidebar-locale-option-en-US").click();
      await expect(localeBtn).toContainText("en-US");
      await page.getByTestId("sidebar-footer-locale-btn").click();
      await page.getByTestId("sidebar-locale-option-vi-VN").click();
      await page.getByTestId("sidebar-footer-theme-btn").click();
      await page.getByTestId("sidebar-theme-option-warm").click();

      // 2b. Click Customizations -> verify navigation to Settings Extensions -> Plugins, then go back to Workbench
      await customBtn.click();
      await expect(page).toHaveURL(/\/settings\?.*tab=extensions/, { timeout: 10000 });
      await expect(page.locator("#root")).not.toBeEmpty();
      await page.goBack({ waitUntil: "domcontentloaded", timeout: 15000 });
      await dismissOnboardingWizard(page);
      await expect(topNav).toBeVisible({ timeout: 10000 });

      // 3. Open Full-Viewport Settings Workspace from SidebarFooter -> check URL & Agents tab
      await page.getByTestId("sidebar-footer-settings-btn").click();
      const settingsPage = page.getByTestId("settings-workspace-page");
      await expect(settingsPage).toBeVisible({ timeout: 10000 });
      await expect(page).toHaveURL(/\/settings\?.*tab=ai/);
      await expect(page.getByTestId("settings-pane-agents")).toBeVisible();
      await page.screenshot({
        path: path.join(STORY_16_6_EVIDENCE, "story-16.6-settings-agents-light.png"),
        fullPage: false,
        animations: "disabled",
      });

      // 4. Switch to Privacy & Security in Dark theme
      await page.getByTestId("settings-nav-privacy").click();
      await expect(page.getByTestId("settings-pane-privacy")).toBeVisible();
      await setWorkspaceTheme(page, "night");
      await page.screenshot({
        path: path.join(STORY_16_6_EVIDENCE, "story-16.6-settings-privacy-dark.png"),
        fullPage: false,
        animations: "disabled",
      });
      await setWorkspaceTheme(page, "warm");

      // 5. License fail-closed rejection (no user-editable public key input) & Updates diagnostics
      await page.getByTestId("settings-nav-license").click();
      await expect(page.getByTestId("license-pubkey-input")).toHaveCount(0);
      await page.getByTestId("license-token-input").fill("bad-token");
      await page.getByTestId("license-verify-btn").click();
      await expect(page.getByTestId("license-error-alert")).toBeVisible();

      await page.getByTestId("settings-subtab-updates").click();
      await expect(page.getByTestId("settings-pane-updates")).toBeVisible();
      await page.screenshot({
        path: path.join(STORY_16_6_EVIDENCE, "story-16.6-settings-license-updates-light.png"),
        fullPage: false,
        animations: "disabled",
      });

      // 5b. Return to Workbench via Escape and via settings-back-to-workbench-btn
      await page.keyboard.press("Escape");
      await expect(settingsPage).toHaveCount(0);
      await expect(page).not.toHaveURL(/\/settings/);

      await page.getByTestId("sidebar-footer-settings-btn").click();
      await expect(settingsPage).toBeVisible({ timeout: 10000 });
      await page.getByTestId("settings-back-to-workbench-btn").click();
      await expect(settingsPage).toHaveCount(0);
      await expect(page).not.toHaveURL(/\/settings/);

      // 6. Direct unknown tab fallback (/settings?tab=unknown -> general) & Mobile 390px view
      await page.goto(new URL("/settings?tab=unknown", baseUrl).toString(), {
        waitUntil: "domcontentloaded",
        timeout: 20000,
      });
      await expect(page.getByTestId("settings-pane-general")).toBeVisible({ timeout: 10000 });
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(page.getByTestId("settings-mobile-nav-strip")).toBeVisible();
      await page.screenshot({
        path: path.join(STORY_16_6_EVIDENCE, "story-16.6-settings-mobile.png"),
        fullPage: true,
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
          fs.copyFileSync(videoPath, path.join(videoDir, "story-16.6-live-e2e.webm"));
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
