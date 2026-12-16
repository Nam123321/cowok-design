// @story 05.5, 17.3
// @implements Incremental Edge-Case Detection Preview Popover (Apply Non-Destructive + Agent PRD Deep Scan)
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { useFormatter } from "@/hooks/useFormatter";
import { useTranslation } from "@/hooks/useTranslation";
import type { EdgeCaseCandidate } from "@/lib/validations/flow-synthesize";

const POPOVER_Z_INDEX = 1200;
const POPOVER_WIDTH = 332;
const VIEWPORT_PAD = 12;
const POPOVER_GAP = 6;
const ESTIMATED_MAX_H = 348;
const FALLBACK_TOP_PX = 48;
const FALLBACK_LEFT_PX = 16;
const FALLBACK_COORDS = { top: FALLBACK_TOP_PX, left: FALLBACK_LEFT_PX };
const ICON_XS = 12;
const CHECK_ICON_SIZE = 10;
const CHECK_ICON_STROKE = 2.2;
const SPARKLES_ICON_SIZE = 11;
const STROKE = 1.85;
const WEIGHT_MEDIUM = 500;
const WEIGHT_SEMIBOLD = 600;
const CANDIDATE_LINE_HEIGHT = 1.35;
const EMPTY_LINE_HEIGHT = 1.45;
const DISABLED_BTN_OPACITY = 0.6;

const REASON_FALLBACKS: Record<string, string> = {
  missing_if_not_fallback: "Nhánh điều kiện còn thiếu luồng dự phòng hoặc phục hồi",
  orphan_entry_point: "Màn hình chưa có liên kết đi vào hoặc đi ra",
  empty_dataset: "Danh sách hoặc bảng cần hướng dẫn trạng thái trống",
  dirty_input_validation: "Biểu mẫu nhập liệu cần kiểm tra dữ liệu và phục hồi lỗi",
  network_timeout_retry: "Thao tác bất đồng bộ cần xử lý quá thời gian và thử lại",
  permission_guard: "Màn hình phân quyền cần kiểm tra quyền truy cập và bảo mật",
  concurrent_stale_conflict: "Trình chỉnh sửa cần xử lý xung đột lưu đồng thời",
  critical_abort_recovery: "Tác vụ quan trọng cần bước xác nhận hủy và hoàn tác",
};

const POPOVER_STYLE_BASE: React.CSSProperties = {
  position: "fixed", width: `${POPOVER_WIDTH}px`, maxWidth: "calc(100vw - 24px)",
  maxHeight: "340px", zIndex: POPOVER_Z_INDEX, borderRadius: "var(--radius-sm)", backgroundColor: "var(--bg-surface)",
  border: "1px solid var(--border-default)", boxShadow: "var(--shadow-lg)", display: "flex", flexDirection: "column", overflow: "hidden", pointerEvents: "auto",
};

function computePopoverCoords(anchorEl: HTMLElement | null | undefined): { top: number; left: number } {
  if (typeof window === "undefined" || !anchorEl) return FALLBACK_COORDS;
  const rect = anchorEl.getBoundingClientRect();
  if (!rect || (rect.width === 0 && rect.height === 0)) return FALLBACK_COORDS;
  const left = Math.max(VIEWPORT_PAD, Math.min(rect.left, window.innerWidth - POPOVER_WIDTH - VIEWPORT_PAD));
  const top = Math.max(VIEWPORT_PAD, Math.min(rect.bottom + POPOVER_GAP, window.innerHeight - ESTIMATED_MAX_H));
  return { top, left };
}

function usePopoverAnchorCoords(anchorRef?: React.RefObject<HTMLElement | null>): { top: number; left: number } {
  const [coords, setCoords] = useState<{ top: number; left: number }>(() => computePopoverCoords(anchorRef?.current));
  useLayoutEffect(() => {
    const sync = () => setCoords(computePopoverCoords(anchorRef?.current));
    sync();
    window.addEventListener("resize", sync);
    window.addEventListener("scroll", sync, true);
    return () => { window.removeEventListener("resize", sync); window.removeEventListener("scroll", sync, true); };
  }, [anchorRef]);
  return coords;
}

const CandidateCheckboxRow: React.FC<{ cand: EdgeCaseCandidate; checked: boolean; onToggle: (id: string) => void }> = ({ cand, checked, onToggle }) => {
  const { t } = useTranslation();
  const reasonText = t(`flowSynthesize.reason.${cand.reasonCode}`, REASON_FALLBACKS[cand.reasonCode] ?? cand.reason);
  return (
    <button
      type="button" role="checkbox" aria-checked={checked} data-testid={`edge-case-candidate-${cand.candidateId}`} onClick={() => onToggle(cand.candidateId)}
      style={{ display: "flex", alignItems: "flex-start", gap: "8px", width: "100%", textAlign: "left", padding: "6px 8px", borderRadius: "var(--radius-xs)", cursor: "pointer", border: "none", backgroundColor: checked ? "var(--bg-selected)" : "transparent", transition: "background-color var(--duration-fast) var(--ease-standard)" }}
    >
      <span aria-hidden="true" style={{ width: "14px", height: "14px", minWidth: "14px", marginTop: "2px", borderRadius: "var(--radius-xs)", border: checked ? "1px solid var(--human-accent)" : "1px solid var(--border-strong)", backgroundColor: checked ? "var(--human-accent)" : "transparent", color: "var(--text-on-action)", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
        {checked && <BrandIcon name="check" size={CHECK_ICON_SIZE} strokeWidth={CHECK_ICON_STROKE} color="currentColor" />}
      </span>
      <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "2px" }}>
        <span style={{ display: "flex", alignItems: "center", gap: "5px", flexWrap: "wrap" }}>
          <span style={{ fontSize: "9.5px", fontFamily: "var(--font-mono)", fontWeight: WEIGHT_SEMIBOLD, padding: "1px 5px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--state-warning-soft)", color: "var(--state-warning)" }}>{cand.edgeCaseClass}</span>
          <span style={{ fontSize: "11.5px", fontWeight: checked ? WEIGHT_SEMIBOLD : WEIGHT_MEDIUM, color: "var(--text-primary)", wordBreak: "break-word" }}>{cand.sourceTitle}</span>
        </span>
        <span style={{ fontSize: "10.5px", color: "var(--text-secondary)", lineHeight: CANDIDATE_LINE_HEIGHT }}>{reasonText}</span>
      </span>
    </button>
  );
};

const PopoverHeaderBar: React.FC<{ totalCount: number; allSelected: boolean; onToggleAll: () => void; onClose: () => void }> = ({ totalCount, allSelected, onToggleAll, onClose }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <div style={{ padding: "6px 10px", borderBottom: "1px solid var(--border-subtle)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", backgroundColor: "var(--bg-surface)", flexShrink: 0 }}>
      <span style={{ fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-secondary)", whiteSpace: "nowrap" }}>
        {t("flowSynthesize.detectPopoverTitle", "Ngoại lệ chưa được phủ")}
        {totalCount > 0 ? ` (${formatNumber(totalCount)})` : ""}
      </span>
      <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
        {totalCount > 0 && (
          <button type="button" onClick={onToggleAll} style={{ border: "none", background: "transparent", color: "var(--human-accent)", fontSize: "10.5px", fontWeight: WEIGHT_MEDIUM, cursor: "pointer", padding: "2px 4px" }}>
            {allSelected ? t("flowSynthesize.detectDeselectAll", "Bỏ chọn") : t("flowSynthesize.detectSelectAll", "Chọn tất cả")}
          </button>
        )}
        <button type="button" onClick={onClose} aria-label={t("common.close", "Đóng")} style={{ border: "none", background: "transparent", color: "var(--text-muted)", cursor: "pointer", padding: "2px", display: "inline-flex" }}>
          <BrandIcon name="close" size={ICON_XS} strokeWidth={STROKE} color="currentColor" />
        </button>
      </div>
    </div>
  );
};

const PopoverFooterBar: React.FC<{ totalCount: number; selectedCount: number; isApplying: boolean; onAskAgentDeepScan: () => void; onApply: () => void }> = ({ totalCount, selectedCount, isApplying, onAskAgentDeepScan, onApply }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const applyDisabled = isApplying || selectedCount === 0;
  return (
    <div style={{ padding: "6px 8px", borderTop: "1px solid var(--border-subtle)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", flexWrap: "wrap", backgroundColor: "var(--bg-surface)", flexShrink: 0 }}>
      <button type="button" data-testid="edge-case-ask-agent-btn" onClick={onAskAgentDeepScan} style={{ display: "inline-flex", alignItems: "center", gap: "4px", minHeight: "24px", padding: "2px 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "transparent", color: "var(--text-primary)", fontSize: "10.5px", fontWeight: WEIGHT_MEDIUM, cursor: "pointer", whiteSpace: "nowrap" }}>
        <BrandIcon name="sparkles" size={SPARKLES_ICON_SIZE} strokeWidth={STROKE} color="var(--human-accent)" />
        <span>{t("flowSynthesize.detectAskAgentDeep", "Nhờ Agent rà sâu theo PRD")}</span>
      </button>
      {totalCount > 0 && (
        <button type="button" data-testid="edge-case-apply-selected-btn" disabled={applyDisabled} onClick={onApply} style={{ minHeight: "24px", padding: "2px 10px", borderRadius: "var(--radius-xs)", border: "none", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, cursor: applyDisabled ? "not-allowed" : "pointer", opacity: applyDisabled ? DISABLED_BTN_OPACITY : 1, whiteSpace: "nowrap" }}>
          {`${t("flowSynthesize.detectApplySelected", "Thêm vào sơ đồ")} (${formatNumber(selectedCount)})`}
        </button>
      )}
    </div>
  );
};

export interface DagEdgeCaseDetectPopoverProps {
  anchorRef?: React.RefObject<HTMLElement | null>;
  candidates: EdgeCaseCandidate[];
  selectedIds: Set<string>;
  isApplying: boolean;
  onToggleId: (id: string) => void;
  onToggleAll: () => void;
  onApply: () => void;
  onAskAgentDeepScan: () => void;
  onClose: () => void;
}

export const DagEdgeCaseDetectPopover: React.FC<DagEdgeCaseDetectPopoverProps> = (p) => {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(p.onClose);
  onCloseRef.current = p.onClose;
  const coords = usePopoverAnchorCoords(p.anchorRef);
  useEffect(() => {
    dialogRef.current?.focus();
    const onKey = (ev: KeyboardEvent) => { if (ev.key === "Escape") onCloseRef.current(); };
    const onOutside = (ev: MouseEvent) => {
      const targetEl = ev.target as HTMLElement | null;
      if (targetEl?.closest?.('[data-testid="dag-detect-edge-cases-btn"]')) return;
      if (dialogRef.current && !dialogRef.current.contains(ev.target as Node)) onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onOutside);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("mousedown", onOutside); };
  }, []);
  const selectedCount = useMemo(() => p.candidates.filter((c) => p.selectedIds.has(c.candidateId)).length, [p.candidates, p.selectedIds]);
  const allSelected = p.candidates.length > 0 && selectedCount === p.candidates.length;
  const style = useMemo(() => ({ ...POPOVER_STYLE_BASE, top: `${coords.top}px`, left: `${coords.left}px` }), [coords.left, coords.top]);
  const popoverNode = (
    <div ref={dialogRef} tabIndex={-1} role="dialog" data-testid="dag-edge-case-detect-popover" aria-label={t("flowSynthesize.detectPopoverTitle", "Ngoại lệ chưa được phủ")} onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key !== "Escape") e.stopPropagation(); }} style={style}>
      <PopoverHeaderBar totalCount={p.candidates.length} allSelected={allSelected} onToggleAll={p.onToggleAll} onClose={p.onClose} />
      <div style={{ padding: "4px", overflowY: "auto", display: "flex", flexDirection: "column", gap: "2px", flex: 1 }}>
        {p.candidates.length === 0 ? (
          <div data-testid="edge-case-detect-empty" style={{ padding: "12px 8px", fontSize: "11px", color: "var(--text-secondary)", textAlign: "center", lineHeight: EMPTY_LINE_HEIGHT }}>
            {t("flowSynthesize.detectEmptyState", "Tất cả mẫu ngoại lệ phổ biến trên các màn hình hiện tại đã được phủ.")}
          </div>
        ) : (
          p.candidates.map((cand) => <CandidateCheckboxRow key={cand.candidateId} cand={cand} checked={p.selectedIds.has(cand.candidateId)} onToggle={p.onToggleId} />)
        )}
      </div>
      <PopoverFooterBar totalCount={p.candidates.length} selectedCount={selectedCount} isApplying={p.isApplying} onAskAgentDeepScan={p.onAskAgentDeepScan} onApply={p.onApply} />
    </div>
  );
  return typeof document !== "undefined" ? createPortal(popoverNode, document.body) : popoverNode;
};
