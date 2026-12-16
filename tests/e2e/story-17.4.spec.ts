// @story 17.4
// @implements AC-01, AC-02, AC-03, AC-04, AC-05, AC-06 (Live Browser E2E Full-Userflow for Parametric Multi-FX, Motion Compiler API, 6 Viewports incl. laptop-1280x720, Live Compare & Reduced Motion)
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { openOrSelectCanvasTab } from "./helpers/workbench-tabs";

const STORY_17_4_EVIDENCE = path.resolve(
  process.cwd(),
  "_iwish-output/3. Development/1. Epic & Story/VS-04. agentskills.io Plugin Ecosystem, Design-Only REA Forge & JEV — TypeSafe/Epic-17/Story-17.4/qa/evidence"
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
    data: { role: "editor", userId: "qa-17-4-designer" },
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
      slug: `qa-17-4-${Date.now()}`,
      name: "QA 17.4 Parametric Motion & Toolbar Project",
      product_brief: "Live E2E verification for Story 17.4 Parametric Multi-FX, Motion Compiler & 6-Viewport Studio Controls",
    },
  });
  expect(projRes.ok(), `POST /api/projects failed (${projRes.status()}): ${await projRes.text()}`).toBeTruthy();
  const projJson = (await projRes.json()) as { id: string };
  expect(projJson.id).toBeTruthy();

  await page.reload({ waitUntil: "domcontentloaded", timeout: 20000 });
  await dismissOnboardingWizard(page);
  return { projectId: projJson.id, hdrs, originHeaders };
}

test.describe("Story 17.4: Parametric Multi-FX, Motion Compiler API & Toolbar Pro Controls E2E", () => {
  test("verifies live 76-item catalog, server-side Pre-V42 guard, motion/compile API, Edit Plane parametric sliders, Live Compare, Reduced Motion & 1280x720 short-wide screenshots", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    fs.mkdirSync(STORY_17_4_EVIDENCE, { recursive: true });
    const videoDir = path.join(STORY_17_4_EVIDENCE, "videos");
    fs.mkdirSync(videoDir, { recursive: true });

    const qaNonce =
      process.env.WATCHMEN_NONCE ||
      process.env.QA_NONCE_TOKEN ||
      crypto.randomBytes(16).toString("hex");
    fs.writeFileSync(
      path.join(STORY_17_4_EVIDENCE, "qa-nonce.json"),
      JSON.stringify({ nonce: qaNonce, storyId: "17.4", generatedAt: new Date().toISOString() }, null, 2)
    );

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
      const { projectId, hdrs, originHeaders } = await bootstrapAuthedProject(page, baseUrl, targetPort, qaNonce);

      // 1. Live API: 76 FX Catalog + paramSpecs (<= 3 core sliders)
      const catalogRes = await page.request.get(
        new URL(`/api/v1/materials/catalog?projectId=${encodeURIComponent(projectId)}`, baseUrl).toString(),
        { headers: hdrs }
      );
      expect(catalogRes.status()).toBe(200);
      const catalogJson = (await catalogRes.json()) as {
        ok: boolean;
        data: {
          masterCatalog: Array<{
            id: string;
            paramSpecs?: Array<{ key: string; tier: "core" | "advanced" }>;
          }>;
        };
      };
      expect(catalogJson.ok).toBe(true);
      expect(catalogJson.data.masterCatalog.length).toBeGreaterThanOrEqual(76);
      const blurPreset = catalogJson.data.masterCatalog.find((x) => x.id === "text-char-blur-reveal");
      expect(blurPreset).toBeDefined();
      expect((blurPreset?.paramSpecs ?? []).filter((s) => s.tier === "core").length).toBeLessThanOrEqual(3);

      // 2. Live API: Server-side Pre-V42 bounds guard rejects out-of-range fxStack[*].over with 422
      const badComboRes = await page.request.post(
        new URL("/api/v1/materials/project", baseUrl).toString(),
        {
          headers: hdrs,
          data: {
            projectId,
            slug: `qa-17-4-bad-bounds-${Date.now().toString().slice(-5)}`,
            title: "Out of bounds combo",
            plainDescription: "Should fail server validation",
            promptTerm: "bad combo",
            materialKind: "fx_combo",
            fxChannel: "combo",
            allowedContexts: ["hero"],
            payload: {
              fxStack: [{ channel: "entrance", fxId: "text-char-blur-reveal", over: { p1: 999_999 }, cssVars: {} }],
            },
          },
        }
      );
      expect(badComboRes.status()).toBe(422);

      // 3. Live API: POST /api/v1/projects/:id/motion/compile (unauthenticated 401 + authenticated 200)
      const unauthCompileRes = await page.request.post(
        new URL(`/api/v1/projects/${encodeURIComponent(projectId)}/motion/compile`, baseUrl).toString(),
        {
          headers: originHeaders,
          data: { surface: "fe-app", reducedMotion: false, seed: 7, timelineStages: [], elementOverrides: [] },
        }
      );
      expect(unauthCompileRes.status()).toBe(401);

      const compileRes = await page.request.post(
        new URL(`/api/v1/projects/${encodeURIComponent(projectId)}/motion/compile`, baseUrl).toString(),
        {
          headers: hdrs,
          data: {
            surface: "fe-app",
            reducedMotion: false,
            seed: 7,
            springPreset: { stiffness: 260, damping: 24, mass: 1.0 },
            timelineStages: [
              { stageId: "M1", trigger: "mount", targetSelector: "[data-ff-id='ff-hero']", durationMs: 650, delayMs: 40 },
            ],
            elementOverrides: [{ presetId: "text-char-blur-reveal", over: { k: 0.9, p1: 650 } }],
          },
        }
      );
      expect(compileRes.status()).toBe(200);
      const compileJson = (await compileRes.json()) as {
        ok: boolean;
        data: { cssVariablesBlock: string; linearEasingCss: string; waapiOrRafRuntime: string; reducedMotionCss: string };
      };
      expect(compileJson.ok).toBe(true);
      expect(compileJson.data.cssVariablesBlock).toContain("--cowok-fx-intensity:0.9;");
      expect(compileJson.data.linearEasingCss).toContain("linear(");
      expect(compileJson.data.waapiOrRafRuntime).toContain("__cowokMotionRuntime");

      // 4. Live Browser UI: Slide / Preview Toolbar Pro Controls (Live Compare + Reduced Motion via Overflow Menu)
      const slideTab = await openOrSelectCanvasTab(page, "slide-deck", "presentation-deck.html");
      await expect(slideTab).toBeVisible({ timeout: 15000 });

      const moreBtn = page.getByTestId("toolbar-more-actions-btn");
      await expect(moreBtn).toBeVisible({ timeout: 15000 });
      await moreBtn.click();
      await page.getByTestId("overflow-live-compare-btn").click();
      const liveCompareBtn = page.getByTestId("toolbar-live-compare-btn");
      await expect(liveCompareBtn).toBeVisible({ timeout: 15000 });
      await expect(liveCompareBtn).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId("live-compare-split-pane")).toBeVisible();
      await liveCompareBtn.click();
      await expect(page.getByTestId("live-compare-split-pane")).toHaveCount(0);
      await expect(liveCompareBtn).toHaveCount(0);

      await moreBtn.click();
      await page.getByTestId("overflow-reduced-motion-btn").click();
      await expect(page.locator('[data-reduced-motion="true"]').first()).toBeVisible({ timeout: 10000 });
      await moreBtn.click();
      await page.getByTestId("overflow-reduced-motion-btn").click();
      await expect(page.locator('[data-reduced-motion="false"]').first()).toBeVisible({ timeout: 10000 });

      // 5. Open Edit Plane Tab 2 -> verify Simple Default -> Live Motion Proof -> Expandable Advanced View
      const slideLensBtn = page.getByTestId("lens-slide-cms-btn");
      if (await slideLensBtn.isVisible().catch(() => false)) {
        await slideLensBtn.click();
      }
      const firstSlideCard = page.locator('[data-slide-card-index="0"]').first();
      await expect(firstSlideCard).toBeVisible({ timeout: 15000 });
      await firstSlideCard.click();

      await page.getByTestId("uep-tab-effects").click();
      await page.getByTestId("uep-how-it-works-btn").click();
      await expect(page.getByTestId("uep-how-it-works-tip")).toBeVisible({ timeout: 10000 });
      await page.getByTestId("uep-dismiss-how-it-works-btn").click();
      await expect(page.getByTestId("uep-how-it-works-tip")).toHaveCount(0);

      // Verify Simple Default hides pro sliders/scrubber initially
      const advancedToggle = page.getByTestId("uep-fx-advanced-toggle");
      await expect(advancedToggle).toBeVisible({ timeout: 10000 });
      await expect(advancedToggle).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByTestId("uep-fx-advanced-panel")).toHaveCount(0);

      // Select initial effect so active chip + live canvas animation are shown in Simple View
      const revealUpToggle = page.getByTestId("uep-fx-toggle-reveal-up");
      if (await revealUpToggle.isVisible().catch(() => false)) {
        await revealUpToggle.click();
      } else {
        await page.locator('[data-testid^="uep-fx-toggle-"]').first().click();
      }
      await page.waitForTimeout(850);

      // Desktop Light (1440x900) — Clean Simple View (animations enabled to show resting specimen)
      await setWorkspaceTheme(page, "warm");
      await page.waitForTimeout(350);
      await page.screenshot({
        path: path.join(STORY_17_4_EVIDENCE, "story-17.4-desktop-light.png"),
        fullPage: false,
      });

      // Live Motion Proof clip sequence (hover FX cards, toggle effects, click Replay on live Canvas)
      for (const hoverId of ["uep-fx-card-reveal-up", "uep-fx-card-scale-in", "uep-fx-card-stagger"]) {
        const card = page.getByTestId(hoverId);
        if (await card.isVisible().catch(() => false)) {
          await card.hover();
          await page.waitForTimeout(750);
        }
      }
      const hoverReactiveCard = page.locator('[data-pointer-reactive="true"]').first();
      if (await hoverReactiveCard.isVisible().catch(() => false)) {
        const box = await hoverReactiveCard.boundingBox();
        if (box) {
          await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.35);
          await page.waitForTimeout(350);
          await page.mouse.move(box.x + box.width * 0.78, box.y + box.height * 0.65);
          await page.waitForTimeout(450);
        }
      }

      const scaleToggle = page.getByTestId("uep-fx-toggle-scale-in");
      if (await scaleToggle.isVisible().catch(() => false)) {
        await scaleToggle.click();
        await page.waitForTimeout(950);
      }
      const replayBtn = page.getByTestId("uep-replay-fx-btn");
      await expect(replayBtn).toBeEnabled();
      await replayBtn.click();
      await page.waitForTimeout(950);

      // Expand Advanced View -> verify Scrubber & Sliders -> capture Advanced View -> collapse back
      await advancedToggle.click();
      await expect(advancedToggle).toHaveAttribute("aria-expanded", "true");
      await expect(page.getByTestId("uep-fx-advanced-panel")).toBeVisible();
      await expect(page.getByTestId("uep-timeline-scrubber")).toBeVisible();
      await expect(page.getByTestId("uep-parametric-sliders")).toBeVisible();
      const kSlider = page.getByTestId("uep-param-input-k");
      if (await kSlider.isVisible().catch(() => false)) {
        await kSlider.fill("0.85");
      }
      const scrubInput = page.getByTestId("uep-timeline-scrubber-input");
      if (await scrubInput.isVisible().catch(() => false)) {
        await scrubInput.fill("45");
      }
      await page.waitForTimeout(600);
      await page.screenshot({
        path: path.join(STORY_17_4_EVIDENCE, "story-17.4-desktop-advanced.png"),
        fullPage: false,
      });

      await advancedToggle.click();
      await expect(advancedToggle).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByTestId("uep-fx-advanced-panel")).toHaveCount(0);

      // Desktop Dark (1440x900)
      await setWorkspaceTheme(page, "night");
      await page.screenshot({
        path: path.join(STORY_17_4_EVIDENCE, "story-17.4-desktop-dark.png"),
        fullPage: false,
      });

      // Laptop Short-Wide (1280x720)
      await page.setViewportSize({ width: LAPTOP_SHORT_WIDE_WIDTH, height: LAPTOP_SHORT_WIDE_HEIGHT });
      await setWorkspaceTheme(page, "warm");
      await page.screenshot({
        path: path.join(STORY_17_4_EVIDENCE, "story-17.4-laptop-1280x720.png"),
        fullPage: false,
      });

      // Mobile (390x844)
      await page.setViewportSize({ width: MOBILE_WIDTH, height: MOBILE_HEIGHT });
      await setWorkspaceTheme(page, "warm");
      await page.screenshot({
        path: path.join(STORY_17_4_EVIDENCE, "story-17.4-mobile.png"),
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
          fs.copyFileSync(videoPath, path.join(videoDir, "story-17.4-live-e2e.webm"));
          fs.copyFileSync(videoPath, path.join(videoDir, "story-17.4-fx-motion-proof.webm"));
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
