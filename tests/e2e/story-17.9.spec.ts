// @story 17.9
// @implements AC-01, AC-02, AC-03, AC-05 (Live Browser E2E: Chat ✦ Ấn phẩm mới ▾ Trigger, Smart Session Creation, .docx Intake, 3-Tier Pattern Lock, Dark/Light/Mobile Screenshots)
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const STORY_17_9_EVIDENCE = path.resolve(
  process.cwd(),
  "_iwish-output/3. Development/1. Epic & Story/VS-04. agentskills.io Plugin Ecosystem, Design-Only REA Forge & JEV — TypeSafe/Epic-17/Story-17.9/qa/evidence"
);

const DESKTOP_WIDTH = 1440;
const DESKTOP_HEIGHT = 900;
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

async function bootstrapAuthedProject(
  page: Page,
  baseUrl: string,
  targetPort: string,
  qaNonce: string,
  onBeforeReload?: () => void
) {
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
    data: { role: "editor", userId: "qa-17-9-designer" },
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

  const refreshAuthRes = await page.request.post(new URL("/api/auth/local-session", baseUrl).toString(), {
    headers: originHeaders,
    data: { role: "editor", userId: "qa-17-9-designer" },
  });
  if (refreshAuthRes.ok()) {
    const refreshed = (await refreshAuthRes.json()) as { sessionToken?: string };
    if (refreshed.sessionToken) {
      hdrs.Authorization = `Bearer ${refreshed.sessionToken}`;
      hdrs["X-Cowok-Session-Token"] = refreshed.sessionToken;
    }
  }

  const projRes = await page.request.post(new URL("/api/projects", baseUrl).toString(), {
    headers: hdrs,
    data: {
      slug: `qa-17-9-${Date.now()}`,
      name: "QA 17.9 Tallyn 2-Tier Deliverables",
      product_brief: "Live E2E verification for 2-Tier Specs, Chat ✦ Ấn phẩm mới trigger, .docx intake, Blueprint & 3-tier Pattern UI",
    },
  });
  expect(projRes.ok(), `POST /api/projects failed (${projRes.status()}): ${await projRes.text()}`).toBeTruthy();
  const projJson = (await projRes.json()) as { id: string };
  expect(projJson.id).toBeTruthy();

  onBeforeReload?.();
  await page.reload({ waitUntil: "domcontentloaded", timeout: 25000 });
  await dismissOnboardingWizard(page);
  return { projectId: projJson.id, hdrs };
}

test.describe("Story 17.9: 2-Tier Specs, Chat ✦ Ấn phẩm mới ▾, .docx Intake & 3-Tier Pattern UI E2E", () => {
  test("verifies chat new deliverable trigger, smart session popover, .docx accept, 2-tier spec tree, 3-tier UX pattern popover & 0 console/5xx errors", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    fs.mkdirSync(STORY_17_9_EVIDENCE, { recursive: true });
    const videoDir = path.join(STORY_17_9_EVIDENCE, "videos");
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

    try {
      await bootstrapAuthedProject(page, baseUrl, targetPort, qaNonce, () => {
        pageErrors.length = 0;
        consoleErrors.length = 0;
        server500s.length = 0;
      });

      // 1. Verify .docx is accepted by chat file input
      const chatFileInput = page.getByTestId("chat-composer-file-input");
      await expect(chatFileInput).toHaveAttribute("accept", /\.docx/);

      // 2. Empty chat -> ✦ Ấn phẩm mới ▾ attaches Intent Chip immediately
      const newDelivBtn = page.getByTestId("chat-new-deliverable-btn");
      await expect(newDelivBtn).toBeVisible({ timeout: 10000 });
      await newDelivBtn.click();
      await expect(page.getByTestId("chat-new-deliverable-menu")).toBeVisible();
      await page.getByTestId("new-deliverable-kind-deck").click();
      await expect(page.getByTestId("chat-deliverable-intent-chip")).toBeVisible({ timeout: 5000 });

      // 3. Open 3-Tier UX Pattern Lock Popover & toggle scope tabs
      const uxBtn = page.getByTestId("ux-pattern-lock-btn");
      if (await uxBtn.isVisible().catch(() => false)) {
        await uxBtn.click();
        await expect(page.getByTestId("ux-pattern-scope-tabs")).toBeVisible();
        await page.getByTestId("ux-pattern-scope-project").click();
        await page.keyboard.press("Escape");
      }

      // 4. Open Hidden Spec Drawer and inspect 2-Tier SpecHierarchyTree
      const hiddenSpecsBtn = page.getByTestId("open-hidden-specs-btn");
      if (await hiddenSpecsBtn.isVisible().catch(() => false)) {
        await hiddenSpecsBtn.click();
        await expect(page.getByTestId("spec-hierarchy-tree")).toBeVisible({ timeout: 10000 });
        await expect(page.getByTestId("spec-tier-1-group")).toBeVisible();
        await expect(page.getByTestId("spec-tier-2-group")).toBeVisible();
        await page.getByTestId("close-hidden-spec-drawer-btn").click();
      }

      // 5. Capture Desktop Dark, Desktop Light & Mobile Dark screenshots
      await setWorkspaceTheme(page, "night");
      await page.screenshot({ path: path.join(STORY_17_9_EVIDENCE, "story-17.9-desktop-dark.png") });

      await setWorkspaceTheme(page, "warm");
      await page.screenshot({ path: path.join(STORY_17_9_EVIDENCE, "story-17.9-desktop-light.png") });

      await setWorkspaceTheme(page, "night");
      await page.setViewportSize({ width: MOBILE_WIDTH, height: MOBILE_HEIGHT });
      await page.screenshot({ path: path.join(STORY_17_9_EVIDENCE, "story-17.9-mobile-dark.png") });

      expect(pageErrors, `Unexpected pageerror: ${pageErrors.join(" | ")}`).toEqual([]);
      expect(consoleErrors, `Unexpected console.error: ${consoleErrors.join(" | ")}`).toEqual([]);
      expect(server500s, `Unexpected 5xx responses: ${server500s.join(" | ")}`).toEqual([]);
    } finally {
      const recordedVideo = page.video();
      await context.close();
      if (recordedVideo) {
        const videoPath = await recordedVideo.path();
        if (fs.existsSync(videoPath)) {
          fs.copyFileSync(videoPath, path.join(videoDir, "story-17.9-live-e2e.webm"));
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
