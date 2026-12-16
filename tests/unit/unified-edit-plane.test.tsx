// @vitest-environment jsdom
// @story 17.2
// @implements AC-01, AC-02, AC-03, AC-04, AC-05 (Unified 2-Tab Edit Plane, 143 Icons, 7-Chart/Table, Multi-FX & 24 MIT Micro-FX, Selective Sync, Quick Variations, Dual-State Chat & Formatting Guardian)
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  DEFAULT_MASTER_FX_CATALOG,
  MaterialVaultSchemas,
  computeLocalPivotTable,
  convertChartSpecKind,
  largestRemainderPercentages,
  runPreSaveHarmonyAudit,
  sanitizeCustomSvgMarkup,
  type ComponentVariationItem,
  type SyncPreviewItem,
} from "../../src/lib/validations/material-vault";
import { MaterialsClient } from "../../src/api/materials";
import { buildByteZeroBridgeScript } from "../../src/features/flow/utils/html-sandbox-bridge";
import { CmsBlockEditor } from "../../src/features/flow/components/CmsBlockEditor";
import { ALL_MANIFEST_ICON_NAMES, BrandIconAndAssetPicker, CORE_BRAND_SEMANTIC_ICONS, SYSTEM_DOMAIN_ICONS } from "../../src/features/flow/components/BrandIconAndAssetPicker";
import { ChartAndTableStudioBlock } from "../../src/features/flow/components/ChartAndTableStudioBlock";
import { FX_RECIPES, FX_VI_TITLES, filterEffectsDualDimension } from "../../src/features/flow/components/UnifiedEditPlaneEffectsTab";
import { EffectsShowroomModal } from "../../src/features/flow/components/EffectsShowroomModal";
import { ProjectSyncReviewModal } from "../../src/features/flow/components/ProjectSyncReviewModal";
import { PreSaveHarmonyPopover, extractElementOuterHtmlByFfId, resolveActiveEditFfId } from "../../src/features/flow/components/PreSaveHarmonyPopover";
import { InlineQuickVariationsBar } from "../../src/features/flow/components/InlineQuickVariationsBar";
import { StageSpatialActionPill } from "../../src/features/flow/components/StageSpatialActionPill";
import { HtmlPreviewToolbar } from "../../src/features/flow/components/HtmlPreviewToolbar";
import { ContextualNodeFloatingChat } from "../../src/features/flow/components/ContextualNodeFloatingChat";
import type { SlidePhaseItem } from "../../src/features/flow/components/companion-canvas-data";

afterEach(() => cleanup());

const SAMPLE_SLIDE: SlidePhaseItem = {
  id: "SLD-01ARZ3NDEKTSV4RRFFQ69G5FAV",
  code: "SLD-01 • HERO",
  title: "Executive Cover",
  headline: "Revenue Growth",
  subtitle: "Q4 summary",
  kpi1: 1200,
  kpi2: "99.9%",
  kpi3: "8ms",
};

const NEW_AND_EDITED_FILES = [
  "src/lib/validations/material-vault.ts",
  "src/api/materials.ts",
  "src/features/flow/components/UnifiedFormatToolbar.tsx",
  "src/features/flow/components/BrandIconAndAssetPicker.tsx",
  "src/features/flow/components/ChartAndTableStudioBlock.tsx",
  "src/features/flow/components/UnifiedEditPlaneEffectsTab.tsx",
  "src/features/flow/components/EffectsShowroomModal.tsx",
  "src/features/flow/components/PreSaveHarmonyPopover.tsx",
  "src/features/flow/components/ProjectSyncReviewModal.tsx",
  "src/features/flow/components/InlineQuickVariationsBar.tsx",
  "src/features/flow/components/CmsBlockEditor.tsx",
];

describe("Story 17.2 — Non-Duplicate Unified Left Edit Plane, Multi-FX, Sync, Quick Variations & Formatting Guardian", () => {
  it("AC-01: enforces 2-Tab IA, 0 duplicate Save buttons, Direct-on-Canvas text (no textboxes), slide-only Speaker Notes, dirty-gated header tooltips & surface-filtered rolling modes", () => {
    const onPatch = vi.fn();
    const { rerender } = render(
      <CmsBlockEditor
        structureLens="userflow"
        surface="fe-app"
        selectedElementFfId="ff-hero-card"
        selectedArchetype="card"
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

    // Zero duplicate Save button inside Left Edit Plane
    expect(screen.queryByTestId("cms-save-btn")).toBeNull();
    // Direct-on-canvas hint present, duplicate headline/subtitle inputs absent
    expect(screen.getByTestId("uep-direct-canvas-text-hint")).toBeTruthy();
    expect(screen.queryByTestId("cms-input-headline")).toBeNull();
    expect(screen.queryByTestId("cms-input-subtitle")).toBeNull();
    // Speaker Notes hidden on fe-app
    expect(screen.queryByTestId("uep-speaker-notes-tray")).toBeNull();
    // 2 Tabs present
    expect(screen.getByTestId("unified-edit-plane-tabs")).toBeTruthy();
    expect(screen.getByTestId("uep-tab-edit")).toBeTruthy();
    expect(screen.getByTestId("uep-tab-effects")).toBeTruthy();

    // 3 Header buttons disabled initially with explanatory tooltips
    const lockBtn = screen.getByTestId("uep-header-lock-ai-btn") as HTMLButtonElement;
    const promoteBtn = screen.getByTestId("uep-header-promote-spec-btn") as HTMLButtonElement;
    const qvBtn = screen.getByTestId("uep-header-quick-variations-btn") as HTMLButtonElement;
    expect(lockBtn.disabled).toBe(true);
    expect(promoteBtn.disabled).toBe(true);
    expect(qvBtn.disabled).toBe(true);
    expect(lockBtn.getAttribute("title")).toBeTruthy();
    expect(promoteBtn.getAttribute("title")).toBeTruthy();
    expect(qvBtn.getAttribute("title")).toBeTruthy();

    // sticky-stack-y available on fe-app
    const flowSelectApp = screen.getByTestId("uep-collection-flow-mode") as HTMLSelectElement;
    expect(Array.from(flowSelectApp.options).some((o) => o.value === "sticky-stack-y")).toBe(true);

    // Changing typography enables lock, promote & quick-variations buttons
    fireEvent.change(screen.getByTestId("uep-font-size-select"), { target: { value: "24" } });
    expect(onPatch).toHaveBeenCalled();
    expect(lockBtn.disabled).toBe(false);
    expect(promoteBtn.disabled).toBe(false);
    expect(qvBtn.disabled).toBe(false);

    // Rerender as slide-deck: sticky-stack-y hidden & Speaker Notes shown
    rerender(
      <CmsBlockEditor
        structureLens="slide-cms"
        surface="slide-deck"
        selectedElementFfId="ff-slide-card"
        selectedArchetype="card"
        activeSlide={SAMPLE_SLIDE}
        slideUid={SAMPLE_SLIDE.id}
        slots={[]}
        speakerNotes="Talk track"
        syncState="SYNCED"
        overflowAlert={null}
        customHtmlOverride={false}
        onCloseDrawer={vi.fn()}
        onComposingChange={vi.fn()}
        onEditField={vi.fn()}
        onEditSpeakerNotes={vi.fn()}
      />
    );
    expect(screen.getByTestId("uep-speaker-notes-tray")).toBeTruthy();
    const flowSelectSlide = screen.getByTestId("uep-collection-flow-mode") as HTMLSelectElement;
    expect(Array.from(flowSelectSlide.options).some((o) => o.value === "sticky-stack-y")).toBe(false);
  });

  it("AC-01: BrandIconAndAssetPicker exposes exact 144 icons (29 brand + 115 system), blocks mXSS SVG & triggers 3-style icon variations", () => {
    expect(CORE_BRAND_SEMANTIC_ICONS.length).toBe(29);
    expect(CORE_BRAND_SEMANTIC_ICONS).toContain("deliverable-grid-plus");
    expect(SYSTEM_DOMAIN_ICONS.length).toBe(115);
    expect(ALL_MANIFEST_ICON_NAMES.length).toBe(144);

    expect(sanitizeCustomSvgMarkup('<svg><script>alert(1)</script></svg>').ok).toBe(false);
    expect(sanitizeCustomSvgMarkup('<svg><path').ok).toBe(false);
    expect(sanitizeCustomSvgMarkup('<svg viewBox="0 0 24 24"><path d="M2 2h20"/></svg>').ok).toBe(true);

    const onApply = vi.fn();
    const onSuggest = vi.fn();
    const projectIcons = [
      {
        id: "mat-svg-1",
        slug: "brand-spark",
        title: "Brand Spark",
        promptTerm: "brand spark",
        materialKind: "icon_svg" as const,
        fxChannel: "combo" as const,
        uiGroup: "micro_interactions" as const,
        license: "INTERNAL" as const,
        allowedSurfaces: ["fe-app" as const, "slide-deck" as const],
        allowedContexts: ["icon"],
        payload: { svg: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/></svg>' },
        payloadJson: { svg: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/></svg>' },
      },
    ];
    render(<BrandIconAndAssetPicker projectIconMaterials={projectIcons} onApplyIconPatch={onApply} onRequestIconVariations={onSuggest} />);

    fireEvent.change(screen.getByTestId("uep-icon-search-input"), { target: { value: "workflow" } });
    fireEvent.click(screen.getByTestId("uep-icon-item-workflow"));
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ name: "workflow" }));

    fireEvent.change(screen.getByTestId("uep-icon-search-input"), { target: { value: "" } });
    fireEvent.click(screen.getByTestId("uep-icon-scope-project"));
    expect(screen.getByTestId("uep-custom-svg-preview")).toBeTruthy();
    fireEvent.click(screen.getByTestId("uep-icon-item-brand-spark"));
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ name: "brand-spark", customSvg: expect.stringContaining("<svg") }));

    fireEvent.click(screen.getByTestId("uep-icon-suggest-3-btn"));
    expect(onSuggest).toHaveBeenCalledWith("workflow");
  });

  it("AC-01 & AC-04: ChartAndTableStudioBlock converts bar -> pie to 100.0% via largestRemainder, toggles Table mode, shows E_GSHEET_AUTH_REQUIRED guide & Raw-Data Auto-Pivot", async () => {
    const pcts = largestRemainderPercentages([33, 33, 33]);
    expect(Math.round(pcts.reduce((a, b) => a + b, 0) * 10) / 10).toBe(100);

    const barSpec = {
      kind: "bar" as const,
      title: "Channels",
      series: [{ name: "Sales", points: [{ label: "Web", value: 120 }, { label: "App", value: 80 }] }],
    };
    const pieSpec = convertChartSpecKind(barSpec, "pie");
    expect(pieSpec.kind).toBe("pie");
    expect(pieSpec.series[0]!.points.reduce((a, p) => a + p.value, 0)).toBe(100);

    const onChangeJson = vi.fn();
    const onSubmitIntake = vi.fn().mockResolvedValue({
      ok: false,
      errorCode: "E_GSHEET_AUTH_REQUIRED",
      message: "Private sheet",
    });

    render(
      <ChartAndTableStudioBlock
        ffId="ff-chart-1"
        rawChartsJson={JSON.stringify(barSpec)}
        onChangeChartsJson={onChangeJson}
        onSubmitTabularIntake={onSubmitIntake}
      />
    );

    // Switch bar -> donut triggers proportional 100% conversion
    fireEvent.click(screen.getByTestId("uep-chart-kind-donut"));
    expect(onChangeJson).toHaveBeenCalled();
    const emitted = JSON.parse(onChangeJson.mock.calls[0]![0] as string);
    expect(emitted.kind).toBe("donut");
    expect(emitted.series[0].points.reduce((a: number, p: { value: number }) => a + p.value, 0)).toBe(100);

    // Toggle 8th Table mode
    fireEvent.click(screen.getByTestId("uep-table-mode-toggle"));
    expect(screen.getByTestId("uep-table-mode-view")).toBeTruthy();

    // Private Google Sheet returns E_GSHEET_AUTH_REQUIRED -> shows friendly paste guide
    fireEvent.click(screen.getByTestId("uep-intake-tab-gsheet"));
    fireEvent.change(screen.getByTestId("uep-gsheet-url-input"), { target: { value: "https://docs.google.com/spreadsheets/d/abc123/edit" } });
    fireEvent.click(screen.getByTestId("uep-gsheet-fetch-btn"));
    await waitFor(() => expect(screen.getByTestId("uep-gsheet-auth-guide")).toBeTruthy());

    // Paste duplicate raw transactional rows -> triggers Auto-Pivot bar
    fireEvent.click(screen.getByTestId("uep-switch-to-paste-guide-btn"));
    fireEvent.change(screen.getByTestId("uep-paste-tsv-input"), { target: { value: "Region\tAmount\nNorth\t10\nNorth\t20\nSouth\t15" } });
    fireEvent.click(screen.getByTestId("uep-apply-paste-btn"));
    expect(screen.getByTestId("uep-raw-pivot-bar")).toBeTruthy();
  });

  it("AC-01 & AC-04: Multi-FX catalog includes 96 Rust-synced FX with 36 Clean-Room MIT Micro-Interactions and strictly dual-filters App vs Slide × Component", () => {
    const mitMicros = DEFAULT_MASTER_FX_CATALOG.filter((m) => m.uiGroup === "micro_interactions" && m.license === "MIT");
    expect(DEFAULT_MASTER_FX_CATALOG.length).toBeGreaterThanOrEqual(96);
    expect(mitMicros.length).toBe(36);
    for (const id of [
      "micro-skeleton-shimmer",
      "micro-drag-reorder-lift",
      "micro-dropdown-scale",
      "micro-view-crossfade",
    ]) {
      expect(mitMicros.some((m) => m.id === id)).toBe(true);
    }

    const slideCardFx = filterEffectsDualDimension({ items: DEFAULT_MASTER_FX_CATALOG, surface: "slide-deck", archetype: "card", showAll: false });
    expect(slideCardFx.some((f) => f.id === "parallax")).toBe(false);
    expect(slideCardFx.some((f) => f.id === "sticky-stack-y")).toBe(false);
    expect(slideCardFx.some((f) => f.id === "carousel-x")).toBe(true);
    expect(slideCardFx.some((f) => f.id === "reveal-up")).toBe(true);

    const appButtonFx = filterEffectsDualDimension({ items: DEFAULT_MASTER_FX_CATALOG, surface: "fe-app", archetype: "button", showAll: false });
    expect(appButtonFx.some((f) => f.id === "micro-hold-to-confirm")).toBe(true);
    expect(appButtonFx.some((f) => f.id === "icon-anim-bell-ring")).toBe(true);
  });

  it("AC-05: ProjectSyncReviewModal splits checked vs unchecked items and PreSaveHarmonyPopover records local waiver without V43 endpoint call", () => {
    const audit = runPreSaveHarmonyAudit({
      changes: [{ itemId: "c1", category: "color_tokens", selectorRole: "ff-btn", beforeValue: "a", afterValue: "b", patchPayload: {} }],
      activeFxCount: 5,
      contrastRatio: 3.1,
    });
    expect(audit.passed).toBe(false);
    expect(audit.warnings.some((w) => w.code === "FX_BUDGET")).toBe(true);
    expect(audit.warnings.some((w) => w.code === "LOW_CONTRAST")).toBe(true);

    const onSaveWaiver = vi.fn();
    render(
      <PreSaveHarmonyPopover
        isOpen
        audit={audit}
        onSaveLocalOnly={vi.fn()}
        onSaveLocalWaiver={onSaveWaiver}
        onOpenProjectSyncReview={vi.fn()}
        onClose={vi.fn()}
      />
    );
    fireEvent.click(screen.getByTestId("pre-save-save-waiver-btn"));
    expect(onSaveWaiver).toHaveBeenCalledWith("user_approved_local_design_exception");

    const syncItems: SyncPreviewItem[] = [
      {
        itemId: "sync-color",
        category: "color_tokens",
        summaryKey: "editPlane.color.accentPrimary",
        beforeValue: "var(--action-primary)",
        afterValue: "var(--human-accent)",
        wcagContrastRatio: 7.2,
        defaultChecked: true,
        affectedScreens: [{ screenId: "SCR-01", screenTitle: "Home", matchedCount: 6 }],
        affectedElementCount: 6,
        skippedLockedElements: [{ screenId: "SCR-02", elementFfId: "ff-nav", reason: "LOCKED_RULE_RECEIPT" }],
        targetSpecKeys: ["04_DESIGN_TOKENS.md", "02_BRAND_IDENTITY.md"],
        generatedArtifacts: ["DESIGN_TOKENS.css"],
      },
      {
        itemId: "sync-fx",
        category: "motion_or_micro_fx",
        summaryKey: "editPlane.fx.channel.hover",
        beforeValue: "none",
        afterValue: "spotlight",
        defaultChecked: true,
        affectedScreens: [{ screenId: "SCR-01", screenTitle: "Home", matchedCount: 3 }],
        affectedElementCount: 3,
        skippedLockedElements: [],
        targetSpecKeys: ["08_INTERACTION_STATES.md"],
        generatedArtifacts: [],
      },
    ];
    const onExecute = vi.fn();
    render(<ProjectSyncReviewModal isOpen syncItems={syncItems} currentSpecRevision={4} onClose={vi.fn()} onExecuteSync={onExecute} />);

    const checkboxes = screen.getAllByTestId("project-sync-item-checkbox") as HTMLInputElement[];
    expect(checkboxes.length).toBe(2);
    expect(screen.getByTestId("project-sync-locked-skip-sync-color")).toBeTruthy();

    // Uncheck second item so it stays local-only
    fireEvent.click(checkboxes[1]!);
    fireEvent.click(screen.getByTestId("project-sync-execute-btn"));
    expect(onExecute).toHaveBeenCalledWith({
      checkedItemIds: ["sync-color"],
      uncheckedLocalItemIds: ["sync-fx"],
      expectedSpecRevision: 4,
    });
  });

  it("AC-03 & AC-02: InlineQuickVariationsBar disables actions on Original, StageSpatialActionPill exposes ✨ [V], HtmlPreviewToolbar renders Density Dial & Live Chips, and Floating Chat stays visible with empty selectedNodes", () => {
    const variants: ComponentVariationItem[] = [
      { key: "A", label: "Crisp", rationale: "Clean border", fxChannels: ["border_glow"], patchCssVars: { "--fx-ring-shadow": "0 0 0 1px var(--action-primary)" }, patchHtml: "", promptTerm: "glow-border" },
      { key: "B", label: "Elevated", rationale: "Soft lift", fxChannels: ["hover"], patchCssVars: {}, patchHtml: "", promptTerm: "lift-shadow" },
    ];
    const onApply = vi.fn();
    const { rerender } = render(
      <InlineQuickVariationsBar
        isOpen
        elementFfId="ff-cta-1"
        variants={variants}
        selectedKey="original"
        fallbackMode="deterministic_offline_presets"
        onSelectKey={vi.fn()}
        onApplySelected={onApply}
        onSaveToProject={vi.fn()}
        onSaveToUserGlobal={vi.fn()}
        onClose={vi.fn()}
      />
    );
    expect((screen.getByTestId("qv-apply-selected-btn") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("qv-save-project-btn") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("qv-save-user-global-btn") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("qv-offline-badge")).toBeTruthy();

    rerender(
      <InlineQuickVariationsBar
        isOpen
        elementFfId="ff-cta-1"
        variants={variants}
        selectedKey="A"
        onSelectKey={vi.fn()}
        onApplySelected={onApply}
        onSaveToProject={vi.fn()}
        onSaveToUserGlobal={vi.fn()}
        onClose={vi.fn()}
      />
    );
    expect((screen.getByTestId("qv-apply-selected-btn") as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByTestId("qv-apply-selected-btn"));
    expect(onApply).toHaveBeenCalledWith(variants[0]);

    // StageSpatialActionPill quick-variations icon button (icon-only, no title attr)
    const onPillAction = vi.fn();
    render(
      <StageSpatialActionPill
        target={{ targetType: "html_element", triggerSource: "select-click", selector: '[data-ff-id="ff-1"]', label: "CTA", elementFfId: "ff-1", coveredFfIds: ["ff-1"], rect: { left: 20, top: 20, width: 100, height: 32 } }}
        structureLens="userflow"
        isLeftStructureHidden={false}
        isLeftDagFocusedOnNode={false}
        onSelectAction={onPillAction}
        onClose={vi.fn()}
      />
    );
    const pillQvBtn = screen.getByTestId("spatial-action-quick-variations");
    expect(pillQvBtn.getAttribute("title")).toBeNull();
    fireEvent.click(pillQvBtn);
    expect(onPillAction).toHaveBeenCalledWith("quick-variations");

    // HtmlPreviewToolbar renders Live Chips; Density Dial lives in Edit Studio Tab 1 (CmsBlockEditor)
    const onDensityEvent = vi.fn();
    window.addEventListener("cowok:density-scale-change", onDensityEvent);
    try {
      render(
        <>
          <HtmlPreviewToolbar
            pointerMode="interact"
            onSetPointerMode={vi.fn()}
            isInlineCodeOpen={false}
            onToggleInlineCode={vi.fn()}
            viewportPreset="desktop-1440"
            onSetViewportPreset={vi.fn()}
            aspectRatio="auto"
            onSetAspectRatio={vi.fn()}
            isPresenting={false}
            onTogglePresenting={vi.fn()}
            isLeftStructureHidden={false}
            onToggleLeftStructureHidden={vi.fn()}
            liveStateChips={[{ id: "pricing-modal", kind: "modal", label: "Modal: Pricing", selector: '[data-cowok-modal="pricing-modal"]', active: false }]}
          />
          <CmsBlockEditor
            structureLens="userflow"
            surface="fe-app"
            selectedElementFfId="ff-17-2-hero"
            selectedArchetype="hero"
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
          />
        </>
      );
      expect(screen.getByTestId("toolbar-live-state-chips")).toBeTruthy();
      expect(screen.getByTestId("toolbar-density-dial")).toBeTruthy();
      fireEvent.click(screen.getByTestId("toolbar-density-dial-btn"));
      fireEvent.click(screen.getByTestId("density-option-1.25"));
      expect(onDensityEvent).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("cowok:density-scale-change", onDensityEvent);
    }

    // Dual-State Chat remains visible when selectedNodes is empty
    render(
      <ContextualNodeFloatingChat
        projectId="proj-1"
        sessionId="sess-1"
        selectedNodes={[]}
        alwaysShowWhenCollapsed
        activeElementFfId="ff-cta-1"
        onDeselectNode={vi.fn()}
        onClearSelection={vi.fn()}
      />
    );
    expect(screen.getByTestId("fc-compact-pill")).toBeTruthy();
  });

  it("AC-04: enforces /Formatting Guardian (FG-1..FG-5), zero Buffer.*, zero Micro-Tournament, Zod SDK parsing & 9-locale key parity", async () => {
    for (const relPath of NEW_AND_EDITED_FILES) {
      const content = fs.readFileSync(path.resolve(process.cwd(), relPath), "utf8");
      expect(content, `${relPath} must not call .toLocaleString()`).not.toMatch(/\.toLocale(?:Date|Time)?String\s*\(/);
      expect(content, `${relPath} must not call new Intl.NumberFormat`).not.toMatch(/new\s+Intl\.(?:Number|DateTime)Format/);
      expect(content, `${relPath} must not use Node Buffer`).not.toMatch(/\bBuffer\./);
      expect(content, `${relPath} must not use Micro-Tournament`).not.toMatch(/Micro-Tournament/i);
      expect(content, `${relPath} must not use Tailwind dark: classes`).not.toMatch(/\bdark:[a-z]/);
      expect(content, `${relPath} must not hardcode hex colors`).not.toMatch(/#[0-9a-fA-F]{6}\b/);
    }

    // Verify MaterialsClient parses responses via Zod
    const mockFetch = vi.fn().mockImplementation(async (url: string) => {
      if (String(url).includes("/api/auth/local-session")) {
        return new Response(JSON.stringify({ sessionToken: "tok-123" }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, data: { projectMaterials: [], customizedKit: [], userGlobalMaterials: [], masterCatalog: [] } }), { status: 200 });
    });
    const client = new MaterialsClient({ fetchImpl: mockFetch as unknown as typeof fetch });
    const catalog = await client.getMaterialsCatalog({ projectId: "proj-1", surface: "fe-app", archetype: "card" });
    expect(catalog.ok).toBe(true);

    // Verify canonical 9-locale bundles in src/i18n/locales/ maintain 100% key parity & non-empty translations
    const localesDir = path.resolve(process.cwd(), "src/i18n/locales");
    const locales = ["vi", "en", "zh", "ja", "ko", "fr", "es", "pt", "it"];
    const i18nBundle = Object.fromEntries(
      locales.map((loc) => [
        loc,
        JSON.parse(fs.readFileSync(path.join(localesDir, `${loc}.json`), "utf8")) as Record<string, unknown>,
      ])
    );
    expect(Object.keys(i18nBundle).sort()).toEqual([...locales].sort());

    const flattenKeys = (obj: Record<string, unknown>, prefix = ""): string[] =>
      Object.entries(obj).flatMap(([k, v]) =>
        v && typeof v === "object" && !Array.isArray(v)
          ? flattenKeys(v as Record<string, unknown>, prefix ? `${prefix}.${k}` : k)
          : [prefix ? `${prefix}.${k}` : k]
      );
    const enKeys = flattenKeys(i18nBundle.en!).sort();
    expect(enKeys.length).toBeGreaterThanOrEqual(150);
    for (const loc of locales) {
      expect(flattenKeys(i18nBundle[loc]!).sort()).toEqual(enKeys);
    }
  });

  it("Stage 3 Audit Parity: verifies Rust 1:1 wire payloads, multi-sheet 422 recovery, localized pivot otherLabel, bridge live state & ffId reset", async () => {
    // 1. Wire-format parity for MaterialsClient (tabular-intake, saveProjectMaterial, preview/execute sync)
    const sentBodies: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockFetch = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      const target = String(url);
      if (target.includes("/api/auth/local-session")) {
        return new Response(JSON.stringify({ sessionToken: "tok-audit" }), { status: 200 });
      }
      if (init?.body && typeof init.body === "string") {
        sentBodies.push({ url: target, body: JSON.parse(init.body) as Record<string, unknown> });
      }
      if (target.includes("/tabular-intake")) {
        return new Response(
          JSON.stringify({
            error: {
              code: "E_XLSX_MULTI_SHEET_CHOICE_REQUIRED",
              message: "Multiple sheets detected",
              details: { sheets: [{ name: "Summary", rowCount: 4, colCount: 2, looksAggregated: true, sampleRows: [] }, { name: "RawData", rowCount: 50, colCount: 3, looksAggregated: false, sampleRows: [] }] },
            },
          }),
          { status: 422 }
        );
      }
      if (target.includes("/materials/project")) {
        return new Response(JSON.stringify({ ok: true, data: { id: "m1", slug: "s1", title: "T1", promptTerm: "p1", fxChannel: "combo", payload: { svg: "<svg/>" } } }), { status: 200 });
      }
      if (target.includes("/execute-sync")) {
        return new Response(JSON.stringify({ ok: true, data: { snapshotId: "SNAP-SYNC-1", updatedSpecKeys: ["04_DESIGN_TOKENS"], refactoredScreensCount: 1, refactoredElementsCount: 2, skippedLockedCount: 0, localOnlyCount: 0, createdWaiverIds: [] } }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, data: {} }), { status: 200 });
    });

    const client = new MaterialsClient({ fetchImpl: mockFetch as unknown as typeof fetch });
    const intakeRes = await client.submitTabularIntake({ sourceKind: "xlsx_bytes", payload: "data:application/vnd.ms-excel;base64,UEsDBBQ=", targetKind: "bar" });
    expect(intakeRes.ok).toBe(false);
    expect(intakeRes.errorCode).toBe("E_XLSX_MULTI_SHEET_CHOICE_REQUIRED");
    expect(intakeRes.sheets?.length).toBe(2);
    const intakeWire = sentBodies.find((b) => b.url.includes("/tabular-intake"))!.body;
    expect(intakeWire.xlsxBase64).toBe("UEsDBBQ=");
    expect("payload" in intakeWire).toBe(false);

    const saved = await client.saveProjectMaterial({
      projectId: "proj-1", slug: "s1", title: "T1", plainDescription: "Desc", promptTerm: "p1",
      materialKind: "icon_svg", fxChannel: "combo", allowedContexts: ["icon"], payloadJson: { svg: "<svg/>" },
    });
    expect(saved.data.payloadJson).toEqual({ svg: "<svg/>" });
    const saveWire = sentBodies.find((b) => b.url.includes("/materials/project"))!.body;
    expect(saveWire.payload).toEqual({ svg: "<svg/>" });
    expect("payloadJson" in saveWire).toBe(false);

    await client.executeProjectSync("proj-1", {
      projectId: "proj-1", sourceScreenId: "SCR-1", sourceFfId: "ff-btn",
      checkedItemIds: ["i1"], uncheckedLocalItemIds: [], expectedSpecRevision: 2,
      screenAstRevisions: { "SCR-1": 1 },
      pendingChanges: [{ itemId: "i1", category: "color_tokens", selectorRole: "ff-btn", beforeValue: "a", afterValue: "b", patchPayload: {} }],
    });
    const execWire = sentBodies.find((b) => b.url.includes("/execute-sync"))!.body;
    expect("projectId" in execWire).toBe(false);
    expect(Array.isArray(execWire.pendingChanges)).toBe(true);
    expect((execWire.pendingChanges as unknown[]).length).toBe(1);

    // 2. TableSpecV1Schema accepts Rust TableSourceMeta
    const parsedIntake = MaterialVaultSchemas.TabularIntakeResponseSchema.parse({
      ok: true,
      data: {
        sheets: [],
        isRawTransactional: false,
        warnings: [],
        tableSpec: {
          columns: ["A", "B"],
          rows: [["x", 1]],
          alignments: ["left", "right"],
          highlightRowIndices: [],
          sourceMeta: { sourceKind: "xlsx_bytes", sheetName: "Sheet1", rowCount: 1, colCount: 2, isPivoted: false },
        },
      },
    });
    expect(parsedIntake.data?.tableSpec?.sourceMeta?.rowCount).toBe(1);

    // 3. computeLocalPivotTable supports localized otherLabel
    const pivoted = computeLocalPivotTable(
      { columns: ["Cat", "Val"], rows: [["A", 10], ["B", 9], ["C", 8]], alignments: ["left", "right"], highlightRowIndices: [] },
      { groupByCol: 0, metricCols: [1], aggFn: "sum", topN: 1 },
      "Khác"
    );
    expect(pivoted.rows[1]?.[0]).toBe("Khác");

    // 4. Bridge script supports ACTIVATE_LIVE_STATE, SET_DENSITY_SCALE, LIVE_STATE_CHIPS & extended applyPatchByFfId
    const script = buildByteZeroBridgeScript({ epoch: 1, bootSecret: "a".repeat(24), artifactSha256: "b".repeat(64), domAnchorHash: "c".repeat(16) });
    expect(script).toContain("ACTIVATE_LIVE_STATE");
    expect(script).toContain("SET_DENSITY_SCALE");
    expect(script).toContain("LIVE_STATE_CHIPS");
    expect(script).toContain("applyIconPatchToTarget");
    expect(script).toContain("data-cowok-locked");
  });

  it("Regression P0-1..P0-4: FX_RECIPES/FX_VI_TITLES align with manifest, CmsBlockEditor hydrates per-ffId state, outerHTML/ffId helpers resolve cleanly, and EffectsShowroomModal renders FxVisualStage", () => {
    const manifestIds = new Set(DEFAULT_MASTER_FX_CATALOG.map((item) => item.id));
    for (const rec of FX_RECIPES) {
      for (const id of rec.fxIds) {
        expect(manifestIds.has(id), `FX_RECIPES ${rec.id} -> ${id} must exist in DEFAULT_MASTER_FX_CATALOG`).toBe(true);
      }
    }
    expect(FX_RECIPES.find((r) => r.id === "deck-spotlight")?.fxIds).toEqual(["reveal-left", "spotlight", "micro-odometer-number-roll"]);
    expect(FX_RECIPES.find((r) => r.id === "modern-3d")?.fxIds).toEqual(["scale-in", "tilt-3d", "aurora"]);
    for (const key of Object.keys(FX_VI_TITLES)) {
      expect(manifestIds.has(key), `FX_VI_TITLES key ${key} must exist in DEFAULT_MASTER_FX_CATALOG`).toBe(true);
    }

    const sampleHtml = '<section><div data-ff-id="ff-hero-card"><h2>Hero</h2></div><button data-ff-id="ff-cta">Go</button></section>';
    expect(extractElementOuterHtmlByFfId(sampleHtml, "ff-hero-card")).toContain('data-ff-id="ff-hero-card"');
    expect(extractElementOuterHtmlByFfId(sampleHtml, 'bad"]')).toBe("");
    expect(
      resolveActiveEditFfId("ff-cta", {
        pendingSyncChanges: [{ itemId: "1", category: "color_tokens", selectorRole: "ff-other", beforeValue: "a", afterValue: "b", patchPayload: {} }],
        slots: [],
      })
    ).toBe("ff-cta");
    expect(
      resolveActiveEditFfId(undefined, {
        pendingSyncChanges: [{ itemId: "1", category: "color_tokens", selectorRole: "ff-other", beforeValue: "a", afterValue: "b", patchPayload: {} }],
        slots: [],
      }, "ff-explicit")
    ).toBe("ff-explicit");

    const onPatch = vi.fn();
    const { rerender } = render(
      <CmsBlockEditor
        structureLens="userflow"
        surface="fe-app"
        selectedElementFfId="ff-a"
        selectedArchetype="card"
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
    fireEvent.change(screen.getByTestId("uep-font-size-select"), { target: { value: "24" } });
    fireEvent.click(screen.getByTestId("uep-tab-effects"));
    fireEvent.click(screen.getByTestId("uep-fx-recipe-deck-spotlight"));
    expect(onPatch).toHaveBeenLastCalledWith(
      "ff-a",
      expect.objectContaining({
        fxStack: expect.arrayContaining([
          expect.objectContaining({ fxId: "reveal-left" }),
          expect.objectContaining({ fxId: "spotlight" }),
          expect.objectContaining({ fxId: "micro-odometer-number-roll" }),
        ]),
      }),
      expect.any(Object)
    );

    rerender(
      <CmsBlockEditor
        structureLens="userflow"
        surface="fe-app"
        selectedElementFfId="ff-b"
        selectedArchetype="card"
        initialElementPatch={{ stylePatch: { fontSize: "32px" }, speedMs: 700, fxStack: [{ channel: "entrance", fxId: "reveal", cssVars: {} }] }}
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
    expect((screen.getByTestId("uep-fx-toggle-reveal") as HTMLElement).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByTestId("uep-tab-edit"));
    expect((screen.getByTestId("uep-font-size-select") as HTMLSelectElement).value).toBe("32");

    rerender(
      <CmsBlockEditor
        structureLens="userflow"
        surface="fe-app"
        selectedElementFfId="ff-a"
        selectedArchetype="card"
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
    expect((screen.getByTestId("uep-font-size-select") as HTMLSelectElement).value).toBe("24");
    fireEvent.click(screen.getByTestId("uep-tab-effects"));
    expect((screen.getByTestId("uep-fx-toggle-spotlight") as HTMLElement).getAttribute("aria-pressed")).toBe("true");
    const fxBody = screen.getByTestId("uep-effects-tab-body");
    expect(fxBody.getAttribute("data-reduced-motion")).toBe("false");
    const rmToggle = screen.getByTestId("uep-fx-reduced-motion-toggle");
    fireEvent.click(rmToggle);
    expect(rmToggle.getAttribute("aria-pressed")).toBe("true");
    expect(fxBody.getAttribute("data-reduced-motion")).toBe("true");
    cleanup();

    render(
      <EffectsShowroomModal
        isOpen
        surface="fe-app"
        archetype="card"
        activeFxIds={["spotlight"]}
        onToggleEffect={vi.fn()}
        onClose={vi.fn()}
      />
    );
    const showroomCard = screen.getByTestId("showroom-fx-card-spotlight");
    expect(showroomCard.querySelector("[data-testid='uep-fx-stage-spotlight']")).toBeTruthy();
  });
});
