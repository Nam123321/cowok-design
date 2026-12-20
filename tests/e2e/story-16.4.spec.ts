import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const STORY_16_4_EVIDENCE = path.resolve(
  process.cwd(),
  "_iwish-output/3. Development/1. Epic & Story/VS-04. agentskills.io Plugin Ecosystem, Design-Only REA Forge & JEV — TypeSafe/Epic-16/Story-16.4/qa/evidence"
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
    data: { role: "editor", userId: "qa-16-4-operator" },
  });
  expect(authRes.ok()).toBeTruthy();
  const authJson = (await authRes.json()) as { sessionToken?: string };
  expect(authJson.sessionToken).toBeTruthy();

  const hdrs: Record<string, string> = {
    ...originHeaders,
    ...(authJson.sessionToken ? { "X-Cowok-Session-Token": authJson.sessionToken } : {}),
  };

  const projRes = await page.request.post(new URL("/api/projects", baseUrl).toString(), {
    headers: hdrs,
    data: {
      slug: `qa-16-4-${Date.now()}`,
      name: "QA 16.4 Governance & Lessons Project",
      product_brief: "Live E2E verification for Story 16.4 3-tier governance & Lesson Library",
    },
  });
  expect(projRes.ok()).toBeTruthy();
  const projJson = (await projRes.json()) as { id: string };
  expect(projJson.id).toBeTruthy();
  return { projectId: projJson.id, hdrs };
}

test.describe("Story 16.4: 3-Tier Registry Governance & User Lesson Library E2E", () => {
  test("verifies craft/lessons API, Zone 1 SHA invariance across sceneview-web opt-in, hyperframes fallback, LessonLibraryPanel, Dark/Light & Mobile views", async ({
    browser,
  }) => {
    fs.mkdirSync(STORY_16_4_EVIDENCE, { recursive: true });
    const videoDir = path.join(STORY_16_4_EVIDENCE, "videos");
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
      const { projectId, hdrs } = await bootstrapAuthedProject(page, baseUrl, targetPort, qaNonce);

      // 1. Live HTTP contracts: craft lessons, traversal block, Zone 1 invariance
      const lessonsRes = await page.request.get(
        new URL("/api/v1/craft/lessons", baseUrl).toString(),
        { headers: hdrs }
      );
      expect(lessonsRes.status()).toBe(200);
      const lessonsJson = (await lessonsRes.json()) as {
        ok: boolean;
        data: { lessons: Array<{ slug: string; stageAffinity: string }>; tier1IndexSha256: string };
      };
      expect(lessonsJson.ok).toBe(true);
      expect(lessonsJson.data.lessons.length).toBeGreaterThanOrEqual(15);
      const firstLesson = lessonsJson.data.lessons[0];

      const traversalRes = await page.request.get(
        new URL("/api/v1/craft/lessons/..%2F..%2Fetc%2Fpasswd", baseUrl).toString(),
        { headers: hdrs }
      );
      expect([400, 404]).toContain(traversalRes.status());

      const catOffRes = await page.request.get(
        new URL(
          `/api/v1/skills/catalog?projectId=${encodeURIComponent(projectId)}&includeSceneviewWeb=false`,
          baseUrl
        ).toString(),
        { headers: hdrs }
      );
      expect(catOffRes.status()).toBe(200);
      const catOff = (await catOffRes.json()) as {
        ok: boolean;
        data: {
          tier1IndexSha256: string;
          optionalPeers?: Array<{ packId: string; defaultOptIn: boolean; optInEnabled: boolean }>;
        };
      };
      const catOnRes = await page.request.get(
        new URL(
          `/api/v1/skills/catalog?projectId=${encodeURIComponent(projectId)}&includeSceneviewWeb=true`,
          baseUrl
        ).toString(),
        { headers: hdrs }
      );
      expect(catOnRes.status()).toBe(200);
      const catOn = (await catOnRes.json()) as {
        ok: boolean;
        data: {
          tier1IndexSha256: string;
          optionalPeers?: Array<{ packId: string; defaultOptIn: boolean; optInEnabled: boolean }>;
        };
      };
      expect(catOff.ok).toBe(true);
      expect(catOn.ok).toBe(true);
      expect(catOff.data.tier1IndexSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(catOn.data.tier1IndexSha256).toBe(catOff.data.tier1IndexSha256);
      const svOff = catOff.data.optionalPeers?.find((p) => p.packId === "sceneview-web");
      expect(svOff).toBeTruthy();
      expect(svOff?.defaultOptIn).toBe(false);
      expect(svOff?.optInEnabled).toBe(false);

      // 2. Navigate to unified Settings Extensions -> Plugins tab -> verify ExternalGovernancePanel
      await page.goto(
        new URL(`/plugins?projectId=${encodeURIComponent(projectId)}&tab=plugins`, baseUrl).toString(),
        { waitUntil: "domcontentloaded", timeout: 20000 }
      );
      await expect(page.getByTestId("external-governance-panel")).toBeVisible({ timeout: 15000 });
      await expect(page.getByTestId("plugin-governance-tier-badge").first()).toBeVisible();
      const initialZone1Text = await page.getByTestId("governance-zone1-hash").textContent();

      const fallbackBanner = page.getByTestId("hyperframes-peer-fallback-banner");
      if (await fallbackBanner.isVisible().catch(() => false)) {
        await expect(fallbackBanner).toContainText("hyperframes CLI missing — using CSS/DOM storyboard fallback");
      }

      const sceneviewToggle = page.getByTestId("sceneview-web-optin-toggle");
      await expect(sceneviewToggle).not.toBeChecked();
      await sceneviewToggle.check();
      await expect(sceneviewToggle).toBeChecked();
      await expect(page.getByTestId("governance-zone1-hash")).toHaveText(initialZone1Text || "");

      await setWorkspaceTheme(page, "warm");
      await page.screenshot({
        path: path.join(STORY_16_4_EVIDENCE, "story-16.4-governance-desktop-light.png"),
        fullPage: false,
        animations: "disabled",
      });

      // 3. Switch to Lesson Library sub-tab -> filter, open RightDrawer, pin to Zone 2, Escape close
      await page.getByTestId("settings-subtab-lessons").click();
      await expect(page.getByTestId("lesson-library-panel")).toBeVisible({ timeout: 15000 });
      await expect(page.getByTestId("lesson-library-filter-bar")).toBeVisible();
      const zone1HashBeforePin = await page.getByTestId("lesson-library-zone1-hash").textContent();

      await page.getByTestId("lesson-library-search-input").fill(firstLesson.slug.slice(0, 6));
      const openBtn = page.getByTestId(`lesson-open-btn-${firstLesson.slug}`);
      await expect(openBtn).toBeVisible({ timeout: 10000 });

      await setWorkspaceTheme(page, "warm");
      await page.screenshot({
        path: path.join(STORY_16_4_EVIDENCE, "story-16.4-lessons-desktop-light.png"),
        fullPage: true,
        animations: "disabled",
      });
      await setWorkspaceTheme(page, "night");
      await page.screenshot({
        path: path.join(STORY_16_4_EVIDENCE, "story-16.4-lessons-desktop-dark.png"),
        fullPage: true,
        animations: "disabled",
      });
      await setWorkspaceTheme(page, "warm");

      await openBtn.click();
      const drawer = page.getByTestId("lesson-reader-drawer");
      await expect(drawer).toBeVisible({ timeout: 10000 });
      await page.getByTestId("lesson-library-pin-zone2-btn").click();
      await expect(page.getByTestId("lesson-library-zone2-pinned")).toBeVisible({ timeout: 10000 });
      await expect(page.getByTestId("lesson-library-zone1-hash")).toHaveText(zone1HashBeforePin || "");

      await page.screenshot({
        path: path.join(STORY_16_4_EVIDENCE, "story-16.4-lesson-drawer-light.png"),
        fullPage: false,
        animations: "disabled",
      });

      await page.keyboard.press("Escape");
      await expect(drawer).toBeHidden({ timeout: 5000 });

      // 4. Mobile 390x844 screenshot
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({
        path: path.join(STORY_16_4_EVIDENCE, "story-16.4-lessons-mobile.png"),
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
          fs.copyFileSync(videoPath, path.join(videoDir, "story-16.4-live-e2e.webm"));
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
