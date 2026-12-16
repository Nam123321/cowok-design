// @story 17.2
// @implements AC-01, AC-05 (Project-Wide Sync Preview & Tier-Aware Execution Hook)
import { useCallback, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { useTranslation } from "../../../hooks/useTranslation";
import { apiDeliverables } from "../../../api/deliverables";
import { apiMaterials } from "../../../api/materials";
import { HarnessDaemonApiError } from "../../../api/harness-daemon-transport";
import type { SyncPreviewItem } from "../../../lib/validations/material-vault";
import type { useAppScreenCmsState } from "./useAppScreenCmsState";
import type { SyncTierDecision } from "../components/ProjectSyncReviewModal";

export interface SyncExecutionContext {
  projectId: string | undefined;
  appCms: ReturnType<typeof useAppScreenCmsState>;
  selectedElementFfId?: string;
  activeDeliverableKind?: "app" | "website" | "deck";
  activeCapsuleId?: string;
  onBaseSave: (opts?: { skipEditSnapshot?: boolean }) => Promise<void> | void;
}

export interface ExecuteSyncPayload {
  checkedItemIds: string[];
  uncheckedLocalItemIds: string[];
  expectedSpecRevision: number;
  tierDecisions?: SyncTierDecision[];
}

function isConflictError(err: unknown): boolean {
  if (err instanceof HarnessDaemonApiError) return err.status === 409 || err.code === "SPEC_REVISION_CONFLICT";
  if (err && typeof err === "object") {
    const rec = err as { status?: number; code?: string };
    return rec.status === 409 || rec.code === "SPEC_REVISION_CONFLICT";
  }
  return false;
}

export function resolveActiveEditFfId(
  selectedElementFfId: string | undefined,
  appCms: Pick<ReturnType<typeof useAppScreenCmsState>, "pendingSyncChanges" | "slots">,
  explicitFfId?: string
): string {
  const cleanExplicit = explicitFfId?.trim();
  if (cleanExplicit && cleanExplicit !== "ff-selected") return cleanExplicit;
  const cleanSelected = selectedElementFfId?.trim();
  if (cleanSelected && cleanSelected !== "ff-selected") return cleanSelected;
  const latestPending = appCms.pendingSyncChanges[appCms.pendingSyncChanges.length - 1]?.selectorRole?.trim();
  if (latestPending) return latestPending;
  const firstSlot = appCms.slots[0]?.ffId?.trim();
  return firstSlot || "ff-selected";
}

async function applySingleTierDecision(opts: {
  pid: string;
  dec: SyncTierDecision;
  syncItems: SyncPreviewItem[];
  activeKind: "app" | "website" | "deck";
  capsuleId?: string;
}): Promise<void> {
  const { pid, dec, syncItems, activeKind, capsuleId } = opts;
  if (dec.mode === "local") return;
  const matchedItem = syncItems.find((it) => it.itemId === dec.itemId);
  const title = matchedItem?.summaryKey || dec.itemId;
  const appliesTo: Array<"all" | "app" | "website" | "deck"> = [dec.scope === "all" ? "all" : activeKind];
  const specExcerpt = matchedItem ? `${matchedItem.beforeValue} -> ${matchedItem.afterValue}` : title;
  if (dec.mode === "promoted") {
    await apiDeliverables.promoteProjectPattern(pid, {
      patternSlug: dec.itemId,
      title,
      appliesTo,
      scopeType: dec.scope === "all" ? "project" : dec.scope,
      specExcerpt,
      sourceCapsuleId: capsuleId,
    });
    return;
  }
  if (dec.mode === "reference") {
    await apiDeliverables.collectProjectPattern(pid, {
      patternSlug: dec.itemId,
      title,
      appliesTo,
      specExcerpt,
      sourceCapsuleId: capsuleId,
    });
  }
}

async function applyTierDecisionsForSync(opts: {
  pid: string;
  tierDecisions?: SyncTierDecision[];
  syncItems: SyncPreviewItem[];
  activeKind: "app" | "website" | "deck";
  capsuleId?: string;
}): Promise<void> {
  if (!opts.tierDecisions || opts.tierDecisions.length === 0) return;
  for (const dec of opts.tierDecisions) {
    await applySingleTierDecision({
      pid: opts.pid,
      dec,
      syncItems: opts.syncItems,
      activeKind: opts.activeKind,
      capsuleId: opts.capsuleId,
    });
  }
}

async function performProjectSyncRequest(opts: {
  ctx: SyncExecutionContext;
  payload: ExecuteSyncPayload;
  screenAstRevisions: Record<string, number>;
  syncItems: SyncPreviewItem[];
  sourceFfId?: string;
}): Promise<void> {
  const { ctx, payload, screenAstRevisions, syncItems, sourceFfId } = opts;
  const { projectId: pid, appCms: cms, selectedElementFfId } = ctx;
  if (!pid) return;
  const resolvedSourceFfId = resolveActiveEditFfId(selectedElementFfId, cms, sourceFfId);
  const astRevs = Object.keys(screenAstRevisions).length > 0 ? screenAstRevisions : { [cms.activeScreenKey]: cms.revision };
  const { tierDecisions, ...wireSyncPayload } = payload;
  await apiMaterials.executeProjectSync(pid, {
    sourceScreenId: cms.activeScreenKey,
    sourceFfId: resolvedSourceFfId,
    ...wireSyncPayload,
    screenAstRevisions: astRevs,
    pendingChanges: cms.pendingSyncChanges,
  });
  await applyTierDecisionsForSync({
    pid,
    tierDecisions,
    syncItems,
    activeKind: ctx.activeDeliverableKind ?? "app",
    capsuleId: ctx.activeCapsuleId,
  });
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("cowok:project-state-invalidated", { detail: { projectId: pid, reason: "project_sync" } }));
  }
}

export function useProjectSyncExecutionState(
  latestRef: MutableRefObject<SyncExecutionContext>,
  setHarmonyOpen: Dispatch<SetStateAction<boolean>>
) {
  const { t } = useTranslation();
  const [syncOpen, setSyncOpen] = useState(false);
  const [isSubmittingSync, setIsSubmittingSync] = useState(false);
  const [conflictMessage, setConflictMessage] = useState<string | null>(null);
  const [syncItems, setSyncItems] = useState<SyncPreviewItem[]>([]);
  const [syncRev, setSyncRev] = useState(1);
  const [screenAstRevisions, setScreenAstRevisions] = useState<Record<string, number>>({});
  const lastSyncSourceFfIdRef = useRef<string | undefined>(undefined);

  const openSyncReview = useCallback(async (explicitSourceFfId?: string) => {
    setHarmonyOpen(false);
    setConflictMessage(null);
    const { projectId: pid, appCms: cms, selectedElementFfId } = latestRef.current;
    const resolvedSourceFfId = resolveActiveEditFfId(selectedElementFfId, cms, explicitSourceFfId ?? lastSyncSourceFfIdRef.current);
    lastSyncSourceFfIdRef.current = resolvedSourceFfId;
    if (!pid || cms.pendingSyncChanges.length === 0) { setSyncItems([]); setScreenAstRevisions({}); setSyncOpen(true); return; }
    try {
      const res = await apiMaterials.previewProjectSync(pid, { sourceScreenId: cms.activeScreenKey, sourceFfId: resolvedSourceFfId, pendingChanges: cms.pendingSyncChanges });
      setSyncRev(res.data.currentSpecRevision);
      setScreenAstRevisions(res.data.screenAstRevisions ?? {});
      setSyncItems(res.data.syncItems);
    } catch (err) {
      setSyncItems([]);
      setScreenAstRevisions({});
      setConflictMessage(err instanceof Error ? err.message : t("floatingChat.daemonRequestFailed", "Không thể tải danh sách đồng bộ dự án."));
    }
    setSyncOpen(true);
  }, [latestRef, setHarmonyOpen]);

  const executeSync = useCallback(async (payload: ExecuteSyncPayload) => {
    setIsSubmittingSync(true);
    setConflictMessage(null);
    try {
      await performProjectSyncRequest({ ctx: latestRef.current, payload, screenAstRevisions, syncItems, sourceFfId: lastSyncSourceFfIdRef.current });
      await latestRef.current.onBaseSave({ skipEditSnapshot: true });
      setSyncOpen(false);
    } catch (err) {
      const fallback = isConflictError(err) ? t("editPlane.sync.reloadLatest", "Tải lại bản mới nhất") : t("floatingChat.daemonRequestFailed", "Không thể thực thi đồng bộ dự án.");
      setConflictMessage(err instanceof Error ? err.message : fallback);
    } finally { setIsSubmittingSync(false); }
  }, [latestRef, screenAstRevisions, syncItems, t]);

  return { syncOpen, setSyncOpen, isSubmittingSync, conflictMessage, syncItems, syncRev, openSyncReview, executeSync };
}
