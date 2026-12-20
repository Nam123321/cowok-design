// @story 04.1, 05.1
// @implements AC-03, AC-04, AC-06, AC-09
import type React from "react";
import { useCallback, useState } from "react";
import type { FixtureVariant } from "../../../lib/validations/screen-fixture";
import type { useDualPaneViewportState, useTabNavigationState } from "../hooks/useCompanionCanvasState";
import type { CanvasTabItem, CmsGuardActionsRef, CompanionCanvasTabProps } from "./companionCanvasTypes";

async function commitGuardedSave(opts: {
  vp: ReturnType<typeof useDualPaneViewportState>;
  tabId: string;
  sessionId?: string;
  portalKey?: string;
  selectedNodeId: string | null | undefined;
  isCmsDirtyRef: React.MutableRefObject<boolean>;
  cmsGuardRef: React.MutableRefObject<CmsGuardActionsRef | null>;
}): Promise<boolean> {
  const { vp, tabId, sessionId, portalKey, selectedNodeId, isCmsDirtyRef, cmsGuardRef } = opts;
  const scopePrefix = `${sessionId || "default"}::${portalKey || "default"}::${tabId}`;
  if (isCmsDirtyRef.current && cmsGuardRef.current) {
    const flushed = await cmsGuardRef.current.flushAll();
    if (!flushed) return false;
  }
  if (!vp.dirtyBuffer) return true;
  if (vp.structureLens === "slide-cms") {
    const slideId = vp.slides[vp.activeSlideIndex]?.id || vp.slides[0]?.id || "slide-0";
    let committed = vp.htmlCodeText;
    if (cmsGuardRef.current) {
      const outcome = await cmsGuardRef.current.applyCustomHtml(vp.htmlCodeText);
      if (!outcome.ok) return false;
      committed = outcome.appliedHtml ?? vp.htmlCodeText;
    }
    vp.setBaselineHtmlText(committed);
    vp.setHtmlCodeText(committed);
    vp.setCustomHtmlForTarget(`${scopePrefix}::slide-cms::${slideId}`, committed);
    return true;
  }
  vp.setBaselineHtmlText(vp.htmlCodeText);
  vp.setCustomHtmlForTarget(`${scopePrefix}::userflow::${selectedNodeId || "default"}::screen`, vp.htmlCodeText);
  return true;
}

export function useCanvasGuardedActions(opts: {
  vp: ReturnType<typeof useDualPaneViewportState>;
  nav: ReturnType<typeof useTabNavigationState>;
  props: Pick<CompanionCanvasTabProps, "sessionId" | "activePortalKey" | "selectedNodeId" | "onSelectNode" | "onSelectNodeSubState">;
  isCmsDirtyRef: React.MutableRefObject<boolean>;
  cmsGuardRef: React.MutableRefObject<CmsGuardActionsRef | null>;
}) {
  const { vp, nav, props, isCmsDirtyRef, cmsGuardRef } = opts;
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null);
  const runWithDirtyGuard = useCallback((action: () => void) => {
    if (vp.dirtyBuffer || isCmsDirtyRef.current) { setPendingAction(() => action); vp.setShowDirtyGuardPrompt(true); return; }
    action();
  }, [isCmsDirtyRef, vp]);
  const flushPending = useCallback(async (savePatch: boolean) => {
    if (savePatch) {
      const ok = await commitGuardedSave({ vp, tabId: nav.activeTab.id, sessionId: props.sessionId, portalKey: props.activePortalKey, selectedNodeId: props.selectedNodeId, isCmsDirtyRef, cmsGuardRef });
      if (!ok) { vp.setShowDirtyGuardPrompt(false); setPendingAction(null); return; }
    } else {
      vp.setHtmlCodeText(vp.baselineHtmlText);
      if (isCmsDirtyRef.current) cmsGuardRef.current?.discardAll();
    }
    vp.setShowDirtyGuardPrompt(false);
    vp.setIsInlineCodeOpen(false);
    if (pendingAction) { pendingAction(); setPendingAction(null); }
  }, [cmsGuardRef, isCmsDirtyRef, nav.activeTab.id, pendingAction, props.activePortalKey, props.selectedNodeId, props.sessionId, vp]);
  return {
    handleGuardedTabSelect: useCallback((tabId: string, format: CanvasTabItem["format"]) => runWithDirtyGuard(() => nav.handleTabSelect(tabId, format)), [nav, runWithDirtyGuard]),
    handleGuardedNodeSelect: useCallback((nodeId: string) => runWithDirtyGuard(() => props.onSelectNode?.(nodeId)), [props, runWithDirtyGuard]),
    handleGuardedSubStateSelect: useCallback((subState: FixtureVariant) => runWithDirtyGuard(() => { vp.setActiveSubState(subState); if (props.selectedNodeId) props.onSelectNodeSubState?.(props.selectedNodeId, subState); }), [props, runWithDirtyGuard, vp]),
    handleGuardedModeSelect: useCallback((mode: "interact" | "click-dom" | "drag-box") => runWithDirtyGuard(() => vp.setPointerMode(mode)), [runWithDirtyGuard, vp]),
    handleConfirmSavePatch: useCallback(() => { flushPending(true).catch(() => undefined); }, [flushPending]),
    handleConfirmDiscardChanges: useCallback(() => { flushPending(false).catch(() => undefined); }, [flushPending]),
    handleCancelDirtyGuard: useCallback(() => { vp.setShowDirtyGuardPrompt(false); setPendingAction(null); }, [vp]),
  };
}
