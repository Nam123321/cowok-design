// @story 06.2, 17.2
// @implements AC-01, AC-03, AC-04, AC-05
import type React from "react";
import type { SlidePhaseItem } from "./companion-canvas-data";
import type { CmsOverflowAlert, CmsSyncState } from "../hooks/useCmsSlideEditorController";
import type { PatchSlotItem, WordingSlotDto } from "../../../lib/validations/presentation";
import type { ChartSpecV12, ValidateChartResponse } from "../../../lib/validations/presentation-chart-specs";
import type { SlideCopilotLeaseState } from "../hooks/useSlideCopilotController";
import type { ExtendedFfPatchPayload } from "../utils/sandbox-bridge-protocol";
import type {
  CatalogMaterialItem,
  CollectionFlowMode,
  ComponentArchetype,
  DensityScalePreset,
  EditPlaneSurface,
  FxEasingPreset,
  FxSpeedPreset,
  FxStackEntry,
  FxStaggerDelay,
  PendingSyncChange,
  TabularIntakeRequest,
  TabularIntakeResponse,
} from "../../../lib/validations/material-vault";
import type { FormatToolbarState } from "./UnifiedFormatToolbar";

export const ICON_SM = 12;
export const ICON_XS = 11;
export const ICON_STROKE_WIDTH = 1.85;
export const DEFAULT_FX_SPEED_MS: FxSpeedPreset = 480;

export const MINI_BTN: React.CSSProperties = {
  height: "24px", padding: "0 6px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)", fontSize: "10.5px",
  display: "inline-flex", alignItems: "center", gap: "4px", cursor: "pointer",
};

export const DEFAULT_FORMAT_STATE: FormatToolbarState = {
  fontRole: "auto", fontSizePx: 16, fontWeight: "600", textAlign: "left", tabularNums: false,
  textColorToken: "var(--text-primary)", bgColorToken: "var(--bg-surface)", borderColorToken: "var(--border-default)",
  surfaceStyle: "border", radiusToken: "var(--radius-sm)", paddingPx: 12, shadowToken: "none",
};

export const FLOW_MODES: readonly { mode: CollectionFlowMode; key: string; fallback: string; surfaces: readonly EditPlaneSurface[] }[] = [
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
  onSaveProjectMaterial?: (item: { slug: string; title: string; materialKind: "fx_combo" | "icon_svg"; payloadJson: Record<string, unknown> }) => Promise<unknown> | void;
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

export interface ElementEditSnapshot {
  formatState: FormatToolbarState;
  flowMode: CollectionFlowMode;
  gridCols: 2 | 3 | 4;
  navTarget: string;
  densityScale: DensityScalePreset;
  iconPatch?: ExtendedFfPatchPayload["iconPatch"];
  activeFxStack: FxStackEntry[];
  savedComboSig: string;
  speedMs: FxSpeedPreset;
  staggerDelayMs: FxStaggerDelay;
  easingPreset: FxEasingPreset;
  localDirty: boolean;
  localPromotable: boolean;
  localLocked: boolean;
}

function inferSurfaceStyle(boxShadow?: string): FormatToolbarState["surfaceStyle"] {
  if (boxShadow === "var(--shadow-md)") return "elevated";
  if (boxShadow === "var(--shadow-sm)") return "glass";
  if (boxShadow === "none") return "flat";
  return DEFAULT_FORMAT_STATE.surfaceStyle;
}

function inferFontRole(fontFamily?: string): FormatToolbarState["fontRole"] {
  if (fontFamily?.includes("--font-heading")) return "heading";
  if (fontFamily?.includes("--font-sans")) return "body";
  return DEFAULT_FORMAT_STATE.fontRole;
}

export function hydrateFormatStateFromPatch(patch?: ExtendedFfPatchPayload): FormatToolbarState {
  const s = patch?.stylePatch;
  if (!s) return DEFAULT_FORMAT_STATE;
  const parsedSize = s.fontSize ? Number.parseInt(s.fontSize, 10) : Number.NaN;
  const parsedPadding = s.padding ? Number.parseInt(s.padding, 10) : Number.NaN;
  return {
    fontRole: inferFontRole(s.fontFamily),
    fontSizePx: Number.isFinite(parsedSize) && parsedSize > 0 ? parsedSize : DEFAULT_FORMAT_STATE.fontSizePx,
    fontWeight: s.fontWeight === "400" || s.fontWeight === "600" || s.fontWeight === "700" ? s.fontWeight : DEFAULT_FORMAT_STATE.fontWeight,
    textAlign: s.textAlign === "left" || s.textAlign === "center" || s.textAlign === "right" ? s.textAlign : DEFAULT_FORMAT_STATE.textAlign,
    tabularNums: s.fontVariantNumeric === "tabular-nums",
    textColorToken: s.color || DEFAULT_FORMAT_STATE.textColorToken,
    bgColorToken: s.backgroundColor || DEFAULT_FORMAT_STATE.bgColorToken,
    borderColorToken: s.borderColor || DEFAULT_FORMAT_STATE.borderColorToken,
    surfaceStyle: inferSurfaceStyle(s.boxShadow),
    radiusToken: s.borderRadius || DEFAULT_FORMAT_STATE.radiusToken,
    paddingPx: Number.isFinite(parsedPadding) && parsedPadding >= 0 ? parsedPadding : DEFAULT_FORMAT_STATE.paddingPx,
    shadowToken: s.boxShadow || DEFAULT_FORMAT_STATE.shadowToken,
  };
}
