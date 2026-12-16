// @vitest-environment jsdom
// @story 17.4
// @implements AC-02, AC-04, AC-05, AC-06 (76-Item Catalog, Parametric Sliders, Pre-V42 Guard, Laptop 1280x720, Live Compare, Reduced Motion, 9-Locale Parity)
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  CORE_PARAM_SLIDERS_LIMIT,
  DEFAULT_MASTER_FX_CATALOG,
  buildCssVarsFromParamSpecs,
  buildSparseFxOverride,
  validateFxOverrideAgainstSpecs,
  validatePreV42ParametricPayload,
} from "../../src/lib/validations/material-vault";
import { ViewportPresetSchema, normalizeViewportPreset } from "../../src/lib/validations/screen-fixture";
import { MaterialsClient } from "../../src/api/materials";
import { buildByteZeroBridgeScript } from "../../src/features/flow/utils/html-sandbox-bridge";
import { HtmlPreviewToolbar } from "../../src/features/flow/components/HtmlPreviewToolbar";
import { CmsBlockEditor } from "../../src/features/flow/components/CmsBlockEditor";
import { FxVisualStage } from "../../src/features/flow/components/FxVisualStage";
import { FX_VI_TITLES } from "../../src/features/flow/components/UnifiedEditPlaneEffectsTab";
import type { SlidePhaseItem } from "../../src/features/flow/components/companion-canvas-data";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const SAMPLE_SLIDE: SlidePhaseItem = {
  id: "SLD-01ARZ3NDEKTSV4RRFFQ69G5FAV",
  code: "SLD-01 • HERO",
  title: "Hero Stage",
  headline: "Clarity Matrix",
  subtitle: "Deterministic Motion",
  kpi1: 1200,
  kpi2: "99.9%",
  kpi3: "8ms",
};

const PARAMETRIC_FX_TARGET_FILES = [
  "src/lib/validations/fx-parametric.ts",
  "src/lib/validations/material-vault.ts",
  "src/lib/validations/screen-fixture.ts",
  "src/api/materials.ts",
  "src/features/flow/components/CompanionPreviewDeviceFrame.tsx",
  "src/features/flow/components/HtmlPreviewSlideControls.tsx",
  "src/features/flow/components/HtmlPreviewToolbar.tsx",
  "src/features/flow/components/CompanionLiveHtmlRightPane.tsx",
  "src/features/flow/components/UnifiedEditPlaneEffectsTab.tsx",
  "src/features/flow/components/FxVisualStage.tsx",
  "src/features/flow/components/EffectsShowroomModal.tsx",
  "src/features/flow/components/CmsBlockEditor.tsx",
];

function collectLeafKeys(obj: Record<string, unknown>, prefix = ""): Set<string> {
  const keys = new Set<string>();
  for (const [k, v] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      for (const child of collectLeafKeys(v as Record<string, unknown>, next)) keys.add(child);
    } else {
      keys.add(next);
    }
  }
  return keys;
}

describe("Story 17.4 — Parametric FX, Pre-V42 Guard, 6 Viewports, Live Compare & Reduced Motion", () => {
  it("exposes 96 canonical FX items with <= 3 core sliders each and enforces pre-V42 bounds guard", () => {
    expect(DEFAULT_MASTER_FX_CATALOG.length).toBe(96);
    for (const id of [
      "micro-skeleton-shimmer",
      "micro-drag-reorder-lift",
      "micro-dropdown-scale",
      "micro-view-crossfade",
    ]) {
      expect(DEFAULT_MASTER_FX_CATALOG.some((item) => item.id === id), `Missing ${id}`).toBe(true);
      expect(FX_VI_TITLES[id], `Missing FX_VI_TITLES[${id}]`).toBeDefined();
    }

    const blurItem = DEFAULT_MASTER_FX_CATALOG.find((item) => item.id === "text-char-blur-reveal");
    expect(blurItem).toBeDefined();
    expect(FX_VI_TITLES["text-char-blur-reveal"]).toBeDefined();

    for (const item of DEFAULT_MASTER_FX_CATALOG) {
      const specs = item.paramSpecs ?? [];
      expect(specs.length).toBeGreaterThanOrEqual(2);
      const coreCount = specs.filter((s) => s.tier === "core").length;
      expect(coreCount).toBeLessThanOrEqual(CORE_PARAM_SLIDERS_LIMIT);
    }

    const specs = blurItem!.paramSpecs!;
    const okRes = validateFxOverrideAgainstSpecs({ presetId: "text-char-blur-reveal", over: { k: 0.9, p1: 800 } }, specs);
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.cssVars["--cowok-fx-intensity"]).toBe("0.9");
      expect(okRes.cssVars["--cowok-fx-dur"]).toBe("800ms");
    }

    // Rejects unknown preset, unknown param key, out-of-range values, and invalid fxStack[*] entries
    expect(validatePreV42ParametricPayload({ parametricOverride: { presetId: "unknown-fx", over: { k: 0.5 } } }).ok).toBe(false);
    expect(validatePreV42ParametricPayload({ fxStack: [{ channel: "entrance", fxId: "text-char-blur-reveal", over: { p1: 99_999 }, cssVars: {} }] }).ok).toBe(false);
    expect(validateFxOverrideAgainstSpecs({ presetId: "text-char-blur-reveal", over: { bogus: 1 } }, specs).ok).toBe(false);
    expect(validateFxOverrideAgainstSpecs({ presetId: "text-char-blur-reveal", over: { p1: 99_999 } }, specs).ok).toBe(false);

    // Sparse builder omits default values
    const sparse = buildSparseFxOverride("text-char-blur-reveal", specs, { k: 0.9, p1: 650, p2: 22 });
    expect(sparse).toEqual({ presetId: "text-char-blur-reveal", over: { k: 0.9 } });
    const vars = buildCssVarsFromParamSpecs(specs, sparse.over);
    expect(vars["--cowok-fx-intensity"]).toBe("0.9");
    expect(vars["--cowok-fx-dur"]).toBe("650ms");
  });

  it("MaterialsClient.compileProjectMotion validates request & response with Zod (MG-05)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
      if (url.includes("/api/auth/local-session") || url.includes("/api/auth/session")) {
        return new Response(JSON.stringify({ sessionToken: "tok-test-17-4" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            cssVariablesBlock: ":root { --cowok-fx-intensity: 0.85; }",
            linearEasingCss: "linear(0, 0.5 40%, 1)",
            waapiOrRafRuntime: "/* waapi */",
            reducedMotionCss: "@media (prefers-reduced-motion: reduce) {}",
            warnings: [],
          },
          requestId: "req-17-4",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const client = new MaterialsClient();
    const res = await client.compileProjectMotion("proj-17-4", {
      surface: "fe-app",
      reducedMotion: false,
      seed: 7,
      timelineStages: [],
      elementOverrides: [{ presetId: "text-char-blur-reveal", over: { k: 0.85 } }],
    });

    expect(res.ok).toBe(true);
    expect(res.data.linearEasingCss).toContain("linear(");
    expect(fetchSpy.mock.calls.some(([u]) => String(u).includes("/api/v1/projects/proj-17-4/motion/compile"))).toBe(true);
    fetchSpy.mockRestore();
  });

  it("supports all 6 responsive viewport presets including laptop-1280x720 short-wide mode", () => {
    expect(ViewportPresetSchema.parse("desktop-1440")).toBe("desktop-1440");
    expect(ViewportPresetSchema.parse("laptop-1280x720")).toBe("laptop-1280x720");
    expect(ViewportPresetSchema.parse("laptop")).toBe("laptop-1280x720");
    expect(ViewportPresetSchema.parse("1280x720")).toBe("laptop-1280x720");
    expect(normalizeViewportPreset("laptop-1280")).toBe("laptop-1280x720");
    expect(ViewportPresetSchema.parse("tablet-768")).toBe("tablet-768");
    expect(ViewportPresetSchema.parse("fold-inner-712")).toBe("fold-inner-712");
    expect(ViewportPresetSchema.parse("mobile-390")).toBe("mobile-390");
    expect(ViewportPresetSchema.parse("fold-outer-344")).toBe("fold-outer-344");
  });

  it("HtmlPreviewToolbar exposes Live Compare (Split + Hold Space ignoring editable inputs) & Reduced Motion", () => {
    render(
      <div>
        <input data-testid="editable-probe-input" defaultValue="" />
        <HtmlPreviewToolbar
          structureLens="userflow"
          pointerMode="interact"
          onSetPointerMode={vi.fn()}
          activeSubState="DEFAULT"
          onSelectSubState={vi.fn()}
          isInlineCodeOpen={false}
          onToggleInlineCode={vi.fn()}
          viewportPreset="laptop-1280x720"
          onSetViewportPreset={vi.fn()}
          aspectRatio="auto"
          onSetAspectRatio={vi.fn()}
          isPresenting={false}
          onTogglePresenting={vi.fn()}
          isLeftStructureHidden={false}
          onToggleLeftStructureHidden={vi.fn()}
        />
      </div>
    );

    // 1) Click via Overflow menu toggles Split mode & shows active Split pill
    expect(screen.queryByTestId("toolbar-live-compare-btn")).toBeNull();
    fireEvent.click(screen.getByTestId("toolbar-more-actions-btn"));
    fireEvent.click(screen.getByTestId("overflow-live-compare-btn"));
    expect(screen.getByTestId("toolbar-live-compare-btn").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByTestId("toolbar-live-compare-btn"));
    expect(screen.queryByTestId("toolbar-live-compare-btn")).toBeNull();

    // 2) Space on window holds Original
    fireEvent.keyDown(window, { code: "Space", key: " " });
    expect(screen.getByTestId("toolbar-live-compare-btn").getAttribute("aria-pressed")).toBe("true");
    fireEvent.keyUp(window, { code: "Space", key: " " });
    expect(screen.queryByTestId("toolbar-live-compare-btn")).toBeNull();

    // 3) Space inside editable input is ignored
    const input = screen.getByTestId("editable-probe-input");
    input.focus();
    fireEvent.keyDown(input, { code: "Space", key: " " });
    expect(screen.queryByTestId("toolbar-live-compare-btn")).toBeNull();
  });

  it("CmsBlockEditor renders dismissible 02 HOW IT WORKS, Simple Default hiding Advanced View until toggled, Timeline Scrubber, <=3 core sliders, nested Advanced & sparse override patch", () => {
    const onPatch = vi.fn();
    render(
      <CmsBlockEditor
        structureLens="userflow"
        surface="fe-app"
        selectedElementFfId="ff-17-4-hero"
        selectedArchetype="hero"
        initialElementPatch={{
          fxStack: [{ channel: "entrance", fxId: "text-char-blur-reveal", cssVars: {} }],
        }}
        activeSlide={SAMPLE_SLIDE}
        slideUid={SAMPLE_SLIDE.id}
        slots={[]}
        speakerNotes=""
        syncState="SYNCED"
        overflowAlert={null}
        customHtmlOverride={false}
        onCloseDrawer={vi.fn()}
        onComposingChange={vi.fn()}
        onEditField={vi.fn()}
        onEditSpeakerNotes={vi.fn()}
        onApplyElementPatch={onPatch}
      />
    );

    fireEvent.click(screen.getByTestId("uep-tab-effects"));

    // 02 HOW IT WORKS tip opens on ? button click and closes cleanly
    expect(screen.queryByTestId("uep-how-it-works-tip")).toBeNull();
    fireEvent.click(screen.getByTestId("uep-how-it-works-btn"));
    expect(screen.getByTestId("uep-how-it-works-tip")).toBeTruthy();
    fireEvent.click(screen.getByTestId("uep-dismiss-how-it-works-btn"));
    expect(screen.queryByTestId("uep-how-it-works-tip")).toBeNull();

    // Simple View default: Advanced View collapsed, Replay & friendly chip visible
    const advancedToggle = screen.getByTestId("uep-fx-advanced-toggle");
    expect(advancedToggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByTestId("uep-replay-fx-btn")).toBeTruthy();
    expect(screen.queryByTestId("uep-fx-advanced-panel")).toBeNull();
    expect(screen.queryByTestId("uep-timeline-scrubber")).toBeNull();
    expect(screen.queryByTestId("uep-parametric-sliders")).toBeNull();
    expect(screen.queryByTestId("uep-stagger-delay-select")).toBeNull();

    // Expand Advanced View reveals timing selects, Reduced Motion toggle, Timeline Scrubber & Parametric Sliders
    fireEvent.click(advancedToggle);
    expect(advancedToggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByTestId("uep-fx-advanced-panel")).toBeTruthy();
    const reducedBtn = screen.getByTestId("toolbar-reduced-motion-btn");
    expect(reducedBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(reducedBtn);
    expect(reducedBtn.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("uep-stagger-delay-select")).toBeTruthy();
    expect(screen.getByTestId("uep-timeline-scrubber")).toBeTruthy();

    // <= 3 inline core sliders, nested param Advanced collapsed initially
    const slidersRoot = screen.getByTestId("uep-parametric-sliders");
    const coreRows = slidersRoot.querySelectorAll('[data-param-tier="core"]');
    expect(coreRows.length).toBeLessThanOrEqual(CORE_PARAM_SLIDERS_LIMIT);
    expect(screen.queryByTestId("uep-parametric-advanced-section")).toBeNull();

    // Expand nested Advanced reveals p3 blurRadius
    fireEvent.click(screen.getByTestId("uep-parametric-advanced-toggle"));
    expect(screen.getByTestId("uep-parametric-advanced-section")).toBeTruthy();
    expect(screen.getByTestId("uep-param-input-p3")).toBeTruthy();

    // Adjust slider k -> emits sparse { presetId, over } + --cowok-fx-intensity
    fireEvent.change(screen.getByTestId("uep-param-input-k"), { target: { value: "0.95" } });
    expect(onPatch).toHaveBeenLastCalledWith(
      "ff-17-4-hero",
      expect.objectContaining({
        fxStack: expect.arrayContaining([
          expect.objectContaining({
            fxId: "text-char-blur-reveal",
            over: { k: 0.95 },
            cssVars: expect.objectContaining({ "--cowok-fx-intensity": "0.95" }),
          }),
        ]),
      }),
      expect.objectContaining({
        patchPayload: expect.objectContaining({
          parametricOverride: { presetId: "text-char-blur-reveal", over: { k: 0.95 } },
        }),
      })
    );

    // Compact FX card tiles keep uep-fx-toggle-* clickable with zero nested buttons
    const revealToggleBtn = screen.getByTestId("uep-fx-toggle-reveal");
    expect(revealToggleBtn.querySelector("button")).toBeNull();
  });

  it("buildByteZeroBridgeScript preserves entrance transforms, hydrates bridge CSS, and resets cowok-in-view on FX replay", () => {
    const script = buildByteZeroBridgeScript({
      epoch: 1,
      bootSecret: "a".repeat(24),
      artifactSha256: "b".repeat(64),
      domAnchorHash: "c".repeat(16),
    });
    expect(script).not.toContain("transform:var(--fx-transform,none)");
    expect(script).toContain("[data-cowok-fx-composed='1'][data-cowok-fx-has-transform='1']{transform:var(--fx-transform)}");
    expect(script).toContain("data-cowok-replaying");
    expect(script).toContain("ensureFixtureAndHoverStyleTag()");
    expect(script).toContain("--cowok-fx-speed");
  });

  it("FxVisualStage renders real mini-specimens (Option 1) and interactive pointer-reactive HoverStage (Option 4)", () => {
    const blurItem = DEFAULT_MASTER_FX_CATALOG.find((x) => x.id === "text-char-blur-reveal")!;
    const ringItem = DEFAULT_MASTER_FX_CATALOG.find((x) => x.id === "svg-ring-arc-draw")!;
    const asciiItem = DEFAULT_MASTER_FX_CATALOG.find((x) => x.id === "ascii-glyph-matrix")!;
    const tiltItem = DEFAULT_MASTER_FX_CATALOG.find((x) => x.id === "tilt-3d")!;

    render(
      <div>
        <FxVisualStage item={blurItem} isActive={false} />
        <FxVisualStage item={ringItem} isActive />
        <FxVisualStage item={asciiItem} isActive={false} />
        <FxVisualStage item={tiltItem} isActive={false} />
      </div>
    );

    expect(screen.getByTestId("uep-fx-stage-text-char-blur-reveal").querySelector('[data-specimen="text-blur"]')).toBeTruthy();
    expect(screen.getByTestId("uep-fx-stage-svg-ring-arc-draw").querySelector('[data-specimen="svg-ring"]')).toBeTruthy();
    expect(screen.getByTestId("uep-fx-stage-ascii-glyph-matrix").querySelector('[data-specimen="ascii-matrix"]')).toBeTruthy();

    const hoverStage = screen.getByTestId("uep-fx-stage-tilt-3d").querySelector('[data-pointer-reactive="true"]') as HTMLElement;
    expect(hoverStage).toBeTruthy();
    expect(hoverStage.getAttribute("data-pointer-active")).toBe("false");
    fireEvent.pointerMove(hoverStage, { clientX: 80, clientY: 20 });
    expect(hoverStage.getAttribute("data-pointer-active")).toBe("true");
    fireEvent.pointerLeave(hoverStage);
    expect(hoverStage.getAttribute("data-pointer-active")).toBe("false");
  });

  it("Formatting Guardian: 100% 9-locale parity and zero dark:/toLocaleString/Buffer leaks across edited Story 17.4 files", () => {
    const localesDir = path.resolve(process.cwd(), "src/i18n/locales");
    const locales = ["vi", "en", "zh", "ja", "ko", "fr", "es", "pt", "it"];
    const viJson = JSON.parse(fs.readFileSync(path.join(localesDir, "vi.json"), "utf-8")) as Record<string, unknown>;
    const viKeys = collectLeafKeys(viJson);

    for (const loc of locales.slice(1)) {
      const json = JSON.parse(fs.readFileSync(path.join(localesDir, `${loc}.json`), "utf-8")) as Record<string, unknown>;
      const locKeys = collectLeafKeys(json);
      const missing = Array.from(viKeys).filter((k) => !locKeys.has(k));
      const extra = Array.from(locKeys).filter((k) => !viKeys.has(k));
      expect(missing, `${loc}.json missing keys`).toEqual([]);
      expect(extra, `${loc}.json extra keys`).toEqual([]);
    }

    for (const relPath of PARAMETRIC_FX_TARGET_FILES) {
      const src = fs.readFileSync(path.resolve(process.cwd(), relPath), "utf-8");
      expect(src, `${relPath} must not call toLocaleString`).not.toContain(".toLocaleString(");
      expect(src, `${relPath} must not use Buffer.*`).not.toMatch(/\bBuffer\./);
      expect(src, `${relPath} must not use Tailwind dark: class`).not.toMatch(/className="[^"]*\bdark:/);
    }
  });

  it("wires de-catalog-lookup and de-compile-motion into builder-tools and design-craft MCP server", async () => {
    const builderMod = await import("../../packages/design-craft/engine/builder-tools.mjs");
    const mcpMod = await import("../../packages/design-craft/mcp/server.mjs");

    const tools = mcpMod.listToolDefinitions();
    const toolNames = tools.map((t: { name: string }) => t.name);
    expect(toolNames).toContain("de-catalog-lookup");
    expect(toolNames).toContain("de-compile-motion");

    const catalogResult = builderMod.deCatalogLookup({
      catalog: "motion-archetypes",
      surface: "website",
      query: "blur",
    });
    expect(catalogResult.ok).toBe(true);
    expect(catalogResult.totalMatched).toBeGreaterThanOrEqual(2);
    expect(catalogResult.items.some((i: { id: string }) => i.id === "text-char-blur-reveal")).toBe(true);

    const compiled = builderMod.deCompileMotion({
      archetype: "text-char-blur-reveal",
      surface: "website",
      useSpring: true,
      seed: 42,
      count: 6,
    });
    expect(compiled.ok).toBe(true);
    expect(compiled.springLinearCss).toMatch(/^linear\(/);
    expect(compiled.lcgOrder).toHaveLength(6);
    expect(compiled.reducedMotionCss).toContain("prefers-reduced-motion: reduce");
    expect(compiled.runtimeBootstrapSnippet).toContain("IntersectionObserver");
  });
});
