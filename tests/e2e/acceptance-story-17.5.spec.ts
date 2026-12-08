// @story 17.5
// Live full-userflow browser acceptance test for Story 17.5 using real images + video recording.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const REAL_PNG_PATH =
  "/Users/hatrang20061988/.gemini/antigravity/brain/93948a54-3a85-41d3-9b02-82d51d7ae26e/.user_uploaded/media_1796303732967_e7366540.png";
const REAL_JPG_PATH =
  "/Users/hatrang20061988/.gemini/antigravity/brain/93948a54-3a85-41d3-9b02-82d51d7ae26e/.user_uploaded/media_1796363520454_a1a3fb12.jpg";

const ACCEPTANCE_ROOT = path.resolve(
  process.cwd(),
  "_iwish-output/3. Development/1. Epic & Story/VS-04. agentskills.io Plugin Ecosystem, Design-Only REA Forge & JEV — TypeSafe/Epic-17/Story-17.5/qa/evidence/browser-acceptance"
);
const SCREENSHOTS_DIR = path.join(ACCEPTANCE_ROOT, "screenshots");
const VIDEOS_DIR = path.join(ACCEPTANCE_ROOT, "videos");
const RESULTS_PATH = path.join(ACCEPTANCE_ROOT, "results.json");

type ScenarioVerdict = "PASS" | "FAIL" | "PENDING";

interface ScenarioResult {
  id: string;
  title: string;
  dependsOn: string[];
  status: ScenarioVerdict;
  blockedBy?: string;
  observed: Record<string, unknown>;
  defects: string[];
  screenshots: string[];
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
    await wizardHeading.waitFor({ state: "hidden", timeout: 10000 }).catch(() => undefined);
  }
}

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

async function bootstrapAuthedProject(page: Page, baseUrl: string, targetPort: string, qaNonce: string) {
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 25000 });
  await expect(page.locator("#root")).not.toBeEmpty({ timeout: 15000 });

  const bootCap =
    (await page.locator('meta[name="cowok-boot-cap"]').first().getAttribute("content"))?.trim() || "";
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
    data: { role: "editor", userId: "qa-17-5-acceptance" },
  });
  const authJson = (await authRes.json()) as { sessionToken?: string };
  const hdrs: Record<string, string> = {
    ...originHeaders,
    Authorization: `Bearer ${authJson.sessionToken || ""}`,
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
      slug: `qa-17-5-acc-${Date.now()}`,
      name: "QA 17.5 Browser Acceptance",
      product_brief: "Full observation-only browser acceptance run with real images for Story 17.5",
    },
  });
  const projJson = (await projRes.json()) as { id: string };
  await page.reload({ waitUntil: "domcontentloaded", timeout: 25000 });
  await dismissOnboardingWizard(page);
  return { projectId: projJson.id, hdrs, bootCapOk: bootCap.length > 0, authOk: authRes.ok(), projOk: projRes.ok() };
}

test("Story 17.5 Live Browser Acceptance Suite (Observation-Only, Real Images + Video)", async ({ browser }) => {
  test.setTimeout(180_000);
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  fs.mkdirSync(VIDEOS_DIR, { recursive: true });

  const realPngBytes = fs.readFileSync(REAL_PNG_PATH);
  const realJpgBytes = fs.readFileSync(REAL_JPG_PATH);
  const realPngB64 = realPngBytes.toString("base64");
  const realJpgB64 = realJpgBytes.toString("base64");

  const qaNonce =
    process.env.WATCHMEN_NONCE || process.env.QA_NONCE_TOKEN || crypto.randomBytes(16).toString("hex");
  const targetPort = process.env.TARGET_PORT || process.env.PORT || "4173";
  const baseUrl = `http://127.0.0.1:${targetPort}/`;

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    recordVideo: { dir: VIDEOS_DIR, size: { width: 1440, height: 900 } },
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

  const boot = await bootstrapAuthedProject(page, baseUrl, targetPort, qaNonce);
  const results: ScenarioResult[] = [];

  // =========================================================================
  // TC-01: Prep Lab Real-Image Intake & Per-Mode Controls Audit
  // =========================================================================
  const tc01: ScenarioResult = {
    id: "TC-01",
    title: "Prep Lab Real-Image Intake (Upload/Picker/Dropzone) & 5-Mode Parameter Controls",
    dependsOn: [],
    status: "FAIL",
    observed: {},
    defects: [],
    screenshots: [],
  };
  try {
    await page.getByTestId("open-prep-lab-btn").click();
    await page.getByTestId("prep-lab-drawer").waitFor({ state: "visible", timeout: 10000 });

    const drawer = page.getByTestId("prep-lab-drawer");
    // Exclude StudioSubChatPane: inspect ONLY PrepLabControlsPane + PrepLabStagePreview
    const controlsArea = drawer.getByTestId("studio-master-pane").locator("> div").first();
    const previewArea = drawer.getByTestId("prep-lab-stage-preview");
    const fileInputCount =
      (await controlsArea.locator('input[type="file"]').count()) +
      (await previewArea.locator('input[type="file"]').count());
    const uploadButtonCount =
      (await controlsArea.locator("button, label").filter({ hasText: /tải ảnh|upload|chọn ảnh|import|drop|browse/i }).count()) +
      (await previewArea.locator("button, label").filter({ hasText: /tải ảnh|upload|chọn ảnh|import|drop|browse/i }).count());
    const modeTabsTestIdCount = await page.locator("[data-testid='prep-lab-mode-tabs']").count();
    const pixelLoupeTestIdCount = await page.locator("[data-testid='prep-lab-pixel-loupe']").count();

    const perModeControls: Record<string, Record<string, number>> = {};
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
      await page.waitForTimeout(150);
      perModeControls[mode] = {
        rangeInputs: await drawer.locator('input[type="range"]').count(),
        selects: await drawer.locator("select").count(),
        buttons: await drawer.locator("button").count(),
      };
    }

    await page.getByTestId("prep-lab-upload-input").setInputFiles(REAL_PNG_PATH);
    await page.getByTestId("prep-lab-source-meta").filter({ hasText: /526×528/ }).waitFor({ state: "visible", timeout: 10000 });
    const loadedMetaText = (await page.getByTestId("prep-lab-source-meta").textContent()) ?? "";

    await page.getByTestId("prep-lab-tab-media_focal_crop").click();
    await page.waitForTimeout(200);
    const p1 = path.join(SCREENSHOTS_DIR, "tc-01-prep-lab-intake.png");
    await page.screenshot({ path: p1, fullPage: false });
    tc01.screenshots.push(p1);

    await page.getByTestId("prep-lab-tab-glass").click();
    await page.waitForTimeout(150);
    const p2 = path.join(SCREENSHOTS_DIR, "tc-01-glass-controls.png");
    await page.screenshot({ path: p2, fullPage: false });
    tc01.screenshots.push(p2);

    tc01.observed = {
      fileInputCount,
      uploadButtonCount,
      modeTabsTestIdCount,
      pixelLoupeTestIdCount,
      loadedMetaText,
      perModeControls,
    };

    if (fileInputCount === 0 && uploadButtonCount === 0) {
      tc01.defects.push(
        "P0 [TC-01]: Prep Lab Drawer has NO <input type='file'>, drag-drop zone, or project asset image picker."
      );
    }
    if (!loadedMetaText.includes("526×528")) {
      tc01.defects.push(`P0 [TC-01]: Real PNG upload metadata missing '526×528' (got '${loadedMetaText}').`);
    }
    if (perModeControls.glass.rangeInputs === 0) {
      tc01.defects.push("P1 [TC-01]: Mode 'glass' has 0 sliders/parameters.");
    }
    if (perModeControls.ascii.rangeInputs === 0) {
      tc01.defects.push("P1 [TC-01]: Mode 'ascii' has 0 sliders/parameters.");
    }
    if (perModeControls.depth_relight.rangeInputs === 0) {
      tc01.defects.push("P1 [TC-01]: Mode 'depth_relight' has 0 sliders/parameters.");
    }
    if (perModeControls.media_focal_crop.selects <= 1) {
      tc01.defects.push("P1 [TC-01]: Mode 'media_focal_crop' lacks format/scale controls.");
    }
    if (perModeControls.dither_halftone.rangeInputs === 0 || perModeControls.duotone_grain.rangeInputs === 0) {
      tc01.defects.push("P1 [TC-01]: Mode 'dither_halftone' or 'duotone_grain' lacks sliders.");
    }
    if (modeTabsTestIdCount === 0 || pixelLoupeTestIdCount === 0) {
      tc01.defects.push(
        `P2 [TC-01]: ui-spec.md declared selectors missing (prep-lab-mode-tabs=${modeTabsTestIdCount}, prep-lab-pixel-loupe=${pixelLoupeTestIdCount}).`
      );
    }
    tc01.status = tc01.defects.length === 0 ? "PASS" : "FAIL";
  } catch (err) {
    tc01.defects.push(`Exception: ${(err as Error).message}`);
  }
  results.push(tc01);

  // =========================================================================
  // TC-02, TC-03, TC-04: Dependent on TC-01 Real-Image Intake
  // =========================================================================
  if (tc01.status !== "PASS") {
    results.push(
      {
        id: "TC-02",
        title: "Prep Lab 5-Mode Real-Image Processing, 256px Tiled Undo/Redo & 4x/8x Pixel Loupe",
        dependsOn: ["TC-01"],
        status: "PENDING",
        blockedBy: "TC-01",
        observed: { reason: "Skipped downstream execution because TC-01 failed." },
        defects: [],
        screenshots: [],
      },
      {
        id: "TC-03",
        title: "Prep Lab Save Real Processed Image to V49 prep_lab_assets & media-manifest.json",
        dependsOn: ["TC-01", "TC-02"],
        status: "PENDING",
        blockedBy: "TC-01",
        observed: { reason: "Blocked by TC-01." },
        defects: [],
        screenshots: [],
      },
      {
        id: "TC-04",
        title: "Prep Lab UI 5+3 Export Snippet Bound to Saved Real Image Asset",
        dependsOn: ["TC-03"],
        status: "PENDING",
        blockedBy: "TC-03",
        observed: { reason: "Blocked by TC-03." },
        defects: [],
        screenshots: [],
      }
    );
  } else {
    // TC-02: 5-Mode Real-Image Processing, 256px Tiled Undo/Redo & 4x/8x Loupe
    const tc02: ScenarioResult = {
      id: "TC-02",
      title: "Prep Lab 5-Mode Real-Image Processing, 256px Tiled Undo/Redo & 4x/8x Pixel Loupe",
      dependsOn: ["TC-01"],
      status: "FAIL",
      observed: {},
      defects: [],
      screenshots: [],
    };
    try {
      await page.getByTestId("prep-lab-tab-media_focal_crop").click();
      await page.getByTestId("prep-lab-focal-radius-slider").fill("42");
      await page.getByTestId("prep-lab-aspect-select").selectOption("auto");
      await page.getByTestId("prep-lab-format-select").selectOption("webp");
      await page.getByTestId("prep-lab-scale-2x").click();

      await page.getByTestId("prep-lab-tab-glass").click();
      await page.getByTestId("prep-lab-glass-style-select").selectOption("fluted");
      await page.getByTestId("prep-lab-glass-slider").fill("8");

      await page.getByTestId("prep-lab-tab-ascii").click();
      await page.getByTestId("prep-lab-ascii-invert-toggle").click();
      await page.getByTestId("prep-lab-ascii-slider").fill("32");
      await page.getByTestId("prep-lab-ascii-output").waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
      const asciiRendered = await page.getByTestId("prep-lab-ascii-output").isVisible().catch(() => false);

      await page.getByTestId("prep-lab-tab-depth_relight").click();
      await page.getByTestId("prep-lab-relight-output-select").selectOption("normal_map");
      await page.getByTestId("prep-lab-relight-slider").fill("120");

      await page.getByTestId("prep-lab-tab-dither_halftone").click();
      await page.getByTestId("prep-lab-dither-algorithm-select").selectOption("halftone_cmyk");
      await page.getByTestId("prep-lab-dither-cell-slider").fill("6");

      await page.getByTestId("prep-lab-tab-duotone_grain").click();
      await page.getByTestId("prep-lab-duotone-preset-select").selectOption("brand_electric");
      await page.getByTestId("prep-lab-duotone-scanlines-toggle").click();

      await page.getByTestId("prep-lab-tab-cutout").click();
      await page.getByTestId("prep-lab-cutout-method-select").selectOption("chroma_luma_key");
      await page.getByTestId("prep-lab-cutout-variant-select").selectOption("light_ink");
      await page.getByTestId("prep-lab-feather-slider").fill("10");
      await page.getByTestId("prep-lab-silhouette-toggle").click();
      const toneAttr = await page.getByTestId("prep-lab-stage-preview").getAttribute("data-silhouette-tone");

      await page.getByTestId("prep-lab-loupe-4x").click();
      const loupe4Visible = await page.getByTestId("prep-lab-loupe-inset").isVisible().catch(() => false);
      await page.getByTestId("prep-lab-loupe-8x").click();
      const loupeZoomAttr = await page.getByTestId("prep-lab-stage-preview").getAttribute("data-loupe-zoom");

      const canUndoBefore = await page.getByTestId("studio-undo-btn").isEnabled();
      if (canUndoBefore) {
        await page.getByTestId("studio-undo-btn").click();
        await page.waitForTimeout(150);
      }
      const canRedoAfterUndo = await page.getByTestId("studio-redo-btn").isEnabled();
      if (canRedoAfterUndo) {
        await page.getByTestId("studio-redo-btn").click();
        await page.waitForTimeout(150);
      }

      const shot2 = path.join(SCREENSHOTS_DIR, "tc-02-real-image-modes.png");
      await page.screenshot({ path: shot2, fullPage: false });
      tc02.screenshots.push(shot2);

      tc02.observed = { asciiRendered, toneAttr, loupe4Visible, loupeZoomAttr, canUndoBefore, canRedoAfterUndo };
      if (!asciiRendered) tc02.defects.push("P1 [TC-02]: ASCII mode output did not render.");
      if (toneAttr !== "light") tc02.defects.push(`P1 [TC-02]: Cutout silhouette toggle did not switch to 'light' (got ${toneAttr}).`);
      if (!loupe4Visible || loupeZoomAttr !== "8") tc02.defects.push(`P1 [TC-02]: Pixel loupe 4x/8x failed (loupe4Visible=${loupe4Visible}, zoom=${loupeZoomAttr}).`);
      if (!canUndoBefore || !canRedoAfterUndo) tc02.defects.push(`P1 [TC-02]: Undo/Redo failed (canUndo=${canUndoBefore}, canRedo=${canRedoAfterUndo}).`);
      tc02.status = tc02.defects.length === 0 ? "PASS" : "FAIL";
    } catch (err) {
      tc02.defects.push(`Exception: ${(err as Error).message}`);
    }
    results.push(tc02);

    // TC-03: Save Real Processed Image to V49 prep_lab_assets & media-manifest.json
    const tc03: ScenarioResult = {
      id: "TC-03",
      title: "Prep Lab Save Real Processed Image to V49 prep_lab_assets & media-manifest.json",
      dependsOn: ["TC-01", "TC-02"],
      status: "FAIL",
      observed: {},
      defects: [],
      screenshots: [],
    };
    let savedRealRelPath = "";
    try {
      await page.getByTestId("prep-lab-tab-media_focal_crop").click();
      await page.getByTestId("prep-lab-save-btn").click();
      await page.getByTestId("prep-lab-status-banner").waitFor({ state: "visible", timeout: 10000 });
      const bannerText = (await page.getByTestId("prep-lab-status-banner").textContent()) ?? "";
      const listRes = await page.request.get(new URL(`/api/v1/projects/${boot.projectId}/prep-lab/assets`, baseUrl).toString(), {
        headers: boot.hdrs,
      });
      const listJson = listRes.ok()
        ? ((await listRes.json()) as { data: { assets: Array<{ producerKind: string; outputRelativePath: string; widthPx: number; heightPx: number }> } })
        : null;
      const uploadedAsset = listJson?.data?.assets?.find((a) => a.producerKind === "user_upload");
      savedRealRelPath = uploadedAsset?.outputRelativePath ?? "";
      const shot3 = path.join(SCREENSHOTS_DIR, "tc-03-saved-real-asset.png");
      await page.screenshot({ path: shot3, fullPage: false });
      tc03.screenshots.push(shot3);

      tc03.observed = { bannerText, assetCount: listJson?.data?.assets?.length ?? 0, savedRealRelPath };
      if (!uploadedAsset || !savedRealRelPath.includes(".cowok-design/assets/prep-lab/")) {
        tc03.defects.push(`P0 [TC-03]: Saved user_upload asset missing or invalid path (${savedRealRelPath}).`);
      }
      tc03.status = tc03.defects.length === 0 ? "PASS" : "FAIL";
    } catch (err) {
      tc03.defects.push(`Exception: ${(err as Error).message}`);
    }
    results.push(tc03);

    // TC-04: Export Snippet Bound to Saved Real Asset
    const tc04: ScenarioResult = {
      id: "TC-04",
      title: "Prep Lab UI 5+3 Export Snippet Bound to Saved Real Image Asset",
      dependsOn: ["TC-03"],
      status: "FAIL",
      observed: {},
      defects: [],
      screenshots: [],
    };
    try {
      await page.getByTestId("prep-lab-export-target").selectOption("react");
      await page.getByTestId("prep-lab-export-btn").click();
      await page.getByTestId("prep-lab-export-snippet").waitFor({ state: "visible", timeout: 10000 });
      const snippetText = (await page.getByTestId("prep-lab-export-snippet").textContent()) ?? "";
      const shot4 = path.join(SCREENSHOTS_DIR, "tc-04-bound-export.png");
      await page.screenshot({ path: shot4, fullPage: false });
      tc04.screenshots.push(shot4);

      tc04.observed = { snippetLen: snippetText.length, snippetHead: snippetText.slice(0, 180) };
      if (snippetText.includes("./assets/hero.webp")) {
        tc04.defects.push("P1 [TC-04]: Export snippet fell back to hardcoded './assets/hero.webp' instead of saved real asset.");
      }
      if (!snippetText.includes(".cowok-design/assets/prep-lab/")) {
        tc04.defects.push("P1 [TC-04]: Export snippet missing bound '.cowok-design/assets/prep-lab/' path.");
      }
      tc04.status = tc04.defects.length === 0 ? "PASS" : "FAIL";
    } catch (err) {
      tc04.defects.push(`Exception: ${(err as Error).message}`);
    }
    results.push(tc04);
  }

  // Close Prep Lab drawer before independent scenarios
  await page.getByTestId("prep-lab-drawer").locator('button[aria-label="Đóng"]').first().click({ timeout: 3000 }).catch(async () => {
    await page.keyboard.press("Escape");
  });
  await page.getByTestId("prep-lab-drawer").waitFor({ state: "hidden", timeout: 5000 }).catch(() => undefined);
  await page.waitForTimeout(200);

  // =========================================================================
  // TC-05: OKLCH 8 Surface Skins & 73px Multi-Skin Switcher
  // =========================================================================
  const tc05: ScenarioResult = {
    id: "TC-05",
    title: "OKLCH 8 Surface Skins Switcher & 73px Persistent Rail Inspection",
    dependsOn: [],
    status: "FAIL",
    observed: {},
    defects: [],
    screenshots: [],
  };
  try {
    const railCount = await page.locator("[data-testid='stage-multi-skin-switcher']").count();
    const triggerVisible = await page.getByTestId("surface-skin-menu-trigger").isVisible().catch(() => false);
    const skinChecks: Record<string, { mainAttr: string | null; stageBg: string }> = {};

    if (triggerVisible) {
      await page.getByTestId("surface-skin-menu-trigger").click();
      await page.getByTestId("surface-skin-menu-popover").waitFor({ state: "visible", timeout: 5000 });
      const popShot = path.join(SCREENSHOTS_DIR, "tc-05-skin-popover.png");
      await page.screenshot({ path: popShot, fullPage: false });
      tc05.screenshots.push(popShot);
      const popoverClipping = await page.evaluate(() => {
        const pop = document.querySelector("[data-testid='surface-skin-menu-popover']") as HTMLElement | null;
        if (!pop) return null;
        const r = pop.getBoundingClientRect();
        let clippedByAncestor = false;
        let cur: HTMLElement | null = pop.parentElement;
        while (cur) {
          const ov = getComputedStyle(cur).overflowX;
          if (ov === "hidden" || ov === "clip" || ov === "auto") {
            const cr = cur.getBoundingClientRect();
            if (r.left < cr.left - 1 || r.right > cr.right + 1) clippedByAncestor = true;
          }
          cur = cur.parentElement;
        }
        return { left: Math.round(r.left), width: Math.round(r.width), clippedByAncestor };
      });
      if (popoverClipping?.clippedByAncestor) {
        tc05.defects.push(
          `P1 [TC-05]: Surface skin popover clips at container edge (left=${popoverClipping.left}px, width=${popoverClipping.width}px) — visible text cut off on left ('Nguyên bản' clipped to 'guyên bản').`
        );
      }

      for (const skinId of ["paper", "dots", "cables", "ferro", "tactile", "glow", "glass", "original"]) {
        if (!(await page.getByTestId("surface-skin-menu-popover").isVisible().catch(() => false))) {
          await page.getByTestId("surface-skin-menu-trigger").click();
          await page.getByTestId("surface-skin-menu-popover").waitFor({ state: "visible", timeout: 5000 });
        }
        await page.getByTestId(`surface-skin-chip-${skinId}`).click();
        await page.waitForTimeout(120);
        const mainAttr = await page.locator("main[data-surface-skin]").first().getAttribute("data-surface-skin");
        const stageBg = await page.evaluate(() => {
          const m = document.querySelector("main[data-surface-skin]") as HTMLElement | null;
          const stageDiv = m?.firstElementChild as HTMLElement | null;
          return stageDiv ? getComputedStyle(stageDiv).backgroundColor : "";
        });
        skinChecks[skinId] = { mainAttr, stageBg };
        if (skinId === "paper" || skinId === "glow") {
          const sPath = path.join(SCREENSHOTS_DIR, `tc-05-skin-${skinId}.png`);
          await page.screenshot({ path: sPath, fullPage: false });
          tc05.screenshots.push(sPath);
        }
      }
      // Also check Escape dismissal
      await page.getByTestId("surface-skin-menu-trigger").click();
      await page.getByTestId("surface-skin-menu-popover").waitFor({ state: "visible", timeout: 5000 });
      await page.keyboard.press("Escape");
      await page.waitForTimeout(150);
    }

    const escapeClosed = !(await page.getByTestId("surface-skin-menu-popover").isVisible().catch(() => false));
    tc05.observed = { railCount, triggerVisible, skinChecks, escapeClosed };
    if (railCount === 0) {
      tc05.defects.push(
        "P2 [TC-05]: ui-spec.md / AC-04 specifies 'StageSkinToggleBar (73px rail)' with [data-testid='stage-multi-skin-switcher'], which is missing (implemented as compact toolbar popover 'surface-skin-menu-trigger' instead)."
      );
    }
    const all8Worked = Object.keys(skinChecks).length === 8 && Object.entries(skinChecks).every(([k, v]) => v.mainAttr === k);
    tc05.status = triggerVisible && all8Worked && escapeClosed && tc05.defects.length === 0 ? "PASS" : "FAIL";
  } catch (err) {
    tc05.defects.push(`Exception: ${(err as Error).message}`);
  }
  results.push(tc05);

  // =========================================================================
  // TC-06: Progressive <cowok-*> 5+3 Export Matrix + Live Browser Seek Hooks w/ Real Image
  // =========================================================================
  const tc06: ScenarioResult = {
    id: "TC-06",
    title: "Progressive <cowok-*> 5+3 Export Matrix + Live Browser Render & Dual Seek Hooks (Real Image)",
    dependsOn: [],
    status: "FAIL",
    observed: {},
    defects: [],
    screenshots: [],
  };
  try {
    const targets = ["html", "react", "vue", "svelte", "webcomponent", "ai_builder_prompt", "framer", "webflow"] as const;
    const matrixSummary: Record<string, { ok: boolean; status: number; filePaths: string[]; hasRuntimeJs: boolean; snippetLen: number }> = {};
    let htmlExportFiles: Array<{ path: string; mimeType: string; content: string }> = [];
    let htmlSnippet = "";

    for (const target of targets) {
      const resp = await page.request.post(new URL(`/api/v1/projects/${boot.projectId}/export/fx-package`, baseUrl).toString(), {
        headers: boot.hdrs,
        data: {
          elementTag: "cowok-glass",
          ffId: "acc-hero-img",
          target,
          fallbackImgSrc: `data:image/png;base64,${realPngB64}`,
          fallbackAlt: "Real acceptance visual",
          durationMs: 1000,
          intensityPct: 72,
          skinId: "paper",
        },
      });
      const ok = resp.ok();
      let filePaths: string[] = [];
      let hasRuntimeJs = false;
      let snippetLen = 0;
      if (ok) {
        const body = (await resp.json()) as { data: { files: Array<{ path: string; mimeType: string; content: string }>; snippet: string } };
        filePaths = body.data.files.map((f) => f.path);
        hasRuntimeJs = body.data.files.some((f) => f.path.includes("cowok-fx-runtime.js") && f.content.includes("__cowokSeekProgress"));
        snippetLen = body.data.snippet.length;
        if (target === "html") {
          htmlExportFiles = body.data.files;
          htmlSnippet = body.data.snippet;
        }
      } else {
        tc06.defects.push(`P1 [TC-06]: export/fx-package failed for target=${target} HTTP ${resp.status()}: ${await resp.text()}`);
      }
      matrixSummary[target] = { ok, status: resp.status(), filePaths, hasRuntimeJs, snippetLen };
    }

    // Render exported HTML + real runtime JS on a live page inside the same browser context
    let liveRenderObserved: Record<string, unknown> = {};
    if (htmlSnippet) {
      const runtimeFile = htmlExportFiles.find((f) => f.path.endsWith("cowok-fx-runtime.js"));
      const fxPage = await context.newPage();
      const fxErrors: string[] = [];
      fxPage.on("pageerror", (e) => fxErrors.push(e.message));
      const fullDoc = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{margin:24px;background:#111827;color:#f8fafc;font-family:sans-serif}cowok-fx,cowok-glass{display:block;max-width:480px}</style></head><body><h2>Live &lt;cowok-glass&gt; Runtime Test</h2>${htmlSnippet}<script>${runtimeFile?.content ?? ""}</script></body></html>`;
      await fxPage.setContent(fullDoc, { waitUntil: "domcontentloaded" });
      await fxPage.waitForTimeout(250);
      liveRenderObserved = await fxPage.evaluate(() => {
        const img = document.querySelector("img");
        const el = document.querySelector("cowok-glass") as HTMLElement | null;
        const seekTimeFn = typeof (window as unknown as Record<string, unknown>).__cowokSeekTime === "function";
        const seekProgressFn = typeof (window as unknown as Record<string, unknown>).__cowokSeekProgress === "function";
        let midOpacity = "";
        let endOpacity = "";
        if (seekTimeFn && seekProgressFn && el) {
          (window as unknown as { __cowokSeekProgress: (p: number) => void }).__cowokSeekProgress(0.5);
          midOpacity = el.style.opacity || getComputedStyle(el).opacity;
          (window as unknown as { __cowokSeekTime: (ms: number) => void }).__cowokSeekTime(1000);
          endOpacity = el.style.opacity || getComputedStyle(el).opacity;
        }
        return {
          imgComplete: Boolean(img?.complete),
          imgNaturalWidth: img?.naturalWidth ?? 0,
          imgNaturalHeight: img?.naturalHeight ?? 0,
          hasSeekTimeFn: seekTimeFn,
          hasSeekProgressFn: seekProgressFn,
          midOpacity,
          endOpacity,
          registeredCustomElement: Boolean(customElements.get("cowok-glass")),
        };
      });
      const fxShot = path.join(SCREENSHOTS_DIR, "tc-06-cowok-fx-live.png");
      await fxPage.screenshot({ path: fxShot, fullPage: false });
      tc06.screenshots.push(fxShot);
      await fxPage.close();
      liveRenderObserved.fxErrors = fxErrors;
      if (fxErrors.length > 0) {
        tc06.defects.push(`P0 [TC-06]: Runtime pageerror in exported <cowok-glass> page: ${fxErrors.join("; ")}`);
      }
      if ((liveRenderObserved.imgNaturalWidth as number) !== 526) {
        tc06.defects.push(`P0 [TC-06]: Exported <img> naturalWidth expected 526 from real PNG, got ${liveRenderObserved.imgNaturalWidth}.`);
      }
    }

    tc06.observed = { matrixSummary, liveRenderObserved };
    const allTargetsOk = Object.values(matrixSummary).every((m) => m.ok);
    const liveOk =
      Boolean(liveRenderObserved.imgComplete) &&
      liveRenderObserved.imgNaturalWidth === 526 &&
      Boolean(liveRenderObserved.hasSeekTimeFn) &&
      Boolean(liveRenderObserved.hasSeekProgressFn) &&
      Boolean(liveRenderObserved.registeredCustomElement);
    tc06.status = allTargetsOk && liveOk && tc06.defects.length === 0 ? "PASS" : "FAIL";
  } catch (err) {
    tc06.defects.push(`Exception: ${(err as Error).message}`);
  }
  results.push(tc06);

  // =========================================================================
  // TC-07: Visual QC v2 (R48..R54 + 1280x720 + Session Attribution + Modal UI) w/ Real JPG
  // =========================================================================
  const tc07: ScenarioResult = {
    id: "TC-07",
    title: "Visual QC Engine v2 (R48..R54 + 1280x720 + ProjectReadinessModal UI) with Real JPG",
    dependsOn: [],
    status: "FAIL",
    observed: {},
    defects: [],
    screenshots: [],
  };
  try {
    const trapHtml = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><style>
      @keyframes moveBox { from { top: 0px; width: 200px; } to { top: 40px; width: 260px; } }
      .trap-root { filter: blur(0px); position: relative; }
      .trap-glass { backdrop-filter: blur(12px); animation: moveBox 1s infinite; position: relative; }
      .hero-wrap { height: 920px; display: flex; flex-direction: column; justify-content: flex-end; }
      .split-txt span { display: inline-block; }
    </style><script src="https://cdn.example.com/tracker.js"></script></head><body>
      <div class="trap-root"><div class="trap-glass" data-ff-id="glass-1">Glass</div></div>
      <div class="hero-wrap"><img src="data:image/jpeg;base64,${realJpgB64}" alt="Real scene" /><a href="#go" data-ff-id="primary-cta">Get Started</a></div>
      <div class="split-txt" data-ff-id="headline-1" data-split-unit="char"><span>H</span><span>e</span><span>l</span><span>l</span><span>o</span></div>
      <canvas id="c1"></canvas><canvas id="c2"></canvas><canvas id="c3"></canvas>
      <script>document.getElementById('c1').getContext('webgl');document.getElementById('c2').getContext('webgl');document.getElementById('c3').getContext('webgl2');</script>
    </body></html>`;

    const qcResp = await page.request.post(new URL("/api/v1/qc/run", baseUrl).toString(), {
      headers: boot.hdrs,
      data: {
        projectId: boot.projectId,
        targetKind: "APP_SCREEN",
        targetId: "acceptance-traps",
        html: trapHtml,
        viewports: [1440, 1280, 390],
        probeReducedMotion: true,
        sessionId: "acceptance-session-17-5",
      },
    });
    const qcOk = qcResp.ok();
    let qcRules: string[] = [];
    let qcViewports: number[] = [];
    let qcVerdict = "";
    if (qcOk) {
      const qcJson = (await qcResp.json()) as { data: { verdict: string; viewports: number[]; issues: Array<{ ruleId: string }> } };
      qcVerdict = qcJson.data.verdict;
      qcViewports = qcJson.data.viewports;
      qcRules = Array.from(new Set(qcJson.data.issues.map((i) => i.ruleId))).sort();
    } else {
      tc07.defects.push(`P0 [TC-07]: POST /api/v1/qc/run returned ${qcResp.status()}: ${await qcResp.text()}`);
    }

    // Open Visual QC Modal from Workbench UI
    const qcBtn = page.getByRole("button", { name: /Kiểm định QC|Kiểm tra Token|QC/i }).first();
    const qcBtnVisible = await qcBtn.isVisible().catch(() => false);
    let modalOpened = false;
    let uiRuleSelectorsFound: Record<string, number> = {};
    if (qcBtnVisible) {
      await qcBtn.click();
      await page.waitForTimeout(800);
      const headingVisible = await page.getByRole("heading", { name: /Kiểm tra sẵn sàng dự án|Project Readiness/i }).isVisible().catch(() => false);
      modalOpened =
        headingVisible ||
        (await page.getByTestId("visual-qc-overlay").isVisible().catch(() => false)) ||
        (await page.getByTestId("readiness-modal").isVisible().catch(() => false));
      const readinessBtn = page.getByTestId("open-readiness-modal-button");
      if (await readinessBtn.isVisible().catch(() => false)) {
        await readinessBtn.click();
        await page.waitForTimeout(500);
        modalOpened = true;
      }
      const rerunBtn = page.getByRole("button", { name: /Chạy lại kiểm tra|Re-run Check/i }).first();
      if (await rerunBtn.isVisible().catch(() => false)) {
        await rerunBtn.click();
        await page.waitForTimeout(1500);
      }
      const layer1Text = (await page.getByTestId("qc-layer1-section").textContent().catch(() => "")) ?? "";
      if (!layer1Text.includes("R01–R54")) {
        tc07.defects.push(`P2 [TC-07]: qc-layer1-section header missing 'R01–R54' (got '${layer1Text.slice(0, 80)}').`);
      }
      for (const sid of [
        "qc-rule-r48-backdrop-root",
        "qc-rule-r49-canvas-cleanup",
        "qc-rule-r50-text-split-a11y",
        "qc-rule-r51-gpu-motion",
        "qc-rule-r52-cdn-egress",
        "qc-rule-r53-reduced-motion",
        "qc-rule-r54-short-wide",
      ]) {
        uiRuleSelectorsFound[sid] = await page.locator(`[data-testid='${sid}']`).count();
      }
      const qcShot = path.join(SCREENSHOTS_DIR, "tc-07-qc-modal.png");
      await page.screenshot({ path: qcShot, fullPage: false });
      tc07.screenshots.push(qcShot);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
    }

    tc07.observed = { qcOk, qcVerdict, qcViewports, qcRules, qcBtnVisible, modalOpened, uiRuleSelectorsFound };
    if (!qcViewports.includes(1280)) {
      tc07.defects.push(`P1 [TC-07]: Viewports missing 1280 (${JSON.stringify(qcViewports)}).`);
    }
    for (const expectedPrefix of ["R48", "R49", "R50", "R51", "R52"]) {
      if (!qcRules.some((r) => r.startsWith(expectedPrefix))) {
        tc07.defects.push(`P1 [TC-07]: Trap HTML did not fire expected rule ${expectedPrefix} in live POST /api/v1/qc/run (got ${qcRules.join(", ")}).`);
      }
    }
    tc07.status = qcOk && qcViewports.includes(1280) && qcBtnVisible && modalOpened && tc07.defects.length === 0 ? "PASS" : "FAIL";
  } catch (err) {
    tc07.defects.push(`Exception: ${(err as Error).message}`);
  }
  results.push(tc07);

  // =========================================================================
  // TC-08: Open Agent Producer Contract (agent_custom_script) w/ Real PNG
  // =========================================================================
  const tc08: ScenarioResult = {
    id: "TC-08",
    title: "Agent Custom Script Open Contract (prep-lab/assets POST -> GET -> Prep Lab UI)",
    dependsOn: [],
    status: "FAIL",
    observed: {},
    defects: [],
    screenshots: [],
  };
  try {
    const postRes = await page.request.post(new URL(`/api/v1/projects/${boot.projectId}/prep-lab/assets`, baseUrl).toString(), {
      headers: boot.hdrs,
      data: {
        slotId: "hero-normal-map",
        prepMode: "normal_map_procedural",
        producerKind: "agent_custom_script",
        contentBase64: realPngB64,
        widthPx: 526,
        heightPx: 528,
        focalAnchor: { x: 0.42, y: 0.38, radius: 0.28 },
        mediaKind: "optical-layers",
        mediaProvenance: "procedural-code",
        paramsJson: { generator: "acceptance-agent-script" },
      },
    });
    const postOk = postRes.ok();
    let savedRelPath = "";
    let manifestSynced = false;
    if (postOk) {
      const pj = (await postRes.json()) as { data: { asset: { outputRelativePath: string; widthPx: number; heightPx: number }; manifestSynced: boolean } };
      savedRelPath = pj.data.asset.outputRelativePath;
      manifestSynced = pj.data.manifestSynced;
    } else {
      tc08.defects.push(`P0 [TC-08]: POST prep-lab/assets failed (${postRes.status()}): ${await postRes.text()}`);
    }

    await page.getByTestId("open-prep-lab-btn").click();
    await page.getByTestId("prep-lab-drawer").waitFor({ state: "visible", timeout: 10000 });
    await page.waitForTimeout(500);
    const agentRowVisible = await page.getByTestId("prep-lab-asset-item-normal_map_procedural").isVisible().catch(() => false);
    const producerVisible = await page.getByTestId("prep-lab-producer-agent_custom_script").isVisible().catch(() => false);
    if (agentRowVisible) {
      await page.getByTestId("prep-lab-asset-item-normal_map_procedural").click();
      await page.getByTestId("prep-lab-status-banner").filter({ hasText: /Đã nạp lại|Reloaded/i }).waitFor({ state: "visible", timeout: 5000 }).catch(() => undefined);
      await page.getByTestId("prep-lab-source-meta").filter({ hasText: /normal_map_procedural/ }).waitFor({ state: "visible", timeout: 5000 }).catch(() => undefined);
    }
    const statusAfterClick = await page.getByTestId("prep-lab-status-banner").isVisible().catch(() => false);
    const bannerText = (await page.getByTestId("prep-lab-status-banner").textContent().catch(() => "")) ?? "";
    const sourceMetaText = (await page.getByTestId("prep-lab-source-meta").textContent().catch(() => "")) ?? "";
    const tc08Shot = path.join(SCREENSHOTS_DIR, "tc-08-agent-asset-ui.png");
    await page.screenshot({ path: tc08Shot, fullPage: false });
    tc08.screenshots.push(tc08Shot);

    tc08.observed = { postOk, savedRelPath, manifestSynced, agentRowVisible, producerVisible, statusAfterClick, bannerText, sourceMetaText };
    if (!agentRowVisible || !producerVisible) {
      tc08.defects.push("P1 [TC-08]: Saved agent_custom_script asset row did not appear in Prep Lab 'Tài nguyên đã chuẩn hóa'.");
    }
    if (!statusAfterClick || bannerText.includes("Không thể") || !/Đã nạp lại|Reloaded/i.test(bannerText)) {
      tc08.defects.push(
        `P1 [TC-08]: Clicking saved asset row did not confirm reload (banner='${bannerText}').`
      );
    }
    if (!sourceMetaText.includes("normal_map_procedural")) {
      tc08.defects.push(
        `P1 [TC-08]: Canvas metadata did not update to reloaded saved asset (sourceMeta='${sourceMetaText}').`
      );
    }
    tc08.status = postOk && manifestSynced && agentRowVisible && producerVisible && statusAfterClick && tc08.defects.length === 0 ? "PASS" : "FAIL";
  } catch (err) {
    tc08.defects.push(`Exception: ${(err as Error).message}`);
  }
  results.push(tc08);

  // =========================================================================
  // TC-09: V49 Choreography Timeline + Dark/Light/1280x720/Mobile Captures
  // =========================================================================
  const tc09: ScenarioResult = {
    id: "TC-09",
    title: "V49 Choreography Timeline Persistence + Multi-Viewport (1440 Dark/Light, 1280x720, Mobile)",
    dependsOn: [],
    status: "FAIL",
    observed: {},
    defects: [],
    screenshots: [],
  };
  try {
    const chPost = await page.request.post(new URL(`/api/v1/projects/${boot.projectId}/choreography/timeline`, baseUrl).toString(), {
      headers: boot.hdrs,
      data: {
        surface: "website",
        screenKey: "hero-acceptance",
        timelineJson: { tracks: [{ ffId: "acc-hero-img", effect: "cowok-glass", durationMs: 1200 }] },
        durationMs: 1200,
        seekCheckpoints: [0.0, 0.5, 1.0],
      },
    });
    const chGet = await page.request.get(new URL(`/api/v1/projects/${boot.projectId}/choreography/timeline`, baseUrl).toString(), {
      headers: boot.hdrs,
    });
    const chGetJson = chGet.ok() ? ((await chGet.json()) as { data: { totalCount: number } }) : null;

    await setWorkspaceTheme(page, "night");
    const sDark = path.join(SCREENSHOTS_DIR, "tc-09-desktop-dark.png");
    await page.screenshot({ path: sDark, fullPage: false });
    tc09.screenshots.push(sDark);

    await setWorkspaceTheme(page, "warm");
    const sLight = path.join(SCREENSHOTS_DIR, "tc-09-desktop-light.png");
    await page.screenshot({ path: sLight, fullPage: false });
    tc09.screenshots.push(sLight);

    await page.setViewportSize({ width: 1280, height: 720 });
    await page.waitForTimeout(250);
    const sLaptop = path.join(SCREENSHOTS_DIR, "tc-09-laptop-1280x720.png");
    await page.screenshot({ path: sLaptop, fullPage: false });
    tc09.screenshots.push(sLaptop);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    const sMob = path.join(SCREENSHOTS_DIR, "tc-09-mobile-390x844.png");
    await page.screenshot({ path: sMob, fullPage: false });
    tc09.screenshots.push(sMob);

    tc09.observed = {
      choreographyPostOk: chPost.ok(),
      choreographyGetCount: chGetJson?.data?.totalCount ?? 0,
      pageErrors,
      consoleErrors,
      server500s,
    };
    if (pageErrors.length > 0 || consoleErrors.length > 0 || server500s.length > 0) {
      tc09.defects.push(`P0 [TC-09]: Runtime errors detected (pageErrors=${pageErrors.length}, consoleErrors=${consoleErrors.length}, 5xx=${server500s.length}).`);
    }
    tc09.status =
      chPost.ok() && (chGetJson?.data?.totalCount ?? 0) >= 1 && pageErrors.length === 0 && consoleErrors.length === 0 && server500s.length === 0
        ? "PASS"
        : "FAIL";
  } catch (err) {
    tc09.defects.push(`Exception: ${(err as Error).message}`);
  }
  results.push(tc09);

  await context.close();

  fs.writeFileSync(
    RESULTS_PATH,
    JSON.stringify({ timestamp: new Date().toISOString(), projectId: boot.projectId, results }, null, 2),
    "utf-8"
  );
  expect(fs.existsSync(RESULTS_PATH)).toBeTruthy();
});
