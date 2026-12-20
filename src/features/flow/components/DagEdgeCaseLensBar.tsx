// @story 05.5, 17.3
// @implements AC-01, AC-02, AC-03 (Separated Quét ngoại lệ + Hiện ngoại lệ DAG HUD)
import React, { useEffect, useRef, useState } from "react";
import { useFormatter } from "@/hooks/useFormatter";
import { useTranslation } from "@/hooks/useTranslation";
import type { ProvenanceStatus } from "@/lib/validations/brand-assets";
import type { ApplyEdgeCasesResult, SynthesizedFlowSummary } from "@/lib/validations/flow-synthesize";
import type { WorkbenchNode } from "../store/flow-workbench-store";
import { useEdgeCaseDetectionAction } from "../hooks/useEdgeCaseDetectionAction";
import { DagEdgeCaseDetectPopover } from "./DagEdgeCaseDetectPopover";
import {
  type DagPersonaChip,
  DetectEdgeCasesButton,
  EDGE_CASE_CODES,
  type EdgeCaseCategoryCode,
  EdgeCaseCategoryCountsStrip,
  EdgeCaseLensToggle,
  PROVENANCE_ORDER,
  PersonaChipsStrip,
  ProvenanceBadgesStrip,
  deriveDagLensSignals,
  normalizePersonaChips,
} from "./DagEdgeCaseLensStrips";

export { deriveDagLensSignals, type DagPersonaChip, type EdgeCaseCategoryCode };

const LENS_BAR_Z_INDEX = 20;
const MAX_PROMPT_SCREENS = 12;
const FOCUS_COMPOSER_DELAY_MS = 50;
const COMPACT_LENS_BAR_WIDTH_PX = 480;
const ULTRA_COMPACT_LENS_BAR_PX = 256;

export interface DagEdgeCaseLensBarProps {
  projectId?: string;
  sessionId?: string;
  activePortalKey?: string;
  nodes: WorkbenchNode[];
  showEdgeCaseFlows: boolean;
  onToggleEdgeCaseFlows: (next: boolean) => void;
  edgeCaseBranchCount: number;
  lastSummary: SynthesizedFlowSummary | null;
  onAppliedEdgeCases?: (res: ApplyEdgeCasesResult) => void;
  isReadOnly?: boolean;
  isDraftDirty?: boolean;
  stackedInOverlay?: boolean;
  targetPersonas?: ReadonlyArray<DagPersonaChip | string>;
  provenanceCounts?: Partial<Record<ProvenanceStatus, number>>;
  edgeCaseCategoryCounts?: Partial<Record<EdgeCaseCategoryCode, number>>;
}

function buildProvenanceLabels(t: (k: string, fb?: string) => string): Record<ProvenanceStatus, string> {
  return {
    CONFIRMED: t("specQc.provenanceConfirmed", "Đã xác nhận"),
    INFERRED: t("specQc.provenanceInferred", "Suy luận"),
    MISSING: t("specQc.provenanceMissing", "Còn thiếu"),
  };
}

function dispatchAgentDeepScanPrompt(nodes: WorkbenchNode[], promptTemplate: string, timerRef: React.MutableRefObject<number | null>) {
  if (typeof window === "undefined") return;
  const primaryScreens = nodes.filter((n) => n.nodeType !== "condition" && !n.screenKey.startsWith("fmea-") && !n.screenKey.startsWith("edge-"));
  const names = primaryScreens.slice(0, MAX_PROMPT_SCREENS).map((n) => `${n.title} (${n.routePath || n.screenKey})`).join(", ");
  const prompt = names ? `${promptTemplate}: ${names}` : promptTemplate;
  window.dispatchEvent(new CustomEvent("cowok:ensure-chat-open"));
  window.dispatchEvent(new CustomEvent("cowok:prefill-chat-prompt", { detail: { prompt } }));
  if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  timerRef.current = window.setTimeout(() => { document.querySelector<HTMLTextAreaElement>('[data-testid="chat-composer-textarea"]')?.focus(); }, FOCUS_COMPOSER_DELAY_MS);
}

const LENS_BAR_STYLE: React.CSSProperties = {
  position: "relative", maxWidth: "100%", minHeight: "34px", boxSizing: "border-box", zIndex: LENS_BAR_Z_INDEX,
  display: "inline-flex", flexDirection: "row", flexWrap: "nowrap", alignItems: "center", gap: "6px", padding: "4px 6px",
  overflow: "hidden", borderRadius: "var(--radius-md)", backgroundColor: "var(--bg-surface)", border: "1px solid var(--border-default)",
  boxShadow: "var(--shadow-sm)", pointerEvents: "auto",
};

function useContainerWidthObserver(elRef: React.RefObject<HTMLDivElement | null>): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const target = elRef.current?.parentElement;
    if (!target || typeof ResizeObserver === "undefined") return;
    const sync = () => { if (target.clientWidth > 0) setWidth(target.clientWidth); };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(target);
    return () => ro.disconnect();
  }, [elRef]);
  return width;
}

function buildEdgeCaseBreakdownSummary(
  counts: Partial<Record<EdgeCaseCategoryCode, number>> | undefined,
  formatNumber: (n: number) => string
): string {
  if (!counts) return "";
  return EDGE_CASE_CODES.filter((c) => (counts[c] ?? 0) > 0)
    .map((c) => `${c}: ${formatNumber(counts[c] ?? 0)}`)
    .join(" · ");
}

function hasAnyVisibleControls(opts: {
  isReadOnly: boolean; showToggle: boolean; personaCount: number;
  provenanceCounts?: Partial<Record<ProvenanceStatus, number>>;
  edgeCaseCategoryCounts?: Partial<Record<EdgeCaseCategoryCode, number>>;
  errorMessage: string | null;
}): boolean {
  if (!opts.isReadOnly || opts.showToggle || opts.personaCount > 0 || opts.errorMessage) return true;
  if (opts.provenanceCounts && PROVENANCE_ORDER.some((s) => typeof opts.provenanceCounts?.[s] === "number")) return true;
  return Boolean(opts.edgeCaseCategoryCounts && EDGE_CASE_CODES.some((c) => (opts.edgeCaseCategoryCounts?.[c] ?? 0) > 0));
}

export const DagEdgeCaseLensBar: React.FC<DagEdgeCaseLensBarProps> = (props) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const resolvedProjectId = props.projectId?.trim() || "";
  const isReadOnly = props.isReadOnly ?? false;
  const barRef = useRef<HTMLDivElement | null>(null);
  const focusTimerRef = useRef<number | null>(null);
  const containerWidth = useContainerWidthObserver(barRef);
  useEffect(() => () => { if (focusTimerRef.current !== null) window.clearTimeout(focusTimerRef.current); }, []);
  const detect = useEdgeCaseDetectionAction({
    projectId: resolvedProjectId, sessionId: props.sessionId, activePortalKey: props.activePortalKey, onToggleEdgeCaseFlows: props.onToggleEdgeCaseFlows,
    isReadOnly, isDraftDirty: props.isDraftDirty,
    confirmDiscardDraftMsg: t("flowSynthesize.confirmApplyDiscardDraft", "Bạn có thay đổi nháp chưa triển khai. Thêm nhánh ngoại lệ và bỏ thay đổi nháp?"),
    onAppliedEdgeCases: props.onAppliedEdgeCases,
    genericDetectErr: t("flowSynthesize.errorDetect", "Không thể quét ngoại lệ cho sơ đồ hiện tại"),
    genericApplyErr: t("flowSynthesize.errorApply", "Không thể thêm nhánh ngoại lệ vào sơ đồ"),
  });
  const personaChips = normalizePersonaChips(props.targetPersonas, props.lastSummary);
  const showToggle = props.edgeCaseBranchCount > 0;
  if (!hasAnyVisibleControls({ isReadOnly, showToggle, personaCount: personaChips.length, provenanceCounts: props.provenanceCounts, edgeCaseCategoryCounts: props.edgeCaseCategoryCounts, errorMessage: detect.errorMessage })) {
    return null;
  }
  const isCompactWidth = containerWidth !== null && containerWidth < COMPACT_LENS_BAR_WIDTH_PX;
  const isUltraCompact = containerWidth !== null && containerWidth < ULTRA_COMPACT_LENS_BAR_PX;
  const detectLabel = detect.isDetecting ? t("flowSynthesize.detectingEdgeCases", "Đang quét...") : t("flowSynthesize.detectEdgeCasesBtn", "Quét ngoại lệ");
  const deepScanPrompt = t("flowSynthesize.agentDeepScanPrompt", "Hãy dùng guard-edge-cases rà sâu theo PRD để tìm các ngoại lệ nghiệp vụ chưa phủ cho các màn hình sau");
  const breakdownSummary = buildEdgeCaseBreakdownSummary(props.edgeCaseCategoryCounts, formatNumber);
  const showToggleBaseTitle = t("flowSynthesize.showEdgeCaseFlows", "Hiện hoặc ẩn các nhánh ngoại lệ trên sơ đồ");
  const showToggleTitle = breakdownSummary ? `${showToggleBaseTitle} (${breakdownSummary})` : showToggleBaseTitle;
  const barStyle = props.stackedInOverlay ? LENS_BAR_STYLE : { ...LENS_BAR_STYLE, position: "absolute" as const, top: "12px", left: "12px", maxWidth: "calc(100% - 64px)" };

  return (
    <div ref={barRef} data-testid="dag-edge-case-lens-bar" data-compact={isCompactWidth ? "true" : "false"} onMouseDown={(e) => e.stopPropagation()} style={barStyle}>
      {!isReadOnly && <DetectEdgeCasesButton disabled={detect.isDetecting || detect.isApplying || !resolvedProjectId} isBusy={detect.isDetecting} isOpen={detect.isOpen} isCompact={isUltraCompact} label={detectLabel} title={t("flowSynthesize.detectEdgeCasesTooltip", "Quét các màn hình và luồng hiện tại để tìm nhánh ngoại lệ chưa được phủ")} onClick={() => void detect.runDetect()} />}
      {showToggle && <EdgeCaseLensToggle checked={props.showEdgeCaseFlows} edgeCaseCount={props.edgeCaseBranchCount} isCompact={isUltraCompact} label={t("flowSynthesize.showEdgeCasesBtn", "Hiện ngoại lệ")} title={showToggleTitle} breakdownSummary={breakdownSummary} formatNumber={formatNumber} onToggle={() => props.onToggleEdgeCaseFlows(!props.showEdgeCaseFlows)} />}
      {!isCompactWidth && <PersonaChipsStrip personas={personaChips} formatNumber={formatNumber} personaTitle={t("specQc.activePersonasLabel", "Chân dung người dùng")} />}
      {!isCompactWidth && <ProvenanceBadgesStrip counts={props.provenanceCounts} formatNumber={formatNumber} labels={buildProvenanceLabels(t)} />}
      {!isCompactWidth && <EdgeCaseCategoryCountsStrip counts={props.edgeCaseCategoryCounts} formatNumber={formatNumber} ariaLabel={t("specQc.edgeCaseCategoriesLabel", "Phân loại kịch bản biên E1–E6")} />}
      {detect.isOpen && <DagEdgeCaseDetectPopover anchorRef={barRef} candidates={detect.candidates} selectedIds={detect.selectedIds} isApplying={detect.isApplying} onToggleId={detect.toggleCandidateId} onToggleAll={detect.toggleAllCandidates} onApply={() => void detect.applySelected()} onAskAgentDeepScan={() => { detect.setIsOpen(false); dispatchAgentDeepScanPrompt(props.nodes, deepScanPrompt, focusTimerRef); }} onClose={() => detect.setIsOpen(false)} />}
      {detect.errorMessage && <span role="alert" data-testid="dag-synthesize-error" style={{ fontSize: "11px", color: "var(--state-danger)", fontFamily: "var(--font-sans)", whiteSpace: "nowrap", flexShrink: 0 }}>{detect.errorMessage}</span>}
    </div>
  );
};
