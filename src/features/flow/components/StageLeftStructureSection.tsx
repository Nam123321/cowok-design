// @story 04.1, 05.1, 05.3, 05.4, 06.3, 17.2
// @implements AC-01, AC-03, AC-04, AC-05, AC-06 (Dual-Pane Left Structure Subpane)
import React from "react";
import { guardReadOnlyAction, isHistoricalPreviewReadOnly, resolveHistoricalReadOnlyStageBindings } from "../../snapshots/utils/snapshot-engine";
import { CompanionStructureLeftPane, type CmsStudioControllerAdapter, type EditPlanePassThroughProps } from "./CompanionStructureLeftPane";
import { inferSelectedArchetype, useStageMaterialVault } from "./PreSaveHarmonyPopover";
import { useCmsSlideEditorController } from "../hooks/useCmsSlideEditorController";
import { useAppScreenCmsState } from "../hooks/useAppScreenCmsState";
import { useSlideCopilotController } from "../hooks/useSlideCopilotController";
import type { WordingSlotDto } from "../../../lib/validations/presentation";
import type { ChartSpecV12 } from "../../../lib/validations/presentation-chart-specs";
import type { StageProps } from "./CompanionDualPaneStage";

function buildAppScreenCmsAdapter(appCms: ReturnType<typeof useAppScreenCmsState>): CmsStudioControllerAdapter {
  return {
    slideUid: appCms.activeScreenKey,
    slots: appCms.slots,
    speakerNotes: appCms.speakerNotes,
    syncState: appCms.hasPendingSave ? "DIRTY_FAST_PATCHED" : "SYNCED",
    overflowAlert: null,
    customHtmlOverride: false,
    isHydrating: false,
    setComposing: () => {},
    applySlideFieldEdit: (edit) => appCms.applyScreenFieldEdit(edit.ffId, edit.nextValue, edit.previousValue, edit.recordUndo ?? true),
    applySpeakerNotesEdit: (notes) => appCms.setSpeakerNotes(notes),
  };
}

function buildEditPlaneBindings(opts: {
  p: StageProps;
  isDeckTab: boolean;
  appCms: ReturnType<typeof useAppScreenCmsState>;
  slots: WordingSlotDto[];
  selectedStageFfId?: string | null;
  cmsFilterFfIds: string[];
  vault: ReturnType<typeof useStageMaterialVault>;
}): EditPlanePassThroughProps {
  const { p, isDeckTab, appCms, slots, selectedStageFfId, cmsFilterFfIds, vault } = opts;
  const activeFfId = selectedStageFfId || cmsFilterFfIds[0] || slots[0]?.ffId || "ff-selected";
  const selectedArchetype = inferSelectedArchetype(activeFfId, slots);
  const dirtyRec = appCms.dirtyByFfId[activeFfId];
  return {
    surface: isDeckTab ? "slide-deck" : "fe-app",
    selectedElementFfId: activeFfId,
    selectedArchetype,
    initialElementPatch: appCms.elementPatchByFfId[activeFfId],
    hasElementChanges: Boolean(dirtyRec?.hasElementChanges),
    hasPromotableChanges: Boolean(dirtyRec?.hasPromotableChanges),
    promotableChangesCount: dirtyRec?.pendingChanges.length ?? 0,
    isElementLocked: Boolean(appCms.lockedByFfId[activeFfId]),
    hasCopiedStyle: Boolean(appCms.copiedStyle),
    navTargets: (p.nodes ?? []).map((n) => ({ id: n.id, label: `${n.screenKey} · ${n.title}` })),
    projectMaterials: vault.projectMaterials,
    userGlobalMaterials: vault.userGlobalMaterials,
    onApplyElementPatch: appCms.applyElementPatch,
    onPreviewElementPatch: appCms.previewElementPatch,
    onToggleElementLock: appCms.toggleElementLock,
    onCopyStyle: (style) => appCms.setCopiedStyle(style),
    onApplyCopiedStyle: (ffId) => { if (appCms.copiedStyle) appCms.applyElementPatch(ffId, { stylePatch: appCms.copiedStyle }); },
    onSaveProjectMaterial: vault.onSaveProjectMaterial,
    onSaveUserGlobalMaterial: vault.onSaveUserGlobalMaterial,
    onSubmitTabularIntake: vault.onSubmitTabularIntake,
    onOpenProjectSync: () => window.dispatchEvent(new CustomEvent("cowok:open-project-sync", { detail: { sourceFfId: activeFfId } })),
    onOpenQuickVariations: (ffId, mode) => window.dispatchEvent(new CustomEvent("cowok:open-quick-variations", { detail: { ffId, mode, archetype: selectedArchetype } })),
  };
}

function buildDeckStructureBindings(isDeckTab: boolean, copilot: ReturnType<typeof useSlideCopilotController>) {
  if (!isDeckTab) return {};
  return {
    copilotLeasesBySlide: copilot.leasesBySlide,
    chartErrorByFfId: copilot.chartErrorByFfId,
    onRetryChartWithCopilot: copilot.retryChartWithCopilot,
    onCancelCopilot: () => { void copilot.cancelCopilot().catch(() => undefined); },
    onOpenCopilot: (ffId?: string) => copilot.openCopilot({ targetFfId: ffId }),
  };
}

export function StageLeftStructureSection(props: {
  p: StageProps; isDeckTab: boolean; cmsController: ReturnType<typeof useCmsSlideEditorController>;
  appCms: ReturnType<typeof useAppScreenCmsState>; copilot: ReturnType<typeof useSlideCopilotController>;
  isDeckResolving: boolean; selectedStageFfId?: string | null; cmsFilterFfIds: string[]; onClearCmsFilter: () => void;
  onRenderChartStage: (ffId: string, spec: ChartSpecV12, ariaLabel: string) => void;
}) {
  const { p, isDeckTab, cmsController, appCms, copilot } = props;
  const { vp } = p;
  const activeSlots = isDeckTab ? cmsController.slots : appCms.slots;
  const activeFfId = props.selectedStageFfId || props.cmsFilterFfIds[0] || activeSlots[0]?.ffId || "ff-selected";
  const vault = useStageMaterialVault(p.projectId, isDeckTab ? "slide-deck" : "fe-app", inferSelectedArchetype(activeFfId, activeSlots));
  if (vp.isLeftStructureHidden || vp.isPresenting) return null;
  const isHistoricalReadOnly = isHistoricalPreviewReadOnly(p.historicalPreviewTurn?.id) || p.activePortalKey === "all";
  const isCmsReadOnly = isHistoricalReadOnly || (isDeckTab && props.isDeckResolving);
  const safeBindings = resolveHistoricalReadOnlyStageBindings(p, isHistoricalReadOnly);
  const deckBindings = buildDeckStructureBindings(isDeckTab, copilot);
  const structureSlides = isDeckTab ? vp.slides : appCms.screenCards;
  const handleSetLens = (lens: "userflow" | "slide-cms") => {
    vp.setStructureLens(lens);
    if (lens === "slide-cms" && (!isDeckTab || structureSlides.length <= 1)) {
      vp.setIsCmsDrawerOpen(true);
    }
  };
  const effectiveCmsDrawerOpen = vp.isCmsDrawerOpen || (vp.structureLens === "slide-cms" && structureSlides.length === 0);
  const handleSelectSlide = (idx: number) => {
    props.onClearCmsFilter();
    if (isDeckTab) vp.setActiveSlideIndex(idx);
    else if (appCms.screenCards[idx]) p.onSelectNode?.(appCms.screenCards[idx].id);
    vp.setIsCmsDrawerOpen(true);
  };
  return (
    <CompanionStructureLeftPane
      widthPercent={vp.leftPanePercent} isRightPreviewHidden={vp.isRightPreviewHidden} structureLens={vp.structureLens}
      isDeckTab={isDeckTab} editPlaneProps={buildEditPlaneBindings({ p, isDeckTab, appCms, slots: activeSlots, selectedStageFfId: props.selectedStageFfId, cmsFilterFfIds: props.cmsFilterFfIds, vault })}
      onSetLens={handleSetLens} onToggleRightPreviewHidden={() => vp.setIsRightPreviewHidden((prev) => !prev)}
      isDraftDirty={Boolean(safeBindings.isDraftDirty)} orphanCount={p.orphanCount} conflictState={safeBindings.conflictState ?? null}
      onDeployDraft={safeBindings.onDeployDraft} onDiscardDraft={safeBindings.onDiscardDraft} onResolveConflict={safeBindings.onResolveConflict}
      slides={structureSlides} activeSlideIndex={isDeckTab ? vp.activeSlideIndex : appCms.activeCardIndex}
      isCmsDrawerOpen={effectiveCmsDrawerOpen} isPresenting={vp.isPresenting} isReadOnly={isCmsReadOnly}
      cmsController={isDeckTab ? cmsController : buildAppScreenCmsAdapter(appCms)} cmsFilterFfIds={props.cmsFilterFfIds}
      onClearCmsFilter={props.onClearCmsFilter} onSelectSlide={handleSelectSlide}
      onCloseCmsDrawer={() => { props.onClearCmsFilter(); vp.setIsCmsDrawerOpen(false); }}
      onUpdateActiveSlide={guardReadOnlyAction(isCmsReadOnly, (patch) => { if (isDeckTab) vp.setSlides((prev) => prev.map((it, i) => (i === vp.activeSlideIndex ? { ...it, ...patch } : it))); })}
      isWalkthroughActive={p.isWalkthroughActive} walkthroughStepLabel={p.walkthroughStepLabel}
      onValidateChartSpec={copilot.validateChartSpec} onRenderChartStage={props.onRenderChartStage} {...deckBindings}
    >{p.children}</CompanionStructureLeftPane>
  );
}
