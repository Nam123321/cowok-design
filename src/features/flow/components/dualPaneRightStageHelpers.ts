// @story 04.1, 05.1, 05.3, 05.4, 06.3, 17.2
import { apiVersionSnapshot } from "../../../api/version-snapshot";
import { apiDeliverables } from "../../../api/deliverables";
import type { WordingSlotDto } from "../../../lib/validations/presentation";
import type { useCmsSlideEditorController } from "../hooks/useCmsSlideEditorController";
import type { useAppScreenCmsState } from "../hooks/useAppScreenCmsState";
import type { StageProps } from "./CompanionDualPaneStage";

const EDIT_STUDIO_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function buildDeckCmsActions(opts: {
  p: StageProps;
  cmsController: ReturnType<typeof useCmsSlideEditorController>;
  appCms: ReturnType<typeof useAppScreenCmsState>;
  isReadOnly: boolean;
  onError: (msg: string) => void;
}) {
  const { p, cmsController, appCms, isReadOnly, onError } = opts;
  return {
    cmsActions: {
      revision: cmsController.revision, syncState: cmsController.syncState,
      hasPendingSave: cmsController.hasAnyDirtySlides || cmsController.syncState !== "SYNCED" || appCms.hasPendingSave,
      canUndo: cmsController.canUndo, canRedo: cmsController.canRedo, isReadOnly,
      onUndo: cmsController.undo, onRedo: cmsController.redo,
      onSave: async () => {
        const ok = await appCms.flushAndMarkSaved();
        if (!ok) throw new Error(appCms.persistError || "Failed to persist Edit Plane changes");
        await cmsController.flushAllPendingNow();
      },
    },
    cmsRecovery: {
      recoveredDraft: cmsController.recoveredDraft, syncState: cmsController.syncState,
      lastFlushError: cmsController.lastFlushError, customHtmlOverride: cmsController.customHtmlOverride,
      onRestoreDraft: () => { cmsController.restoreRecoveredDraft(); p.vp.setIsCmsDrawerOpen(true); },
      onDismissDraft: cmsController.dismissRecoveredDraft,
      onRetryFlush: () => { cmsController.flushPendingBatchNow().catch((err: unknown) => onError(err instanceof Error ? err.message : "Failed to flush slide batch")); },
      onReloadServerRevision: cmsController.reloadServerRevision, onResyncCustomHtml: cmsController.resyncCustomHtmlOverride,
    },
  };
}

export function buildRightStageCmsBindings(opts: {
  p: StageProps;
  isDeckTab: boolean;
  cmsController: ReturnType<typeof useCmsSlideEditorController>;
  appCms: ReturnType<typeof useAppScreenCmsState>;
  isReadOnly: boolean;
  onError: (msg: string) => void;
}) {
  if (opts.isDeckTab) return buildDeckCmsActions(opts);
  const { p, appCms, isReadOnly } = opts;
  const hasAppDirty = appCms.hasPendingSave || Boolean(p.isDraftDirty);
  return {
    cmsActions: {
      revision: appCms.revision, syncState: hasAppDirty ? ("DIRTY_FAST_PATCHED" as const) : ("SYNCED" as const),
      hasPendingSave: hasAppDirty, canUndo: appCms.canUndo || Boolean(p.canUndo), canRedo: appCms.canRedo || Boolean(p.canRedo), isReadOnly,
      onUndo: () => (appCms.canUndo ? appCms.undo() : p.onUndo?.()), onRedo: () => (appCms.canRedo ? appCms.redo() : p.onRedo?.()),
      onSave: async () => {
        const ok = await appCms.flushAndMarkSaved();
        if (!ok) throw new Error(appCms.persistError || "Failed to persist Edit Plane changes");
        await p.onDeployDraft?.();
      },
    },
    cmsRecovery: undefined,
  };
}

function resolveInlineFieldKey(isHeadline: boolean, isSubtitle: boolean): "headline" | "subtitle" | "slot" {
  if (isHeadline) return "headline";
  if (isSubtitle) return "subtitle";
  return "slot";
}

export function matchAndApplyDeckInlineEdit(opts: {
  cmsController: ReturnType<typeof useCmsSlideEditorController>;
  appCms: ReturnType<typeof useAppScreenCmsState>;
  ffId: string;
  nextValue: string;
  previousValue: string;
}) {
  const { cmsController, appCms, ffId, nextValue, previousValue } = opts;
  const exact = cmsController.slots.find((s: WordingSlotDto) => s.ffId === ffId);
  const isHeadline = ffId === "ff-slide-headline" || ffId.endsWith("-headline");
  const isSubtitle = ffId === "ff-slide-subtitle" || ffId.endsWith("-body");
  const matched = exact ?? cmsController.slots.find((s: WordingSlotDto) => (isHeadline && s.slotKind === "heading") || (isSubtitle && s.slotKind === "text"));
  if (cmsController.slots.length > 0 && !matched) {
    appCms.applyScreenFieldEdit(ffId, nextValue, previousValue);
    return;
  }
  const slotKind = matched?.slotKind ?? (isHeadline ? "heading" : "text");
  cmsController.applySlideFieldEdit({
    ffId: matched?.ffId ?? ffId,
    fieldKey: resolveInlineFieldKey(isHeadline, isSubtitle),
    slotKind,
    nextValue,
    previousValue,
    bulletItems: slotKind === "bullet" ? nextValue.split("\n").filter(Boolean) : undefined,
    chartsJson: slotKind === "chart_json" ? nextValue : undefined,
  });
}

export async function recordEditStudioHistorySnapshot(opts: { projectId?: string; screenKey: string; label: string; description: string; payloadJson: Record<string, unknown> }) {
  const { projectId, screenKey, label, description, payloadJson } = opts;
  if (!projectId || !EDIT_STUDIO_UUID_RE.test(projectId) || typeof fetch !== "function") return;
  const safeKey = (screenKey || "screen").replace(/[^a-zA-Z0-9._-]/g, "-");
  try {
    await apiVersionSnapshot.createSnapshot(projectId, {
      label,
      description,
      trigger: "edit_studio",
      refactoredScreenIds: [screenKey || "default"],
      files: [{ path: `.cowok-design/edits/${safeKey}.edit-studio.json`, content: JSON.stringify(payloadJson, null, 2) }],
    });
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("cowok:project-state-invalidated", { detail: { projectId, reason: "edit_studio_save" } }));
    }
  } catch {
    // History snapshot failure should not block stage save flow
  }
}

export async function syncDeliverableBlueprintOnSave(opts: {
  p: StageProps;
  isDeckTab: boolean;
  onError: (msg: string | null) => void;
  fallbackError: string;
}) {
  const { p, isDeckTab, onError, fallbackError } = opts;
  const targetCapsuleId = p.activeTab.capsuleId ?? p.activeCapsuleId;
  if (!p.projectId || !targetCapsuleId || !EDIT_STUDIO_UUID_RE.test(p.projectId) || typeof fetch !== "function") return;
  onError(null);
  const slidePatches = isDeckTab
    ? p.vp.slides.map((sl) => ({ slideId: sl.id, slideCode: sl.code, headline: sl.headline, subtitle: sl.subtitle, speakerNotes: sl.speakerNotes, kpiSummary: `${sl.kpi1} | ${sl.kpi2} | ${sl.kpi3}` }))
    : undefined;
  try {
    const res = await apiDeliverables.syncDeliverableBlueprint(p.projectId, targetCapsuleId, { direction: "html_to_blueprint", expectedRevision: p.activeBlueprintRevision ?? 1, slidePatches });
    p.onBlueprintRevisionUpdated?.(res.blueprintSpec.revision);
  } catch (err) {
    onError(err instanceof Error ? err.message : fallbackError);
  }
}
