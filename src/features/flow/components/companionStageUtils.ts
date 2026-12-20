// @story 04.1, 05.1, 05.3, 06.3
import type React from "react";
import { normalizeFixtureRef, type ViewportPreset } from "../../../lib/validations/screen-fixture";
import type { ChatArtifactSnapshotResponse } from "../../../lib/validations/version-snapshot";
import type { GenerateDeckResponse } from "../../../lib/validations/deck-generation";
import { guardReadOnlyAction } from "../../snapshots/utils/snapshot-engine";
import { CompanionLiveHtmlRightPane } from "./CompanionLiveHtmlRightPane";
import { sharedChatStore, toSessionChatKey } from "../store/shared-chat-sync";
import type { StageProps } from "./CompanionDualPaneStage";
import type { ScreenPreviewData } from "./companion-canvas-data";

const SNAPSHOT_TAG_RE = /^SNAP-[A-Za-z0-9_-]{1,58}$/;
const SLIDE_CUSTOM_HTML_TOKEN = "::slide-cms::";

export interface DualPanePreviewModel {
  selectedNode: NonNullable<StageProps["nodes"]>[number] | null;
  activeScreenData: ScreenPreviewData;
  activeSlide: StageProps["vp"]["slides"][number];
  targetKey: string;
  isHistoricalReadOnly: boolean;
  customRawHtml: string | undefined;
  nextSeedHtml: string;
  effectiveStageLens: "userflow" | "slide-cms";
}

export interface InlineHtmlEditorActions {
  handleToggleInlineCode: () => void;
  handleApplyHtml: (html: string) => void;
  handleRegionClick: (id: string) => void;
}

export interface StageCmsFlushController {
  flushAllPendingNow: () => Promise<boolean>;
  applyInlineCustomHtml: (
    rawHtml: string,
    autoCommit?: boolean
  ) => Promise<{ ok: boolean; appliedHtml?: string }>;
}

export function buildSpeakerNotesMap(
  slides: StageProps["vp"]["slides"],
  isDeckTab: boolean,
  activeSlideId: string,
  cmsSpeakerNotes: string
): Record<string, string> {
  const entries = slides
    .filter((sl) => typeof sl.speakerNotes === "string")
    .map((sl) => [sl.id, sl.speakerNotes as string] as const);
  const map: Record<string, string> = Object.fromEntries(entries);
  if (isDeckTab && activeSlideId) map[activeSlideId] = cmsSpeakerNotes;
  return map;
}

export function buildCustomHtmlSlideMap(
  tabId: string,
  customHtmlByTarget: Record<string, string>
): Record<string, string> {
  const prefix = `${tabId}${SLIDE_CUSTOM_HTML_TOKEN}`;
  return Object.fromEntries(
    Object.entries(customHtmlByTarget)
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, html]) => [key.slice(prefix.length), html])
  );
}

export function resolveSnapshotTagFromTurn(turn: ChatArtifactSnapshotResponse | null): string | null {
  const trimmed = turn?.label?.trim() ?? "";
  return SNAPSHOT_TAG_RE.test(trimmed) ? trimmed : null;
}

export function syncDashboardSummaryToMainChat(opts: {
  projectId?: string;
  chatProjectId?: string;
  sessionId?: string;
  summaryText: string;
  formatTime: (dateInput?: Date | number | string) => string;
}): void {
  const scopeKey = toSessionChatKey(opts.chatProjectId ?? opts.projectId, opts.sessionId);
  const nowMs = Date.now();
  const msg = {
    id: `studio-sync-${nowMs}`,
    sender: "agent" as const,
    text: opts.summaryText,
    timestamp: opts.formatTime(nowMs),
    createdAtMs: nowMs,
  };
  if (opts.sessionId) {
    void sharedChatStore.persistAndAppend(scopeKey, opts.sessionId, msg, opts.projectId).catch(() => {});
  } else {
    sharedChatStore.appendMessage(scopeKey, msg);
  }
}

export async function applyHtmlWithCmsUpdate(opts: {
  nextHtml: string;
  isDeckTab: boolean;
  isDeckResolving: boolean;
  isHistoricalReadOnly: boolean;
  structureLens: string;
  cmsController: StageCmsFlushController;
  editor: InlineHtmlEditorActions;
}): Promise<string | null | void> {
  if (opts.isHistoricalReadOnly || (opts.isDeckTab && opts.isDeckResolving)) return null;
  if (!opts.isDeckTab || opts.structureLens !== "slide-cms") {
    opts.editor.handleApplyHtml(opts.nextHtml);
    return opts.nextHtml;
  }
  const flushed = await opts.cmsController.flushAllPendingNow();
  const outcome = flushed ? await opts.cmsController.applyInlineCustomHtml(opts.nextHtml, true) : null;
  if (!outcome?.ok || typeof outcome.appliedHtml !== "string") return null;
  opts.editor.handleApplyHtml(outcome.appliedHtml);
  return outcome.appliedHtml;
}

function buildRightPaneToolbarHandlers(opts: {
  p: StageProps;
  isHistoricalReadOnly: boolean;
  isInlineReadOnly: boolean;
  editor: InlineHtmlEditorActions;
}) {
  const { p, isHistoricalReadOnly, isInlineReadOnly, editor } = opts;
  const { vp } = p;
  return {
    onSelectSubState: guardReadOnlyAction(isHistoricalReadOnly, p.onGuardedSubStateSelect),
    onSetPointerMode: (m: "interact" | "click-dom" | "drag-box") =>
      (m === "interact" || !isHistoricalReadOnly) && p.onGuardedModeSelect(m),
    onToggleInlineCode: guardReadOnlyAction(isInlineReadOnly, editor.handleToggleInlineCode),
    onConfirmDiscardDirty: () => {
      vp.setHtmlCodeText(vp.baselineHtmlText);
      vp.setShowDirtyGuardPrompt(false);
      vp.setIsInlineCodeOpen(false);
    },
    onCancelCloseEditor: () => vp.setShowDirtyGuardPrompt(false),
    onChangeInlineCode: guardReadOnlyAction(isInlineReadOnly, vp.setHtmlCodeText),
    onSetViewportPreset: guardReadOnlyAction(isHistoricalReadOnly, (nextVp: ViewportPreset) => {
      vp.setViewportPreset(nextVp);
      if (p.selectedNodeId) p.onUpdateNodeViewport?.(p.selectedNodeId, nextVp);
    }),
    onTogglePresenting: p.onTogglePresentDeck ?? (() => vp.setIsPresenting((prev) => !prev)),
    onToggleSampleData: p.isSampleDataOpen ? p.onCloseSampleData : p.onOpenSampleData,
    onToggleLeftStructureHidden: () => vp.setIsLeftStructureHidden((prev) => !prev),
  };
}

export function buildLiveRightPaneProps(opts: {
  p: StageProps;
  model: DualPanePreviewModel;
  editor: InlineHtmlEditorActions;
  isDeckResolving: boolean;
  onDeckGenerated?: (response: GenerateDeckResponse) => void;
  onSyncToMainChat?: (summaryText: string) => void;
  onEmbedIntoActiveSlide?: (htmlSnippet: string, title: string) => void;
}): React.ComponentProps<typeof CompanionLiveHtmlRightPane> {
  const { p, model, editor, isDeckResolving, onDeckGenerated, onSyncToMainChat, onEmbedIntoActiveSlide } = opts;
  const { activeTab, vp } = p;
  const { selectedNode, activeScreenData, activeSlide, isHistoricalReadOnly, customRawHtml, effectiveStageLens } = model;
  const isInlineReadOnly = isHistoricalReadOnly || isDeckResolving;
  const handlers = buildRightPaneToolbarHandlers({ p, isHistoricalReadOnly, isInlineReadOnly, editor });
  return {
    projectId: p.projectId, sessionId: p.sessionId, projectTitle: p.projectTitle, activePortalKey: p.activePortalKey, nodes: p.nodes, transitions: p.transitions,
    onDeckGenerated, onSyncToMainChat, onEmbedIntoActiveSlide, activeTab,
    structureLens: effectiveStageLens, selectedNodeId: p.selectedNodeId, selectedNodeKey: selectedNode?.screenKey || undefined, selectedNodeType: selectedNode?.nodeType,
    activeSlide, activeScreenData, activeSubState: normalizeFixtureRef(selectedNode?.activeSubState ?? vp.activeSubState),
    pointerMode: vp.pointerMode, isInlineCodeOpen: vp.isInlineCodeOpen, dirtyBuffer: vp.dirtyBuffer,
    showDirtyGuardPrompt: vp.showDirtyGuardPrompt, inlineCodeText: vp.htmlCodeText, viewportPreset: vp.viewportPreset,
    aspectRatio: vp.aspectRatio, onSetAspectRatio: vp.setAspectRatio, zoomMode: vp.zoomMode, onSetZoomMode: vp.setZoomMode,
    previewZoom: vp.previewZoom, onSetPreviewZoom: vp.setPreviewZoom, onZoomInPreview: vp.zoomInPreview, onZoomOutPreview: vp.zoomOutPreview, onResetPreviewZoom: vp.resetPreviewZoom, fitScaleRef: vp.fitScaleRef,
    isPresenting: vp.isPresenting, isSampleDataOpen: p.isSampleDataOpen, isWalkthroughActive: p.isWalkthroughActive,
    onToggleWalkthrough: p.onToggleWalkthrough, walkthroughViewMode: p.walkthroughViewMode,
    onSetWalkthroughViewMode: p.onSetWalkthroughViewMode, walkthroughStepLabel: p.walkthroughStepLabel,
    walkthroughAutoPlay: p.walkthroughAutoPlay, onToggleWalkthroughAutoPlay: p.onToggleWalkthroughAutoPlay,
    onWalkthroughPrev: p.onWalkthroughPrev, onWalkthroughNext: p.onWalkthroughNext, onExitWalkthrough: p.onExitWalkthrough,
    deckAutoPlay: p.deckAutoPlay, onToggleDeckAutoPlay: p.onToggleDeckAutoPlay, onDeckPrev: p.onDeckPrev,
    onDeckNext: p.onDeckNext, onExitPresent: p.onExitPresent, slidesCount: vp.slides.length, activeSlideIndex: vp.activeSlideIndex,
    snapshotsCount: p.snapshotsCount, onOpenVersionHistory: p.onOpenVersionHistory, onOpenBlueprint: p.onOpenBlueprint,
    hasActiveCapsule: p.hasActiveCapsule, onOpenExportSection: p.onOpenExportSection, isLeftStructureHidden: vp.isLeftStructureHidden,
    versionMenuNode: p.versionMenuNode, isReadOnly: isInlineReadOnly, onRegisterDeckKeyNav: p.onRegisterDeckKeyNav,
    onChangeSlideIndex: vp.setActiveSlideIndex, highlightedRegionId: vp.highlightedRegionId, customRawHtml,
    onApplyHtml: editor.handleApplyHtml, onQuoteText: p.onQuoteText, onRegionClick: editor.handleRegionClick, ...handlers,
  };
}
