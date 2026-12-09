// @story 17.2
// @implements AC-01, AC-03 (Tier-2 Effects Showroom Modal [5.26] displaying 62+ FX including 24 MIT Micro-Interactions)
import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import {
  DEFAULT_MASTER_FX_CATALOG,
  resolveFxCardActionState,
  type CatalogMaterialItem,
  type ComponentArchetype,
  type EditPlaneSurface,
  type FxStackEntry,
  type FxUiGroup,
} from "../../../lib/validations/material-vault";
import { filterEffectsDualDimension, resolveFriendlyFxLabels } from "./UnifiedEditPlaneEffectsTab";
import { FX_STAGE_CSS, FxVisualStage } from "./FxVisualStage";

export interface EffectsShowroomModalProps {
  isOpen: boolean;
  surface: EditPlaneSurface;
  archetype: ComponentArchetype;
  activeFxIds: string[];
  activeStack?: readonly FxStackEntry[];
  catalog?: readonly CatalogMaterialItem[];
  onToggleEffect: (item: CatalogMaterialItem) => void;
  onToggleStarPersonal?: (item: CatalogMaterialItem) => void;
  onClose: () => void;
}

const MODAL_Z_INDEX = 1200;
const PIN_BTN_Z_INDEX = 3;
const STROKE_DEFAULT = 1.85;
const BLOCKED_CARD_OPACITY = 0.48;
const WEIGHT_SEMIBOLD = 600;
const HEADER_ICON_SIZE = 15;
const CLOSE_ICON_SIZE = 14;
const PIN_ICON_SIZE = 10;

const OVERLAY_STYLE: React.CSSProperties = {
  position: "fixed", inset: 0, zIndex: MODAL_Z_INDEX, backgroundColor: "var(--bg-overlay)",
  display: "flex", alignItems: "center", justifyContent: "center", padding: "16px",
};

const DIALOG_STYLE: React.CSSProperties = {
  width: "100%", maxWidth: "820px", maxHeight: "84vh", backgroundColor: "var(--bg-surface)",
  border: "1px solid var(--border-default)", borderRadius: "var(--radius-lg)", boxShadow: "var(--shadow-lg)",
  display: "flex", flexDirection: "column", overflow: "hidden",
};

const ShowroomFilterBar: React.FC<{
  query: string;
  groupFilter: FxUiGroup | "all";
  showAllContexts: boolean;
  onQuery: (v: string) => void;
  onGroup: (g: FxUiGroup | "all") => void;
  onToggleShowAll: (v: boolean) => void;
}> = (p) => {
  const { t } = useTranslation();
  return (
    <div style={{ padding: "8px 16px", borderBottom: "1px solid var(--border-subtle)", display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
      <input type="search" data-testid="effects-showroom-search" value={p.query} onChange={(e) => p.onQuery(e.target.value)} placeholder={t("editPlane.fx.showroomSearch", "Tìm hiệu ứng, kênh hoặc tương tác vi mô...")} style={{ flex: 1, minWidth: "180px", height: "28px", padding: "0 8px", fontSize: "11.5px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)" }} />
      <select aria-label={t("editPlane.fx.groupFilterLabel", "Nhóm hiệu ứng")} value={p.groupFilter} onChange={(e) => p.onGroup(e.target.value as FxUiGroup | "all")} style={{ height: "28px", padding: "0 8px", fontSize: "11px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)" }}>
        <option value="all">{t("editPlane.fx.groupAll", "Tất cả nhóm")}</option>
        <option value="entrance_scroll">{t("editPlane.fx.group.entrance", "1. Xuất hiện & Cuộn trang")}</option>
        <option value="hover_pointer">{t("editPlane.fx.group.hover", "2. Rê chuột & Ánh sáng")}</option>
        <option value="ambient_particles_3d">{t("editPlane.fx.group.ambient", "3. Hạt, Không gian & 3D")}</option>
        <option value="micro_interactions">{t("editPlane.fx.group.micro", "4. Phản hồi Tương tác Vi mô (MIT)")}</option>
      </select>
      <label style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "11px", color: "var(--text-secondary)", cursor: "pointer" }}>
        <input type="checkbox" checked={p.showAllContexts} onChange={(e) => p.onToggleShowAll(e.target.checked)} />
        <span>{t("editPlane.fx.showAllContexts", "Hiện tất cả")}</span>
      </label>
    </div>
  );
};

function getShowroomActionLabel(actionKind: string, t: (k: string, d?: string) => string): string {
  if (actionKind === "active") return t("editPlane.fx.activeBtn", "Đang bật");
  if (actionKind === "replace") return t("editPlane.fx.replaceBtn", "Thay thế");
  if (actionKind === "limit") return t("editPlane.fx.limitBtn", "Đã đủ 3");
  if (actionKind === "select") return t("editPlane.fx.selectBtn", "Chọn");
  return t("editPlane.fx.combineBtn", "+ Kết hợp");
}

function getShowroomBadgeStyle(active: boolean, actionKind: string): React.CSSProperties {
  if (active) {
    return { flexShrink: 0, padding: "1px 6px", fontSize: "9.5px", fontWeight: WEIGHT_SEMIBOLD, borderRadius: "var(--radius-pill)", border: "none", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)" };
  }
  const isReplace = actionKind === "replace";
  return {
    flexShrink: 0, padding: "1px 6px", fontSize: "9.5px", fontWeight: WEIGHT_SEMIBOLD, borderRadius: "var(--radius-pill)",
    border: `1px solid ${isReplace ? "var(--state-warning)" : "var(--border-default)"}`,
    backgroundColor: "var(--bg-surface)", color: isReplace ? "var(--state-warning)" : "var(--text-secondary)",
  };
}

const ShowroomCard: React.FC<{
  item: CatalogMaterialItem;
  active: boolean;
  activeStack?: readonly FxStackEntry[];
  onToggleEffect: (item: CatalogMaterialItem) => void;
  onToggleStarPersonal?: (item: CatalogMaterialItem) => void;
}> = ({ item, active, activeStack, onToggleEffect, onToggleStarPersonal }) => {
  const { t } = useTranslation();
  const labels = resolveFriendlyFxLabels(item, t);
  const actionKind = activeStack ? resolveFxCardActionState(item, activeStack).kind : (active ? "active" : "combine");
  const isBlocked = actionKind === "limit";
  return (
    <div className="cowok-fx-card" data-active={active ? "true" : "false"} data-testid={`showroom-fx-card-${item.id}`} style={{ position: "relative", padding: "7px", borderRadius: "var(--radius-sm)", border: active ? "1.5px solid var(--action-primary)" : "1px solid var(--border-subtle)", backgroundColor: active ? "var(--bg-selected)" : "var(--bg-workspace)", transition: "border-color 140ms ease, background-color 140ms ease" }}>
      {onToggleStarPersonal && (
        <button type="button" className="cowok-fx-card-actions" aria-label={t("editPlane.fx.starPersonal", "Lưu vào kho Cá nhân")} onClick={(e) => { e.stopPropagation(); onToggleStarPersonal(item); }} style={{ position: "absolute", top: "11px", right: "11px", zIndex: PIN_BTN_Z_INDEX, width: "20px", height: "20px", padding: 0, borderRadius: "var(--radius-pill)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: item.isStarred ? "var(--action-primary)" : "var(--text-secondary)", cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
          <BrandIcon name={item.isStarred ? "pinned" : "pin"} size={PIN_ICON_SIZE} strokeWidth={STROKE_DEFAULT} color="currentColor" />
        </button>
      )}
      <button type="button" disabled={isBlocked} aria-pressed={active} onClick={() => onToggleEffect(item)} style={{ width: "100%", padding: 0, border: "none", background: "transparent", textAlign: "left", display: "flex", flexDirection: "column", gap: "6px", cursor: isBlocked ? "not-allowed" : "pointer", opacity: isBlocked ? BLOCKED_CARD_OPACITY : 1 }}>
        <FxVisualStage item={item} isActive={active} />
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", minWidth: 0 }}>
          <span style={{ fontSize: "11.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{labels.title}</span>
          <span style={getShowroomBadgeStyle(active, actionKind)}>{getShowroomActionLabel(actionKind, t)}</span>
        </div>
        <div style={{ fontSize: "10px", fontFamily: "var(--font-mono)", color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.promptTerm}</div>
      </button>
    </div>
  );
};

function useEscapeCloseModal(isOpen: boolean, onClose: () => void): void {
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.stopPropagation();
        ev.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [isOpen, onClose]);
}

const ShowroomHeader: React.FC<{ filteredCount: number; totalCount: number; onClose: () => void }> = ({ filteredCount, totalCount, onClose }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        <BrandIcon name="sliders" size={HEADER_ICON_SIZE} strokeWidth={STROKE_DEFAULT} color="var(--action-primary)" />
        <h2 style={{ margin: 0, fontSize: "13.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{`${t("editPlane.fx.showroomTitle", "Kho Hiệu ứng & Tương tác Vi mô Đầy đủ")} (${formatNumber(filteredCount)}/${formatNumber(totalCount)})`}</h2>
      </div>
      <button type="button" aria-label={t("common.close", "Đóng")} onClick={onClose} style={{ border: "none", background: "transparent", color: "var(--text-muted)", cursor: "pointer", display: "inline-flex", alignItems: "center" }}>
        <BrandIcon name="close" size={CLOSE_ICON_SIZE} strokeWidth={STROKE_DEFAULT} color="currentColor" />
      </button>
    </div>
  );
};

export const EffectsShowroomModal: React.FC<EffectsShowroomModalProps> = ({
  isOpen, surface, archetype, activeFxIds, activeStack, catalog = DEFAULT_MASTER_FX_CATALOG, onToggleEffect, onToggleStarPersonal, onClose,
}) => {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [groupFilter, setGroupFilter] = useState<FxUiGroup | "all">("all");
  const [showAllContexts, setShowAllContexts] = useState(false);

  useEscapeCloseModal(isOpen, onClose);

  const filtered = useMemo(() => {
    const dual = filterEffectsDualDimension({ items: catalog, surface, archetype, showAll: showAllContexts });
    const q = query.trim().toLowerCase();
    return dual.filter((item) => (groupFilter === "all" || item.uiGroup === groupFilter) && (!q || item.id.toLowerCase().includes(q) || item.promptTerm.toLowerCase().includes(q) || (item.upstreamRepo || "").toLowerCase().includes(q)));
  }, [archetype, catalog, groupFilter, query, showAllContexts, surface]);

  if (!isOpen) return null;
  const activeSet = new Set(activeFxIds);
  const modalContent = (
    <div style={OVERLAY_STYLE} role="presentation" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={t("editPlane.fx.showroomTitle", "Kho Hiệu ứng & Tương tác Vi mô Đầy đủ")} data-testid="effects-showroom-modal" style={DIALOG_STYLE} onClick={(e) => e.stopPropagation()}>
        <style>{FX_STAGE_CSS}</style>
        <ShowroomHeader filteredCount={filtered.length} totalCount={catalog.length} onClose={onClose} />
        <ShowroomFilterBar query={query} groupFilter={groupFilter} showAllContexts={showAllContexts} onQuery={setQuery} onGroup={setGroupFilter} onToggleShowAll={setShowAllContexts} />
        <div style={{ flex: 1, overflowY: "auto", padding: "12px 16px", display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: "8px" }}>
          {filtered.map((item) => <ShowroomCard key={item.id} item={item} active={activeSet.has(item.id)} activeStack={activeStack} onToggleEffect={onToggleEffect} onToggleStarPersonal={onToggleStarPersonal} />)}
        </div>
      </div>
    </div>
  );
  return typeof document !== "undefined" ? createPortal(modalContent, document.body) : modalContent;
};
