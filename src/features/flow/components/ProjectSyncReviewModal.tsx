// @story 17.2
// @implements AC-01, AC-04, AC-05 (Modal [5.26] Selective Project-Wide Sync & Multi-Screen Refactor Checklist)
import React, { useEffect, useMemo, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type { SyncPreviewItem } from "../../../lib/validations/material-vault";

export type SyncTierMode = "local" | "reference" | "promoted";
export type PromoteScopeTarget = "capsule" | "kind" | "all";

export interface SyncTierDecision {
  itemId: string;
  mode: SyncTierMode;
  scope: PromoteScopeTarget;
}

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
    tierDecisions?: SyncTierDecision[];
  }) => Promise<void> | void;
}

const MODAL_Z_INDEX = 70;

const OVERLAY_STYLE: React.CSSProperties = {
  position: "fixed", inset: 0, zIndex: MODAL_Z_INDEX, backgroundColor: "var(--bg-overlay)",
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

const DIFF_ICON_SIZE = 11;
const DIFF_ICON_STROKE = 1.85;
const DIFF_FONT_SEMIBOLD = 600;

const SyncDiffColorPreview: React.FC<{ beforeVal: string; afterVal: string; beforeLabel: string; afterLabel: string }> = ({
  beforeVal, afterVal, beforeLabel, afterLabel,
}) => (
  <>
    <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
      <span style={{ width: "14px", height: "14px", borderRadius: "var(--radius-pill)", backgroundColor: beforeVal, border: "1px solid var(--border-default)", display: "inline-block" }} />
      <span>{beforeLabel}</span>
    </span>
    <BrandIcon name="forward" size={DIFF_ICON_SIZE} strokeWidth={DIFF_ICON_STROKE} color="var(--text-muted)" />
    <span style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontWeight: DIFF_FONT_SEMIBOLD, color: "var(--text-primary)" }}>
      <span style={{ width: "14px", height: "14px", borderRadius: "var(--radius-pill)", backgroundColor: afterVal, border: "1px solid var(--action-primary)", display: "inline-block" }} />
      <span>{afterLabel}</span>
    </span>
  </>
);

const SyncDiffTypePreview: React.FC<{ specimen: string; beforeLabel: string; afterLabel: string }> = ({
  specimen, beforeLabel, afterLabel,
}) => (
  <>
    <span style={{ display: "inline-flex", alignItems: "center", gap: "4px", padding: "1px 6px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-subtle)" }}>
      <strong>{specimen}</strong><span>{beforeLabel}</span>
    </span>
    <BrandIcon name="forward" size={DIFF_ICON_SIZE} strokeWidth={DIFF_ICON_STROKE} color="var(--text-muted)" />
    <span style={{ display: "inline-flex", alignItems: "center", gap: "4px", padding: "1px 6px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-selected)", color: "var(--action-primary)", fontWeight: DIFF_FONT_SEMIBOLD }}>
      <strong>{specimen}</strong><span>{afterLabel}</span>
    </span>
  </>
);

const SyncDiffRadiusPreview: React.FC<{ beforeVal: string; afterVal: string; beforeLabel: string; afterLabel: string }> = ({
  beforeVal, afterVal, beforeLabel, afterLabel,
}) => (
  <>
    <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
      <span style={{ width: "14px", height: "12px", borderRadius: beforeVal.includes("radius") ? beforeVal : "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", display: "inline-block" }} />
      <span>{beforeLabel}</span>
    </span>
    <BrandIcon name="forward" size={DIFF_ICON_SIZE} strokeWidth={DIFF_ICON_STROKE} color="var(--text-muted)" />
    <span style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontWeight: DIFF_FONT_SEMIBOLD, color: "var(--text-primary)" }}>
      <span style={{ width: "14px", height: "12px", borderRadius: afterVal.includes("radius") ? afterVal : "var(--radius-md)", border: "1.5px solid var(--action-primary)", backgroundColor: "var(--bg-selected)", display: "inline-block" }} />
      <span>{afterLabel}</span>
    </span>
  </>
);

const VisualSyncDiffPreview: React.FC<{ item: SyncPreviewItem }> = ({ item }) => {
  const { t } = useTranslation();
  const beforeLabel = formatFriendlyDiffValue(item.beforeValue, t);
  const afterLabel = formatFriendlyDiffValue(item.afterValue, t);
  const wrapStyle: React.CSSProperties = { display: "inline-flex", alignItems: "center", gap: "6px", flexWrap: "wrap", fontSize: "11px", color: "var(--text-secondary)" };
  if (item.category === "color_tokens") {
    return <div data-testid={`project-sync-visual-diff-${item.itemId}`} style={wrapStyle}><SyncDiffColorPreview beforeVal={item.beforeValue} afterVal={item.afterValue} beforeLabel={beforeLabel} afterLabel={afterLabel} /></div>;
  }
  if (item.category === "typography_scale") {
    return <div data-testid={`project-sync-visual-diff-${item.itemId}`} style={wrapStyle}><SyncDiffTypePreview specimen={t("editPlane.typographySpecimen", "Aa")} beforeLabel={beforeLabel} afterLabel={afterLabel} /></div>;
  }
  if (item.category === "radius_and_surface") {
    return <div data-testid={`project-sync-visual-diff-${item.itemId}`} style={wrapStyle}><SyncDiffRadiusPreview beforeVal={item.beforeValue} afterVal={item.afterValue} beforeLabel={beforeLabel} afterLabel={afterLabel} /></div>;
  }
  return (
    <div data-testid={`project-sync-visual-diff-${item.itemId}`} style={wrapStyle}>
      <span style={{ padding: "1px 6px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-subtle)" }}>{beforeLabel}</span>
      <BrandIcon name="forward" size={DIFF_ICON_SIZE} strokeWidth={DIFF_ICON_STROKE} color="var(--text-muted)" />
      <span style={{ padding: "1px 6px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-selected)", color: "var(--action-primary)", fontWeight: DIFF_FONT_SEMIBOLD }}>{afterLabel}</span>
    </div>
  );
};

const SyncTierScopeSelects: React.FC<{
  itemId: string;
  mode: SyncTierMode;
  scope: PromoteScopeTarget;
  onChangeMode: (mode: SyncTierMode) => void;
  onChangeScope: (scope: PromoteScopeTarget) => void;
}> = ({ itemId, mode, scope, onChangeMode, onChangeScope }) => {
  const { t } = useTranslation();
  const selectStyle: React.CSSProperties = {
    height: "24px",
    padding: "0 6px",
    borderRadius: "var(--radius-xs)",
    border: "1px solid var(--border-default)",
    backgroundColor: "var(--bg-elevated)",
    color: "var(--text-primary)",
    fontSize: "10.5px",
  };
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginTop: "6px" }}>
      <select aria-label={t("editPlane.sync.modeLabel", "Mức chuẩn hóa")} data-testid="project-sync-mode-select" data-item-id={itemId} value={mode} onChange={(e) => onChangeMode(e.target.value as SyncTierMode)} style={selectStyle}>
        <option value="local">{t("editPlane.sync.modeLocal", "Giữ riêng ấn phẩm này")}</option>
        <option value="reference">{t("editPlane.sync.modeReference", "Lưu làm tham khảo")}</option>
        <option value="promoted">{t("editPlane.sync.modePromoted", "Chuẩn hóa bắt buộc")}</option>
      </select>
      <select aria-label={t("editPlane.sync.scopeLabel", "Phạm vi áp dụng")} data-testid="promote-pattern-scope-select" data-item-id={itemId} disabled={mode === "local"} value={scope} onChange={(e) => onChangeScope(e.target.value as PromoteScopeTarget)} style={{ ...selectStyle, opacity: mode === "local" ? 0.55 : 1 }}>
        <option value="capsule">{t("editPlane.sync.scopeCapsule", "Ấn phẩm này")}</option>
        <option value="kind">{t("editPlane.sync.scopeKind", "Cùng loại")}</option>
        <option value="all">{t("editPlane.sync.scopeAll", "Toàn dự án")}</option>
      </select>
    </div>
  );
};

const SyncChecklistRow: React.FC<{
  item: SyncPreviewItem;
  checked: boolean;
  mode: SyncTierMode;
  scope: PromoteScopeTarget;
  onToggle: () => void;
  onChangeMode: (mode: SyncTierMode) => void;
  onChangeScope: (scope: PromoteScopeTarget) => void;
}> = ({ item, checked, mode, scope, onToggle, onChangeMode, onChangeScope }) => {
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
        <SyncTierScopeSelects itemId={item.itemId} mode={mode} scope={scope} onChangeMode={onChangeMode} onChangeScope={onChangeScope} />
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

function useSyncModalSelectionState(opts: {
  visibleSyncItems: SyncPreviewItem[];
  isOpen: boolean;
  onClose: () => void;
}) {
  const { visibleSyncItems, isOpen, onClose } = opts;
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>({});
  const [modeMap, setModeMap] = useState<Record<string, SyncTierMode>>({});
  const [scopeMap, setScopeMap] = useState<Record<string, PromoteScopeTarget>>({});
  const [hasTierSelection, setHasTierSelection] = useState(false);

  useEffect(() => {
    const initChecked: Record<string, boolean> = {};
    const initMode: Record<string, SyncTierMode> = {};
    const initScope: Record<string, PromoteScopeTarget> = {};
    for (const item of visibleSyncItems) {
      initChecked[item.itemId] = item.defaultChecked;
      initMode[item.itemId] = item.defaultChecked ? "promoted" : "local";
      initScope[item.itemId] = "all";
    }
    setCheckedMap(initChecked);
    setModeMap(initMode);
    setScopeMap(initScope);
    setHasTierSelection(false);
  }, [visibleSyncItems]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (ev: KeyboardEvent) => { if (ev.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  return { checkedMap, setCheckedMap, modeMap, setModeMap, scopeMap, setScopeMap, hasTierSelection, setHasTierSelection };
}

const SyncConflictBanner: React.FC<{
  conflictMessage: string;
  onReloadRevision?: () => void;
}> = ({ conflictMessage, onReloadRevision }) => {
  const { t } = useTranslation();
  return (
    <div role="alert" data-testid="project-sync-conflict-banner" style={{ padding: "8px 16px", backgroundColor: "var(--bg-subtle)", borderBottom: "1px solid var(--state-danger)", color: "var(--state-danger)", fontSize: "11px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
      <span>{conflictMessage}</span>
      {onReloadRevision && (
        <button type="button" onClick={onReloadRevision} style={{ padding: "3px 8px", fontSize: "10.5px", borderRadius: "var(--radius-xs)", border: "1px solid var(--state-danger)", backgroundColor: "transparent", color: "var(--state-danger)", cursor: "pointer" }}>
          {t("editPlane.sync.reloadLatest", "Tải lại bản mới nhất")}
        </button>
      )}
    </div>
  );
};

const SyncChecklistTable: React.FC<{
  items: SyncPreviewItem[];
  state: ReturnType<typeof useSyncModalSelectionState>;
}> = ({ items, state }) => {
  const { t } = useTranslation();
  return (
    <div style={{ flex: 1, overflowY: "auto", padding: "12px 16px" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "11px" }}>
        <thead>
          <tr style={{ borderBottom: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", textAlign: "left" }}>
            <th style={{ padding: "8px 10px", color: "var(--text-muted)" }}>{t("editPlane.sync.colVisualChange", "Xem trước thay đổi")}</th>
            <th style={{ padding: "8px 10px", color: "var(--text-muted)" }}>{t("editPlane.sync.colBlastRadius", "Phạm vi áp dụng")}</th>
            <th style={{ padding: "8px 10px", color: "var(--text-muted)" }}>{t("editPlane.sync.colDetails", "Ghi chú")}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const checked = state.checkedMap[item.itemId] !== false;
            const mode = state.modeMap[item.itemId] ?? (checked ? "promoted" : "local");
            const scope = state.scopeMap[item.itemId] ?? "all";
            return (
              <SyncChecklistRow
                key={item.itemId} item={item} checked={checked} mode={mode} scope={scope}
                onToggle={() => {
                  const nextChecked = !checked;
                  state.setCheckedMap((prev) => ({ ...prev, [item.itemId]: nextChecked }));
                  state.setModeMap((prev) => ({ ...prev, [item.itemId]: nextChecked ? "promoted" : "local" }));
                }}
                onChangeMode={(nextMode) => {
                  state.setHasTierSelection(true);
                  state.setModeMap((prev) => ({ ...prev, [item.itemId]: nextMode }));
                  state.setCheckedMap((prev) => ({ ...prev, [item.itemId]: nextMode !== "local" }));
                }}
                onChangeScope={(nextScope) => {
                  state.setHasTierSelection(true);
                  state.setScopeMap((prev) => ({ ...prev, [item.itemId]: nextScope }));
                }}
              />
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

export const ProjectSyncReviewModal: React.FC<ProjectSyncReviewModalProps> = ({
  isOpen, syncItems, currentSpecRevision, isSubmitting = false, conflictMessage = null, onClose, onReloadRevision, onExecuteSync,
}) => {
  const { t } = useTranslation();
  const visibleSyncItems = useMemo(() => normalizeSyncItems(syncItems), [syncItems]);
  const selection = useSyncModalSelectionState({ visibleSyncItems, isOpen, onClose });
  if (!isOpen) return null;
  const checkedItemIds = visibleSyncItems.filter((i) => selection.checkedMap[i.itemId] !== false).map((i) => i.itemId);
  const uncheckedLocalItemIds = visibleSyncItems.filter((i) => selection.checkedMap[i.itemId] === false).map((i) => i.itemId);
  const handleExecute = () => {
    const basePayload = { checkedItemIds, uncheckedLocalItemIds, expectedSpecRevision: currentSpecRevision };
    if (!selection.hasTierSelection) { void onExecuteSync(basePayload); return; }
    const tierDecisions: SyncTierDecision[] = visibleSyncItems.map((i) => ({
      itemId: i.itemId,
      mode: selection.modeMap[i.itemId] ?? (selection.checkedMap[i.itemId] !== false ? "promoted" : "local"),
      scope: selection.scopeMap[i.itemId] ?? "all",
    }));
    void onExecuteSync({ ...basePayload, tierDecisions });
  };
  return (
    <div style={OVERLAY_STYLE} role="presentation" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={t("editPlane.sync.modalTitle", "Duyệt danh sách đồng bộ chuẩn toàn dự án")} data-testid="project-sync-review-modal" style={MODAL_BOX_STYLE} onClick={(e) => e.stopPropagation()}>
        <SyncModalHeader currentSpecRevision={currentSpecRevision} onClose={onClose} />
        {conflictMessage && <SyncConflictBanner conflictMessage={conflictMessage} onReloadRevision={onReloadRevision} />}
        <SyncChecklistTable items={visibleSyncItems} state={selection} />
        <SyncModalFooter
          checkedCount={checkedItemIds.length} localCount={uncheckedLocalItemIds.length}
          disabled={isSubmitting || visibleSyncItems.length === 0} isSubmitting={isSubmitting}
          onClose={onClose} onExecute={handleExecute}
        />
      </div>
    </div>
  );
};
