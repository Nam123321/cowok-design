// @story 17.2
// @implements AC-01, AC-05 (Pre-Save Quick Harmony Audit <5ms & Local vs Project-Wide Sync Routing Popover)
import React, { useCallback, useEffect, useRef, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useTranslation } from "../../../hooks/useTranslation";
import { apiBrandAssets } from "../../../api/brand-assets";
import { apiMaterials } from "../../../api/materials";
import { HarnessDaemonApiError } from "../../../api/harness-daemon-transport";
import {
  DEFAULT_MASTER_FX_CATALOG,
  type CatalogMaterialItem,
  type ComponentArchetype,
  type ComponentVariationItem,
  type ComponentVariationMode,
  type EditPlaneSurface,
  type HarmonyAuditResult,
  type SyncPreviewItem,
} from "../../../lib/validations/material-vault";
import type { WordingSlotDto } from "../../../lib/validations/presentation";
import type { useAppScreenCmsState } from "../hooks/useAppScreenCmsState";
import { ProjectSyncReviewModal } from "./ProjectSyncReviewModal";
import { InlineQuickVariationsBar, type VariationSelectionKey } from "./InlineQuickVariationsBar";

export interface PreSaveHarmonyPopoverProps {
  isOpen: boolean;
  audit: HarmonyAuditResult;
  isReadOnly?: boolean;
  onSaveLocalOnly: () => void;
  onAutoHarmonize?: () => void;
  onSaveLocalWaiver: (note: string) => void;
  onOpenProjectSyncReview: () => void;
  onClose: () => void;
}

const POPOVER_BTN_STYLE: React.CSSProperties = {
  height: "28px",
  padding: "0 10px",
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-workspace)",
  color: "var(--text-primary)",
  fontSize: "11px",
  fontWeight: 600,
  cursor: "pointer",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: "5px",
};

const POPOVER_CONTAINER_STYLE: React.CSSProperties = {
  position: "absolute",
  top: "40px",
  right: "12px",
  zIndex: 60,
  width: "340px",
  maxWidth: "calc(100vw - 24px)",
  padding: "12px",
  borderRadius: "var(--radius-md)",
  backgroundColor: "var(--bg-surface)",
  border: "1px solid var(--border-default)",
  boxShadow: "var(--shadow-lg)",
  display: "flex",
  flexDirection: "column",
  gap: "8px",
};

const HarmonyPopoverActions: React.FC<{
  hasPromotable: boolean;
  hasConflict: boolean;
  isReadOnly: boolean;
  onSaveLocalOnly: () => void;
  onAutoHarmonize?: () => void;
  onSaveLocalWaiver: (note: string) => void;
  onOpenProjectSyncReview: () => void;
}> = (p) => {
  const { t } = useTranslation();
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
      {p.hasPromotable && (
        <button type="button" disabled={p.isReadOnly} data-testid="pre-save-open-project-sync-btn" onClick={p.onOpenProjectSyncReview} style={{ ...POPOVER_BTN_STYLE, backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", borderColor: "var(--action-primary)" }}>
          <BrandIcon name="upload" size={12} strokeWidth={1.85} color="currentColor" />
          <span>{t("editPlane.harmony.previewSyncAll", "Xem trước & Đồng bộ toàn dự án...")}</span>
        </button>
      )}
      <button type="button" disabled={p.isReadOnly} data-testid="pre-save-local-only-btn" onClick={p.onSaveLocalOnly} style={POPOVER_BTN_STYLE}>
        <span>{t("editPlane.harmony.saveLocalOnly", "Chỉ lưu cho khối này")}</span>
      </button>
      {p.hasConflict && p.onAutoHarmonize && (
        <button type="button" disabled={p.isReadOnly} data-testid="pre-save-auto-harmonize-btn" onClick={p.onAutoHarmonize} style={{ ...POPOVER_BTN_STYLE, color: "var(--action-primary)" }}>
          <span>{t("editPlane.harmony.autoHarmonize", "Tự chỉnh cho hài hòa")}</span>
        </button>
      )}
      {p.hasConflict && (
        <button type="button" disabled={p.isReadOnly} data-testid="pre-save-save-waiver-btn" onClick={() => p.onSaveLocalWaiver("user_approved_local_design_exception")} style={{ ...POPOVER_BTN_STYLE, color: "var(--text-secondary)", fontWeight: 500 }}>
          <span>{t("editPlane.harmony.keepWithWaiver", "Vẫn giữ thiết kế này — Lưu ngoại lệ vào Spec & Lịch sử")}</span>
        </button>
      )}
    </div>
  );
};

export const PreSaveHarmonyPopover: React.FC<PreSaveHarmonyPopoverProps> = (p) => {
  const { t } = useTranslation();
  if (!p.isOpen) return null;
  const hasConflict = p.audit.warnings.some((w) => w.code === "FX_BUDGET" || w.code === "LOW_CONTRAST");

  return (
    <div role="dialog" aria-label={t("editPlane.harmony.popoverTitle", "Kiểm tra hài hòa & Phạm vi lưu")} data-testid="pre-save-harmony-popover" style={POPOVER_CONTAINER_STYLE}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "12px", fontWeight: 600, color: "var(--text-primary)" }}>
          <BrandIcon name={hasConflict ? "shield-alert" : "sliders"} size={14} strokeWidth={1.85} color={hasConflict ? "var(--state-warning)" : "var(--action-primary)"} />
          <span>{t("editPlane.harmony.popoverTitle", "Kiểm tra hài hòa & Phạm vi lưu")}</span>
        </span>
        <button type="button" aria-label={t("common.close", "Đóng")} onClick={p.onClose} style={{ border: "none", background: "transparent", color: "var(--text-muted)", cursor: "pointer", padding: "2px", display: "inline-flex", alignItems: "center" }}>
          <BrandIcon name="close" size={12} strokeWidth={1.85} color="currentColor" />
        </button>
      </div>
      {p.audit.warnings.length > 0 && (
        <ul style={{ margin: 0, paddingLeft: "16px", fontSize: "11px", color: "var(--text-secondary)", display: "flex", flexDirection: "column", gap: "4px" }}>
          {p.audit.warnings.map((w) => <li key={w.code}>{t(w.messageKey, w.fallback)}</li>)}
        </ul>
      )}
      <HarmonyPopoverActions
        hasPromotable={p.audit.hasPromotableChanges}
        hasConflict={hasConflict}
        isReadOnly={Boolean(p.isReadOnly)}
        onSaveLocalOnly={p.onSaveLocalOnly}
        onAutoHarmonize={p.onAutoHarmonize}
        onSaveLocalWaiver={p.onSaveLocalWaiver}
        onOpenProjectSyncReview={p.onOpenProjectSyncReview}
      />
    </div>
  );
};

const OFFLINE_FALLBACK_VARIATIONS: readonly ComponentVariationItem[] = [
  { key: "A", label: "Crisp Border", rationale: "Clean semantic accent border with balanced elevation.", fxChannels: ["border_glow"], patchCssVars: { "--fx-ring-shadow": "0 0 0 1px var(--action-primary)" }, patchHtml: "", promptTerm: "glow-border" },
  { key: "B", label: "Soft Surface", rationale: "Subtle elevated surface for visual depth without clutter.", fxChannels: ["hover"], patchCssVars: { "--fx-elev-shadow": "var(--shadow-md)" }, patchHtml: "", promptTerm: "hover-lift" },
  { key: "C", label: "Editorial Glass", rationale: "Translucent backdrop sheen preserving contrast legibility.", fxChannels: ["border_glow"], patchCssVars: { "--cowok-glass-blur": "12px" }, patchHtml: "", promptTerm: "glass-refract" },
];

function isConflictError(err: unknown): boolean {
  if (err instanceof HarnessDaemonApiError) return err.status === 409 || err.code === "SPEC_REVISION_CONFLICT";
  if (err && typeof err === "object") {
    const rec = err as { status?: number; code?: string };
    return rec.status === 409 || rec.code === "SPEC_REVISION_CONFLICT";
  }
  return false;
}

export function extractElementOuterHtmlByFfId(html: string | undefined, ffId: string): string {
  if (!html || !ffId || typeof DOMParser === "undefined") return "";
  try {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const candidates = doc.querySelectorAll("[data-ff-id]");
    for (let i = 0; i < candidates.length; i += 1) {
      const el = candidates[i];
      if (el?.getAttribute("data-ff-id") === ffId) {
        return el.outerHTML.slice(0, 4000);
      }
    }
    return "";
  } catch {
    return "";
  }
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

function useQuickVariationsOverlayState(latestRef: React.MutableRefObject<{ projectId: string | undefined; appCms: ReturnType<typeof useAppScreenCmsState>; selectedElementFfId?: string; activeHtml?: string }>) {
  const [qv, setQv] = useState<{ open: boolean; ffId: string; variants: ComponentVariationItem[]; selected: VariationSelectionKey; isLoading: boolean; fallbackMode?: "deterministic_offline_presets" }>({ open: false, ffId: "", variants: [], selected: "original", isLoading: false });
  const openQuickVariations = useCallback(async (ffId: string, mode: ComponentVariationMode = "layout", archetype: ComponentArchetype = "card") => {
    setQv({ open: true, ffId, variants: [], selected: "original", isLoading: true });
    const { projectId: pid, appCms: cms, activeHtml } = latestRef.current;
    const componentOuterHtml = extractElementOuterHtmlByFfId(activeHtml, ffId);
    try {
      const res = await apiMaterials.generateComponentVariations({ projectId: pid || "default-proj", screenId: cms.activeScreenKey, elementFfId: ffId, componentArchetype: archetype, componentOuterHtml, intent: "", mode });
      setQv({ open: true, ffId, variants: res.data.variants, selected: "original", isLoading: false, fallbackMode: res.data.fallbackMode });
    } catch {
      setQv({ open: true, ffId, variants: [...OFFLINE_FALLBACK_VARIATIONS], selected: "original", isLoading: false, fallbackMode: "deterministic_offline_presets" });
    }
  }, [latestRef]);
  return { qv, setQv, openQuickVariations };
}

function useProjectSyncExecutionState(
  latestRef: React.MutableRefObject<{ projectId: string | undefined; appCms: ReturnType<typeof useAppScreenCmsState>; selectedElementFfId?: string; onBaseSave: (opts?: { skipEditSnapshot?: boolean }) => void }>,
  setHarmonyOpen: React.Dispatch<React.SetStateAction<boolean>>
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
    } catch { setSyncItems([]); setScreenAstRevisions({}); }
    setSyncOpen(true);
  }, [latestRef, setHarmonyOpen]);

  const executeSync = useCallback(async (payload: { checkedItemIds: string[]; uncheckedLocalItemIds: string[]; expectedSpecRevision: number }) => {
    const { projectId: pid, appCms: cms, selectedElementFfId, onBaseSave: save } = latestRef.current;
    const resolvedSourceFfId = resolveActiveEditFfId(selectedElementFfId, cms, lastSyncSourceFfIdRef.current);
    setIsSubmittingSync(true);
    setConflictMessage(null);
    try {
      if (pid) {
        const astRevs = Object.keys(screenAstRevisions).length > 0 ? screenAstRevisions : { [cms.activeScreenKey]: cms.revision };
        await apiMaterials.executeProjectSync(pid, { sourceScreenId: cms.activeScreenKey, sourceFfId: resolvedSourceFfId, ...payload, screenAstRevisions: astRevs, pendingChanges: cms.pendingSyncChanges });
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("cowok:project-state-invalidated", { detail: { projectId: pid, reason: "project_sync" } }));
        }
      }
      setSyncOpen(false);
      save({ skipEditSnapshot: true });
    } catch (err) {
      const fallback = isConflictError(err) ? t("editPlane.sync.reloadLatest", "Tải lại bản mới nhất") : t("floatingChat.daemonRequestFailed", "Không thể thực thi đồng bộ dự án.");
      setConflictMessage(err instanceof Error ? err.message : fallback);
    } finally { setIsSubmittingSync(false); }
  }, [latestRef, screenAstRevisions, t]);

  return { syncOpen, setSyncOpen, isSubmittingSync, conflictMessage, syncItems, syncRev, openSyncReview, executeSync };
}

export function useStageSyncAndVariationState(
  projectId: string | undefined,
  appCms: ReturnType<typeof useAppScreenCmsState>,
  onBaseSave: (opts?: { skipEditSnapshot?: boolean }) => void,
  contextOpts?: { selectedElementFfId?: string; activeHtml?: string },
) {
  const [harmonyOpen, setHarmonyOpen] = useState(false);
  const latestRef = useRef({ projectId, appCms, onBaseSave, selectedElementFfId: contextOpts?.selectedElementFfId, activeHtml: contextOpts?.activeHtml });
  latestRef.current = { projectId, appCms, onBaseSave, selectedElementFfId: contextOpts?.selectedElementFfId, activeHtml: contextOpts?.activeHtml };
  const qvState = useQuickVariationsOverlayState(latestRef);
  const syncState = useProjectSyncExecutionState(latestRef, setHarmonyOpen);

  useEffect(() => {
    const onSync = (ev: Event) => {
      const detail = (ev as CustomEvent<{ sourceFfId?: string }>).detail;
      void syncState.openSyncReview(detail?.sourceFfId);
    };
    const onQv = (ev: Event) => {
      const detail = (ev as CustomEvent<{ ffId?: string; mode?: ComponentVariationMode; archetype?: ComponentArchetype }>).detail;
      void qvState.openQuickVariations(detail?.ffId || "ff-selected", detail?.mode || "layout", detail?.archetype || "card");
    };
    window.addEventListener("cowok:open-project-sync", onSync);
    window.addEventListener("cowok:open-quick-variations", onQv);
    return () => { window.removeEventListener("cowok:open-project-sync", onSync); window.removeEventListener("cowok:open-quick-variations", onQv); };
  }, [qvState.openQuickVariations, syncState.openSyncReview]);

  return { harmonyOpen, setHarmonyOpen, ...syncState, ...qvState };
}

const SLOT_KIND_ARCHETYPE: Partial<Record<WordingSlotDto["slotKind"], ComponentArchetype>> = {
  chart_json: "chart",
  metric: "kpi",
  image: "brand_asset",
};
const FF_ID_ARCHETYPE_PATTERNS: ReadonlyArray<readonly [string, ComponentArchetype]> = [
  ["chart", "chart"], ["table", "table"], ["kpi", "kpi"], ["cta", "button"],
  ["btn", "button"], ["icon", "icon"], ["logo", "icon"], ["nav", "nav"], ["hero", "hero"],
];

export function inferSelectedArchetype(ffId: string, slots: WordingSlotDto[]): ComponentArchetype {
  const slot = slots.find((s) => s.ffId === ffId);
  const bySlot = slot ? SLOT_KIND_ARCHETYPE[slot.slotKind] : undefined;
  if (bySlot) return bySlot;
  const lower = ffId.toLowerCase();
  const match = FF_ID_ARCHETYPE_PATTERNS.find(([needle]) => lower.includes(needle));
  return match ? match[1] : "card";
}

export function useMasterCatalogHydration(surface: EditPlaneSurface, archetype: ComponentArchetype) {
  const [masterCatalog, setMasterCatalog] = useState<readonly CatalogMaterialItem[]>(DEFAULT_MASTER_FX_CATALOG);
  const [customizedKit, setCustomizedKit] = useState<CatalogMaterialItem[] | undefined>(undefined);
  const [, setHydrationError] = useState<string | null>(null);
  useEffect(() => {
    if (typeof fetch !== "function") return;
    let cancelled = false;
    const loadCatalog = async () => {
      try {
        const res = await apiMaterials.getMaterialsCatalog({ surface, archetype });
        if (cancelled) return;
        setHydrationError(null);
        if (res.data.masterCatalog.length > 0) setMasterCatalog(res.data.masterCatalog);
        if (res.data.customizedKit.length > 0) setCustomizedKit(res.data.customizedKit);
      } catch (err) {
        if (!cancelled) setHydrationError(err instanceof Error ? err.message : "catalog_fallback");
      }
    };
    void loadCatalog();
    return () => { cancelled = true; };
  }, [archetype, surface]);
  return { masterCatalog, customizedKit };
}

export function useStageMaterialVault(projectId: string | undefined, surface: EditPlaneSurface, archetype: ComponentArchetype) {
  const [projectMaterials, setProjectMaterials] = useState<CatalogMaterialItem[]>([]);
  const [userGlobalMaterials, setUserGlobalMaterials] = useState<CatalogMaterialItem[]>([]);
  const [, setVaultError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof fetch !== "function") return;
    let cancelled = false;
    const loadVault = async () => {
      try {
        const res = await apiMaterials.getMaterialsCatalog({ projectId, surface, archetype });
        if (cancelled) return;
        setVaultError(null);
        setProjectMaterials(res.data.projectMaterials);
        setUserGlobalMaterials(res.data.userGlobalMaterials);
      } catch (err) {
        if (!cancelled) setVaultError(err instanceof Error ? err.message : "vault_load_failed");
      }
    };
    void loadVault();
    return () => { cancelled = true; };
  }, [archetype, projectId, surface]);

  const onSaveProjectMaterial = useCallback(
    (item: { slug: string; title: string; materialKind: "fx_combo" | "icon_svg"; payloadJson: Record<string, unknown> }) => {
      if (!projectId) return;
      void apiMaterials.saveProjectMaterial({ projectId, slug: item.slug, title: item.title, plainDescription: item.title, promptTerm: item.slug, materialKind: item.materialKind, fxChannel: "combo", allowedContexts: [archetype], payloadJson: item.payloadJson }).then((res) => setProjectMaterials((prev) => [res.data, ...prev.filter((m) => m.slug !== res.data.slug)])).catch((err) => setVaultError(String(err)));
    },
    [archetype, projectId]
  );

  const onSaveUserGlobalMaterial = useCallback((item: CatalogMaterialItem) => {
    void apiMaterials.saveUserGlobalMaterial({ slug: item.slug || item.id, title: item.title || item.id, plainDescription: item.plainDescription || item.promptTerm, promptTerm: item.promptTerm, materialKind: item.materialKind ?? "fx_single", fxChannel: item.fxChannel, allowedContexts: item.allowedContexts, payloadJson: item.payloadJson ?? item.payload ?? { cssVars: item.cssVars ?? {} }, sourceProjectId: projectId }).then((res) => setUserGlobalMaterials((prev) => [res.data, ...prev.filter((m) => m.slug !== res.data.slug)])).catch((err) => setVaultError(String(err)));
  }, [projectId]);

  const onSubmitTabularIntake = useCallback((req: Parameters<typeof apiMaterials.submitTabularIntake>[0]) => apiMaterials.submitTabularIntake(req), []);
  return { projectMaterials, userGlobalMaterials, onSaveProjectMaterial, onSaveUserGlobalMaterial, onSubmitTabularIntake };
}

export const StageEditPlaneOverlays: React.FC<{
  projectId?: string;
  selectedElementFfId?: string;
  appCms: ReturnType<typeof useAppScreenCmsState>;
  copilotReadOnly: boolean;
  onBaseSave: () => void;
  ctrl: ReturnType<typeof useStageSyncAndVariationState>;
}> = ({ projectId, selectedElementFfId, appCms, copilotReadOnly, onBaseSave, ctrl }) => {
  const saveVariant = (v: ComponentVariationItem, globalScope: boolean) => {
    const base = { slug: `qv-${v.key.toLowerCase()}-${Date.now()}`, title: v.label, plainDescription: v.rationale, promptTerm: v.promptTerm || v.label, materialKind: "quick_variation" as const, fxChannel: "combo" as const, allowedContexts: [], payloadJson: { patchCssVars: v.patchCssVars, patchHtml: v.patchHtml } };
    if (globalScope) { apiMaterials.saveUserGlobalMaterial({ ...base, sourceProjectId: projectId }).catch(() => undefined); return; }
    if (projectId) apiMaterials.saveProjectMaterial({ ...base, projectId, sourceFfId: ctrl.qv.ffId }).catch(() => undefined);
  };
  const activeWaiverFfId = resolveActiveEditFfId(selectedElementFfId, appCms);
  const currentAudit = appCms.evaluateHarmony(activeWaiverFfId);
  const persistHarmonyWaiver = (note: string) => {
    const audit = appCms.evaluateHarmony(activeWaiverFfId);
    appCms.applyLocalWaiver(activeWaiverFfId, note);
    if (projectId && typeof fetch === "function") {
      void apiBrandAssets.createDesignWaiver(projectId, {
        screenId: appCms.activeScreenKey,
        elementFfId: activeWaiverFfId,
        exemptedRuleCodes: ["R32", "R35"],
        conflictSummary: audit.warnings.map((w) => w.messageKey).join(", ") || "User-approved local design exception",
        userNote: note,
        patchSha256: `${appCms.activeScreenKey}-${activeWaiverFfId}-${appCms.revision}`,
      }).catch(() => undefined);
    }
    ctrl.setHarmonyOpen(false);
    onBaseSave();
  };
  return (
    <>
      <PreSaveHarmonyPopover
        isOpen={ctrl.harmonyOpen}
        audit={currentAudit}
        isReadOnly={copilotReadOnly}
        onSaveLocalOnly={() => { ctrl.setHarmonyOpen(false); onBaseSave(); }}
        onSaveLocalWaiver={persistHarmonyWaiver}
        onOpenProjectSyncReview={() => { ctrl.openSyncReview().catch(() => undefined); }}
        onClose={() => ctrl.setHarmonyOpen(false)}
      />
      <ProjectSyncReviewModal
        isOpen={ctrl.syncOpen}
        syncItems={ctrl.syncItems}
        currentSpecRevision={ctrl.syncRev}
        isSubmitting={ctrl.isSubmittingSync}
        conflictMessage={ctrl.conflictMessage}
        onReloadRevision={() => { ctrl.openSyncReview().catch(() => undefined); }}
        onClose={() => ctrl.setSyncOpen(false)}
        onExecuteSync={ctrl.executeSync}
      />
      {ctrl.qv.open && (
        <div style={{ position: "absolute", top: "40px", left: "10px", right: "10px", zIndex: 45 }}>
          <InlineQuickVariationsBar isOpen={ctrl.qv.open} elementFfId={ctrl.qv.ffId} variants={ctrl.qv.variants} selectedKey={ctrl.qv.selected} fallbackMode={ctrl.qv.fallbackMode} isLoading={ctrl.qv.isLoading} isReadOnly={copilotReadOnly} onSelectKey={(k) => ctrl.setQv((s) => ({ ...s, selected: k }))} onApplySelected={(v) => { appCms.applyElementPatch(ctrl.qv.ffId, { stylePatch: v.patchCssVars }); ctrl.setQv((s) => ({ ...s, open: false })); }} onSaveToProject={(v) => saveVariant(v, false)} onSaveToUserGlobal={(v) => saveVariant(v, true)} onClose={() => ctrl.setQv((s) => ({ ...s, open: false }))} />
        </div>
      )}
    </>
  );
};
