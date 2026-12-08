// @vitest-environment jsdom
// @story 17.5
// @implements AC-01, AC-02, AC-03, AC-04, AC-05 (Prep Lab 5 Modes, 256px Tiled Undo, 8 OKLCH Skins, 5+3 <cowok-*> Export, R48..R54 QC UI & 9-Locale Parity)
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PrepLabClient } from "../../src/api/prep-lab";
import {
  PrepLabAssetSchema,
  PrepModeSlugSchema,
  ProducerKindSchema,
} from "../../src/lib/validations/prep-lab";
import { FxExportTargetSchema } from "../../src/lib/validations/choreography";
import { PrepLabTileUndoStack, extractTileSnapshot } from "../../src/features/prep-lab/tile-undo-buffer";
import { encodeRgbaPixelsToPngBase64 } from "../../src/features/prep-lab/rgba-png-encoder";
import { processPrepLabPixels } from "../../src/features/prep-lab/workers/prep-lab-worker";
import { PrepLabWorkspacePanel } from "../../src/features/prep-lab/PrepLabWorkspacePanel";
import { WorkbenchPrepLabStripControls } from "../../src/features/prep-lab/WorkbenchPrepLabHost";
import {
  CANONICAL_SURFACE_SKINS,
  OklchSurfaceSkinSwitcher,
} from "../../src/features/sketch-polish/OklchSurfaceSkinSwitcher";
import { ProjectReadinessModal } from "../../src/features/visual-qc/ProjectReadinessModal";
import type { QcRunResponseData } from "../../src/lib/validations/visual-qc";

afterEach(() => {
  cleanup();
});

const SAMPLE_PROJECT_ID = "11111111-1111-4111-8111-111111111175";
const TINY_SHA256 = "a".repeat(64);
const LAYOUT_SHA1_40 = "b".repeat(40);

describe("Prep Lab, OKLCH 8-Skin Switcher & Visual QC v2", () => {
  it("validates open prep_mode slug, producer_kind, 5+3 export targets & PrepLabClient runtime .parse()", async () => {
    expect(PrepModeSlugSchema.parse("normal_map_procedural")).toBe("normal_map_procedural");
    expect(() => PrepModeSlugSchema.parse("UPPER/bad")).toThrow();
    expect(ProducerKindSchema.parse("agent_custom_script")).toBe("agent_custom_script");
    expect(FxExportTargetSchema.options).toEqual([
      "html",
      "react",
      "vue",
      "svelte",
      "webcomponent",
      "ai_builder_prompt",
      "framer",
      "webflow",
    ]);

    const mockReq = vi.fn().mockResolvedValue({
      ok: true,
      requestId: "req-17-5",
      data: {
        projectId: SAMPLE_PROJECT_ID,
        totalCount: 1,
        assets: [
          {
            id: "asset-custom-1",
            tenantId: "local-default",
            projectId: SAMPLE_PROJECT_ID,
            capsuleId: null,
            prepMode: "normal_map_procedural",
            producerKind: "agent_custom_script",
            sourceSha256: TINY_SHA256,
            outputSha256: TINY_SHA256,
            outputRelativePath: `.cowok-design/assets/prep-lab/${TINY_SHA256}.png`,
            mimeType: "image/png",
            widthPx: 256,
            heightPx: 256,
            byteSize: 256,
            focalAnchor: { x: 0.5, y: 0.5, radius: 0.25 },
            paramsJson: { strength: 0.9 },
            createdAt: "2026-12-08T00:00:00Z",
            updatedAt: "2026-12-08T00:00:00Z",
          },
        ],
      },
    });
    const client = new PrepLabClient({ request: mockReq });
    const listRes = await client.listAssets(SAMPLE_PROJECT_ID);
    expect(listRes.data.assets).toHaveLength(1);
    expect(PrepLabAssetSchema.parse(listRes.data.assets[0]).producerKind).toBe("agent_custom_script");

    const diskCatalog = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), "packages/design-craft/catalogs/surface-skins-oklch.json"), "utf8")
    );
    expect(CANONICAL_SURFACE_SKINS).toEqual(diskCatalog.skins);
  });

  it("supports multi-tile 256px undo/redo and all 7 pixel worker modes", () => {
    const w = 512;
    const h = 256;
    const canvas = new Uint8ClampedArray(w * h * 4);
    canvas.fill(120);

    const beforeLeft = extractTileSnapshot({ source: canvas, canvasWidth: w, canvasHeight: h, tileX: 0, tileY: 0 });
    const beforeRight = extractTileSnapshot({ source: canvas, canvasWidth: w, canvasHeight: h, tileX: 1, tileY: 0 });
    const workerOut = processPrepLabPixels({
      requestId: "w-1",
      mode: "cutout",
      width: w,
      height: h,
      pixels: canvas,
      params: { focalX: 0.5, focalY: 0.5, focalRadius: 0.3, featherPx: 8 },
    });
    expect(workerOut.pixels[3]).toBe(0);
    const afterLeft = extractTileSnapshot({ source: workerOut.pixels, canvasWidth: w, canvasHeight: h, tileX: 0, tileY: 0 });
    const afterRight = extractTileSnapshot({ source: workerOut.pixels, canvasWidth: w, canvasHeight: h, tileX: 1, tileY: 0 });

    const undoStack = new PrepLabTileUndoStack();
    undoStack.recordStroke("cutout", [
      { tileX: 0, tileY: 0, width: 256, height: 256, beforeBytes: beforeLeft.bytes, afterBytes: afterLeft.bytes },
      { tileX: 1, tileY: 0, width: 256, height: 256, beforeBytes: beforeRight.bytes, afterBytes: afterRight.bytes },
    ], 100);
    canvas.set(workerOut.pixels);
    expect(canvas[3]).toBe(0);
    const rightCornerIdx = (0 * w + 511) * 4 + 3;
    expect(canvas[rightCornerIdx]).toBe(0);

    expect(undoStack.undo(canvas, w, h)?.label).toBe("cutout");
    expect(undoStack.peekTimestamp()).toBeNull();
    expect(canvas[3]).toBe(120);
    expect(canvas[rightCornerIdx]).toBe(120);
    expect(undoStack.redo(canvas, w, h)?.label).toBe("cutout");
    expect(undoStack.peekTimestamp()).toBe(100);
    expect(canvas[3]).toBe(0);
    expect(canvas[rightCornerIdx]).toBe(0);

    const pngB64 = encodeRgbaPixelsToPngBase64(canvas, w, h);
    const decodedPng = Uint8Array.from(atob(pngB64), (c) => c.charCodeAt(0));
    expect(Array.from(decodedPng.subarray(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdrWidth = (decodedPng[16] << 24) | (decodedPng[17] << 16) | (decodedPng[18] << 8) | decodedPng[19];
    const ihdrHeight = (decodedPng[20] << 24) | (decodedPng[21] << 16) | (decodedPng[22] << 8) | decodedPng[23];
    expect(ihdrWidth).toBe(512);
    expect(ihdrHeight).toBe(256);

    const focalCropOut = processPrepLabPixels({
      requestId: "w-focal",
      mode: "media_focal_crop",
      width: 64,
      height: 32,
      pixels: new Uint8ClampedArray(64 * 32 * 4).fill(200),
      params: { focalX: 0.5, focalY: 0.5, focalRadius: 0.25 },
    });
    expect(focalCropOut.pixels[0]).toBeLessThan(200);

    const asciiOut = processPrepLabPixels({
      requestId: "w-2",
      mode: "ascii",
      width: 64,
      height: 64,
      pixels: new Uint8ClampedArray(64 * 64 * 4).fill(200),
      params: { asciiCols: 16, asciiCharset: "blocks", asciiInvert: true, asciiColorized: true },
    });
    expect(asciiOut.asciiText?.split("\n")[0]?.length).toBe(16);

    // Non-square 512x256 logo: white margin + dark center foreground
    const logoW = 512;
    const logoH = 256;
    const logoPixels = new Uint8ClampedArray(logoW * logoH * 4).fill(255);
    for (let y = 80; y < 176; y += 1) {
      for (let x = 160; x < 352; x += 1) {
        const i = (y * logoW + x) * 4;
        logoPixels[i] = 16;
        logoPixels[i + 1] = 24;
        logoPixels[i + 2] = 48;
        logoPixels[i + 3] = 255;
      }
    }
    const cutoutOut = processPrepLabPixels({
      requestId: "w-cutout",
      mode: "cutout",
      width: logoW,
      height: logoH,
      pixels: logoPixels,
      params: { cutoutMethod: "chroma_luma_key", chromaThreshold: 36, featherPx: 4, variantTone: "light_ink" },
    });
    expect(cutoutOut.pixels[3]).toBe(0);
    const centerIdx = (128 * logoW + 256) * 4;
    expect(cutoutOut.pixels[centerIdx + 3]).toBeGreaterThan(240);
    expect(cutoutOut.pixels[centerIdx]).toBeGreaterThan(240);

    const glassOut = processPrepLabPixels({
      requestId: "w-glass",
      mode: "glass",
      width: 64,
      height: 32,
      pixels: new Uint8ClampedArray(64 * 32 * 4).fill(180),
      params: { glassStyle: "fluted", refractionPx: 4, glassChromatic: 2 },
    });
    expect(glassOut.pixels.length).toBe(64 * 32 * 4);

    const relightOut = processPrepLabPixels({
      requestId: "w-relight",
      mode: "depth_relight",
      width: 64,
      height: 32,
      pixels: new Uint8ClampedArray(64 * 32 * 4).fill(140),
      params: { relightOutput: "normal_map", lightAzimuthDeg: 90, lightElevationDeg: 45 },
    });
    expect(relightOut.pixels[2]).toBe(255);

    const ditherOut = processPrepLabPixels({
      requestId: "w-dither",
      mode: "dither_halftone",
      width: 64,
      height: 32,
      pixels: new Uint8ClampedArray(64 * 32 * 4).fill(150),
      params: { ditherAlgorithm: "halftone_cmyk", ditherCellPx: 6 },
    });
    expect(ditherOut.pixels.length).toBe(64 * 32 * 4);

    const duotoneOut = processPrepLabPixels({
      requestId: "w-duotone",
      mode: "duotone_grain",
      width: 64,
      height: 32,
      pixels: new Uint8ClampedArray(64 * 32 * 4).fill(150),
      params: { duotonePreset: "brand_electric", grainIntensity: 40, chromaticShiftPx: 3, crtScanlines: true },
    });
    expect(duotoneOut.pixels.length).toBe(64 * 32 * 4);
  });

  it("renders 7 Prep Lab v2 tabs, chroma cutout controls, dither/duotone controls, Loupe and 8 OKLCH skins", () => {
    const onSelectSkin = vi.fn();
    expect(CANONICAL_SURFACE_SKINS).toHaveLength(8);
    expect(CANONICAL_SURFACE_SKINS.map((s) => s.id)).toEqual([
      "original",
      "paper",
      "dots",
      "cables",
      "ferro",
      "tactile",
      "glow",
      "glass",
    ]);

    render(
      <>
        <WorkbenchPrepLabStripControls activeSkinId="original" onSelectSkin={onSelectSkin} onOpenPrepLab={vi.fn()} />
        <OklchSurfaceSkinSwitcher activeSkinId="original" onSelectSkin={onSelectSkin} />
        <PrepLabWorkspacePanel isOpen projectId={SAMPLE_PROJECT_ID} onClose={vi.fn()} />
      </>
    );

    expect(screen.getByTestId("stage-multi-skin-switcher")).toBeTruthy();
    fireEvent.click(screen.getByTestId("surface-skin-menu-trigger"));
    expect(screen.getByTestId("surface-skin-menu-popover")).toBeTruthy();
    fireEvent.click(screen.getAllByTestId("surface-skin-chip-paper")[0]);
    expect(onSelectSkin).toHaveBeenCalledWith(expect.objectContaining({ id: "paper" }));

    expect(screen.getByTestId("prep-lab-dropzone")).toBeTruthy();
    expect(screen.getByTestId("prep-lab-upload-input")).toBeTruthy();
    expect(screen.getByTestId("prep-lab-upload-btn")).toBeTruthy();
    expect(screen.getByTestId("prep-lab-mode-tabs")).toBeTruthy();
    expect(screen.getByTestId("prep-lab-pixel-loupe")).toBeTruthy();
    expect(screen.getByTestId("prep-lab-focal-radius-slider")).toBeTruthy();
    expect(screen.getByTestId("prep-lab-aspect-select")).toBeTruthy();
    expect(screen.getByTestId("prep-lab-format-select")).toBeTruthy();
    expect(screen.getByTestId("prep-lab-scale-2x")).toBeTruthy();

    fireEvent.click(screen.getByTestId("prep-lab-tab-glass"));
    expect(screen.getByTestId("prep-lab-glass-slider")).toBeTruthy();
    expect(screen.getByTestId("prep-lab-glass-style-select")).toBeTruthy();
    fireEvent.click(screen.getByTestId("prep-lab-tab-ascii"));
    expect(screen.getByTestId("prep-lab-ascii-slider")).toBeTruthy();
    expect(screen.getByTestId("prep-lab-ascii-invert-toggle")).toBeTruthy();
    fireEvent.click(screen.getByTestId("prep-lab-tab-depth_relight"));
    expect(screen.getByTestId("prep-lab-relight-slider")).toBeTruthy();
    expect(screen.getByTestId("prep-lab-relight-output-select")).toBeTruthy();

    for (const mode of ["media_focal_crop", "glass", "ascii", "depth_relight", "cutout", "dither_halftone", "duotone_grain"]) {
      expect(screen.getByTestId(`prep-lab-tab-${mode}`)).toBeTruthy();
    }
    fireEvent.click(screen.getByTestId("prep-lab-tab-dither_halftone"));
    expect(screen.getByTestId("prep-lab-dither-algorithm-select")).toBeTruthy();
    expect(screen.getByTestId("prep-lab-dither-cell-slider")).toBeTruthy();

    fireEvent.click(screen.getByTestId("prep-lab-tab-duotone_grain"));
    expect(screen.getByTestId("prep-lab-duotone-preset-select")).toBeTruthy();
    expect(screen.getByTestId("prep-lab-duotone-grain-slider")).toBeTruthy();
    expect(screen.getByTestId("prep-lab-duotone-scanlines-toggle")).toBeTruthy();

    fireEvent.click(screen.getByTestId("prep-lab-tab-cutout"));
    expect(screen.getByTestId("prep-lab-feather-slider")).toBeTruthy();
    expect(screen.getByTestId("prep-lab-cutout-method-select")).toBeTruthy();
    expect(screen.getByTestId("prep-lab-cutout-variant-select")).toBeTruthy();
    fireEvent.click(screen.getByTestId("prep-lab-silhouette-toggle"));
    expect(screen.getByTestId("prep-lab-stage-preview").getAttribute("data-silhouette-tone")).toBe("light");

    fireEvent.click(screen.getByTestId("prep-lab-loupe-8x"));
    expect(screen.getByTestId("prep-lab-stage-preview").getAttribute("data-loupe-zoom")).toBe("8");
  });

  it("renders R48..R54 localized issues and 1-Click Auto-Fix inside ProjectReadinessModal", async () => {
    const runResult: QcRunResponseData = {
      qcRunId: "qc-17-5",
      projectId: SAMPLE_PROJECT_ID,
      targetKind: "APP_SCREEN",
      targetId: "hero-screen",
      layoutSha1: LAYOUT_SHA1_40,
      viewports: [1440, 1280, 390],
      verdict: "FAIL",
      effectiveVerdict: "FAIL",
      p0Count: 1,
      p1Count: 1,
      ssimScore: 0.98,
      autofixAttempt: 0,
      maxAutofixAttempts: 3,
      cacheHit: false,
      usedFallback: false,
      rulesEvaluated: 54,
      breakerStatus: {
        isOpen: false,
        consecutiveCrashes: 0,
        totalCrashes: 0,
        totalRestarts: 0,
      },
      issues: [
        {
          id: "iss-r48",
          ruleId: "R48_CSS_BACKDROP_ROOT_TRAP",
          category: "runtime",
          severity: "P0",
          message: "Root filter: blur(0px) breaks backdrop-filter",
          viewportWidth: 1280,
          deterministicFixable: true,
        },
        {
          id: "iss-r54",
          ruleId: "R54_SHORT_WIDE_VIEWPORT_FIT",
          category: "layout",
          severity: "P1",
          message: "1280x720 CTA clipped",
          viewportWidth: 1280,
          deterministicFixable: false,
        },
      ],
      createdAt: Date.now(),
    };

    const onDeterministicFix = vi.fn();
    render(
      <ProjectReadinessModal
        open
        projectId={SAMPLE_PROJECT_ID}
        runResult={runResult}
        isRunning={false}
        onClose={vi.fn()}
        onRunQc={vi.fn()}
        onDeterministicFix={onDeterministicFix}
      />
    );

    expect(screen.getByTestId("qc-layer1-section").textContent).toContain("R01–R54");
    expect(screen.getByTestId("qc-rule-r48-backdrop-root")).toBeTruthy();
    expect(screen.getByTestId("qc-rule-r54-short-wide")).toBeTruthy();
    expect(screen.getByTestId("readiness-issue-iss-r48").textContent).toContain("R48");
    expect(screen.getByTestId("readiness-issue-iss-r54").textContent).toContain("R54");
    fireEvent.click(screen.getByTestId("readiness-issue-action-iss-r48"));
    await waitFor(() => expect(onDeterministicFix).toHaveBeenCalledTimes(1));
  });

  it("maintains 9-locale key parity & zero Node Buffer / Tailwind dark: in Prep Lab & QC UI modules", () => {
    const locales = ["vi", "en", "zh", "ja", "ko", "fr", "es", "pt", "it"];
    const baseEn = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), "src/i18n/locales/en.json"), "utf8"));
    const requiredPrepKeys = Object.keys(baseEn.prepLab);
    const requiredSkinKeys = Object.keys(baseEn.stageSkin);

    for (const loc of locales) {
      const data = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), `src/i18n/locales/${loc}.json`), "utf8"));
      expect(Object.keys(data.prepLab).sort()).toEqual(requiredPrepKeys.sort());
      expect(Object.keys(data.stageSkin).sort()).toEqual(requiredSkinKeys.sort());
      for (let n = 48; n <= 54; n += 1) {
        expect(data.visualQc[`ruleR${n}Title`]).toBeTruthy();
        expect(data.visualQc[`ruleR${n}Hint`]).toBeTruthy();
      }
    }

    for (const rel of [
      "src/lib/validations/prep-lab.ts",
      "src/lib/validations/choreography.ts",
      "src/lib/surface-skins-oklch.ts",
      "src/api/prep-lab.ts",
      "src/features/prep-lab/rgba-png-encoder.ts",
      "src/features/prep-lab/tile-undo-buffer.ts",
      "src/features/prep-lab/workers/prep-lab-types.ts",
      "src/features/prep-lab/workers/prep-lab-cutout-and-crop.ts",
      "src/features/prep-lab/workers/prep-lab-glass-relight-ascii.ts",
      "src/features/prep-lab/workers/prep-lab-dither-duotone.ts",
      "src/features/prep-lab/workers/prep-lab-processor.ts",
      "src/features/prep-lab/workers/prep-lab-worker.ts",
      "src/features/prep-lab/PrepLabImageIntakeBar.tsx",
      "src/features/prep-lab/PrepLabModePanels.tsx",
      "src/features/prep-lab/PrepLabControlsPane.tsx",
      "src/features/prep-lab/PrepLabStagePreview.tsx",
      "src/features/prep-lab/usePrepLabController.ts",
      "src/features/prep-lab/PrepLabWorkspacePanel.tsx",
      "src/features/prep-lab/WorkbenchPrepLabHost.tsx",
      "src/features/sketch-polish/OklchSurfaceSkinSwitcher.tsx",
      "src/features/visual-qc/readiness-rule-copy.ts",
      "src/features/visual-qc/ReadinessSpecSections.tsx",
      "src/features/visual-qc/ReadinessIssueSections.tsx",
      "src/features/visual-qc/ProjectReadinessModal.tsx",
    ]) {
      const code = fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
      expect(code).not.toMatch(/\bBuffer\./);
      expect(code).not.toMatch(/(?:^|[\s"'`])dark:/);
    }
  });

  it("enforces full R48..R54 static parity in packages/design-craft/engine/qc-tools.mjs (including R50 subtree scoping, R53 reduced-motion, and R54 short-wide 1280x720)", async () => {
    const { qcFxRuntimeParity } = (await import("../../packages/design-craft/engine/qc-tools.mjs")) as {
      qcFxRuntimeParity: (input: { html: string }) => {
        passed: boolean;
        rulesChecked: string[];
        issues: Array<{ ruleId: string }>;
      };
    };

    const trap = qcFxRuntimeParity({
      html: `<!doctype html><html><head><style>
        .hero { min-height: 900px; animation: drift 2s infinite; }
        @keyframes drift { from { left: 0px; } to { left: 20px; } }
      </style></head><body>
        <button aria-label="Menu"><svg aria-hidden="true"></svg></button>
        <h1 class="split-char"><span>H</span><span>i</span></h1>
        <cowok-glass data-ff-id="no-img"></cowok-glass>
      </body></html>`,
    });
    expect(trap.passed).toBe(false);
    expect(trap.rulesChecked).toEqual([
      "R48_CSS_BACKDROP_ROOT_TRAP",
      "R49_CANVAS_WEBGL_CLEANUP_AND_FALLBACK",
      "R50_TEXT_SPLIT_A11Y_PARITY",
      "R51_GPU_ONLY_MOTION_PROPERTY_LINT",
      "R52_EXTERNAL_CDN_EGRESS_GUARD",
      "R53_REDUCED_MOTION_ACTIVE_GUARD",
      "R54_SHORT_WIDE_VIEWPORT_FIT",
    ]);
    const hitIds = new Set(trap.issues.map((i) => i.ruleId));
    expect(hitIds.has("R49_CANVAS_WEBGL_CLEANUP_AND_FALLBACK")).toBe(true);
    expect(hitIds.has("R50_TEXT_SPLIT_A11Y_PARITY")).toBe(true);
    expect(hitIds.has("R51_GPU_ONLY_MOTION_PROPERTY_LINT")).toBe(true);
    expect(hitIds.has("R53_REDUCED_MOTION_ACTIVE_GUARD")).toBe(true);
    expect(hitIds.has("R54_SHORT_WIDE_VIEWPORT_FIT")).toBe(true);

    const clean = qcFxRuntimeParity({
      html: `<!doctype html><html><head><style>
        .split-char span { opacity: 1; }
        .hero { min-height: min(680px, 85svh); animation: glide 1s ease; }
        @keyframes glide { from { transform: translateX(0); } to { transform: translateX(12px); } }
        @media (prefers-reduced-motion: reduce) { .hero { animation: none; } }
      </style></head><body>
        <h1 class="split-word" aria-label="Hi"><span aria-hidden="true">Hi</span></h1>
        <cowok-glass><img src="./hero.webp" alt="Hero" /></cowok-glass>
      </body></html>`,
    });
    expect(clean.passed).toBe(true);
    expect(clean.issues).toEqual([]);
  });
});
