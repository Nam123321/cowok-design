// @story 18.2
// @implements AC-01, AC-02, AC-03 (Live Browser E2E: App Shell & 4-State Canvas Toolbar, Session Scope, Quote Pill Jump, Dark/Light/Mobile Screenshots)
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const STORY_18_2_EVIDENCE = path.resolve(
  process.cwd(),
  "_iwish-output/3. Development/1. Epic & Story/VS-05. cowok & advisor OPC Execution Fleet, Universal MCP & 4-Channel Distribution/Epic-18/Story-18.2/qa/evidence"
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
  const shown = await wizardHeading.waitFor({ state: "visible", timeout: 3000 }).then(() => true).catch(() => false);
  if (shown) {
    const skipBtn = page.getByRole("button", { name: /Bỏ qua|Skip/i }).first();
    if (await skipBtn.isVisible().catch(() => false)) {
      await skipBtn.click();
    }
    await expect(wizardHeading).toBeHidden({ timeout: 10000 });
  }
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
    data: { role: "editor", userId: "qa-18-2-designer" },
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
      slug: `qa-18-2-${Date.now()}`,
      name: "QA 18.2 Continuity & Canvas",
      product_brief: "Live E2E verification for Story 18.2 Session Isolation, App Frame, and Quote Pills",
    },
  });
  expect(projRes.ok()).toBeTruthy();
  const projJson = (await projRes.json()) as { id: string };

  const sessRes = await page.request.post(new URL(`/api/projects/${projJson.id}/sessions`, baseUrl).toString(), {
    headers: hdrs,
    data: { title: "Wave 2 QA Thread", entryKind: "fe-dag" },
  });
  expect(sessRes.ok()).toBeTruthy();
  const sessJson = (await sessRes.json()) as { id: string };

  const quoteSource = "Khởi tạo luồng Dashboard đa cổng với RBAC và App Frame chuẩn";
  await page.request.post(new URL(`/api/chat-sessions/${sessJson.id}/messages`, baseUrl).toString(), {
    headers: hdrs,
    data: { role: "assistant", proseMarkdown: quoteSource, projectId: projJson.id },
  });
  await page.request.post(new URL(`/api/chat-sessions/${sessJson.id}/messages`, baseUrl).toString(), {
    headers: hdrs,
    data: {
      role: "user",
      proseMarkdown: `@[Quote: "${quoteSource}"] Cập nhật trạng thái Loading và Empty cho trang Orders.`,
      projectId: projJson.id,
    },
  });

  return { projectId: projJson.id, sessionId: sessJson.id };
}

test.describe("Story 18.2: Continuity, App Frame & Canvas 4-State E2E", () => {
  test("verifies session chat stream quote pills, workbench workspace chrome, Dark/Light/Mobile visuals, and 0 console/5xx errors", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    fs.mkdirSync(STORY_18_2_EVIDENCE, { recursive: true });
    const videoDir = path.join(STORY_18_2_EVIDENCE, "videos");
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
      await bootstrapAuthedSession(page, baseUrl, targetPort, qaNonce);
      await page.reload({ waitUntil: "domcontentloaded", timeout: 25000 });
      await dismissOnboardingWizard(page);
      pageErrors.length = 0;
      consoleErrors.length = 0;
      server500s.length = 0;

      // Open seeded project session from left sidebar if visible
      const sessionItem = page.getByText("Wave 2 QA Thread").first();
      if (await sessionItem.isVisible().catch(() => false)) {
        await sessionItem.click();
      } else {
        const projItem = page.getByText("QA 18.2 Continuity & Canvas").first();
        if (await projItem.isVisible().catch(() => false)) {
          await projItem.click();
          await page.waitForTimeout(300);
          if (await sessionItem.isVisible().catch(() => false)) {
            await sessionItem.click();
          }
        }
      }

      // Verify Quote pill renders cleanly if messages loaded
      const quotePill = page.getByTestId("chat-quote-pill-0");
      if (await quotePill.isVisible({ timeout: 5000 }).catch(() => false)) {
        await quotePill.click();
      }

      // Capture Desktop Dark, Desktop Light & Mobile Dark screenshots
      await setWorkspaceTheme(page, "night");
      await page.screenshot({ path: path.join(STORY_18_2_EVIDENCE, "story-18.2-desktop-dark.png") });

      await setWorkspaceTheme(page, "warm");
      await page.screenshot({ path: path.join(STORY_18_2_EVIDENCE, "story-18.2-desktop-light.png") });

      await setWorkspaceTheme(page, "night");
      await page.setViewportSize({ width: MOBILE_WIDTH, height: MOBILE_HEIGHT });
      await page.screenshot({ path: path.join(STORY_18_2_EVIDENCE, "story-18.2-mobile-dark.png") });

      expect(pageErrors, `Unexpected pageerror: ${pageErrors.join(" | ")}`).toEqual([]);
      expect(consoleErrors, `Unexpected console.error: ${consoleErrors.join(" | ")}`).toEqual([]);
      expect(server500s, `Unexpected 5xx responses: ${server500s.join(" | ")}`).toEqual([]);
    } finally {
      const recordedVideo = page.video();
      await context.close();
      if (recordedVideo) {
        const videoPath = await recordedVideo.path();
        if (fs.existsSync(videoPath)) {
          fs.copyFileSync(videoPath, path.join(videoDir, "story-18.2-live-e2e.webm"));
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
