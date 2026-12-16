// @story 17.2
// @implements AC-01, AC-03, AC-04
import React, { useState } from "react";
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
const INITIAL_BENTO_PREVIEW = 2;
const COMPACT_COUNT_WEIGHT = 700;

function resolveTogglePresentation(action: FxCardActionState, t: (k: string, d?: string, vars?: Record<string, string>) => string) {
  if (action.kind === "active") return { label: t("editPlane.fx.activeBtn", "Đang bật"), tip: undefined, borderColor: "var(--action-primary)", bg: "var(--action-primary)", fg: "var(--action-primary-fg)", blocked: false };
  if (action.kind === "replace") return { label: t("editPlane.fx.replaceBtn", "Thay thế"), tip: t("editPlane.fx.replaceTip", "Chọn hiệu ứng này sẽ thay thế {{current}} trong cùng kênh", { current: action.replacedEntry?.fxId ?? "" }), borderColor: "var(--state-warning)", bg: "var(--bg-workspace)", fg: "var(--state-warning)", blocked: false };
  if (action.kind === "limit") return { label: t("editPlane.fx.limitBtn", "Đã đủ 3"), tip: t("editPlane.fx.limitTip", "Tối đa 3 hiệu ứng vi mô kết hợp trên cùng một khối"), borderColor: "var(--border-default)", bg: "var(--bg-workspace)", fg: "var(--text-muted)", blocked: true };
  if (action.kind === "select") return { label: t("editPlane.fx.selectBtn", "Chọn"), tip: undefined, borderColor: "var(--border-default)", bg: "var(--bg-workspace)", fg: "var(--text-primary)", blocked: false };
  return { label: t("editPlane.fx.combineBtn", "+ Kết hợp"), tip: undefined, borderColor: "var(--border-default)", bg: "var(--bg-workspace)", fg: "var(--text-primary)", blocked: false };
}

function resolveConciseRuleLabel(grp: (typeof GROUP_HEADERS)[number], t: (k: string, d?: string) => string): string {
  if (grp.group === "hover_pointer") return t("editPlane.fx.ruleSinglePerChannelShort", "1/kênh");
  if (grp.group === "micro_interactions") return t("editPlane.fx.ruleMultiShort", "Kết hợp nhiều (≤3)");
  return t(grp.ruleKey, grp.ruleFallback);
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
  const [collapsed, setCollapsed] = useState(false);
  if (!onApplyRecipe) return null;
  const pickItems = (ids: readonly string[]) => ids.map((id) => catalogPool.find((c) => c.id === id)).filter((c): c is CatalogMaterialItem => Boolean(c));
  return (
    <div data-testid="uep-fx-recipes-strip" style={{ display: "flex", flexDirection: "column", gap: "5px", padding: "6px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-surface)", minWidth: 0 }}>
      <button
        type="button"
        data-testid="uep-fx-recipes-toggle"
        aria-expanded={!collapsed}
        onClick={() => setCollapsed((v) => !v)}
        style={{ width: "100%", padding: 0, border: "none", background: "transparent", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", cursor: "pointer", color: "var(--text-muted)", fontSize: "10px", fontWeight: TITLE_FONT_WEIGHT }}
      >
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t("editPlane.fx.recipesTitle", "Bộ công thức nhanh 1 chạm")}</span>
        <BrandIcon name={collapsed ? "chevron-right" : "chevron-down"} size={ICON_XXS} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" style={{ flexShrink: 0 }} />
      </button>
      {!collapsed && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "4px" }}>
          {FX_RECIPES.map((rec) => (
            <button
              key={rec.id}
              type="button"
              disabled={disabled}
              data-testid={`uep-fx-recipe-${rec.id}`}
              title={t(rec.key, rec.fallback)}
              onClick={() => onApplyRecipe(pickItems(rec.fxIds))}
              style={{ ...MINI_BTN, width: "100%", height: "24px", fontSize: "10px", padding: "0 6px", justifyContent: "center", minWidth: 0 }}
            >
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t(rec.key, rec.fallback)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

interface FxFilterRowProps {
  activeGroup: "all" | FxUiGroup;
  showAllContexts: boolean;
  reducedMotionPreview: boolean;
  dualFilterTip: string;
  onSelectGroup: (g: "all" | FxUiGroup) => void;
  onToggleShowAll: (v: boolean) => void;
  onToggleReducedMotion: () => void;
}

const FxGroupFilterRow: React.FC<FxFilterRowProps> = (p) => {
  const { t } = useTranslation();
  const reducedLabel = t("editPlane.fx.reducedMotionToggle", "Giảm chuyển động");
  return (
    <div data-testid="uep-fx-group-filter-bar" style={{ display: "flex", alignItems: "center", gap: "5px", flexWrap: "nowrap", minWidth: 0 }}>
      <select
        aria-label={t("editPlane.fx.groupFilterAria", "Lọc nhóm hiệu ứng")}
        data-testid="uep-fx-group-select"
        value={p.activeGroup}
        onChange={(e) => p.onSelectGroup(e.target.value as "all" | FxUiGroup)}
        style={{ ...MINI_BTN, flex: 1, minWidth: 0, height: "24px", fontSize: "10.5px", padding: "0 6px" }}
      >
        <option value="all">{t("editPlane.fx.groupAll", "Tất cả (4 nhóm)")}</option>
        {GROUP_HEADERS.map((grp) => (
          <option key={grp.group} value={grp.group}>{t(grp.shortKey, grp.shortFallback)}</option>
        ))}
      </select>
      <label
        data-testid="uep-fx-context-filter"
        title={p.dualFilterTip}
        style={{ display: "inline-flex", alignItems: "center", gap: "4px", cursor: "pointer", fontSize: "10px", color: "var(--text-secondary)", flexShrink: 0, whiteSpace: "nowrap" }}
      >
        <input type="checkbox" data-testid="uep-fx-show-all-toggle" checked={p.showAllContexts} onChange={(e) => p.onToggleShowAll(e.target.checked)} />
        <span>{t("editPlane.fx.showAllContexts", "Hiện tất cả")}</span>
      </label>
      <button
        type="button"
        data-testid="uep-fx-reduced-motion-toggle"
        aria-pressed={p.reducedMotionPreview}
        aria-label={reducedLabel}
        title={reducedLabel}
        onClick={p.onToggleReducedMotion}
        style={{
          ...MINI_BTN,
          height: "24px", width: "24px", padding: 0, justifyContent: "center", flexShrink: 0,
          borderColor: p.reducedMotionPreview ? "var(--action-primary)" : "var(--border-default)",
          backgroundColor: p.reducedMotionPreview ? "var(--bg-selected)" : "var(--bg-workspace)",
          color: p.reducedMotionPreview ? "var(--action-primary)" : "var(--text-muted)",
        }}
      >
        <BrandIcon name={p.reducedMotionPreview ? "pause" : "play"} size={ICON_XXS} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" />
      </button>
    </div>
  );
};

export const FxScopeAndFilterHeader: React.FC<{
  surface: EditPlaneSurface; archetype: ComponentArchetype; showAllContexts: boolean; scopeTab: FxScopeTab;
  activeGroup: "all" | FxUiGroup; catalogCount: number; reducedMotionPreview?: boolean;
  onToggleShowAll: (v: boolean) => void; onToggleReducedMotion?: () => void;
  onSelectScope: (s: FxScopeTab) => void; onSelectGroup: (g: "all" | FxUiGroup) => void; onOpenShowroom: () => void;
}> = (p) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const surfaceText = p.surface === "slide-deck" ? t("editPlane.surface.slide", "Slide 16:9") : t("editPlane.surface.app", "App/Web");
  const dualFilterTip = t("editPlane.fx.dualFilterBadge", "Lọc cho: {{surface}} · {{archetype}}", { surface: surfaceText, archetype: p.archetype });
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "5px", minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "center", gap: "4px", flexWrap: "nowrap", minWidth: 0 }}>
        <div role="tablist" style={{ flex: 1, minWidth: 0, display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: "2px", padding: "2px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-workspace)" }}>
          {([["project", t("editPlane.scope.project", "Dự án")], ["customized", t("editPlane.scope.customized", "Tinh chỉnh")], ["personal", t("editPlane.scope.personal", "Cá nhân")]] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={p.scopeTab === key}
              data-testid={`uep-fx-scope-${key}`}
              onClick={() => p.onSelectScope(key)}
              style={{
                height: "22px", padding: "0 4px", border: "none", borderRadius: "calc(var(--radius-xs) - 2px)",
                fontSize: "10px", fontWeight: p.scopeTab === key ? TITLE_FONT_WEIGHT : 500, cursor: "pointer",
                backgroundColor: p.scopeTab === key ? "var(--bg-selected)" : "transparent",
                color: p.scopeTab === key ? "var(--action-primary)" : "var(--text-secondary)",
                overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0,
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          data-testid="uep-open-fx-showroom-btn"
          title={t("editPlane.fx.openShowroom", "Tầng 2: Kho đầy đủ")}
          onClick={p.onOpenShowroom}
          style={{ ...MINI_BTN, height: "26px", padding: "0 7px", flexShrink: 0, whiteSpace: "nowrap", color: "var(--action-primary)", fontWeight: TITLE_FONT_WEIGHT }}
        >
          <span>{`${t("editPlane.fx.showroomShortBtn", "Kho")} (${formatNumber(p.catalogCount)}+)`}</span>
        </button>
      </div>
      <FxGroupFilterRow
        activeGroup={p.activeGroup}
        showAllContexts={p.showAllContexts}
        reducedMotionPreview={Boolean(p.reducedMotionPreview)}
        dualFilterTip={dualFilterTip}
        onSelectGroup={p.onSelectGroup}
        onToggleShowAll={p.onToggleShowAll}
        onToggleReducedMotion={() => p.onToggleReducedMotion?.()}
      />
    </div>
  );
};

export const FxGroupGridSection: React.FC<{
  grp: (typeof GROUP_HEADERS)[number]; items: CatalogMaterialItem[]; activeGroup: "all" | FxUiGroup;
  activeStack: FxStackEntry[]; disabled: boolean; onToggleEffect: (item: CatalogMaterialItem) => void;
  onPreviewEffect?: (item: CatalogMaterialItem) => void; onClearPreviewEffect?: () => void; onToggleStarPersonal?: (item: CatalogMaterialItem) => void;
}> = ({ grp, items, activeGroup, activeStack, disabled, onToggleEffect, onPreviewEffect, onClearPreviewEffect, onToggleStarPersonal }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const [expanded, setExpanded] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  if (items.length === 0) return null;
  const isMultiGroup = grp.group === "micro_interactions";
  const activeIdSet = new Set(activeStack.map((e) => e.fxId));
  const activeItems = items.filter((it) => activeIdSet.has(it.id));
  const inactiveItems = items.filter((it) => !activeIdSet.has(it.id));
  const orderedItems = activeItems.length > 0 ? [...activeItems, ...inactiveItems] : items;
  const previewCap = Math.max(INITIAL_BENTO_PREVIEW, activeItems.length);
  const showAllInGroup = activeGroup === grp.group || expanded || orderedItems.length <= previewCap;
  const visibleItems = showAllInGroup ? orderedItems : orderedItems.slice(0, previewCap);
  const activeInGroupCount = activeItems.length;
  const isBodyVisible = activeGroup === grp.group || !collapsed;
  return (
    <div
      data-testid={`uep-fx-group-${grp.group}`}
      style={{
        display: "flex", flexDirection: "column", gap: "6px", padding: "6px",
        borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)",
        backgroundColor: "var(--bg-surface)", minWidth: 0,
      }}
    >
      <button
        type="button"
        data-testid={`uep-fx-bento-toggle-${grp.group}`}
        aria-expanded={isBodyVisible}
        onClick={() => setCollapsed((v) => !v)}
        style={{ width: "100%", padding: 0, border: "none", background: "transparent", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", minWidth: 0, textAlign: "left" }}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: "4px", minWidth: 0, flex: 1 }}>
          <BrandIcon name={isBodyVisible ? "chevron-down" : "chevron-right"} size={ICON_XXS} strokeWidth={ICON_STROKE_WIDTH} color="var(--text-muted)" style={{ flexShrink: 0 }} />
          <span style={{ fontSize: "10.5px", fontWeight: TITLE_FONT_WEIGHT, color: "var(--text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {`${t(grp.key, grp.fallback)} (${formatNumber(items.length)})`}
          </span>
          {activeInGroupCount > 0 && (
            <span data-testid={`uep-fx-group-active-${grp.group}`} style={{ flexShrink: 0, padding: "0 5px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", fontSize: "9px", fontWeight: COMPACT_COUNT_WEIGHT }}>
              {formatNumber(activeInGroupCount)}
            </span>
          )}
        </span>
        <span
          data-testid={`uep-fx-group-rule-${grp.group}`}
          style={{ flexShrink: 0, whiteSpace: "nowrap", fontSize: "9.5px", fontWeight: TITLE_FONT_WEIGHT, padding: "1px 6px", borderRadius: "var(--radius-pill)", border: `1px solid ${isMultiGroup ? "var(--action-primary)" : "var(--border-subtle)"}`, backgroundColor: isMultiGroup ? "var(--bg-selected)" : "var(--bg-subtle)", color: isMultiGroup ? "var(--action-primary)" : "var(--text-muted)" }}
        >
          {resolveConciseRuleLabel(grp, t)}
        </span>
      </button>
      {isBodyVisible && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "6px" }}>
            {visibleItems.map((item) => <FxCardRow key={item.id} item={item} actionState={resolveFxCardActionState(item, activeStack)} disabled={disabled} onToggleEffect={onToggleEffect} onPreviewEffect={onPreviewEffect} onClearPreviewEffect={onClearPreviewEffect} onToggleStarPersonal={onToggleStarPersonal} />)}
          </div>
          {activeGroup === "all" && items.length > INITIAL_BENTO_PREVIEW && (
            <button
              type="button"
              data-testid={`uep-fx-expand-${grp.group}`}
              onClick={() => setExpanded((v) => !v)}
              style={{ ...MINI_BTN, width: "100%", justifyContent: "center", height: "22px", fontSize: "10px", color: "var(--action-primary)", backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
            >
              {expanded
                ? t("editPlane.fx.collapseGroup", "Thu gọn")
                : t("editPlane.fx.expandAllCount", "Xem tất cả ({{count}})").replace("{{count}}", formatNumber(items.length))}
            </button>
          )}
        </>
      )}
    </div>
  );
};
