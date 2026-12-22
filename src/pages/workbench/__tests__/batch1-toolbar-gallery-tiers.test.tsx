// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { WorkbenchTopNav } from "../components/WorkbenchTopNav";
import { ContextualStageToolbar } from "../components/ContextualStageToolbar";
import { StageBarRightCluster } from "../../../features/flow/components/HtmlPreviewToolbarClusters";
import type { HtmlPreviewToolbarProps } from "../../../features/flow/components/HtmlPreviewToolbar";
import { StageSkinToggleBar } from "../../../features/sketch-polish/StageSkinToggleBar";
import { PatternRegistryDrawer } from "../../../features/ssot-registry/PatternRegistryDrawer";
import { EditPlaneProjectAndPageTiers } from "../../../features/flow/components/EditPlanePageTiers";
import { PageSteeringProvider } from "../../../features/flow/components/PageSteeringContext";
import { ProjectLifecycleProvider } from "../../../features/flow/components/ProjectLifecycleContext";
import { ProjectLifecyclePane } from "../../../features/flow/components/ProjectLifecyclePane";
import { DesignSystemExplorer } from "../../../features/flow/components/DesignSystemExplorer";
import { DesignSystemCanvasShowcase } from "../../../features/flow/components/DesignSystemCanvasShowcase";
import { buildShowcaseUiKitSpecimens } from "../../../features/flow/components/designSystemShowcaseHtml";
import { shouldShowDesignSystemCta } from "../../../components/workbench/ChatStreamPrimitives";
import * as designSystemsApi from "../../../api/design-systems";
import { wrapUserHtmlSrcDoc } from "../../../features/flow/utils/html-sandbox-wrapper";
import { DEFAULT_TABS, EMPTY_SCREEN_PREVIEW, INITIAL_SLIDES } from "../../../features/flow/components/companion-canvas-data";
import { CompanionTabBar } from "../../../features/flow/components/CompanionTabBar";
import { CompanionLiveHtmlRightPane } from "../../../features/flow/components/CompanionLiveHtmlRightPane";
import type { LifecycleStatusResponse } from "../../../lib/validations/deliverables";
import { PrepLabStagePreview } from "../../../features/prep-lab/PrepLabStagePreview";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const TOOLBAR_BASE_PROPS: HtmlPreviewToolbarProps = {
  projectId: "proj-batch1",
  pointerMode: "interact",
  onSetPointerMode: vi.fn(),
  isInlineCodeOpen: false,
  onToggleInlineCode: vi.fn(),
  viewportPreset: "desktop",
  onSetViewportPreset: vi.fn(),
  aspectRatio: "auto",
  onSetAspectRatio: vi.fn(),
  isPresenting: false,
  onTogglePresenting: vi.fn(),
  isLeftStructureHidden: false,
  onToggleLeftStructureHidden: vi.fn(),
};

describe("Batch 1 Toolbar, Gallery & Edit Studio 3-Tier Architecture", () => {
  it("compacts Thanh 1 top nav: no ContextMeterWidget, icon-only support button, inline Publish + QC + Overflow", () => {
    const onOpenBundle = vi.fn();
    const onOpenHiddenSpecs = vi.fn();
    window.addEventListener("cowok:open-export-bundle", onOpenBundle);
    window.addEventListener("cowok:open-hidden-specs", onOpenHiddenSpecs);
    try {
      render(
        <WorkbenchTopNav
          projectId="proj-batch1"
          projectName="FlowOps"
          onOpenSupportDrawer={vi.fn()}
          stageToolbarSlot={
            <ContextualStageToolbar
              projectId="proj-batch1"
              activeTabId="tab-html-1"
              variant="inline"
              onOpenVisualQc={vi.fn()}
              onOpenTournament={vi.fn()}
              onOpenCertification={vi.fn()}
              activeTournamentRunCount={2}
            />
          }
        />,
      );

      expect(screen.queryByTestId("context-meter-trigger")).toBeNull();
      const supportBtn = screen.getByTestId("nav-support-drawer-btn");
      expect(supportBtn.textContent?.trim()).toBe("");
      expect(screen.getByTestId("nav-visual-qc-btn")).toBeTruthy();

      expect(screen.queryByTestId("nav-publish-primary-btn")).toBeNull();
      expect(onOpenBundle).not.toHaveBeenCalled();

      expect(screen.queryByTestId("nav-stage-more-btn")).toBeNull();
      expect(screen.queryByTestId("nav-tournament-btn")).toBeNull();
      expect(screen.queryByTestId("nav-hidden-specs-btn")).toBeNull();
      expect(screen.getByTestId("nav-certification-btn")).toBeTruthy();
      expect(onOpenHiddenSpecs).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("cowok:open-export-bundle", onOpenBundle);
      window.removeEventListener("cowok:open-hidden-specs", onOpenHiddenSpecs);
    }
  });

  it("removes duplicate Brand Studio / Tinh chinh / Chat giay controls from StageSkinToggleBar", () => {
    render(
      <StageSkinToggleBar
        skin="sketch-paper"
        cognitivePhase="polish"
        onChangeSkin={vi.fn()}
        onOpenBrandStudio={vi.fn()}
        onOpenHiddenSpecs={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("stage-direct-brand-studio-btn")).toBeNull();
    expect(screen.queryByTestId("open-brand-studio-btn")).toBeNull();
  });

  it("renders Brainstorm, Khóa khung, Component buttons on Canvas toolbar and collapses labels when < 580px", () => {
    const onOpenTournament = vi.fn();
    const onOpenGallery = vi.fn();
    window.addEventListener("cowok:open-tournament", onOpenTournament);
    window.addEventListener("cowok:open-components-gallery", onOpenGallery);
    try {
      const { rerender } = render(
        <StageBarRightCluster
          p={TOOLBAR_BASE_PROPS}
          isUltraNarrow={false}
          cmsDensity="wide"
          effectiveLiveCompareSplit={false}
          effectiveComparingOriginal={false}
          onToggleLiveCompare={vi.fn()}
          onOpenSlideDeckGenerator={vi.fn()}
        />,
      );

      const brainstorm = screen.getByTestId("canvas-brainstorm-btn");
      const shellLock = screen.getByTestId("canvas-shell-lock-btn");
      const gallery = screen.getByTestId("canvas-components-gallery-btn");
      expect(brainstorm.textContent).toMatch(/Phác ý|Brainstorm/);
      expect(shellLock.textContent).toContain("Khóa khung");
      expect(gallery.textContent).toContain("Component");

      fireEvent.click(brainstorm);
      fireEvent.click(gallery);
      expect(onOpenTournament).toHaveBeenCalledTimes(1);
      expect(onOpenGallery).toHaveBeenCalledTimes(1);

      rerender(
        <StageBarRightCluster
          p={TOOLBAR_BASE_PROPS}
          isUltraNarrow={true}
          cmsDensity="min"
          effectiveLiveCompareSplit={false}
          effectiveComparingOriginal={false}
          onToggleLiveCompare={vi.fn()}
          onOpenSlideDeckGenerator={vi.fn()}
        />,
      );
      expect(screen.getByTestId("canvas-brainstorm-btn").textContent?.trim()).toBe("");
      expect(screen.getByTestId("canvas-shell-lock-btn").textContent?.trim()).toBe("");
      expect(screen.getByTestId("canvas-components-gallery-btn").textContent?.trim()).toBe("");
    } finally {
      window.removeEventListener("cowok:open-tournament", onOpenTournament);
      window.removeEventListener("cowok:open-components-gallery", onOpenGallery);
    }
  });

  it("switches 2-tab Component Gallery between Registered & Reference, toggles Visual|Code, and promotes reference items", () => {
    const onLockedSaved = vi.fn();
    render(
      <PatternRegistryDrawer
        isOpen={true}
        portalId="DeveloperPortal"
        patterns={[]}
        quarantinedCount={0}
        isLoading={false}
        projectId="proj-batch1"
        activeDeliverableKind="app"
        onLockedSaved={onLockedSaved}
        onPortalChange={vi.fn()}
        onRefresh={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByTestId("component-gallery-tab-registered")).toBeTruthy();
    fireEvent.click(screen.getByTestId("gallery-mode-code-master-detail-drawer"));
    expect(screen.getByTestId("gallery-code-block-master-detail-drawer")).toBeTruthy();

    fireEvent.click(screen.getByTestId("component-gallery-tab-reference"));
    expect(screen.getByTestId("component-gallery-ref-list")).toBeTruthy();
    const promoteBtn = screen.getByTestId("gallery-promote-keyboard-accessibility");
    fireEvent.click(promoteBtn);
    expect(onLockedSaved).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("pattern-item-keyboard-accessibility")).toBeTruthy();
  });

  it("organizes Edit Studio Tab 1 into Brand & Page tiers wired to PageSteeringContext", () => {
    const onSelectChip = vi.fn();
    const onUndo = vi.fn();
    const onSelectBg = vi.fn();
    render(
      <PageSteeringProvider
        value={{
          activeChipId: "more-whitespace",
          isApplying: false,
          canUndo: true,
          onSelectChip,
          onUndo,
          pageSurfaceToken: "var(--bg-canvas)",
          onSelectPageSurfaceToken: onSelectBg,
          brandSwatches: { primary: "var(--action-primary)" },
        }}
      >
        <EditPlaneProjectAndPageTiers densityScale={1} isLocked={false} onSelectDensityScale={vi.fn()} />
      </PageSteeringProvider>,
    );

    expect(screen.getByTestId("uep-tier1-brand")).toBeTruthy();
    expect(screen.getByTestId("uep-tier2-page")).toBeTruthy();
    fireEvent.click(screen.getByTestId("uep-page-bg-subtle"));
    expect(onSelectBg).toHaveBeenCalledWith("var(--bg-subtle)");

    fireEvent.click(screen.getByTestId("uep-steer-more-whitespace"));
    expect(onSelectChip).toHaveBeenCalledWith("more-whitespace");

    fireEvent.click(screen.getByTestId("uep-steering-undo-btn"));
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it("renders Sáng / Tối / Caro backdrop controls inside PrepLabStagePreview", () => {
    render(
      <PrepLabStagePreview
        activeMode="cutout"
        focalAnchor={{ x: 0.5, y: 0.5, radius: 0.5 }}
        silhouetteTone="dark"
        loupeZoom={1}
        undoDepth={0}
        canvasWidth={64}
        canvasHeight={64}
        pixels={new Uint8ClampedArray(64 * 64 * 4)}
        renderVersion={1}
        asciiPreview=""
        asciiColorized={false}
        statusMessage={null}
        exportPreview={null}
      />,
    );

    expect(screen.getByTestId("prep-backdrop-light")).toBeTruthy();
    expect(screen.getByTestId("prep-backdrop-dark")).toBeTruthy();
    expect(screen.getByTestId("prep-backdrop-checker")).toBeTruthy();
    fireEvent.click(screen.getByTestId("prep-backdrop-light"));
    expect(screen.getByTestId("prep-backdrop-light").getAttribute("aria-pressed")).toBe("true");
  });

  it("renders deterministic 9-spec 4-stage lifecycle router in ProjectLifecyclePane with compact <= 2 word badges & soft-gate gap card", () => {
    const onChangeSkin = vi.fn();
    const onSelectPhase = vi.fn();
    const onQuoteToChat = vi.fn();
    const lifecycleData: LifecycleStatusResponse = {
      projectId: "00000000-0000-4000-8000-000000000001",
      capsuleId: "00000000-0000-4000-8000-000000000002",
      kind: "app",
      activeStage: "sketch",
      totalPresent: 5,
      totalRequired: 9,
      qcPassed: false,
      stages: [
        {
          stageId: "sketch",
          tierScope: "tier1+tier2",
          status: "done",
          presentCount: 2,
          requiredCount: 2,
          presentSpecs: ["PROJECT_CONTEXT.md", "BLUEPRINT.md"],
          missingSpecs: [],
          canProceed: true,
          inheritedFromProject: false,
        },
        {
          stageId: "style",
          tierScope: "tier1",
          status: "partial",
          presentCount: 2,
          requiredCount: 3,
          presentSpecs: ["BRAND_IDENTITY.md", "DESIGN_TOKENS.md"],
          missingSpecs: ["PATTERN_LIBRARY.md"],
          canProceed: true,
          inheritedFromProject: true,
        },
        {
          stageId: "polish",
          tierScope: "tier2",
          status: "empty",
          presentCount: 0,
          requiredCount: 3,
          presentSpecs: [],
          missingSpecs: ["SURFACE_SPECS.md", "DATA_CONTRACT.md", "CRAFT_AND_INTERACTION.md"],
          canProceed: false,
          inheritedFromProject: false,
        },
        {
          stageId: "verify",
          tierScope: "tier2",
          status: "empty",
          presentCount: 0,
          requiredCount: 1,
          presentSpecs: [],
          missingSpecs: ["QA_AND_BINDING.md"],
          canProceed: false,
          inheritedFromProject: false,
        },
      ],
    };

    render(
      <ProjectLifecycleProvider
        value={{
          projectId: lifecycleData.projectId,
          capsuleId: lifecycleData.capsuleId ?? undefined,
          kind: "app",
          stageSkin: "sketch-paper",
          cognitivePhase: "sketch",
          flowClosureSummary: { screenCount: 2, popupCount: 1, terminalLeafCount: 1 },
          onChangeSkin,
          onSelectPhase,
          onApproveV1: vi.fn(),
          onOpenBrandStudio: vi.fn(),
          onOpenHiddenSpecs: vi.fn(),
          onOpenComponentGallery: vi.fn(),
          onOpenVisualQc: vi.fn(),
          onOpenTournament: vi.fn(),
          onOpenPrepLab: vi.fn(),
          onQuoteToChat,
        }}
      >
        <ProjectLifecyclePane initialData={lifecycleData} />
      </ProjectLifecycleProvider>,
    );

    expect(screen.getByTestId("lifecycle-total-progress").textContent).toBe("5/9");
    expect(screen.getByTestId("lifecycle-status-badge-sketch").textContent?.trim()).toBe("Đủ");
    expect(screen.getByTestId("lifecycle-inherited-style").textContent?.trim()).toBe("Kế thừa");
    expect(screen.getByTestId("lifecycle-status-badge-style").textContent?.trim()).toBe("Thiếu 1");
    expect(screen.getByTestId("lifecycle-status-badge-polish").textContent?.trim()).toBe("Chưa có");

    // Stage 1 has >= 1 spec -> clicking Stage 2 proceeds directly without gap card
    fireEvent.click(screen.getByTestId("lifecycle-stage-style"));
    expect(screen.queryByTestId("lifecycle-gap-card")).toBeNull();
    expect(onSelectPhase).toHaveBeenCalledWith("style");

    // Stage 3 ("polish") has 0 specs (canProceed=false) -> clicking Stage 4 opens soft-gate gap card
    fireEvent.click(screen.getByTestId("lifecycle-stage-verify"));
    expect(screen.getByTestId("lifecycle-gap-card")).toBeTruthy();

    fireEvent.click(screen.getByTestId("lifecycle-gap-ask-agent-btn"));
    expect(onQuoteToChat).toHaveBeenCalledTimes(1);
    expect(onQuoteToChat.mock.calls[0]?.[0]).toContain("SURFACE_SPECS.md");

    // Re-open gap card and test "Preview anyway" bypass
    fireEvent.click(screen.getByTestId("lifecycle-stage-verify"));
    fireEvent.click(screen.getByTestId("lifecycle-gap-preview-anyway-btn"));
    expect(screen.queryByTestId("lifecycle-gap-card")).toBeNull();
    expect(onChangeSkin).toHaveBeenCalledWith("brand-color");
  });

  it("isolates Sketch Note iframe theme tokens from Night Dark host mode via wrapUserHtmlSrcDoc", () => {
    document.documentElement.style.setProperty("--bg-canvas", "#0B1020");
    document.documentElement.style.setProperty("--text-primary", "#F8FAFC");
    try {
      const srcDoc = wrapUserHtmlSrcDoc("<html><body><h1>Sketch Wireframe</h1></body></html>", {
        isolatedThemeMode: "sketch-paper",
      });
      expect(srcDoc).toContain("--bg-canvas:#FAF9F6");
      expect(srcDoc).toContain("--text-primary:#2E2D2B");
      expect(srcDoc).not.toContain("#0B1020");
    } finally {
      document.documentElement.style.removeProperty("--bg-canvas");
      document.documentElement.style.removeProperty("--text-primary");
    }
  });

  it("allows closing app-flow.html tab and renders clean empty stage card without No Screen Selected dummy iframe", () => {
    expect(DEFAULT_TABS[0]?.isClosable).toBe(true);
    const onCloseTab = vi.fn();
    render(
      <CompanionTabBar
        tabs={[DEFAULT_TABS[0]!]}
        activeTabId={DEFAULT_TABS[0]!.id}
        isNewTabMenuOpen={false}
        onToggleNewTabMenu={vi.fn()}
        onTabSelect={vi.fn()}
        onCloseTab={onCloseTab}
        onCreateTab={vi.fn()}
      />,
    );
    const closeBtn = screen.getByTestId("canvas-tab-close-tab-userflow");
    expect(closeBtn).toBeTruthy();
    fireEvent.click(closeBtn);
    expect(onCloseTab).toHaveBeenCalledTimes(1);

    cleanup();
    render(
      <CompanionLiveHtmlRightPane
        activeTab={DEFAULT_TABS[0]!}
        structureLens="userflow"
        selectedNodeId={null}
        activeSlide={INITIAL_SLIDES[0]!}
        activeScreenData={EMPTY_SCREEN_PREVIEW}
        pointerMode="interact"
        onSetPointerMode={vi.fn()}
        isInlineCodeOpen={false}
        onToggleInlineCode={vi.fn()}
        inlineCodeText=""
        onChangeInlineCode={vi.fn()}
        viewportPreset="desktop"
        onSetViewportPreset={vi.fn()}
        aspectRatio="auto"
        onSetAspectRatio={vi.fn()}
        isPresenting={false}
        onTogglePresenting={vi.fn()}
        isLeftStructureHidden={false}
        onToggleLeftStructureHidden={vi.fn()}
        highlightedRegionId=""
        onRegionClick={vi.fn()}
      />,
    );
    expect(screen.getByTestId("canvas-empty-stage-card")).toBeTruthy();
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("filters 134 design systems, previews on canvas, handles 409 brand lock override, and sends DNA quote to agent", async () => {
    const onPreviewTokens = vi.fn();
    const onQuoteToChat = vi.fn();
    const invalidatedSpy = vi.fn();
    window.addEventListener("cowok:project-state-invalidated", invalidatedSpy);

    const sampleItems = [
      {
        slug: "linear-app",
        title: "Linear",
        category: "devtools",
        vibeTags: ["dark", "precision"],
        themeModes: ["dark"],
        summary: "Ultra-crisp linear interface with hairline borders",
        palette: {
          primaryHex: "#5E6AD2",
          backgroundHex: "#08090A",
          surfaceHex: "#141518",
          textHex: "#F7F8F8",
          accentHex: "#5E6AD2",
          modePalettes: {},
          swatches: [{ role: "primary", hex: "#5E6AD2" }, { role: "bg", hex: "#08090A" }],
        },
        typography: { headingFont: "Inter", bodyFont: "Inter", monoFont: "JetBrains Mono", scaleNotes: null },
        elevationAndRadius: { radiusSummary: "6px", shadowSummary: "hairline" },
        roundedTokens: {},
        spacingTokens: {},
        componentTokens: {},
        responsiveRules: [],
        componentsSummary: ["Command Bar"],
        dos: ["Use 1px hairline borders"],
        donts: ["Avoid heavy drop shadows"],
        layoutRules: ["Compact density"],
        markdownRelPath: "md/linear-app.md",
        sha256: "abc",
      },
      {
        slug: "stripe",
        title: "Stripe",
        category: "fintech",
        vibeTags: ["clean", "editorial"],
        themeModes: ["light"],
        summary: "Fintech clarity and mesh accent gradients",
        palette: {
          primaryHex: "#635BFF",
          backgroundHex: "#FFFFFF",
          surfaceHex: "#F6F9FC",
          textHex: "#0A2540",
          accentHex: "#00D4B6",
          modePalettes: {},
          swatches: [{ role: "primary", hex: "#635BFF" }],
        },
        typography: { headingFont: "Sohne", bodyFont: "Sohne", monoFont: null, scaleNotes: null },
        elevationAndRadius: { radiusSummary: "8px", shadowSummary: "soft" },
        roundedTokens: {},
        spacingTokens: {},
        componentTokens: {},
        responsiveRules: [],
        componentsSummary: ["Pricing Table"],
        dos: ["Maintain high contrast numeric tables"],
        donts: ["Never crowd form inputs"],
        layoutRules: ["Generous whitespace"],
        markdownRelPath: "md/stripe.md",
        sha256: "def",
      },
    ];

    const applySpy = vi.spyOn(designSystemsApi, "applyDesignSystemToProject").mockImplementation(async (_pid, slug, opts) => {
      if (opts?.mode === "preview") {
        return { appliedSlug: slug, mode: "preview", updatedSpecs: [], previewCssVars: { "--bg-canvas": "#08090A", "--action-primary": "#5E6AD2" } };
      }
      if (!opts?.confirmLockedRuleOverride) {
        const err = new Error("LOCKED_BRAND_RECEIPT_REQUIRED") as Error & { status?: number; code?: string };
        err.status = 409;
        err.code = "LOCKED_BRAND_RECEIPT_REQUIRED";
        throw err;
      }
      return { appliedSlug: slug, mode: "apply", updatedSpecs: ["DESIGN_TOKENS.md"], previewCssVars: { "--bg-canvas": "#08090A", "--action-primary": "#5E6AD2" } };
    });

    try {
      render(
        <DesignSystemExplorer
          projectId="11111111-1111-4111-8111-111111111111"
          initialData={{ sourceRepo: "VoltAgent/awesome-design-md", license: "MIT", sourceCommitSha: "69b1e3d", total: 2, categories: [], items: sampleItems }}
          onPreviewTokens={onPreviewTokens}
          onQuoteToChat={onQuoteToChat}
        />,
      );

      fireEvent.click(screen.getByTestId("design-system-cat-devtools"));
      expect(screen.getByTestId("design-system-card-linear-app")).toBeTruthy();
      expect(screen.queryByTestId("design-system-card-stripe")).toBeNull();

      fireEvent.change(screen.getByTestId("design-system-search-input"), { target: { value: "linear" } });
      fireEvent.click(screen.getByTestId("design-system-card-linear-app"));
      expect(screen.getByTestId("design-system-detail-panel")).toBeTruthy();

      fireEvent.click(screen.getByTestId("design-system-try-canvas-btn"));
      await waitFor(() => expect(onPreviewTokens).toHaveBeenCalledWith({ "--bg-canvas": "#08090A", "--action-primary": "#5E6AD2" }, "Linear"));

      fireEvent.click(screen.getByTestId("design-system-apply-project-btn"));
      await waitFor(() => expect(screen.getByTestId("design-system-lock-override-confirm")).toBeTruthy());

      fireEvent.click(screen.getByTestId("design-system-confirm-override-btn"));
      await waitFor(() => expect(invalidatedSpy).toHaveBeenCalled());
      expect(applySpy).toHaveBeenCalledWith("11111111-1111-4111-8111-111111111111", "linear-app", { mode: "apply", confirmLockedRuleOverride: true });

      fireEvent.click(screen.getByTestId("design-system-send-agent-btn"));
      expect(onQuoteToChat).toHaveBeenCalledTimes(1);
      expect(onQuoteToChat.mock.calls[0]?.[0]).toContain("cowok://design-craft/catalogs/design-systems/linear-app");
    } finally {
      window.removeEventListener("cowok:project-state-invalidated", invalidatedSpy);
    }
  });

  it("renders responsive lifecycle grid, 5-Option Canvas Design System Showcase, Compare Board, Option E Pin, and chat CTA trigger", () => {
    const onSelectEntry = vi.fn();
    const onToggleCompare = vi.fn();
    const onPin = vi.fn();
    const linearItem = {
      slug: "linear-app",
      title: "Linear",
      category: "devtools",
      vibeTags: ["precision", "dark"],
      themeModes: ["dark", "light"],
      summary: "Precision dark issue tracker with subtle borders.",
      palette: {
        primaryHex: "#5E6AD2",
        backgroundHex: "#08090A",
        surfaceHex: "#141517",
        textHex: "#F7F8F8",
        accentHex: "#717CE0",
        modePalettes: {
          dark: { backgroundHex: "#08090A", surfaceHex: "#141517", textHex: "#F7F8F8", primaryHex: "#5E6AD2", onPrimaryHex: "#ffffff" },
          light: { backgroundHex: "#FFFFFF", surfaceHex: "#F5F6F6", textHex: "#000000", primaryHex: "#5E6AD2", onPrimaryHex: "#ffffff" },
        },
        swatches: [{ role: "primary", hex: "#5E6AD2" }],
      },
      typography: { headingFont: "Inter", bodyFont: "Inter", monoFont: "JetBrains Mono", scaleNotes: null },
      elevationAndRadius: { radiusSummary: "8px", shadowSummary: "flat" },
      roundedTokens: { md: "8px" },
      spacingTokens: {},
      componentTokens: {},
      responsiveRules: [],
      componentsSummary: ["Command Palette", "Issue List"],
      dos: ["Use 1px hairline borders"],
      donts: ["Avoid drop shadows on dark panels"],
      layoutRules: ["Compact sidebar"],
      markdownRelPath: "md/linear.md",
      sha256: "abc",
    };
    const stripeItem = {
      slug: "stripe",
      title: "Stripe",
      category: "fintech",
      vibeTags: ["clean"],
      themeModes: ["light"],
      summary: "Fintech clarity and mesh accent gradients.",
      palette: {
        primaryHex: "#635BFF",
        backgroundHex: "#FFFFFF",
        surfaceHex: "#F6F9FC",
        textHex: "#0A2540",
        accentHex: "#00D4B6",
        modePalettes: {
          light: { backgroundHex: "#FFFFFF", surfaceHex: "#F6F9FC", textHex: "#0A2540", primaryHex: "#635BFF", onPrimaryHex: "#ffffff" },
        },
        swatches: [{ role: "primary", hex: "#635BFF" }],
      },
      typography: { headingFont: "Sohne", bodyFont: "Sohne", monoFont: null, scaleNotes: null },
      elevationAndRadius: { radiusSummary: "8px", shadowSummary: "soft" },
      roundedTokens: { md: "8px" },
      spacingTokens: {},
      componentTokens: {},
      responsiveRules: [],
      componentsSummary: ["Pricing Table"],
      dos: ["Maintain high contrast numeric tables"],
      donts: ["Never crowd form inputs"],
      layoutRules: ["Generous whitespace"],
      markdownRelPath: "md/stripe.md",
      sha256: "def",
    };

    render(
      <ProjectLifecycleProvider
        value={{
          projectId: "11111111-1111-4111-8111-111111111111",
          kind: "app",
          stageSkin: "sketch-paper",
          cognitivePhase: "style",
          flowClosureSummary: { screenCount: 1, popupCount: 0, terminalLeafCount: 0 },
          activeShowcaseEntry: linearItem,
          compareShowcaseEntries: [linearItem, stripeItem],
          onSelectShowcaseEntry: onSelectEntry,
          onToggleCompareEntry: onToggleCompare,
          onClearCompareEntries: vi.fn(),
          onPinShowcaseComponent: onPin,
          onChangeSkin: vi.fn(),
          onSelectPhase: vi.fn(),
          onApproveV1: vi.fn(),
          onOpenBrandStudio: vi.fn(),
          onOpenHiddenSpecs: vi.fn(),
          onOpenComponentGallery: vi.fn(),
          onOpenVisualQc: vi.fn(),
          onOpenTournament: vi.fn(),
          onOpenPrepLab: vi.fn(),
          onQuoteToChat: vi.fn(),
        }}
      >
        <DesignSystemExplorer
          projectId="11111111-1111-4111-8111-111111111111"
          initialData={{ sourceRepo: "VoltAgent/awesome-design-md", license: "MIT", sourceCommitSha: "69b1e3d", total: 2, categories: [], items: [linearItem, stripeItem] }}
          onPreviewTokens={vi.fn()}
          onQuoteToChat={vi.fn()}
        />
        <DesignSystemCanvasShowcase
          projectId="11111111-1111-4111-8111-111111111111"
          entry={linearItem}
          compareEntries={[]}
          hasStageContent
          projectWrappedSrcDoc="<main><h1>Styled Home</h1></main>"
          baselineSrcDoc="<main><h1>Original Home</h1></main>"
          onClose={vi.fn()}
          onSelectEntry={onSelectEntry}
          onClearCompare={vi.fn()}
          onPreviewTokens={vi.fn()}
          onPinComponent={onPin}
          onQuoteToChat={vi.fn()}
        />
      </ProjectLifecycleProvider>,
    );

    expect(screen.getByTestId("design-system-thumb-linear-app")).toBeTruthy();
    expect(screen.getByTestId("design-system-canvas-showcase")).toBeTruthy();
    fireEvent.click(screen.getByTestId("showcase-preview-on-project-btn"));
    expect(screen.getByTestId("showcase-project-live-frame")).toBeTruthy();
    fireEvent.click(screen.getByTestId("showcase-before-after-btn"));
    expect(screen.getByTestId("showcase-before-after-split")).toBeTruthy();

    fireEvent.click(screen.getByTestId("showcase-tab-uikit"));
    expect(screen.getByTestId("showcase-uikit-bento-grid")).toBeTruthy();
    const wideCard = screen.getByTestId("showcase-uikit-card-linear-app-search-input");
    expect(wideCard.style.gridColumn).toBe("1 / -1");
    const firstPinBtn = screen.getAllByTestId(/^showcase-pin-component-/)[0];
    expect(firstPinBtn.getAttribute("title")).toBeTruthy();
    expect(firstPinBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(firstPinBtn);
    expect(firstPinBtn.getAttribute("aria-pressed")).toBe("true");
    expect(onPin).toHaveBeenCalledTimes(1);

    document.documentElement.dataset.theme = "night";
    const modeSwitcher = screen.getByTestId("showcase-template-mode-switcher");
    expect(modeSwitcher.querySelectorAll("button").length).toBe(2);
    const lightBtn = screen.getByTestId("showcase-demo-mode-light");
    expect(lightBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(lightBtn);
    expect(lightBtn.getAttribute("aria-pressed")).toBe("true");
    expect(document.documentElement.dataset.theme).toBe("night");

    expect(screen.getByTestId("design-system-apply-project-btn").getAttribute("title")).toBeTruthy();
    expect(screen.getByTestId("design-system-send-agent-btn").getAttribute("title")).toBeTruthy();

    const binanceSpecimens = buildShowcaseUiKitSpecimens(
      {
        ...linearItem,
        slug: "binance",
        title: "Binance",
        category: "fintech",
        palette: {
          primaryHex: "#fcd535",
          backgroundHex: "#0b0e11",
          surfaceHex: "#1e2329",
          textHex: "#ffffff",
          onPrimaryHex: "#181a20",
          accentHex: "#2dbdb6",
          modePalettes: {},
          swatches: [],
        },
      },
      { demoPrimaryBtn: "Launch", demoSecondaryBtn: "Docs", demoSearchPlaceholder: "Search", demoActiveStatus: "Active" },
    );
    expect(binanceSpecimens[0].previewHtml).toContain("color:#181a20");
    expect(binanceSpecimens[0].previewHtml).not.toContain("color:#fff;");

    fireEvent.click(screen.getByTestId("showcase-tab-rules"));
    expect(screen.getByTestId("showcase-do-heading")).toBeTruthy();

    expect(shouldShowDesignSystemCta({ id: "msg-2", sender: "agent", text: "Bạn có thể chọn Design System phù hợp ở Bước 2.", timestamp: "12:00" })).toBe(true);
    expect(shouldShowDesignSystemCta({ id: "msg-1", sender: "agent", text: "Design System welcome", timestamp: "12:00" })).toBe(false);

    const singleRender = render(
      <ProjectLifecycleProvider
        value={{
          projectId: "11111111-1111-4111-8111-111111111111",
          kind: "app",
          stageSkin: "sketch-paper",
          cognitivePhase: "style",
          flowClosureSummary: { screenCount: 1, popupCount: 0, terminalLeafCount: 0 },
          activeShowcaseEntry: stripeItem,
          compareShowcaseEntries: [],
          onSelectShowcaseEntry: vi.fn(),
          onToggleCompareEntry: vi.fn(),
          onClearCompareEntries: vi.fn(),
          onPinShowcaseComponent: vi.fn(),
          onChangeSkin: vi.fn(),
          onSelectPhase: vi.fn(),
          onApproveV1: vi.fn(),
          onOpenBrandStudio: vi.fn(),
          onOpenHiddenSpecs: vi.fn(),
          onOpenComponentGallery: vi.fn(),
          onOpenVisualQc: vi.fn(),
          onOpenTournament: vi.fn(),
          onOpenPrepLab: vi.fn(),
          onQuoteToChat: vi.fn(),
        }}
      >
        <DesignSystemCanvasShowcase
          projectId="11111111-1111-4111-8111-111111111111"
          entry={stripeItem}
          compareEntries={[]}
          onClose={vi.fn()}
          onSelectEntry={vi.fn()}
          onClearCompare={vi.fn()}
        />
      </ProjectLifecycleProvider>,
    );
    const singleSwitchers = singleRender.getAllByTestId("showcase-template-mode-switcher");
    expect(singleSwitchers[1].querySelectorAll("button").length).toBe(1);
  });
});
