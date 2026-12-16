// @story 04.5, 05.1, 06.2
// @implements AC-05, AC-10, AC-07 (Spatial Action Pill, CommentPod Structured Envelope & Dual-Mode Edit Draft Controller)
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "../../../hooks/useTranslation";
import { StructuredCommentEnvelopeSchema } from "../../../lib/validations/element-comment";
import { shouldShowLinkToDagAction, type SpatialActionKind } from "../components/StageSpatialActionPill";
import type { ActiveSpatialTool } from "../components/StageSpatialOverlaysLayer";
import type { SpatialTargetSelection } from "../utils/sandbox-bridge-protocol";
import type { usePreviewPaneActions } from "./usePreviewPaneActions";

export interface UseStageSpatialControllerParams {
  projectId?: string;
  selectedNodeId?: string | null;
  activeSlideId: string;
  structureLens: "userflow" | "slide-cms";
  pointerMode: "interact" | "click-dom" | "drag-box";
  isLeftStructureHidden: boolean;
  isLeftDagFocused?: boolean;
  isReadOnly?: boolean;
  artifactSha256: string;
  actions: ReturnType<typeof usePreviewPaneActions>;
  postPatchByFfId: (ffId: string, patch: { textContent?: string; slotKind?: string }) => void;
  onCmsInlineFieldEdit?: (ffId: string, nextValue: string, previousValue: string) => void;
  onOpenRegionCmsEdit?: (coveredFfIds: string[]) => void;
  onOpenQuickVariations?: (ffId: string) => void;
  onLinkToDag?: () => void;
  onHighlightRegion?: (selector: string) => void;
}

function resolveModifierShortcutAction(
  target: SpatialTargetSelection,
  opts: { isReadOnly?: boolean; structureLens: "userflow" | "slide-cms"; isLeftStructureHidden: boolean; isLeftDagFocusedOnNode: boolean }
): SpatialActionKind | null {
  const mod = target.modifiers;
  if (!mod) return null;
  if (mod.altKey && mod.shiftKey && target.targetType === "html_element") return "inspect";
  if (mod.altKey && !opts.isReadOnly) return "comment";
  if (mod.shiftKey && !opts.isReadOnly) return "edit-draft";
  if ((mod.metaKey || mod.ctrlKey) && shouldShowLinkToDagAction(opts)) return "link-dag";
  return null;
}

function dispatchQuickVariationsTrigger(ffId: string, onOpenQuickVariations?: (id: string) => void): void {
  if (onOpenQuickVariations) {
    onOpenQuickVariations(ffId);
    return;
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("cowok:open-quick-variations", { detail: { ffId, mode: "layout" } }));
  }
}

function emitStructuredCommentEnvelope(opts: {
  p: UseStageSpatialControllerParams;
  target: SpatialTargetSelection;
  body: string;
  created: { id: string; domHash?: string; artifactSha256?: string };
}): void {
  if (typeof window === "undefined") return;
  const envelope = StructuredCommentEnvelopeSchema.parse({
    commentId: opts.created.id,
    projectId: opts.p.projectId,
    nodeId: opts.p.selectedNodeId || undefined,
    slideUid: opts.p.structureLens === "slide-cms" ? opts.p.activeSlideId : undefined,
    targetType: opts.target.targetType,
    elementFfId: opts.target.elementFfId,
    coveredFfIds: opts.target.coveredFfIds,
    regionRect: opts.target.targetType === "spatial_region" ? opts.target.rect : undefined,
    domHash: opts.created.domHash || opts.target.domHash || "",
    artifactSha256: opts.created.artifactSha256 || opts.p.artifactSha256,
    commentBody: opts.body,
    targetLabel: opts.target.label,
  });
  window.dispatchEvent(new CustomEvent("cowok:structured-comment", { detail: envelope }));
}

function runTargetAction(opts: {
  p: UseStageSpatialControllerParams;
  target: SpatialTargetSelection;
  action: SpatialActionKind;
  setActiveTarget: (t: SpatialTargetSelection | null) => void;
  setActiveTool: (tool: ActiveSpatialTool | null) => void;
  closeSpatialOverlay: () => void;
}): void {
  const { p, target, action, setActiveTarget, setActiveTool, closeSpatialOverlay } = opts;
  if (action === "comment" && !p.isReadOnly) { setActiveTarget(target); setActiveTool("comment"); return; }
  if (action === "inspect" && target.targetType !== "spatial_region") { setActiveTarget(target); setActiveTool("inspect"); return; }
  if (action === "edit-draft" && !p.isReadOnly) {
    if (target.targetType === "spatial_region") { p.onOpenRegionCmsEdit?.(target.coveredFfIds); closeSpatialOverlay(); return; }
    setActiveTarget(target); setActiveTool("edit-draft"); return;
  }
  if (action === "quick-variations" && !p.isReadOnly && target.targetType !== "spatial_region") {
    dispatchQuickVariationsTrigger(target.elementFfId, p.onOpenQuickVariations);
    closeSpatialOverlay();
    return;
  }
  if (action === "link-dag") { p.onLinkToDag?.(); closeSpatialOverlay(); }
}

function useSpatialCommentAndInlineHandlers(opts: {
  p: UseStageSpatialControllerParams;
  activeTarget: SpatialTargetSelection | null;
  closeSpatialOverlay: () => void;
}) {
  const { p, activeTarget, closeSpatialOverlay } = opts;
  const { t } = useTranslation();
  const [isSubmittingComment, setIsSubmittingComment] = useState(false);

  const handleSubmitComment = useCallback(
    async ({ body, sendToAgent }: { body: string; sendToAgent: boolean }) => {
      if (!activeTarget || p.isReadOnly) return;
      setIsSubmittingComment(true);
      try {
        const created = await p.actions.handleCreateSpatialComment(body, activeTarget.elementFfId, {
          anchorKind: activeTarget.targetType,
          domHash: activeTarget.domHash,
          regionRect: activeTarget.targetType === "spatial_region" ? activeTarget.rect : undefined,
          coveredFfIds: activeTarget.coveredFfIds,
        });
        if (sendToAgent) {
          const effectiveCreated = created ?? {
            id: `local-comment-${Date.now()}`,
            domHash: activeTarget.domHash,
            artifactSha256: p.artifactSha256,
          };
          emitStructuredCommentEnvelope({ p, target: activeTarget, body, created: effectiveCreated });
          if (!created) {
            p.actions.setStaleToastMessage?.(
              t("spatial.commentPod.attachedOfflineFallback", "Đã đính kèm nhận xét vào Chat (lưu tạm cục bộ).")
            );
          }
        }
        closeSpatialOverlay();
      } finally { setIsSubmittingComment(false); }
    },
    [activeTarget, closeSpatialOverlay, p]
  );

  const handleInlineLiveChange = useCallback(
    (nextValue: string, previousValue: string) => {
      if (!activeTarget || p.isReadOnly) return;
      if (p.onCmsInlineFieldEdit) p.onCmsInlineFieldEdit(activeTarget.elementFfId, nextValue, previousValue);
      else p.postPatchByFfId(activeTarget.elementFfId, { textContent: nextValue, slotKind: "text" });
    },
    [activeTarget, p]
  );

  return { isSubmittingComment, handleSubmitComment, handleInlineLiveChange };
}

export function useStageSpatialController(p: UseStageSpatialControllerParams) {
  const [activeTarget, setActiveTarget] = useState<SpatialTargetSelection | null>(null);
  const [activeTool, setActiveTool] = useState<ActiveSpatialTool | null>(null);
  const isLeftDagFocusedOnNode = p.isLeftDagFocused ?? (p.structureLens === "userflow");

  const closeSpatialOverlay = useCallback(() => {
    setActiveTool(null);
    setActiveTarget(null);
  }, []);

  useEffect(() => {
    closeSpatialOverlay();
  }, [closeSpatialOverlay, p.activeSlideId, p.selectedNodeId, p.structureLens]);

  const executeActionForTarget = useCallback(
    (target: SpatialTargetSelection, action: SpatialActionKind) =>
      runTargetAction({ p, target, action, setActiveTarget, setActiveTool, closeSpatialOverlay }),
    [closeSpatialOverlay, p]
  );

  const handleSpatialTargetSelect = useCallback(
    (target: SpatialTargetSelection) => {
      if (target.triggerSource === "select-click" && p.pointerMode === "interact") return;
      p.actions.setPrefillFfId(target.elementFfId);
      p.onHighlightRegion?.(target.selector);
      if (target.elementFfId && typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("cowok:active-element-selected", { detail: { ffId: target.elementFfId } }));
      }
      const shortcut = resolveModifierShortcutAction(target, { isReadOnly: p.isReadOnly, structureLens: p.structureLens, isLeftStructureHidden: p.isLeftStructureHidden, isLeftDagFocusedOnNode });
      if (shortcut) { executeActionForTarget(target, shortcut); return; }
      setActiveTarget(target);
      setActiveTool("pill");
    },
    [executeActionForTarget, isLeftDagFocusedOnNode, p]
  );

  const handleSelectAction = useCallback(
    (action: SpatialActionKind) => { if (activeTarget) executeActionForTarget(activeTarget, action); },
    [activeTarget, executeActionForTarget]
  );

  const ioHandlers = useSpatialCommentAndInlineHandlers({ p, activeTarget, closeSpatialOverlay });
  return { activeTarget, activeTool, isLeftDagFocusedOnNode, ...ioHandlers, handleSpatialTargetSelect, handleSelectAction, closeSpatialOverlay };
}
