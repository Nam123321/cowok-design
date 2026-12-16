// @story 17.8
// @implements AC-05, AC-06, AC-07 (Live Browser E2E: Conditional 3D Preview, PA 1 Same-Origin Live Proxy + React Fiber Bridge, SSRF Rejection, 1-Context WebGL2 Edit Studio, Dark/Light/Mobile Screenshots)
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { ensureLiveUserflowScreenOnStage, openOrSelectCanvasTab } from "./helpers/workbench-tabs";

const STORY_17_8_EVIDENCE = path.resolve(
  process.cwd(),
  "_iwish-output/3. Development/1. Epic & Story/VS-04. agentskills.io Plugin Ecosystem, Design-Only REA Forge & JEV — TypeSafe/Epic-17/Story-17.8/qa/evidence"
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
    data: { role: "editor", userId: "qa-17-8-designer" },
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

  // If the request above lazily spawned harness-daemon and created `.cowok-design/daemon.lock`,
  // refresh the session token so it is HMAC-signed with the active daemon nonce.
  const refreshAuthRes = await page.request.post(new URL("/api/auth/local-session", baseUrl).toString(), {
    headers: originHeaders,
    data: { role: "editor", userId: "qa-17-8-designer" },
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
      slug: `qa-17-8-${Date.now()}`,
      name: "QA 17.8 Live 3D Proxy & WebGL Studio",
      product_brief: "Live E2E verification for conditional 3D Preview, PA 1 same-origin proxy, React Fiber bridge & 1-context WebGL2 studio",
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

const SAMPLE_3D_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Orbital Lens 3D</title><link rel="icon" href="data:,"></head>
<body style="margin:0;background:#0a0d16;color:#f3f6ff;font-family:sans-serif">
  <main style="padding:24px">
    <h1 id="hero-3d-title" data-ff-id="hero-3d-title">Orbital Refraction Stage</h1>
    <button id="orbit-cta" type="button" aria-expanded="false" aria-controls="orbit-panel">Pulse Lens</button>
    <div id="orbit-panel" hidden style="margin-top:8px;padding:8px;border:1px solid #334155">Orbital Telemetry Active</div>
    <canvas id="stage3d" width="420" height="200" style="display:block;margin-top:12px;border:1px solid #334155"></canvas>
  </main>
  <script>
    const btn = document.getElementById('orbit-cta');
    const panel = document.getElementById('orbit-panel');
    if (btn && panel) {
      btn.addEventListener('click', () => {
        const next = btn.getAttribute('aria-expanded') !== 'true';
        btn.setAttribute('aria-expanded', String(next));
        panel.hidden = !next;
      });
    }
    const gl = document.getElementById('stage3d').getContext('webgl2') || document.getElementById('stage3d').getContext('webgl');
    if (gl) { gl.clearColor(0.24, 0.42, 0.94, 1.0); gl.clear(gl.COLOR_BUFFER_BIT); }
  </script>
</body>
</html>`;

test.describe("Story 17.8: Live 3D Proxy, React Fiber Bridge & 1-Context WebGL2 Studio E2E", () => {
  test("verifies same-origin proxy BFF APIs, conditional 3D Preview button, React Fiber selection, WebGL2 Edit Studio stage & 0 errors", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    fs.mkdirSync(STORY_17_8_EVIDENCE, { recursive: true });
    const videoDir = path.join(STORY_17_8_EVIDENCE, "videos");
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
      const { projectId, hdrs } = await bootstrapAuthedProject(page, baseUrl, targetPort, qaNonce, () => {
        pageErrors.length = 0;
        consoleErrors.length = 0;
        server500s.length = 0;
      });

      // 1. Live BFF API Proof: detect-3d -> live-preview/start -> same-origin GET proxy -> verify-live -> stop
      const detect2dRes = await page.request.post(
        new URL(`/api/v1/projects/${encodeURIComponent(projectId)}/screens/hero/detect-3d`, baseUrl).toString(),
        { headers: hdrs, data: { html: "<div>Static 2D Card</div>" } }
      );
      expect(detect2dRes.status()).toBe(200);
      expect((await detect2dRes.json()).has3dFx).toBe(false);

      const detect3dRes = await page.request.post(
        new URL(`/api/v1/projects/${encodeURIComponent(projectId)}/screens/hero/detect-3d`, baseUrl).toString(),
        { headers: hdrs, data: { html: SAMPLE_3D_HTML } }
      );
      expect(detect3dRes.status()).toBe(200);
      expect((await detect3dRes.json()).has3dFx).toBe(true);

      // Reject prohibited FalkorDB port 6390 via API
      const badPortRes = await page.request.post(
        new URL(`/api/v1/projects/${encodeURIComponent(projectId)}/screens/hero/live-preview/start`, baseUrl).toString(),
        { headers: hdrs, data: { externalTargetUrl: "http://127.0.0.1:6390/" } }
      );
      expect(badPortRes.status()).toBe(400);

      const startRes = await page.request.post(
        new URL(`/api/v1/projects/${encodeURIComponent(projectId)}/screens/hero/live-preview/start`, baseUrl).toString(),
        { headers: hdrs, data: { html: SAMPLE_3D_HTML, openInBrowser: false } }
      );
      expect(startRes.status()).toBe(200);
      const startJson = (await startRes.json()) as { sessionId: string; previewUrl: string; bridgeSecret: string };
      expect(startJson.previewUrl).toBe(`/api/v1/live-preview/${startJson.sessionId}/`);

      const proxiedGet = await page.request.get(new URL(startJson.previewUrl, baseUrl).toString());
      expect(proxiedGet.status()).toBe(200);
      const proxiedHtml = await proxiedGet.text();
      expect(proxiedHtml).toContain(`data-cowok-fiber-inspector="true"`);
      expect(proxiedHtml).toContain(`<base href="/api/v1/live-preview/${startJson.sessionId}/">`);
      expect(proxiedHtml).not.toContain("postMessage(msg,'*')");

      const verifyRes = await page.request.post(
        new URL(`/api/v1/projects/${encodeURIComponent(projectId)}/screens/hero/verify-live`, baseUrl).toString(),
        { headers: hdrs, data: { previewUrl: startJson.previewUrl } }
      );
      expect(verifyRes.status()).toBe(200);
      const verifyJson = (await verifyRes.json()) as {
        status: string;
        shannonEntropy: number;
        message?: string;
        consoleErrors?: string[];
        buttonChecksTotal?: number;
        buttonChecksPassed?: number;
      };
      expect(
        ["PASS", "BROWSER_BINARY_MISSING"],
        `verifySummary=${JSON.stringify({
          status: verifyJson.status,
          message: verifyJson.message,
          consoleErrors: verifyJson.consoleErrors,
          buttonChecksTotal: verifyJson.buttonChecksTotal,
          buttonChecksPassed: verifyJson.buttonChecksPassed,
        })}`
      ).toContain(verifyJson.status);

      const stopRes = await page.request.delete(
        new URL(`/api/v1/projects/${encodeURIComponent(projectId)}/screens/hero/live-preview/stop`, baseUrl).toString(),
        { headers: hdrs }
      );
      expect(stopRes.status()).toBe(200);

      // 2. Canvas UI: hidden when 2D -> appears after WebGL2 HTML -> inline live proxy + inspect -> Back to 2D
      const openInlineEditor = async () => {
        const directBtn = page.getByTestId("canvas-mode-inline-editor");
        if (await directBtn.isVisible().catch(() => false)) {
          await directBtn.click();
          return;
        }
        await page.getByTestId("toolbar-more-actions-btn").click();
        await page.getByTestId("overflow-edit-html-btn").click();
      };

      // 2. Canvas UI: Use app-flow.html (non-CMS web/app HTML editor allows <script> + WebGL2)
      const flowTab = page.locator('[data-testid^="canvas-tab-"]').filter({ hasText: /app-flow\.html/i }).first();
      await expect(flowTab).toBeVisible({ timeout: 15000 });
      await flowTab.click();
      await ensureLiveUserflowScreenOnStage(page);
      const saveDagBtn = page.getByTestId("dag-dock-save-btn").first();
      if (await saveDagBtn.isEnabled().catch(() => false)) {
        await saveDagBtn.click();
        await page.waitForTimeout(400);
        await ensureLiveUserflowScreenOnStage(page);
      }

      await expect(page.getByTestId("toggle-live-3d-preview-btn")).toHaveCount(0);

      await openInlineEditor();
      await expect(page.getByTestId("inline-html-textarea")).toBeVisible({ timeout: 10000 });
      await page.getByTestId("inline-html-textarea").fill(SAMPLE_3D_HTML);
      await page.getByTestId("apply-inline-html-btn").click();
      if (await page.getByTestId("inline-code-editor-panel").isVisible().catch(() => false)) {
        await openInlineEditor();
      }

      const toggle3dBtn = page.getByTestId("toggle-live-3d-preview-btn");
      await expect(toggle3dBtn).toBeVisible({ timeout: 10000 });
      await toggle3dBtn.click();

      await expect(page.getByTestId("live-proxied-3d-container")).toBeVisible({ timeout: 10000 });
      const liveIframe = page.getByTestId("live-proxied-3d-iframe");
      await expect(liveIframe).toBeVisible({ timeout: 10000 });

      await page.getByTestId("live-3d-inspect-toggle-btn").click();
      const frame = page.frameLocator('[data-testid="live-proxied-3d-iframe"]');
      await expect(frame.locator("#orbit-cta")).toBeVisible({ timeout: 10000 });
      await frame.locator("#orbit-cta").click();
      await expect(page.getByTestId("live-3d-selected-fiber-chip")).toBeVisible({ timeout: 10000 });
      await expect(page.getByTestId("live-3d-forward-fiber-btn")).toBeVisible();

      await setWorkspaceTheme(page, "warm");
      await page.screenshot({ path: path.join(STORY_17_8_EVIDENCE, "story-17.8-live-3d-proxy-light.png") });
      await page.getByTestId("live-3d-menu-btn").click();
      await page.getByTestId("live-3d-back-to-2d-btn").click();
      await expect(page.getByTestId("live-proxied-3d-container")).toHaveCount(0);

      // 3. Edit Studio Tab 2: Open/switch to slide tab -> select first slide card -> Tab 2 -> 1 Shared WebGL2 Shader Stage
      const slideTab = await openOrSelectCanvasTab(page, "slide-deck", "presentation-deck.html");
      await expect(slideTab).toBeVisible({ timeout: 10000 });
      const firstSlideCard = page.locator('[data-slide-card-index="0"]').first();
      await expect(firstSlideCard).toBeVisible({ timeout: 10000 });
      await firstSlideCard.click();

      const uepFxTab = page.getByTestId("uep-tab-effects");
      await expect(uepFxTab).toBeVisible({ timeout: 10000 });
      await uepFxTab.click();

      const openShowroomBtn = page.getByTestId("uep-open-fx-showroom-btn");
      await expect(openShowroomBtn).toBeVisible({ timeout: 10000 });
      await openShowroomBtn.click();

      const showroomModal = page.getByTestId("effects-showroom-modal");
      await expect(showroomModal).toBeVisible({ timeout: 10000 });
      const showroomShowAll = showroomModal.getByRole("checkbox");
      if (!(await showroomShowAll.isChecked())) {
        await showroomShowAll.check();
      }
      await page.getByTestId("effects-showroom-search").fill("ascii-glyph-matrix");
      const asciiShowroomBtn = page.getByTestId("showroom-fx-card-ascii-glyph-matrix").locator("button[aria-pressed]");
      await expect(asciiShowroomBtn).toBeVisible({ timeout: 10000 });
      await asciiShowroomBtn.click();
      await showroomModal.getByRole("button", { name: /Đóng|Close/i }).first().click();
      await expect(showroomModal).toBeHidden({ timeout: 10000 });

      const targetAsciiChipBtn = page.getByTestId("uep-select-fx-target-ascii-glyph-matrix");
      if (await targetAsciiChipBtn.isVisible().catch(() => false)) {
        await targetAsciiChipBtn.click();
      }
      await expect(page.getByTestId("uep-gpu-stage-applied-banner")).toBeVisible({ timeout: 10000 });
      await expect(page.getByTestId("uep-open-live-3d-from-fx-btn")).toBeVisible();
      await expect(page.getByTestId("uep-effects-tab-body").locator('[data-testid="webgl-shader-canvas"]')).toHaveCount(0);
      await expect(page.getByTestId("right-stage-webgl-shader-dock").locator('[data-testid="webgl-shader-canvas"]')).toHaveCount(1);
      expect(await page.locator('[data-testid="webgl-shader-canvas"]').count()).toBeLessThanOrEqual(1);
      await page.getByTestId("uep-shader-code-popover-btn").click();
      await expect(page.getByTestId("uep-shader-code-popover")).toBeVisible();
      await page.getByTestId("uep-shader-code-popover-btn").click();
      await page.waitForTimeout(350);

      await setWorkspaceTheme(page, "night");
      await page.screenshot({ path: path.join(STORY_17_8_EVIDENCE, "story-17.8-desktop-dark.png") });

      await setWorkspaceTheme(page, "warm");
      await page.screenshot({ path: path.join(STORY_17_8_EVIDENCE, "story-17.8-desktop-light.png") });

      await setWorkspaceTheme(page, "night");
      await page.setViewportSize({ width: MOBILE_WIDTH, height: MOBILE_HEIGHT });
      await page.screenshot({ path: path.join(STORY_17_8_EVIDENCE, "story-17.8-mobile-dark.png") });

      expect(pageErrors, `Unexpected pageerror: ${pageErrors.join(" | ")}`).toEqual([]);
      expect(consoleErrors, `Unexpected console.error: ${consoleErrors.join(" | ")}`).toEqual([]);
      expect(server500s, `Unexpected 5xx responses: ${server500s.join(" | ")}`).toEqual([]);
    } finally {
      const recordedVideo = page.video();
      await context.close();
      if (recordedVideo) {
        const videoPath = await recordedVideo.path();
        if (fs.existsSync(videoPath)) {
          fs.copyFileSync(videoPath, path.join(videoDir, "story-17.8-live-e2e.webm"));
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
