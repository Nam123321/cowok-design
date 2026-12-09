// @story 17.2
// @implements AC-01, AC-05 (Stage Edit Plane Overlays: Harmony, Project Sync & Quick Variations)
import React from "react";
import type { useAppScreenCmsState } from "../hooks/useAppScreenCmsState";
import { resolveActiveEditFfId } from "../hooks/useProjectSyncExecutionState";
import type { useStageSyncAndVariationState } from "../hooks/useStageEditPlaneState";
import { persistHarmonyWaiverRecord, saveQuickVariationItem } from "../utils/harmony-waiver";
import { resolveElementContrastRatio } from "../utils/wcag-contrast";
import { InlineQuickVariationsBar } from "./InlineQuickVariationsBar";
import { PreSaveHarmonyPopover } from "./PreSaveHarmonyDialog";
import { ProjectSyncReviewModal } from "./ProjectSyncReviewModal";

export { persistHarmonyWaiverRecord } from "../utils/harmony-waiver";

const QUICK_VARIATIONS_Z_INDEX = 45;

const QuickVariationsOverlayTray: React.FC<{
  projectId?: string;
  appCms: ReturnType<typeof useAppScreenCmsState>;
  copilotReadOnly: boolean;
  onError?: (msg: string) => void;
  ctrl: ReturnType<typeof useStageSyncAndVariationState>;
}> = ({ projectId, appCms, copilotReadOnly, onError, ctrl }) => {
  if (!ctrl.qv.open) return null;
  return (
    <div style={{ position: "absolute", top: "40px", left: "10px", right: "10px", zIndex: QUICK_VARIATIONS_Z_INDEX }}>
      <InlineQuickVariationsBar
        isOpen={ctrl.qv.open}
        elementFfId={ctrl.qv.ffId}
        variants={ctrl.qv.variants}
        selectedKey={ctrl.qv.selected}
        fallbackMode={ctrl.qv.fallbackMode}
        isLoading={ctrl.qv.isLoading}
        isReadOnly={copilotReadOnly}
        onSelectKey={(k) => ctrl.setQv((s) => ({ ...s, selected: k }))}
        onApplySelected={(v) => { appCms.applyElementPatch(ctrl.qv.ffId, { stylePatch: v.patchCssVars }); ctrl.setQv((s) => ({ ...s, open: false })); }}
        onSaveToProject={(v) => saveQuickVariationItem({ v, globalScope: false, projectId, ffId: ctrl.qv.ffId, onError })}
        onSaveToUserGlobal={(v) => saveQuickVariationItem({ v, globalScope: true, projectId, ffId: ctrl.qv.ffId, onError })}
        onClose={() => ctrl.setQv((s) => ({ ...s, open: false }))}
      />
    </div>
  );
};

export const StageEditPlaneOverlays: React.FC<{
  projectId?: string;
  selectedElementFfId?: string;
  activeHtml?: string;
  appCms: ReturnType<typeof useAppScreenCmsState>;
  copilotReadOnly: boolean;
  onBaseSave: () => Promise<void> | void;
  onError?: (msg: string) => void;
  ctrl: ReturnType<typeof useStageSyncAndVariationState>;
}> = ({ projectId, selectedElementFfId, activeHtml, appCms, copilotReadOnly, onBaseSave, onError, ctrl }) => {
  const activeWaiverFfId = resolveActiveEditFfId(selectedElementFfId, appCms);
  const contrastRatio = resolveElementContrastRatio({
    ffId: activeWaiverFfId,
    patch: appCms.elementPatchByFfId[activeWaiverFfId],
    pendingChanges: appCms.pendingSyncChanges,
    activeHtml,
  });
  const currentAudit = appCms.evaluateHarmony(activeWaiverFfId, contrastRatio);
  const handlePersistWaiver = async (note: string) => {
    const ok = await persistHarmonyWaiverRecord({ projectId, appCms, activeWaiverFfId, note, contrastRatio, onError });
    if (!ok) return;
    ctrl.setHarmonyOpen(false);
    await onBaseSave();
  };
  return (
    <>
      <PreSaveHarmonyPopover
        isOpen={ctrl.harmonyOpen}
        audit={currentAudit}
        isReadOnly={copilotReadOnly}
        onSaveLocalOnly={() => { ctrl.setHarmonyOpen(false); void onBaseSave(); }}
        onSaveLocalWaiver={(note) => { void handlePersistWaiver(note); }}
        onOpenProjectSyncReview={() => { void ctrl.openSyncReview().catch((err: unknown) => onError?.(err instanceof Error ? err.message : "Failed to open project sync review")); }}
        onClose={() => ctrl.setHarmonyOpen(false)}
      />
      <ProjectSyncReviewModal
        isOpen={ctrl.syncOpen}
        syncItems={ctrl.syncItems}
        currentSpecRevision={ctrl.syncRev}
        isSubmitting={ctrl.isSubmittingSync}
        conflictMessage={ctrl.conflictMessage}
        onReloadRevision={() => { void ctrl.openSyncReview().catch((err: unknown) => onError?.(err instanceof Error ? err.message : "Failed to reload sync revision")); }}
        onClose={() => ctrl.setSyncOpen(false)}
        onExecuteSync={ctrl.executeSync}
      />
      <QuickVariationsOverlayTray projectId={projectId} appCms={appCms} copilotReadOnly={copilotReadOnly} onError={onError} ctrl={ctrl} />
    </>
  );
};
