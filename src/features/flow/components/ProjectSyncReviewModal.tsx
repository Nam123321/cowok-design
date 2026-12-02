// @story 17.2
// @implements AC-01, AC-04, AC-05 (Modal [5.26] Selective Project-Wide Sync & Multi-Screen Refactor Checklist)
import React, { useEffect, useMemo, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type { SyncPreviewItem } from "../../../lib/validations/material-vault";

export interface ProjectSyncReviewModalProps {
  isOpen: boolean;
  syncItems: SyncPreviewItem[];
  currentSpecRevision: number;
  isSubmitting?: boolean;
  conflictMessage?: string | null;
  onClose: () => void;
  onReloadRevision?: () => void;
  onExecuteSync: (payload: {
    checkedItemIds: string[];
    uncheckedLocalItemIds: string[];
    expectedSpecRevision: number;
  }) => Promise<void> | void;
}

const OVERLAY_STYLE: React.CSSProperties = {
  position: "fixed", inset: 0, zIndex: 70, backgroundColor: "var(--bg-overlay)",
  display: "flex", alignItems: "center", justifyContent: "center", padding: "16px",
};

const MODAL_BOX_STYLE: React.CSSProperties = {
  width: "100%", maxWidth: "820px", maxHeight: "85vh", backgroundColor: "var(--bg-surface)",
  border: "1px solid var(--border-default)", borderRadius: "var(--radius-lg)", boxShadow: "var(--shadow-lg)",
  display: "flex", flexDirection: "column", overflow: "hidden",
};

const CATEGORY_LABELS: Readonly<Record<string, [string, string]>> = {
  typography_scale: ["editPlane.sync.catTypography", "Kiểu & Cỡ chữ"],
  color_tokens: ["editPlane.sync.catColors", "Màu sắc giao diện"],
  radius_and_surface: ["editPlane.sync.catSurface", "Khung & Bo góc"],
  motion_or_micro_fx: ["editPlane.sync.catEffects", "Hiệu ứng chuyển động"],
  component_variant_or_icon: ["editPlane.sync.catComponent", "Biểu tượng & Thành phần"],
};

const FRIENDLY_TOKEN_NAMES: Readonly<Record<string, string>> = {
  "var(--text-primary)": "Chữ chính",
  "var(--text-secondary)": "Chữ phụ",
  "var(--bg-surface)": "Nền thẻ",
  "var(--bg-subtle)": "Nền dịu",
  "var(--bg-selected)": "Nền nổi bật",
  "var(--action-primary)": "Màu nhấn chính",
  "var(--action-primary-fg)": "Chữ trên nền nhấn",
  "var(--state-success)": "Xanh tích cực",
  "var(--state-danger)": "Đỏ cảnh báo",
  "var(--border-subtle)": "Viền mảnh",
  "var(--border-default)": "Viền chuẩn",
  "transparent": "Không viền",
  "prev": "Hiện tại",
  "auto": "Mặc định khối",
  "icon": "Biểu tượng cũ",
  "custom-svg": "SVG tùy chỉnh",
  "flat": "Phẳng",
  "border": "Có viền",
  "elevated": "Đổ bóng nổi",
  "glass": "Kính mờ",
  "display": "Tiêu đề lớn",
  "heading": "Tiêu đề",
  "body": "Nội dung",
  "label": "Nhãn / Nút",
  "caption": "Chú thích",
  "reveal": "Hiện mượt",
  "reveal-up": "Trượt lên",
  "reveal-left": "Trượt từ trái",
  "reveal-right": "Trượt từ phải",
  "scale-in": "Phóng nhẹ",
  "glow-pulse": "Viền phát sáng",
  "hover-lift": "Nâng thẻ nhẹ",
};

function formatFriendlyDiffValue(raw: string, t: (k: string, d?: string) => string): string {
  const mapped = FRIENDLY_TOKEN_NAMES[raw.trim()];
  if (mapped) return t(`editPlane.sync.val.${raw.replace(/[^a-z0-9]/gi, "")}`, mapped);
  return raw;
}

function normalizeSyncItems(items: SyncPreviewItem[]): SyncPreviewItem[] {
  const nonNoop = items.filter((it) => it.beforeValue.trim() !== it.afterValue.trim());
  const source = nonNoop.length > 0 ? nonNoop : items;
  const deduped: SyncPreviewItem[] = [];
  const seen = new Set<string>();
  for (const it of source) {
    const sig = `${it.category}::${it.beforeValue}::${it.afterValue}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    deduped.push(it);
  }
  return deduped;
}

const VisualSyncDiffPreview: React.FC<{ item: SyncPreviewItem }> = ({ item }) => {
  const { t } = useTranslation();
  const beforeLabel = formatFriendlyDiffValue(item.beforeValue, t);
  const afterLabel = formatFriendlyDiffValue(item.afterValue, t);
  const isColor = item.category === "color_tokens";
  const isType = item.category === "typography_scale";
  const isRadius = item.category === "radius_and_surface";

  return (
    <div data-testid={`project-sync-visual-diff-${item.itemId}`} style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexWrap: "wrap", fontSize: "11px", color: "var(--text-secondary)" }}>
      {isColor && (
        <>
          <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
            <span style={{ width: "14px", height: "14px", borderRadius: "var(--radius-pill)", backgroundColor: item.beforeValue, border: "1px solid var(--border-default)", display: "inline-block" }} />
            <span>{beforeLabel}</span>
          </span>
          <BrandIcon name="forward" size={11} strokeWidth={1.85} color="var(--text-muted)" />
          <span style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontWeight: 600, color: "var(--text-primary)" }}>
            <span style={{ width: "14px", height: "14px", borderRadius: "var(--radius-pill)", backgroundColor: item.afterValue, border: "1px solid var(--action-primary)", display: "inline-block" }} />
            <span>{afterLabel}</span>
          </span>
        </>
      )}
      {isType && (
        <>
          <span style={{ display: "inline-flex", alignItems: "center", gap: "4px", padding: "1px 6px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-subtle)" }}>
            <strong>Aa</strong>
            <span>{beforeLabel}</span>
          </span>
          <BrandIcon name="forward" size={11} strokeWidth={1.85} color="var(--text-muted)" />
          <span style={{ display: "inline-flex", alignItems: "center", gap: "4px", padding: "1px 6px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-selected)", color: "var(--action-primary)", fontWeight: 600 }}>
            <strong>Aa</strong>
            <span>{afterLabel}</span>
          </span>
        </>
      )}
      {isRadius && (
        <>
          <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
            <span style={{ width: "14px", height: "12px", borderRadius: item.beforeValue.includes("radius") ? item.beforeValue : "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", display: "inline-block" }} />
            <span>{beforeLabel}</span>
          </span>
          <BrandIcon name="forward" size={11} strokeWidth={1.85} color="var(--text-muted)" />
          <span style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontWeight: 600, color: "var(--text-primary)" }}>
            <span style={{ width: "14px", height: "12px", borderRadius: item.afterValue.includes("radius") ? item.afterValue : "var(--radius-md)", border: "1.5px solid var(--action-primary)", backgroundColor: "var(--bg-selected)", display: "inline-block" }} />
            <span>{afterLabel}</span>
          </span>
        </>
      )}
      {!isColor && !isType && !isRadius && (
        <>
          <span style={{ padding: "1px 6px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-subtle)" }}>{beforeLabel}</span>
          <BrandIcon name="forward" size={11} strokeWidth={1.85} color="var(--text-muted)" />
          <span style={{ padding: "1px 6px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-selected)", color: "var(--action-primary)", fontWeight: 600 }}>{afterLabel}</span>
        </>
      )}
    </div>
  );
};

const SyncChecklistRow: React.FC<{ item: SyncPreviewItem; checked: boolean; onToggle: () => void }> = ({ item, checked, onToggle }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const lockedCount = item.skippedLockedElements.length;
  const catMeta = CATEGORY_LABELS[item.category];
  const categoryTitle = catMeta ? t(catMeta[0], catMeta[1]) : t(item.summaryKey, item.category);
  return (
    <tr style={{ borderBottom: "1px solid var(--border-subtle)" }}>
      <td style={{ padding: "9px 10px", verticalAlign: "top" }}>
        <label style={{ display: "flex", alignItems: "flex-start", gap: "8px", cursor: "pointer" }}>
          <input type="checkbox" data-testid="project-sync-item-checkbox" data-item-id={item.itemId} checked={checked} onChange={onToggle} />
          <span style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            <span style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)" }}>{categoryTitle}</span>
            <VisualSyncDiffPreview item={item} />
            {typeof item.wcagContrastRatio === "number" && (
              <span style={{ fontSize: "10px", color: "var(--state-success)", fontVariantNumeric: "tabular-nums" }}>{t("editPlane.sync.wcagBadge", "Đạt độ tương phản chữ {{ratio}}:1", { ratio: formatNumber(item.wcagContrastRatio, 1) })}</span>
            )}
          </span>
        </label>
      </td>
      <td style={{ padding: "9px 10px", verticalAlign: "top", fontSize: "11px", color: "var(--text-secondary)", fontVariantNumeric: "tabular-nums" }}>
        <div>{t("editPlane.sync.blastRadiusSummary", "Cập nhật {{elements}} khối trên {{screens}} màn hình", { elements: formatNumber(item.affectedElementCount), screens: formatNumber(item.affectedScreens.length) })}</div>
        {lockedCount > 0 && (
          <div data-testid={`project-sync-locked-skip-${item.itemId}`} style={{ marginTop: "3px", fontSize: "10px", color: "var(--state-warning)", display: "inline-flex", alignItems: "center", gap: "4px" }}>
            <BrandIcon name="lock" size={10} strokeWidth={1.85} color="currentColor" />
            <span>{t("editPlane.sync.skippedLockedSummary", "Bỏ qua {{count}} khối đang Khóa giữ nguyên", { count: formatNumber(lockedCount) })}</span>
          </div>
        )}
      </td>
      <td style={{ padding: "9px 10px", verticalAlign: "top" }}>
        <details data-testid="project-sync-spec-details">
          <summary style={{ cursor: "pointer", fontSize: "10.5px", color: "var(--text-muted)", listStyle: "none", display: "inline-flex", alignItems: "center", gap: "4px" }}>
            <span>{t("editPlane.sync.techSpecsToggle", "Chi tiết ({{count}} tài liệu thiết kế)", { count: formatNumber(item.targetSpecKeys.length) })}</span>
            <BrandIcon name="chevron-down" size={11} strokeWidth={1.85} color="currentColor" />
          </summary>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", marginTop: "5px" }}>
            {item.targetSpecKeys.map((specKey) => (
              <span key={specKey} style={{ fontSize: "10px", fontFamily: "var(--font-mono)", padding: "2px 6px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-subtle)", border: "1px solid var(--border-subtle)", color: "var(--text-primary)" }}>{specKey}</span>
            ))}
          </div>
        </details>
      </td>
    </tr>
  );
};

const SyncModalHeader: React.FC<{ currentSpecRevision: number; onClose: () => void }> = ({ currentSpecRevision, onClose }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        <BrandIcon name="upload" size={15} strokeWidth={1.85} color="var(--action-primary)" />
        <h2 style={{ margin: 0, fontSize: "13.5px", fontWeight: 600, color: "var(--text-primary)" }}>{t("editPlane.sync.modalTitle", "Duyệt danh sách đồng bộ chuẩn toàn dự án")}</h2>
        <span style={{ fontSize: "10px", fontFamily: "var(--font-mono)", padding: "2px 6px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-selected)", color: "var(--action-primary)" }}>{`${t("editPlane.sync.specRevLabel", "Spec rev")} ${formatNumber(currentSpecRevision)}`}</span>
      </div>
      <button type="button" aria-label={t("common.close", "Đóng")} onClick={onClose} style={{ border: "none", background: "transparent", color: "var(--text-muted)", cursor: "pointer", display: "inline-flex", alignItems: "center" }}><BrandIcon name="close" size={14} strokeWidth={1.85} color="currentColor" /></button>
    </div>
  );
};

const SyncModalFooter: React.FC<{ checkedCount: number; localCount: number; disabled: boolean; isSubmitting: boolean; onClose: () => void; onExecute: () => void }> = (p) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <div style={{ padding: "10px 16px", borderTop: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
      <span style={{ fontSize: "11px", color: "var(--text-secondary)", fontVariantNumeric: "tabular-nums" }}>
        {t("editPlane.sync.footerCounts", "Đồng bộ toàn dự án: {{checked}} • Giữ cục bộ: {{local}}", { checked: formatNumber(p.checkedCount), local: formatNumber(p.localCount) })}
      </span>
      <div style={{ display: "flex", gap: "8px" }}>
        <button type="button" onClick={p.onClose} style={{ height: "30px", padding: "0 12px", fontSize: "11.5px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "transparent", color: "var(--text-secondary)", cursor: "pointer" }}>{t("common.cancel", "Hủy")}</button>
        <button type="button" disabled={p.disabled} data-testid="project-sync-execute-btn" onClick={p.onExecute} style={{ height: "30px", padding: "0 14px", fontSize: "11.5px", fontWeight: 600, borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", cursor: p.isSubmitting ? "wait" : "pointer" }}>
          {t("editPlane.sync.executeBtn", "Thực thi đồng bộ & Tạo điểm khôi phục")}
        </button>
      </div>
    </div>
  );
};

export const ProjectSyncReviewModal: React.FC<ProjectSyncReviewModalProps> = ({
  isOpen, syncItems, currentSpecRevision, isSubmitting = false, conflictMessage = null, onClose, onReloadRevision, onExecuteSync,
}) => {
  const { t } = useTranslation();
  const visibleSyncItems = useMemo(() => normalizeSyncItems(syncItems), [syncItems]);
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>({});
  useEffect(() => {
    const init: Record<string, boolean> = {};
    for (const item of visibleSyncItems) init[item.itemId] = item.defaultChecked;
    setCheckedMap(init);
  }, [visibleSyncItems]);
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (ev: KeyboardEvent) => { if (ev.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;
  const checkedItemIds = visibleSyncItems.filter((i) => checkedMap[i.itemId] !== false).map((i) => i.itemId);
  const uncheckedLocalItemIds = visibleSyncItems.filter((i) => checkedMap[i.itemId] === false).map((i) => i.itemId);

  return (
    <div style={OVERLAY_STYLE} role="presentation" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={t("editPlane.sync.modalTitle", "Duyệt danh sách đồng bộ chuẩn toàn dự án")} data-testid="project-sync-review-modal" style={MODAL_BOX_STYLE} onClick={(e) => e.stopPropagation()}>
        <SyncModalHeader currentSpecRevision={currentSpecRevision} onClose={onClose} />
        {conflictMessage && (
          <div role="alert" data-testid="project-sync-conflict-banner" style={{ padding: "8px 16px", backgroundColor: "var(--bg-subtle)", borderBottom: "1px solid var(--state-danger)", color: "var(--state-danger)", fontSize: "11px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
            <span>{conflictMessage}</span>
            {onReloadRevision && <button type="button" onClick={onReloadRevision} style={{ padding: "3px 8px", fontSize: "10.5px", borderRadius: "var(--radius-xs)", border: "1px solid var(--state-danger)", backgroundColor: "transparent", color: "var(--state-danger)", cursor: "pointer" }}>{t("editPlane.sync.reloadLatest", "Tải lại bản mới nhất")}</button>}
          </div>
        )}
        <div style={{ flex: 1, overflowY: "auto", padding: "12px 16px" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "11px" }}>
            <thead><tr style={{ borderBottom: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", textAlign: "left" }}><th style={{ padding: "8px 10px", color: "var(--text-muted)" }}>{t("editPlane.sync.colVisualChange", "Xem trước thay đổi")}</th><th style={{ padding: "8px 10px", color: "var(--text-muted)" }}>{t("editPlane.sync.colBlastRadius", "Phạm vi áp dụng")}</th><th style={{ padding: "8px 10px", color: "var(--text-muted)" }}>{t("editPlane.sync.colDetails", "Ghi chú")}</th></tr></thead>
            <tbody>{visibleSyncItems.map((item) => <SyncChecklistRow key={item.itemId} item={item} checked={checkedMap[item.itemId] !== false} onToggle={() => setCheckedMap((prev) => ({ ...prev, [item.itemId]: prev[item.itemId] === false }))} />)}</tbody>
          </table>
        </div>
        <SyncModalFooter checkedCount={checkedItemIds.length} localCount={uncheckedLocalItemIds.length} disabled={isSubmitting || visibleSyncItems.length === 0} isSubmitting={isSubmitting} onClose={onClose} onExecute={() => void onExecuteSync({ checkedItemIds, uncheckedLocalItemIds, expectedSpecRevision: currentSpecRevision })} />
      </div>
    </div>
  );
};
