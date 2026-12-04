// @story 06.2, 17.2
// @implements AC-01, AC-03, AC-04, AC-05 (2-Tab Unified Left Edit Plane: Thuộc tính & Dữ liệu | Hiệu ứng, Dirty-Gated Header & Zero Duplicate Save)
import React, { useEffect, useRef, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type { SlidePhaseItem } from "./companion-canvas-data";
import type { CmsOverflowAlert, CmsSyncState } from "../hooks/useCmsSlideEditorController";
import { IME_COMPOSING_KEY_CODE } from "../utils/cms-draft-storage";
import type { PatchSlotItem, WordingSlotDto } from "../../../lib/validations/presentation";
import type { ChartSpecV12, ValidateChartResponse } from "../../../lib/validations/presentation-chart-specs";
import type { SlideCopilotLeaseState } from "../hooks/useSlideCopilotController";
import type { BlockMutationOp, ExtendedFfPatchPayload, IconPatchPayload } from "../utils/sandbox-bridge-protocol";
import {
  applyFxPreviewWithRules,
  applyFxToggleWithRules,
  type CatalogMaterialItem,
  type CollectionFlowMode,
  type ComponentArchetype,
  type EditPlaneSurface,
  type FxChannel,
  type FxEasingPreset,
  type FxSpeedPreset,
  type FxStackEntry,
  type FxStaggerDelay,
  type PendingSyncChange,
  type TableSpecV1,
  type TabularIntakeRequest,
  type TabularIntakeResponse,
} from "../../../lib/validations/material-vault";
import { UnifiedFormatToolbar, type FormatToolbarState } from "./UnifiedFormatToolbar";
import { BrandIconAndAssetPicker } from "./BrandIconAndAssetPicker";
import { ChartAndTableStudioBlock } from "./ChartAndTableStudioBlock";
import { UnifiedEditPlaneEffectsTab } from "./UnifiedEditPlaneEffectsTab";
import { EffectsShowroomModal } from "./EffectsShowroomModal";
import { useMasterCatalogHydration } from "./PreSaveHarmonyPopover";

const ICON_SM = 12;
const NOTES_ROWS = 3;
const DISABLED_HEADER_OPACITY = 0.42;
const NEXT_GRID_COLS: Record<2 | 3 | 4, 2 | 3 | 4> = { 2: 3, 3: 4, 4: 2 };
const GRID_OP_BY_COLS: Record<2 | 3 | 4, BlockMutationOp> = { 2: "gridCols2", 3: "gridCols3", 4: "gridCols4" };
const ICON_ARCHETYPES = new Set<ComponentArchetype>(["icon", "brand_asset", "button", "card"]);
const CHART_ARCHETYPES = new Set<ComponentArchetype>(["chart", "table", "kpi"]);
const DEFAULT_FORMAT_STATE: FormatToolbarState = {
  fontRole: "auto", fontSizePx: 16, fontWeight: "600", textAlign: "left", tabularNums: false,
  textColorToken: "var(--text-primary)", bgColorToken: "var(--bg-surface)", borderColorToken: "var(--border-default)",
  surfaceStyle: "border", radiusToken: "var(--radius-sm)", paddingPx: 12, shadowToken: "none",
};
const FLOW_MODES: readonly { mode: CollectionFlowMode; key: string; fallback: string; surfaces: readonly EditPlaneSurface[] }[] = [
  { mode: "grid", key: "editPlane.flow.grid", fallback: "Xếp lưới", surfaces: ["fe-app", "slide-deck"] },
  { mode: "split", key: "editPlane.flow.split", fallback: "Chia 2 cột", surfaces: ["fe-app", "slide-deck"] },
  { mode: "carousel-x", key: "editPlane.flow.carousel", fallback: "Trượt ngang", surfaces: ["fe-app", "slide-deck"] },
  { mode: "marquee-x", key: "editPlane.flow.marquee", fallback: "Băng chuyền", surfaces: ["fe-app", "slide-deck"] },
  { mode: "sticky-stack-y", key: "editPlane.flow.stickyStack", fallback: "Cuộn chồng dọc", surfaces: ["fe-app"] },
  { mode: "vertical-stack", key: "editPlane.flow.verticalStack", fallback: "Danh sách dọc", surfaces: ["fe-app", "slide-deck"] },
];

export interface CmsBlockEditorProps {
  structureLens: "userflow" | "slide-cms";
  surface?: EditPlaneSurface;
  selectedElementFfId?: string;
  selectedArchetype?: ComponentArchetype;
  initialElementPatch?: ExtendedFfPatchPayload;
  hasElementChanges?: boolean;
  hasPromotableChanges?: boolean;
  promotableChangesCount?: number;
  isElementLocked?: boolean;
  hasCopiedStyle?: boolean;
  siblingCount?: number;
  navTargets?: Array<{ id: string; label: string }>;
  activeSlide: SlidePhaseItem;
  slideUid: string;
  slots: WordingSlotDto[];
  speakerNotes: string;
  syncState: CmsSyncState;
  overflowAlert: CmsOverflowAlert | null;
  customHtmlOverride: boolean;
  isHydrating?: boolean;
  isPresenting?: boolean;
  isReadOnly?: boolean;
  localOnly?: boolean;
  backButtonRef?: React.RefObject<HTMLButtonElement | null>;
  onCloseDrawer: () => void;
  onComposingChange: (composing: boolean) => void;
  onEditField: (opts: { ffId: string; fieldKey: keyof SlidePhaseItem | "slot"; slotKind: PatchSlotItem["slotKind"]; nextValue: string; previousValue: string; bulletItems?: string[]; chartsJson?: string }) => void;
  onEditSpeakerNotes: (nextNotes: string) => void;
  onApplyElementPatch?: (ffId: string, patch: ExtendedFfPatchPayload, syncChange?: PendingSyncChange) => void;
  onPreviewElementPatch?: (ffId: string, patch: ExtendedFfPatchPayload) => void;
  onToggleElementLock?: (ffId: string) => void;
  onOpenProjectSync?: () => void;
  onOpenQuickVariations?: (ffId: string, mode: "fx" | "icon" | "chart" | "layout") => void;
  onCopyStyle?: (style: Record<string, string>) => void;
  onApplyCopiedStyle?: (ffId: string) => void;
  onSyncGroupStyle?: (ffId: string) => void;
  onSaveProjectMaterial?: (item: { slug: string; title: string; materialKind: "fx_combo" | "icon_svg"; payloadJson: Record<string, unknown> }) => void;
  onSaveUserGlobalMaterial?: (item: CatalogMaterialItem) => void;
  onSubmitTabularIntake?: (req: TabularIntakeRequest) => Promise<TabularIntakeResponse>;
  projectMaterials?: CatalogMaterialItem[];
  userGlobalMaterials?: CatalogMaterialItem[];
  onRequestAiOverflowAssist?: (payload: { slideUid: string; ffId?: string; overflowPx: number }) => void;
  filterFfIds?: string[];
  onClearFilter?: () => void;
  copilotLease?: SlideCopilotLeaseState;
  chartErrorByFfId?: Record<string, { code: string; message: string } | null>;
  onValidateChartSpec?: (ffId: string, spec: ChartSpecV12) => Promise<ValidateChartResponse | null>;
  onRenderChartStage?: (ffId: string, spec: ChartSpecV12, ariaLabel: string) => void;
  onRetryChartWithCopilot?: (ffId: string, errors?: string[]) => void;
  onCancelCopilot?: () => void;
  onOpenCopilot?: (ffId?: string) => void;
}

const MINI_BTN: React.CSSProperties = {
  height: "24px", padding: "0 6px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)", fontSize: "10.5px",
  display: "inline-flex", alignItems: "center", gap: "4px", cursor: "pointer",
};
const gatedStyle = (disabled: boolean): React.CSSProperties => ({ ...MINI_BTN, opacity: disabled ? 0.45 : 1, cursor: disabled ? "not-allowed" : "pointer" });
const headerIconStyle = (enabled: boolean, active = false): React.CSSProperties => ({
  width: "28px", height: "28px", padding: 0, borderRadius: "var(--radius-xs)",
  border: active ? "1px solid var(--action-primary)" : "1px solid var(--border-default)",
  backgroundColor: active ? "var(--bg-selected)" : "var(--bg-workspace)",
  color: active ? "var(--action-primary)" : "var(--text-primary)",
  display: "inline-flex", alignItems: "center", justifyContent: "center",
  opacity: enabled ? 1 : DISABLED_HEADER_OPACITY, cursor: enabled ? "pointer" : "not-allowed",
});

const PinnedEditPlaneHeader: React.FC<{
  structureLens: "userflow" | "slide-cms"; backButtonRef?: React.RefObject<HTMLButtonElement | null>; ffId: string;
  archetype: ComponentArchetype; hasElementChanges: boolean; hasPromotableChanges: boolean; promotableCount: number;
  isLocked: boolean; isReadOnly: boolean; onCloseDrawer: () => void; onToggleLock: () => void; onPromoteSpec: () => void; onQuickVariations: () => void;
}> = (p) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const backLabel = p.structureLens === "slide-cms" ? t("presentation.cms.backToSlides", "Danh sách") : t("presentation.cms.backToUserflow", "Luồng");
  const lockOn = (p.hasElementChanges || p.isLocked) && !p.isReadOnly;
  const promoteOn = p.hasPromotableChanges && !p.isReadOnly;
  const qvOn = p.hasElementChanges && !p.isReadOnly;
  const lockTip = lockOn ? t(p.isLocked ? "editPlane.header.lockActiveTip" : "editPlane.header.lockReadyTip", "Khóa giữ nguyên các thay đổi bạn vừa chỉnh") : t("editPlane.header.lockDisabledTip", "Chưa có chỉnh sửa mới trên khối này. Hãy chỉnh màu, kiểu hoặc bố cục trước để bật khóa giữ nguyên");
  const promoteTip = promoteOn ? t("editPlane.header.promoteReadyTip", "Xem trước danh sách {{count}} thay đổi vừa chỉnh để chọn mục đồng bộ cho toàn dự án & bộ Spec chuẩn", { count: formatNumber(Math.max(1, p.promotableCount)) }) : t("editPlane.header.promoteDisabledTip", "Chưa có thay đổi thiết kế mới để đồng bộ. Hãy chỉnh màu, chữ, khung hoặc hiệu ứng trước");
  const qvTip = qvOn ? t("editPlane.header.qvReadyTip", "Nhờ AI gợi ý nhanh 3 kiểu biến tấu (A · B · C) từ thay đổi bạn vừa chỉnh trên riêng khối này") : t("editPlane.header.qvDisabledTip", "Hãy thử chỉnh màu, kiểu hoặc hiệu ứng trước để AI gợi ý 3 phương án biến tấu bám theo ý bạn");
  return (
    <header className="ff-cms-drawer-header" style={{ height: "36px", minHeight: "36px", padding: "0 8px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", borderBottom: "1px solid var(--border-subtle)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "5px", minWidth: 0 }}>
        <button ref={p.backButtonRef} type="button" data-testid="btn-back-slide-list" onClick={p.onCloseDrawer} className="cowok-btn cowok-btn-secondary ff-cms-back-btn"><BrandIcon name="arrow-left" size={ICON_SM} strokeWidth={1.85} color="currentColor" /><span>{backLabel}</span></button>
        <span data-testid="uep-selected-ff-id" style={{ fontSize: "10.5px", fontFamily: "var(--font-mono)", color: "var(--text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{`#${p.ffId}`}</span>
        <span style={{ fontSize: "9.5px", padding: "1px 5px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-subtle)", color: "var(--text-muted)" }}>{p.archetype}</span>
      </div>
      <div style={{ display: "inline-flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
        <button type="button" data-testid="uep-header-lock-ai-btn" disabled={!lockOn} aria-pressed={p.isLocked} aria-label={t("editPlane.header.lockLabel", "Khóa giữ nguyên")} title={lockTip} data-tooltip={lockTip} onClick={p.onToggleLock} style={headerIconStyle(lockOn, p.isLocked)}><BrandIcon name="lock" size={ICON_SM} strokeWidth={1.85} color="currentColor" /></button>
        <button type="button" data-testid="uep-header-promote-spec-btn" disabled={!promoteOn} aria-label={t("editPlane.header.promoteLabel", "Đồng bộ chuẩn dự án")} title={promoteTip} data-tooltip={promoteTip} onClick={p.onPromoteSpec} style={headerIconStyle(promoteOn)}><BrandIcon name="upload" size={ICON_SM} strokeWidth={1.85} color="currentColor" /></button>
        <button type="button" data-testid="uep-header-quick-variations-btn" disabled={!qvOn} aria-label={t("editPlane.header.qvLabel", "Biến tấu 3 kiểu")} title={qvTip} data-tooltip={qvTip} onClick={p.onQuickVariations} style={headerIconStyle(qvOn)}><BrandIcon name="sliders" size={ICON_SM} strokeWidth={1.85} color="currentColor" /></button>
      </div>
    </header>
  );
};

const BlockAndRollingStrip: React.FC<{
  surface: EditPlaneSurface; flowMode: CollectionFlowMode; gridCols: 2 | 3 | 4; disabled: boolean; hasElementChanges: boolean;
  hasCopiedStyle: boolean; siblingCount: number; onBlockOp: (op: BlockMutationOp) => void; onChangeFlowMode: (mode: CollectionFlowMode) => void;
  onCycleGridCols: () => void; onCopyStyle: () => void; onApplyStyle: () => void; onSyncGroup: () => void;
}> = (p) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const allowedFlows = FLOW_MODES.filter((m) => m.surfaces.includes(p.surface));
  const applyOff = p.disabled || !p.hasCopiedStyle;
  const syncOff = p.disabled || !p.hasElementChanges || p.siblingCount <= 1;
  return (
    <section style={{ padding: "8px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-surface)", display: "flex", flexDirection: "column", gap: "6px" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
        <button type="button" disabled={p.disabled} data-testid="uep-block-add-btn" onClick={() => p.onBlockOp("addBlock")} style={MINI_BTN}><BrandIcon name="plus" size={11} strokeWidth={1.85} color="currentColor" /><span>{t("editPlane.block.add", "Thêm khối")}</span></button>
        <button type="button" disabled={p.disabled} data-testid="uep-block-remove-btn" onClick={() => p.onBlockOp("removeBlock")} style={MINI_BTN}><span>{t("editPlane.block.remove", "Bỏ khối")}</span></button>
        <button type="button" disabled={p.disabled} onClick={() => p.onBlockOp("duplicate")} aria-label={t("editPlane.block.duplicate", "Nhân bản")} style={MINI_BTN}><BrandIcon name="copy-text" size={11} strokeWidth={1.85} color="currentColor" /></button>
        <button type="button" disabled={p.disabled} onClick={() => p.onBlockOp("moveUp")} aria-label={t("editPlane.block.moveUp", "Đưa lên")} style={MINI_BTN}><BrandIcon name="arrow-down" size={11} strokeWidth={1.85} color="currentColor" style={{ transform: "rotate(180deg)" }} /></button>
        <button type="button" disabled={p.disabled} onClick={() => p.onBlockOp("moveDown")} aria-label={t("editPlane.block.moveDown", "Đưa xuống")} style={MINI_BTN}><BrandIcon name="arrow-down" size={11} strokeWidth={1.85} color="currentColor" /></button>
        <button type="button" disabled={p.disabled} onClick={() => p.onBlockOp("hide")} aria-label={t("editPlane.block.hide", "Ẩn tạm")} style={MINI_BTN}><BrandIcon name="eye-off" size={11} strokeWidth={1.85} color="currentColor" /></button>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", alignItems: "center" }}>
        <select aria-label={t("editPlane.flow.selectLabel", "Kiểu trình bày & cuộn dãy khối")} data-testid="uep-collection-flow-mode" disabled={p.disabled} value={p.flowMode} onChange={(e) => p.onChangeFlowMode(e.target.value as CollectionFlowMode)} style={MINI_BTN}>{allowedFlows.map((f) => <option key={f.mode} value={f.mode}>{t(f.key, f.fallback)}</option>)}</select>
        <button type="button" disabled={p.disabled} data-testid="uep-block-grid-cols-btn" onClick={p.onCycleGridCols} style={MINI_BTN}>{`${formatNumber(p.gridCols)} ${t("editPlane.block.colsSuffix", "cột")}`}</button>
        <button type="button" disabled={p.disabled} data-testid="uep-block-flip-split-btn" onClick={() => p.onBlockOp("flipSplit")} style={MINI_BTN}>{t("editPlane.block.flipSplit", "Đảo trái/phải")}</button>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
        <button type="button" disabled={p.disabled} data-testid="uep-copy-style-btn" onClick={p.onCopyStyle} style={MINI_BTN}>{t("editPlane.style.copy", "Chép giao diện")}</button>
        <button type="button" disabled={applyOff} data-testid="uep-apply-style-btn" onClick={p.onApplyStyle} style={gatedStyle(applyOff)}>{t("editPlane.style.apply", "Áp giao diện")}</button>
        <button type="button" disabled={syncOff} data-testid="uep-sync-group-style-btn" onClick={p.onSyncGroup} style={gatedStyle(syncOff)}>{t("editPlane.style.syncGroup", "Đồng bộ cả nhóm")}</button>
      </div>
    </section>
  );
};

function hydrateFormatStateFromPatch(patch?: ExtendedFfPatchPayload): FormatToolbarState {
  const s = patch?.stylePatch;
  if (!s) return DEFAULT_FORMAT_STATE;
  const parsedSize = s.fontSize ? Number.parseInt(s.fontSize, 10) : Number.NaN;
  const parsedPadding = s.padding ? Number.parseInt(s.padding, 10) : Number.NaN;
  const inferredSurface: FormatToolbarState["surfaceStyle"] =
    s.boxShadow === "var(--shadow-md)" ? "elevated"
      : s.boxShadow === "var(--shadow-sm)" ? "glass"
        : s.boxShadow === "none" ? "flat"
          : DEFAULT_FORMAT_STATE.surfaceStyle;
  return {
    fontRole: s.fontFamily?.includes("--font-heading") ? "heading" : s.fontFamily?.includes("--font-sans") ? "body" : DEFAULT_FORMAT_STATE.fontRole,
    fontSizePx: Number.isFinite(parsedSize) && parsedSize > 0 ? parsedSize : DEFAULT_FORMAT_STATE.fontSizePx,
    fontWeight: s.fontWeight === "400" || s.fontWeight === "600" || s.fontWeight === "700" ? s.fontWeight : DEFAULT_FORMAT_STATE.fontWeight,
    textAlign: s.textAlign === "left" || s.textAlign === "center" || s.textAlign === "right" ? s.textAlign : DEFAULT_FORMAT_STATE.textAlign,
    tabularNums: s.fontVariantNumeric === "tabular-nums",
    textColorToken: s.color || DEFAULT_FORMAT_STATE.textColorToken,
    bgColorToken: s.backgroundColor || DEFAULT_FORMAT_STATE.bgColorToken,
    borderColorToken: s.borderColor || DEFAULT_FORMAT_STATE.borderColorToken,
    surfaceStyle: inferredSurface,
    radiusToken: s.borderRadius || DEFAULT_FORMAT_STATE.radiusToken,
    paddingPx: Number.isFinite(parsedPadding) && parsedPadding >= 0 ? parsedPadding : DEFAULT_FORMAT_STATE.paddingPx,
    shadowToken: s.boxShadow || DEFAULT_FORMAT_STATE.shadowToken,
  };
}

interface ElementEditSnapshot {
  formatState: FormatToolbarState;
  flowMode: CollectionFlowMode;
  gridCols: 2 | 3 | 4;
  navTarget: string;
  activeFxStack: FxStackEntry[];
  savedComboSig: string;
  speedMs: FxSpeedPreset;
  staggerDelayMs: FxStaggerDelay;
  easingPreset: FxEasingPreset;
  localDirty: boolean;
  localPromotable: boolean;
  localLocked: boolean;
}

function useEditPlaneController(p: CmsBlockEditorProps, ffId: string) {
  const [activeTab, setActiveTab] = useState<"edit" | "effects">("edit");
  const [formatState, setFormatState] = useState<FormatToolbarState>(() => hydrateFormatStateFromPatch(p.initialElementPatch));
  const [flowMode, setFlowMode] = useState<CollectionFlowMode>(() => p.initialElementPatch?.collectionFlowMode ?? "grid");
  const [gridCols, setGridCols] = useState<2 | 3 | 4>(3);
  const [navTarget, setNavTarget] = useState(() => p.initialElementPatch?.navTarget ?? "");
  const [localDirty, setLocalDirty] = useState(() => Boolean(p.hasElementChanges));
  const [localPromotable, setLocalPromotable] = useState(() => Boolean(p.hasPromotableChanges));
  const [localLocked, setLocalLocked] = useState(() => Boolean(p.isElementLocked));
  const [localCopied, setLocalCopied] = useState<Record<string, string> | null>(null);
  const [activeFxStack, setActiveFxStack] = useState<FxStackEntry[]>(() => p.initialElementPatch?.fxStack ?? []);
  const [savedComboSig, setSavedComboSig] = useState("");
  const [speedMs, setSpeedMs] = useState<FxSpeedPreset>(() => p.initialElementPatch?.speedMs ?? 480);
  const [staggerDelayMs, setStaggerDelayMs] = useState<FxStaggerDelay>(() => p.initialElementPatch?.staggerDelayMs ?? 0);
  const [easingPreset, setEasingPreset] = useState<FxEasingPreset>(() => p.initialElementPatch?.easingPreset ?? "cinematic");
  const [isShowroomOpen, setIsShowroomOpen] = useState(false);

  const elementCacheRef = useRef<Map<string, ElementEditSnapshot>>(new Map());
  const prevFfIdRef = useRef<string>(ffId);
  const latestPropsRef = useRef({
    initialElementPatch: p.initialElementPatch,
    hasElementChanges: p.hasElementChanges,
    hasPromotableChanges: p.hasPromotableChanges,
    isElementLocked: p.isElementLocked,
  });
  latestPropsRef.current = {
    initialElementPatch: p.initialElementPatch,
    hasElementChanges: p.hasElementChanges,
    hasPromotableChanges: p.hasPromotableChanges,
    isElementLocked: p.isElementLocked,
  };

  useEffect(() => {
    if (prevFfIdRef.current === ffId) return;
    prevFfIdRef.current = ffId;
    const cached = elementCacheRef.current.get(ffId);
    const { initialElementPatch: ext, hasElementChanges, hasPromotableChanges, isElementLocked } = latestPropsRef.current;
    setFormatState(cached?.formatState ?? hydrateFormatStateFromPatch(ext));
    setFlowMode(cached?.flowMode ?? ext?.collectionFlowMode ?? "grid");
    setGridCols(cached?.gridCols ?? 3);
    setNavTarget(cached?.navTarget ?? ext?.navTarget ?? "");
    setLocalDirty(cached?.localDirty ?? Boolean(hasElementChanges));
    setLocalPromotable(cached?.localPromotable ?? Boolean(hasPromotableChanges));
    setLocalLocked(cached?.localLocked ?? Boolean(isElementLocked));
    setActiveFxStack(cached?.activeFxStack ?? ext?.fxStack ?? []);
    setSavedComboSig(cached?.savedComboSig ?? "");
    setSpeedMs(cached?.speedMs ?? ext?.speedMs ?? 480);
    setStaggerDelayMs(cached?.staggerDelayMs ?? ext?.staggerDelayMs ?? 0);
    setEasingPreset(cached?.easingPreset ?? ext?.easingPreset ?? "cinematic");
  }, [ffId]);

  useEffect(() => {
    if (prevFfIdRef.current !== ffId) return;
    elementCacheRef.current.set(ffId, {
      formatState, flowMode, gridCols, navTarget, activeFxStack, savedComboSig, speedMs, staggerDelayMs, easingPreset, localDirty, localPromotable, localLocked,
    });
  }, [ffId, formatState, flowMode, gridCols, navTarget, activeFxStack, savedComboSig, speedMs, staggerDelayMs, easingPreset, localDirty, localPromotable, localLocked]);

  const dispatchPatch = (patch: ExtendedFfPatchPayload, syncChange?: PendingSyncChange) => {
    setLocalDirty(true);
    if (syncChange && !syncChange.localOnly) setLocalPromotable(true);
    p.onApplyElementPatch?.(ffId, patch, syncChange);
  };
  const toggleFx = (item: CatalogMaterialItem) => {
    const next = applyFxToggleWithRules(activeFxStack, item);
    setActiveFxStack(next);
    dispatchPatch({ fxStack: next, speedMs, staggerDelayMs, easingPreset }, { itemId: `${ffId}:fx:${item.id}`, category: "motion_or_micro_fx", selectorRole: ffId, beforeValue: "prev", afterValue: item.id, patchPayload: { fxStack: next } });
  };
  const applyRecipe = (items: CatalogMaterialItem[]) => {
    const next: FxStackEntry[] = items.map((item) => ({ channel: item.fxChannel, fxId: item.id, cssVars: item.cssVars ?? {}, motionAttr: item.motionAttr, microAttr: item.microAttr, iconAnimAttr: item.iconAnimAttr }));
    setActiveFxStack(next);
    const summaryId = items.map((x) => x.id).join("+") || "none";
    dispatchPatch({ fxStack: next, speedMs, staggerDelayMs, easingPreset }, { itemId: `${ffId}:fx:recipe`, category: "motion_or_micro_fx", selectorRole: ffId, beforeValue: "prev", afterValue: summaryId, patchPayload: { fxStack: next } });
  };
  const previewFx = (item: CatalogMaterialItem) => {
    const next = applyFxPreviewWithRules(activeFxStack, item);
    p.onPreviewElementPatch?.(ffId, { fxStack: next, speedMs, staggerDelayMs, easingPreset });
  };
  const clearPreviewFx = () => {
    p.onPreviewElementPatch?.(ffId, { fxStack: activeFxStack, speedMs, staggerDelayMs, easingPreset });
  };
  const comboSig = activeFxStack.map((x) => `${x.channel}:${x.fxId}`).sort().join("|");
  return { activeTab, setActiveTab, formatState, setFormatState, flowMode, setFlowMode, gridCols, setGridCols, navTarget, setNavTarget, localDirty, setLocalDirty, localPromotable, localLocked, setLocalLocked, localCopied, setLocalCopied, activeFxStack, setActiveFxStack, savedComboSig, setSavedComboSig, speedMs, setSpeedMs, staggerDelayMs, setStaggerDelayMs, easingPreset, setEasingPreset, isShowroomOpen, setIsShowroomOpen, dispatchPatch, toggleFx, applyRecipe, previewFx, clearPreviewFx, comboSig };
}

const EditPlaneTabOneContent: React.FC<{ p: CmsBlockEditorProps; c: ReturnType<typeof useEditPlaneController>; surface: EditPlaneSurface; archetype: ComponentArchetype; ffId: string; isLocked: boolean }> = ({ p, c, surface, archetype, ffId, isLocked }) => {
  const { t } = useTranslation();
  const [showOptionalIconPicker, setShowOptionalIconPicker] = useState(false);
  useEffect(() => {
    setShowOptionalIconPicker(false);
  }, [ffId]);
  const chartSlot = p.slots.find((s) => s.slotKind === "chart_json");
  const chartId = chartSlot?.ffId || ffId;
  const cycleCols = () => { const next = NEXT_GRID_COLS[c.gridCols]; c.setGridCols(next); c.dispatchPatch({ blockOp: GRID_OP_BY_COLS[next] }); };
  const copyStyle = () => { const snap = { color: c.formatState.textColorToken, backgroundColor: c.formatState.bgColorToken, borderColor: c.formatState.borderColorToken, borderRadius: c.formatState.radiusToken }; c.setLocalCopied(snap); p.onCopyStyle?.(snap); };
  const handleSaveCustomIcon = (scope: "project" | "personal", svg: string, slug: string) => {
    if (scope === "project") {
      p.onSaveProjectMaterial?.({ slug, title: slug, materialKind: "icon_svg", payloadJson: { svg } });
      return;
    }
    p.onSaveUserGlobalMaterial?.({ id: slug, slug, title: slug, promptTerm: slug, materialKind: "icon_svg", fxChannel: "combo", uiGroup: "micro_interactions", license: "INTERNAL", allowedSurfaces: ["fe-app", "slide-deck"], allowedContexts: ["icon"], payloadJson: { svg } });
  };
  const showDirectIconPicker = ICON_ARCHETYPES.has(archetype);
  const emitIconPatch = (iconPatch: IconPatchPayload) => c.dispatchPatch({ iconPatch }, { itemId: `${ffId}:icon`, category: "component_variant_or_icon", selectorRole: ffId, beforeValue: "icon", afterValue: iconPatch.name || "custom-svg", patchPayload: { iconPatch } });
  return (
    <>
      <div data-testid="uep-direct-canvas-text-hint" style={{ padding: "5px 8px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-subtle)", fontSize: "10.5px", color: "var(--text-secondary)" }}>{t("editPlane.directCanvasTextHint", "Click đúp hoặc nhấn Enter trực tiếp trên Canvas để sửa chữ ngay tại chỗ (tự tạm dừng băng chuyền khi gõ).")}</div>
      <UnifiedFormatToolbar ffId={ffId} archetype={archetype} hasText={archetype !== "icon" && archetype !== "brand_asset"} disabled={isLocked} value={c.formatState} onChange={(next, stylePatch, syncChange) => { c.setFormatState(next); c.dispatchPatch({ stylePatch }, syncChange); }} />
      <BlockAndRollingStrip surface={surface} flowMode={c.flowMode} gridCols={c.gridCols} disabled={isLocked} hasElementChanges={p.hasElementChanges ?? c.localDirty} hasCopiedStyle={p.hasCopiedStyle ?? Boolean(c.localCopied)} siblingCount={p.siblingCount ?? 2} onBlockOp={(op) => c.dispatchPatch({ blockOp: op })} onChangeFlowMode={(mode) => { c.setFlowMode(mode); c.dispatchPatch({ collectionFlowMode: mode }); }} onCycleGridCols={cycleCols} onCopyStyle={copyStyle} onApplyStyle={() => { if (c.localCopied) c.dispatchPatch({ stylePatch: c.localCopied }); p.onApplyCopiedStyle?.(ffId); }} onSyncGroup={() => { c.dispatchPatch({ blockOp: "syncGroupStyle" }); p.onSyncGroupStyle?.(ffId); }} />
      {surface === "fe-app" && (
        <div data-testid="uep-nav-target-section" style={{ display: "flex", alignItems: "center", gap: "6px", padding: "6px 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-surface)" }}>
          <label htmlFor="uep-nav-target-select" style={{ fontSize: "10.5px", color: "var(--text-secondary)", whiteSpace: "nowrap" }}>{t("editPlane.nav.targetLabel", "Liên kết đích:")}</label>
          <select id="uep-nav-target-select" disabled={isLocked} value={c.navTarget} onChange={(e) => { c.setNavTarget(e.target.value); c.dispatchPatch({ navTarget: e.target.value }); }} style={{ ...MINI_BTN, flex: 1 }}>
            <option value="">{t("editPlane.nav.none", "Không chuyển màn")}</option>
            {(p.navTargets ?? []).map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
          </select>
        </div>
      )}
      {showDirectIconPicker ? (
        <BrandIconAndAssetPicker disabled={isLocked} projectIconMaterials={(p.projectMaterials ?? []).filter((m) => m.materialKind === "icon_svg")} personalIconMaterials={(p.userGlobalMaterials ?? []).filter((m) => m.materialKind === "icon_svg")} onApplyIconPatch={emitIconPatch} onRequestIconVariations={() => p.onOpenQuickVariations?.(ffId, "icon")} onSaveCustomIcon={handleSaveCustomIcon} />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
          <button type="button" data-testid="uep-toggle-icon-picker-btn" disabled={isLocked} onClick={() => setShowOptionalIconPicker((v) => !v)} style={{ ...MINI_BTN, justifyContent: "space-between", width: "100%" }}>
            <span>{t("editPlane.icon.optionalToggle", "Gắn thêm Icon / Nhãn minh họa")}</span>
            <BrandIcon name="chevron-down" size={11} strokeWidth={1.85} color="currentColor" style={{ transform: showOptionalIconPicker ? "rotate(180deg)" : undefined }} />
          </button>
          {showOptionalIconPicker && <BrandIconAndAssetPicker disabled={isLocked} projectIconMaterials={(p.projectMaterials ?? []).filter((m) => m.materialKind === "icon_svg")} personalIconMaterials={(p.userGlobalMaterials ?? []).filter((m) => m.materialKind === "icon_svg")} onApplyIconPatch={emitIconPatch} onRequestIconVariations={() => p.onOpenQuickVariations?.(ffId, "icon")} onSaveCustomIcon={handleSaveCustomIcon} />}
        </div>
      )}
      {(CHART_ARCHETYPES.has(archetype) || Boolean(chartSlot)) && <ChartAndTableStudioBlock ffId={chartId} rawChartsJson={chartSlot?.chartsJson || chartSlot?.textValue || ""} disabled={isLocked} localOnly={p.localOnly} externalError={p.chartErrorByFfId?.[chartId]} onChangeChartsJson={(nextJson) => { c.setLocalDirty(true); p.onEditField({ ffId: chartId, fieldKey: "slot", slotKind: "chart_json", nextValue: nextJson, previousValue: chartSlot?.chartsJson || "", chartsJson: nextJson }); }} onChangeTableSpec={(tableSpec: TableSpecV1) => c.dispatchPatch({ tableSpec })} onValidateChartSpec={p.onValidateChartSpec} onRenderChartStage={p.onRenderChartStage} onRetryWithCopilot={p.onRetryChartWithCopilot} onSubmitTabularIntake={p.onSubmitTabularIntake} />}
      {surface === "slide-deck" && (
        <div className="ff-cms-notes-tray" data-testid="uep-speaker-notes-tray">
          <label htmlFor="cms-input-speaker-notes" className="ff-cms-field-label">{t("presentation.cms.speakerNotesLabel", "Ghi chú diễn giả (Speaker Notes)")}</label>
          <textarea id="cms-input-speaker-notes" data-testid="cms-input-speaker-notes" rows={NOTES_ROWS} disabled={isLocked} placeholder={t("presentation.cms.speakerNotesPlaceholder", "Nhập lời dẫn cần nói khi trình chiếu...")} value={p.speakerNotes} onCompositionStart={() => p.onComposingChange(true)} onCompositionEnd={() => p.onComposingChange(false)} onChange={(e) => p.onEditSpeakerNotes(e.target.value)} className="ff-cms-textarea" />
        </div>
      )}
    </>
  );
};

export const CmsBlockEditor: React.FC<CmsBlockEditorProps> = (p) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const surface: EditPlaneSurface = p.surface ?? (p.structureLens === "slide-cms" ? "slide-deck" : "fe-app");
  const archetype: ComponentArchetype = p.selectedArchetype ?? "card";
  const ffId = p.selectedElementFfId || p.slots[0]?.ffId || p.activeSlide.id || "ff-selected";
  const isLocked = Boolean(p.isReadOnly || p.customHtmlOverride || (p.copilotLease && p.copilotLease.leaseState !== "unlocked"));
  const c = useEditPlaneController(p, ffId);
  const elementLocked = p.isElementLocked !== undefined ? p.isElementLocked : c.localLocked;
  const controlsLocked = isLocked || elementLocked;
  const { masterCatalog, customizedKit } = useMasterCatalogHydration(surface, archetype);
  const tabBtnStyle = (active: boolean): React.CSSProperties => ({ height: "32px", border: "none", borderBottom: active ? "2px solid var(--action-primary)" : "2px solid transparent", backgroundColor: active ? "var(--bg-selected)" : "transparent", color: active ? "var(--text-primary)" : "var(--text-secondary)", fontSize: "11px", fontWeight: 600, cursor: "pointer" });
  const onKeyDown = (ev: React.KeyboardEvent<HTMLElement>) => {
    if (ev.key !== "Escape" || p.isPresenting || ev.nativeEvent.isComposing || ev.keyCode === IME_COMPOSING_KEY_CODE) return;
    ev.stopPropagation(); p.onCloseDrawer();
  };

  return (
    <section id="cms-slide-over-drawer" data-testid="cms-slide-over-drawer" role="region" aria-busy={p.isHydrating ? "true" : undefined} aria-label={t("editPlane.drawerLabel", "Khung biên tập hợp nhất 2 Tab")} onKeyDown={onKeyDown} className="ff-cms-drawer">
      <PinnedEditPlaneHeader structureLens={p.structureLens} backButtonRef={p.backButtonRef} ffId={ffId} archetype={archetype} hasElementChanges={p.hasElementChanges ?? c.localDirty} hasPromotableChanges={p.hasPromotableChanges ?? c.localPromotable} promotableCount={p.promotableChangesCount ?? (c.localPromotable ? 1 : 0)} isLocked={elementLocked} isReadOnly={isLocked} onCloseDrawer={p.onCloseDrawer} onToggleLock={() => { c.setLocalLocked((v) => !v); p.onToggleElementLock?.(ffId); }} onPromoteSpec={() => p.onOpenProjectSync?.()} onQuickVariations={() => p.onOpenQuickVariations?.(ffId, c.activeTab === "effects" ? "fx" : "layout")} />
      <div role="tablist" data-testid="unified-edit-plane-tabs" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", borderBottom: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)" }}>
        <button type="button" role="tab" aria-selected={c.activeTab === "edit"} data-testid="uep-tab-edit" onClick={() => c.setActiveTab("edit")} style={tabBtnStyle(c.activeTab === "edit")}>{t("editPlane.tabs.propertiesAndData", "1. Thuộc tính & Dữ liệu")}</button>
        <button type="button" role="tab" aria-selected={c.activeTab === "effects"} data-testid="uep-tab-effects" onClick={() => c.setActiveTab("effects")} style={tabBtnStyle(c.activeTab === "effects")}>{t("editPlane.tabs.effects", "2. Hiệu ứng")}</button>
      </div>
      <div className="ff-cms-scroll-body" style={{ display: "flex", flexDirection: "column", gap: "8px", padding: "8px" }}>
        {elementLocked && (
          <div data-testid="uep-element-locked-banner" role="status" style={{ padding: "6px 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--state-warning)", backgroundColor: "var(--bg-subtle)", color: "var(--state-warning)", fontSize: "10.5px", display: "flex", alignItems: "center", gap: "6px" }}>
            <BrandIcon name="lock" size={ICON_SM} strokeWidth={1.85} color="currentColor" />
            <span>{t("editPlane.elementLockedBanner", "Khối này đang được Khóa giữ nguyên — bấm biểu tượng Khóa ở thanh trên để mở chỉnh sửa.")}</span>
          </div>
        )}
        {p.copilotLease && p.copilotLease.leaseState !== "unlocked" && <div className="ff-cms-lease-banner" data-testid="slide-copilot-lease-badge" data-lease-state={p.copilotLease.leaseState}><span className="ff-cms-lease-label"><BrandIcon name="clock" size={ICON_SM} strokeWidth={1.85} color="var(--agent-accent)" />{formatNumber(p.copilotLease.remainingSeconds)}s</span></div>}
        {p.overflowAlert && p.overflowAlert.overflowPx > 0 && <div data-testid="e3-overflow-badge" data-severity={p.overflowAlert.severity} role="alert" className="ff-cms-e3-badge"><span>{`${t("presentation.cms.e3Overflow", "Tràn khung 16:9 (E3)")}: +${formatNumber(p.overflowAlert.overflowPx)}px`}</span></div>}
        {c.activeTab === "edit" ? (
          <EditPlaneTabOneContent p={p} c={c} surface={surface} archetype={archetype} ffId={ffId} isLocked={controlsLocked} />
        ) : (
          <UnifiedEditPlaneEffectsTab surface={surface} archetype={archetype} disabled={controlsLocked} activeStack={c.activeFxStack} hasUnsavedCombo={c.activeFxStack.length >= 2 && c.comboSig !== c.savedComboSig} speedMs={c.speedMs} staggerDelayMs={c.staggerDelayMs} easingPreset={c.easingPreset} projectMaterials={p.projectMaterials} customizedKit={customizedKit} userGlobalMaterials={p.userGlobalMaterials} masterCatalog={masterCatalog} onToggleEffect={c.toggleFx} onApplyRecipe={c.applyRecipe} onPreviewEffect={c.previewFx} onClearPreviewEffect={c.clearPreviewFx} onRemoveFxId={(fxId: string) => { const next = c.activeFxStack.filter((e) => e.fxId !== fxId); c.setActiveFxStack(next); c.dispatchPatch({ fxStack: next, speedMs: c.speedMs, staggerDelayMs: c.staggerDelayMs, easingPreset: c.easingPreset }); }} onRemoveChannel={(ch: FxChannel) => { const next = c.activeFxStack.filter((e) => e.channel !== ch); c.setActiveFxStack(next); c.dispatchPatch({ fxStack: next, speedMs: c.speedMs, staggerDelayMs: c.staggerDelayMs, easingPreset: c.easingPreset }); }} onChangeSpeed={(ms) => { c.setSpeedMs(ms); c.dispatchPatch({ fxStack: c.activeFxStack, speedMs: ms, staggerDelayMs: c.staggerDelayMs, easingPreset: c.easingPreset }); }} onChangeStagger={(ms) => { c.setStaggerDelayMs(ms); c.dispatchPatch({ fxStack: c.activeFxStack, speedMs: c.speedMs, staggerDelayMs: ms, easingPreset: c.easingPreset }); }} onChangeEasing={(preset) => { c.setEasingPreset(preset); c.dispatchPatch({ fxStack: c.activeFxStack, speedMs: c.speedMs, staggerDelayMs: c.staggerDelayMs, easingPreset: preset }); }} onReplay={() => c.dispatchPatch({ fxStack: c.activeFxStack, speedMs: c.speedMs, staggerDelayMs: c.staggerDelayMs, easingPreset: c.easingPreset })} onSaveCombo={() => { c.setSavedComboSig(c.comboSig); p.onSaveProjectMaterial?.({ slug: `combo-${Date.now()}`, title: c.activeFxStack.map((x) => x.fxId).join(" + "), materialKind: "fx_combo", payloadJson: { fxStack: c.activeFxStack, speedMs: c.speedMs, staggerDelayMs: c.staggerDelayMs, easingPreset: c.easingPreset } }); }} onToggleStarPersonal={p.onSaveUserGlobalMaterial} onOpenShowroom={() => c.setIsShowroomOpen(true)} />
        )}
      </div>
      <EffectsShowroomModal isOpen={c.isShowroomOpen} surface={surface} archetype={archetype} activeFxIds={c.activeFxStack.map((x) => x.fxId)} activeStack={c.activeFxStack} catalog={masterCatalog} onToggleEffect={c.toggleFx} onToggleStarPersonal={p.onSaveUserGlobalMaterial} onClose={() => c.setIsShowroomOpen(false)} />
    </section>
  );
};
