// @story 17.2
// @implements AC-01, AC-03, AC-04
import React from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import {
  resolveFxCardActionState,
  type CatalogMaterialItem,
  type ComponentArchetype,
  type EditPlaneSurface,
  type FxCardActionState,
  type FxStackEntry,
  type FxUiGroup,
} from "../../../lib/validations/material-vault";
import { FxVisualStage } from "./FxVisualStage";
import {
  FX_RECIPES, GROUP_HEADERS, ICON_STROKE_WIDTH, ICON_XXS, MINI_BTN,
  resolveFriendlyFxLabels, type FxScopeTab,
} from "./editPlaneEffectsConstants";

const CARD_ACTIONS_Z = 3;
const BLOCKED_OPACITY = 0.48;
const TITLE_FONT_WEIGHT = 600;
const MAX_CARDS_IN_ALL = 4;
const MAX_CARDS_IN_GROUP = 8;

function resolveTogglePresentation(action: FxCardActionState, t: (k: string, d?: string, vars?: Record<string, string>) => string) {
  if (action.kind === "active") return { label: t("editPlane.fx.activeBtn", "Đang bật"), tip: undefined, borderColor: "var(--action-primary)", bg: "var(--action-primary)", fg: "var(--action-primary-fg)", blocked: false };
  if (action.kind === "replace") return { label: t("editPlane.fx.replaceBtn", "Thay thế"), tip: t("editPlane.fx.replaceTip", "Chọn hiệu ứng này sẽ thay thế {{current}} trong cùng kênh", { current: action.replacedEntry?.fxId ?? "" }), borderColor: "var(--state-warning)", bg: "var(--bg-workspace)", fg: "var(--state-warning)", blocked: false };
  if (action.kind === "limit") return { label: t("editPlane.fx.limitBtn", "Đã đủ 3"), tip: t("editPlane.fx.limitTip", "Tối đa 3 hiệu ứng vi mô kết hợp trên cùng một khối"), borderColor: "var(--border-default)", bg: "var(--bg-workspace)", fg: "var(--text-muted)", blocked: true };
  if (action.kind === "select") return { label: t("editPlane.fx.selectBtn", "Chọn"), tip: undefined, borderColor: "var(--border-default)", bg: "var(--bg-workspace)", fg: "var(--text-primary)", blocked: false };
  return { label: t("editPlane.fx.combineBtn", "+ Kết hợp"), tip: undefined, borderColor: "var(--border-default)", bg: "var(--bg-workspace)", fg: "var(--text-primary)", blocked: false };
}

const FxCardActionButtons: React.FC<{
  item: CatalogMaterialItem; desc: string; disabled: boolean; onToggleStarPersonal?: (item: CatalogMaterialItem) => void;
}> = ({ item, desc, disabled, onToggleStarPersonal }) => {
  const { t } = useTranslation();
  const iconBtnStyle: React.CSSProperties = { width: "18px", height: "18px", padding: 0, borderRadius: "var(--radius-pill)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", display: "inline-flex", alignItems: "center", justifyContent: "center" };
  return (
    <div className="cowok-fx-card-actions" style={{ position: "absolute", top: "9px", right: "9px", zIndex: CARD_ACTIONS_Z, display: "inline-flex", alignItems: "center", gap: "3px" }}>
      {onToggleStarPersonal && (
        <button type="button" disabled={disabled} aria-label={t("editPlane.fx.starPersonal", "Lưu vào kho Cá nhân")} title={t("editPlane.fx.starPersonal", "Lưu vào kho Cá nhân")} onClick={(e) => { e.stopPropagation(); onToggleStarPersonal(item); }} style={{ ...iconBtnStyle, color: item.isStarred ? "var(--action-primary)" : "var(--text-muted)", cursor: "pointer" }}>
          <BrandIcon name={item.isStarred ? "pinned" : "pin"} size={ICON_XXS} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" />
        </button>
      )}
      <button type="button" data-testid={`uep-fx-info-${item.id}`} title={desc} aria-label={desc} onClick={(e) => e.stopPropagation()} style={{ ...iconBtnStyle, color: "var(--text-muted)", cursor: "help" }}>
        <BrandIcon name="info" size={ICON_XXS} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" />
      </button>
    </div>
  );
};

export const FxCardRow: React.FC<{
  item: CatalogMaterialItem; actionState: FxCardActionState; disabled: boolean;
  onToggleEffect: (item: CatalogMaterialItem) => void; onPreviewEffect?: (item: CatalogMaterialItem) => void;
  onClearPreviewEffect?: () => void; onToggleStarPersonal?: (item: CatalogMaterialItem) => void;
}> = ({ item, actionState, disabled, onToggleEffect, onPreviewEffect, onClearPreviewEffect, onToggleStarPersonal }) => {
  const { t } = useTranslation();
  const labels = resolveFriendlyFxLabels(item, t);
  const isActive = actionState.kind === "active";
  const toggleUi = resolveTogglePresentation(actionState, t);
  const isBlocked = disabled || toggleUi.blocked;
  const showBadge = isActive || actionState.kind === "replace" || actionState.kind === "limit";
  return (
    <div className="cowok-fx-card" data-active={isActive ? "true" : "false"} data-testid={`uep-fx-card-${item.id}`} onMouseEnter={() => { if (!disabled) onPreviewEffect?.(item); }} onMouseLeave={() => { if (!disabled) onClearPreviewEffect?.(); }} style={{ position: "relative", padding: "5px", borderRadius: "var(--radius-sm)", border: isActive ? "1.5px solid var(--action-primary)" : "1px solid var(--border-subtle)", backgroundColor: isActive ? "var(--bg-selected)" : "var(--bg-surface)", transition: "border-color 140ms ease, background-color 140ms ease" }}>
      <FxCardActionButtons item={item} desc={labels.desc} disabled={disabled} onToggleStarPersonal={onToggleStarPersonal} />
      <button type="button" disabled={isBlocked} data-testid={`uep-fx-toggle-${item.id}`} data-fx-action={actionState.kind} aria-pressed={isActive} title={toggleUi.tip || labels.desc} onClick={() => onToggleEffect(item)} style={{ width: "100%", padding: 0, border: "none", background: "transparent", textAlign: "left", display: "flex", flexDirection: "column", gap: "5px", opacity: isBlocked ? BLOCKED_OPACITY : 1, cursor: isBlocked ? "not-allowed" : "pointer" }}>
        <FxVisualStage item={item} isActive={isActive} />
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "4px", padding: "0 2px", minWidth: 0 }}>
          <span style={{ fontSize: "11px", fontWeight: TITLE_FONT_WEIGHT, color: "var(--text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{labels.title}</span>
          {showBadge && <span style={{ flexShrink: 0, padding: "1px 5px", borderRadius: "var(--radius-pill)", fontSize: "9px", fontWeight: TITLE_FONT_WEIGHT, backgroundColor: isActive ? "var(--action-primary)" : "var(--bg-workspace)", color: isActive ? "var(--action-primary-fg)" : toggleUi.fg, border: isActive ? "none" : `1px solid ${toggleUi.borderColor}` }}>{toggleUi.label}</span>}
        </div>
      </button>
    </div>
  );
};

export const FxRecipesStrip: React.FC<{
  catalogPool: readonly CatalogMaterialItem[]; disabled: boolean; onApplyRecipe?: (items: CatalogMaterialItem[]) => void;
}> = ({ catalogPool, disabled, onApplyRecipe }) => {
  const { t } = useTranslation();
  if (!onApplyRecipe) return null;
  const pickItems = (ids: readonly string[]) => ids.map((id) => catalogPool.find((c) => c.id === id)).filter((c): c is CatalogMaterialItem => Boolean(c));
  return (
    <div data-testid="uep-fx-recipes-strip" style={{ display: "flex", flexDirection: "column", gap: "4px", padding: "6px 8px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-surface)" }}>
      <span style={{ fontSize: "10px", fontWeight: TITLE_FONT_WEIGHT, color: "var(--text-muted)" }}>{t("editPlane.fx.recipesTitle", "Bộ công thức nhanh 1 chạm")}</span>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
        {FX_RECIPES.map((rec) => <button key={rec.id} type="button" disabled={disabled} data-testid={`uep-fx-recipe-${rec.id}`} onClick={() => onApplyRecipe(pickItems(rec.fxIds))} style={{ ...MINI_BTN, height: "22px", fontSize: "10px" }}>{t(rec.key, rec.fallback)}</button>)}
      </div>
    </div>
  );
};

export const FxScopeAndFilterHeader: React.FC<{
  surface: EditPlaneSurface; archetype: ComponentArchetype; showAllContexts: boolean; scopeTab: FxScopeTab;
  activeGroup: "all" | FxUiGroup; catalogCount: number; onToggleShowAll: (v: boolean) => void;
  onSelectScope: (s: FxScopeTab) => void; onSelectGroup: (g: "all" | FxUiGroup) => void; onOpenShowroom: () => void;
}> = (p) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const surfaceText = p.surface === "slide-deck" ? t("editPlane.surface.slide", "Slide 16:9") : t("editPlane.surface.app", "App/Web");
  return (
    <>
      <div data-testid="uep-fx-context-filter" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", flexWrap: "wrap", fontSize: "10.5px", color: "var(--text-secondary)" }}>
        <span>{t("editPlane.fx.dualFilterBadge", "Lọc cho: {{surface}} · {{archetype}}", { surface: surfaceText, archetype: p.archetype })}</span>
        <label style={{ display: "inline-flex", alignItems: "center", gap: "4px", cursor: "pointer" }}><input type="checkbox" data-testid="uep-fx-show-all-toggle" checked={p.showAllContexts} onChange={(e) => p.onToggleShowAll(e.target.checked)} /><span>{t("editPlane.fx.showAllContexts", "Hiện tất cả")}</span></label>
      </div>
      <div role="tablist" style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
        {([["project", t("editPlane.scope.project", "Dự án")], ["customized", t("editPlane.scope.customized", "Tinh chỉnh")], ["personal", t("editPlane.scope.personal", "Cá nhân")]] as const).map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={p.scopeTab === key} data-testid={`uep-fx-scope-${key}`} onClick={() => p.onSelectScope(key)} style={{ ...MINI_BTN, backgroundColor: p.scopeTab === key ? "var(--bg-selected)" : "var(--bg-workspace)", color: p.scopeTab === key ? "var(--action-primary)" : "var(--text-secondary)" }}>{label}</button>
        ))}
        <button type="button" data-testid="uep-open-fx-showroom-btn" onClick={p.onOpenShowroom} style={{ ...MINI_BTN, marginLeft: "auto", color: "var(--action-primary)" }}><span>{t("editPlane.fx.openShowroom", "Tầng 2: Kho đầy đủ")}</span><span>({formatNumber(p.catalogCount)}+)</span></button>
      </div>
      <div data-testid="uep-fx-group-filter-bar" style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
        <button type="button" data-testid="uep-fx-group-filter-all" aria-pressed={p.activeGroup === "all"} onClick={() => p.onSelectGroup("all")} style={{ ...MINI_BTN, height: "21px", fontSize: "10px", backgroundColor: p.activeGroup === "all" ? "var(--bg-selected)" : "var(--bg-workspace)", color: p.activeGroup === "all" ? "var(--action-primary)" : "var(--text-secondary)" }}>{t("editPlane.fx.groupAll", "Tất cả (4 nhóm)")}</button>
        {GROUP_HEADERS.map((grp) => <button key={grp.group} type="button" data-testid={`uep-fx-group-filter-${grp.group}`} aria-pressed={p.activeGroup === grp.group} onClick={() => p.onSelectGroup(grp.group)} style={{ ...MINI_BTN, height: "21px", fontSize: "10px", backgroundColor: p.activeGroup === grp.group ? "var(--bg-selected)" : "var(--bg-workspace)", color: p.activeGroup === grp.group ? "var(--action-primary)" : "var(--text-secondary)" }}>{t(grp.shortKey, grp.shortFallback)}</button>)}
      </div>
    </>
  );
};

export const FxGroupGridSection: React.FC<{
  grp: (typeof GROUP_HEADERS)[number]; items: CatalogMaterialItem[]; activeGroup: "all" | FxUiGroup;
  activeStack: FxStackEntry[]; disabled: boolean; onToggleEffect: (item: CatalogMaterialItem) => void;
  onPreviewEffect?: (item: CatalogMaterialItem) => void; onClearPreviewEffect?: () => void; onToggleStarPersonal?: (item: CatalogMaterialItem) => void;
}> = ({ grp, items, activeGroup, activeStack, disabled, onToggleEffect, onPreviewEffect, onClearPreviewEffect, onToggleStarPersonal }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  if (items.length === 0) return null;
  const isMultiGroup = grp.group === "micro_interactions";
  const limit = activeGroup === "all" ? MAX_CARDS_IN_ALL : MAX_CARDS_IN_GROUP;
  return (
    <div data-testid={`uep-fx-group-${grp.group}`} style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", flexWrap: "wrap" }}>
        <span style={{ fontSize: "10.5px", fontWeight: TITLE_FONT_WEIGHT, color: "var(--text-secondary)" }}>{`${t(grp.key, grp.fallback)} (${formatNumber(items.length)})`}</span>
        <span data-testid={`uep-fx-group-rule-${grp.group}`} style={{ fontSize: "9.5px", fontWeight: TITLE_FONT_WEIGHT, padding: "1px 6px", borderRadius: "var(--radius-pill)", border: `1px solid ${isMultiGroup ? "var(--action-primary)" : "var(--border-subtle)"}`, backgroundColor: isMultiGroup ? "var(--bg-selected)" : "var(--bg-subtle)", color: isMultiGroup ? "var(--action-primary)" : "var(--text-muted)" }}>{t(grp.ruleKey, grp.ruleFallback)}</span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(136px, 1fr))", gap: "6px" }}>
        {items.slice(0, limit).map((item) => <FxCardRow key={item.id} item={item} actionState={resolveFxCardActionState(item, activeStack)} disabled={disabled} onToggleEffect={onToggleEffect} onPreviewEffect={onPreviewEffect} onClearPreviewEffect={onClearPreviewEffect} onToggleStarPersonal={onToggleStarPersonal} />)}
      </div>
    </div>
  );
};
