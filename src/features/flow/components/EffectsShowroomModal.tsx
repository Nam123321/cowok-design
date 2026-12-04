// @story 17.2
// @implements AC-01, AC-03 (Tier-2 Effects Showroom Modal [5.26] displaying 62+ FX including 24 MIT Micro-Interactions)
import React, { useEffect, useMemo, useState } from "react";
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

const OVERLAY_STYLE: React.CSSProperties = {
  position: "fixed", inset: 0, zIndex: 70, backgroundColor: "var(--bg-overlay)",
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
  const btnLabel = actionKind === "active"
    ? t("editPlane.fx.activeBtn", "Đang bật")
    : actionKind === "replace"
      ? t("editPlane.fx.replaceBtn", "Thay thế")
      : actionKind === "limit"
        ? t("editPlane.fx.limitBtn", "Đã đủ 3")
        : actionKind === "select"
          ? t("editPlane.fx.selectBtn", "Chọn")
          : t("editPlane.fx.combineBtn", "+ Kết hợp");
  return (
    <div
      className="cowok-fx-card"
      data-active={active ? "true" : "false"}
      data-testid={`showroom-fx-card-${item.id}`}
      style={{ padding: "8px 10px", borderRadius: "var(--radius-sm)", border: active ? "1px solid var(--action-primary)" : "1px solid var(--border-subtle)", backgroundColor: active ? "var(--bg-selected)" : "var(--bg-workspace)", display: "flex", flexDirection: "column", justifyContent: "space-between", gap: "6px" }}
    >
      <FxVisualStage item={item} isActive={active} />
      <div>
        <div style={{ fontSize: "11.5px", fontWeight: 600, color: "var(--text-primary)" }}>{labels.title}</div>
        <div style={{ fontSize: "10px", fontFamily: "var(--font-mono)", color: "var(--text-muted)", marginTop: "2px" }}>{item.promptTerm}</div>
        {item.upstreamRepo && <div style={{ fontSize: "9.5px", color: "var(--text-secondary)", marginTop: "3px" }}>{`${item.license} · ${item.upstreamRepo}`}</div>}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "4px" }}>
        {onToggleStarPersonal ? (
          <button type="button" aria-label={t("editPlane.fx.starPersonal", "Lưu vào kho Cá nhân")} onClick={() => onToggleStarPersonal(item)} style={{ padding: "2px 6px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "transparent", color: item.isStarred ? "var(--action-primary)" : "var(--text-secondary)", cursor: "pointer", display: "inline-flex", alignItems: "center" }}>
            <BrandIcon name={item.isStarred ? "pinned" : "pin"} size={11} strokeWidth={1.85} color="currentColor" />
          </button>
        ) : <span />}
        <button type="button" disabled={isBlocked} onClick={() => onToggleEffect(item)} style={{ padding: "3px 8px", fontSize: "10.5px", fontWeight: 600, borderRadius: "var(--radius-xs)", border: `1px solid ${actionKind === "replace" ? "var(--state-warning)" : "var(--action-primary)"}`, backgroundColor: active ? "var(--action-primary)" : "transparent", color: active ? "var(--action-primary-fg)" : actionKind === "replace" ? "var(--state-warning)" : "var(--action-primary)", cursor: isBlocked ? "not-allowed" : "pointer", opacity: isBlocked ? 0.48 : 1 }}>
          {btnLabel}
        </button>
      </div>
    </div>
  );
};

export const EffectsShowroomModal: React.FC<EffectsShowroomModalProps> = ({
  isOpen, surface, archetype, activeFxIds, activeStack, catalog = DEFAULT_MASTER_FX_CATALOG, onToggleEffect, onToggleStarPersonal, onClose,
}) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const [query, setQuery] = useState("");
  const [groupFilter, setGroupFilter] = useState<FxUiGroup | "all">("all");
  const [showAllContexts, setShowAllContexts] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (ev: KeyboardEvent) => { if (ev.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  const filtered = useMemo(() => {
    const dual = filterEffectsDualDimension({ items: catalog, surface, archetype, showAll: showAllContexts });
    const q = query.trim().toLowerCase();
    return dual.filter((item) => (groupFilter === "all" || item.uiGroup === groupFilter) && (!q || item.id.toLowerCase().includes(q) || item.promptTerm.toLowerCase().includes(q) || (item.upstreamRepo || "").toLowerCase().includes(q)));
  }, [archetype, catalog, groupFilter, query, showAllContexts, surface]);

  if (!isOpen) return null;
  const activeSet = new Set(activeFxIds);

  return (
    <div style={OVERLAY_STYLE} role="presentation" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={t("editPlane.fx.showroomTitle", "Kho Hiệu ứng & Tương tác Vi mô Đầy đủ")} data-testid="effects-showroom-modal" style={DIALOG_STYLE} onClick={(e) => e.stopPropagation()}>
        <style>{FX_STAGE_CSS}</style>
        <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <BrandIcon name="sliders" size={15} strokeWidth={1.85} color="var(--action-primary)" />
            <h2 style={{ margin: 0, fontSize: "13.5px", fontWeight: 600, color: "var(--text-primary)" }}>{`${t("editPlane.fx.showroomTitle", "Kho Hiệu ứng & Tương tác Vi mô Đầy đủ")} (${formatNumber(filtered.length)}/${formatNumber(catalog.length)})`}</h2>
          </div>
          <button type="button" aria-label={t("common.close", "Đóng")} onClick={onClose} style={{ border: "none", background: "transparent", color: "var(--text-muted)", cursor: "pointer", display: "inline-flex", alignItems: "center" }}><BrandIcon name="close" size={14} strokeWidth={1.85} color="currentColor" /></button>
        </div>
        <ShowroomFilterBar query={query} groupFilter={groupFilter} showAllContexts={showAllContexts} onQuery={setQuery} onGroup={setGroupFilter} onToggleShowAll={setShowAllContexts} />
        <div style={{ flex: 1, overflowY: "auto", padding: "12px 16px", display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: "8px" }}>
          {filtered.map((item) => <ShowroomCard key={item.id} item={item} active={activeSet.has(item.id)} activeStack={activeStack} onToggleEffect={onToggleEffect} onToggleStarPersonal={onToggleStarPersonal} />)}
        </div>
      </div>
    </div>
  );
};
