// @story 17.2
// @implements AC-01, AC-03, AC-04 (Tab 2: Composable 5-Channel Multi-FX, 24 MIT Micro-Interactions & Surface × Component Dual Filter)
import React, { useMemo, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import {
  DEFAULT_MASTER_FX_CATALOG,
  resolveFxCardActionState,
  type CatalogMaterialItem,
  type ComponentArchetype,
  type EditPlaneSurface,
  type FxCardActionState,
  type FxChannel,
  type FxEasingPreset,
  type FxSpeedPreset,
  type FxStackEntry,
  type FxStaggerDelay,
  type FxUiGroup,
} from "../../../lib/validations/material-vault";

import { FX_STAGE_CSS, FxVisualStage } from "./FxVisualStage";

type FxScopeTab = "project" | "customized" | "personal";

export const FX_RECIPES: ReadonlyArray<{ id: string; key: string; fallback: string; fxIds: readonly string[] }> = [
  { id: "minimal-office", key: "editPlane.fx.recipe.office", fallback: "Tinh gọn công sở", fxIds: ["reveal", "hover-lift"] },
  { id: "deck-spotlight", key: "editPlane.fx.recipe.spotlight", fallback: "Trình chiếu nổi bật", fxIds: ["reveal-left", "spotlight", "micro-odometer-number-roll"] },
  { id: "modern-3d", key: "editPlane.fx.recipe.modern3d", fallback: "Hiện đại 3D", fxIds: ["scale-in", "tilt-3d", "aurora"] },
  { id: "static-clean", key: "editPlane.fx.recipe.staticClean", fallback: "Tối giản tĩnh", fxIds: [] },
];

const SPEED_OPTIONS: readonly { ms: FxSpeedPreset; key: string; fallback: string }[] = [
  { ms: 180, key: "editPlane.fx.speedFast", fallback: "Nhanh" },
  { ms: 480, key: "editPlane.fx.speedStandard", fallback: "Chuẩn" },
  { ms: 700, key: "editPlane.fx.speedSmooth", fallback: "Mượt" },
];
const STAGGER_OPTIONS: readonly FxStaggerDelay[] = [0, 60, 120, 240];
const EASING_OPTIONS: readonly { val: FxEasingPreset; key: string; fallback: string }[] = [
  { val: "snappy", key: "editPlane.fx.easeSnappy", fallback: "Snappy" },
  { val: "spring", key: "editPlane.fx.easeSpring", fallback: "Spring" },
  { val: "cinematic", key: "editPlane.fx.easeCinematic", fallback: "Cinematic" },
];
const CHANNEL_LABELS: Record<FxChannel, [string, string]> = {
  entrance: ["editPlane.fx.channel.entrance", "Xuất hiện"],
  hover: ["editPlane.fx.channel.hover", "Hover"],
  ambient_particles_3d: ["editPlane.fx.channel.ambient", "Nền/Hạt"],
  border_glow: ["editPlane.fx.channel.border", "Viền"],
  data_interactive: ["editPlane.fx.channel.data", "Tương tác"],
  combo: ["editPlane.fx.channel.combo", "Tổ hợp"],
};
const GROUP_HEADERS: readonly {
  group: FxUiGroup;
  key: string;
  shortKey: string;
  shortFallback: string;
  fallback: string;
  ruleKey: string;
  ruleFallback: string;
}[] = [
  { group: "entrance_scroll", key: "editPlane.fx.group.entrance", shortKey: "editPlane.fx.groupShort.entrance", shortFallback: "1. Xuất hiện", fallback: "1. Xuất hiện & Cuộn trang", ruleKey: "editPlane.fx.ruleSingle", ruleFallback: "Chọn 1" },
  { group: "hover_pointer", key: "editPlane.fx.group.hover", shortKey: "editPlane.fx.groupShort.hover", shortFallback: "2. Rê chuột", fallback: "2. Rê chuột & Ánh sáng", ruleKey: "editPlane.fx.ruleSinglePerChannel", ruleFallback: "Chọn 1/kênh (Rê chuột + Viền)" },
  { group: "ambient_particles_3d", key: "editPlane.fx.group.ambient", shortKey: "editPlane.fx.groupShort.ambient", shortFallback: "3. Hạt & 3D", fallback: "3. Hạt, Không gian & 3D", ruleKey: "editPlane.fx.ruleSingle", ruleFallback: "Chọn 1" },
  { group: "micro_interactions", key: "editPlane.fx.group.micro", shortKey: "editPlane.fx.groupShort.micro", shortFallback: "4. Vi mô (MIT)", fallback: "4. Phản hồi Tương tác Vi mô (MIT)", ruleKey: "editPlane.fx.ruleMulti", ruleFallback: "Kết hợp nhiều (tối đa 3)" },
];

export const FX_VI_TITLES: Readonly<Record<string, { label: string; desc: string }>> = {
  "reveal": { label: "Hiện mượt", desc: "Lên sáng êm dịu" },
  "reveal-up": { label: "Trượt lên", desc: "Nổi dần từ dưới" },
  "reveal-left": { label: "Trượt từ trái", desc: "Lướt nhẹ sang phải" },
  "reveal-right": { label: "Trượt từ phải", desc: "Lướt nhẹ sang trái" },
  "scale-in": { label: "Phóng nhẹ", desc: "Nở kích thước gọn" },
  "stagger": { label: "Nối tiếp nhau", desc: "Xuất hiện theo nhịp" },
  "blur-fade-in": { label: "Làm nét dần", desc: "Mờ sang rõ dịu mắt" },
  "clip-wipe-x": { label: "Quét mở ngang", desc: "Lộ diện theo vệt quét" },
  "parallax": { label: "Chiều sâu tầng", desc: "Tách lớp khi cuộn" },
  "hover-lift": { label: "Nâng thẻ nhẹ", desc: "Nhấc khối khi rê chuột" },
  "tilt": { label: "Nghiêng nhẹ", desc: "Nghiêng phản hồi con trỏ" },
  "tilt-3d": { label: "Nghiêng 3D ánh lóa", desc: "Xoay 3D theo con trỏ" },
  "magnetic": { label: "Hút nam châm", desc: "Nghiêng nhẹ về phía trỏ" },
  "spotlight": { label: "Đèn rọi điểm", desc: "Tỏa sáng theo chuột" },
  "glow-border": { label: "Viền phát sáng", desc: "Nhịp sáng nhẹ viền" },
  "border-beam": { label: "Quét ánh viền", desc: "Vệt sáng chạy quanh khung" },
  "shimmer-sweep": { label: "Quét sáng chéo", desc: "Ánh lướt qua bề mặt" },
  "glass-refract": { label: "Ánh kính mờ", desc: "Lấp lánh bề mặt kính" },
  "aurora": { label: "Sóng cực quang", desc: "Nền chuyển sắc dịu" },
  "mesh-gradient-drift": { label: "Lưới sắc trôi chậm", desc: "Nền chuyển sắc tự nhiên" },
  "particles": { label: "Hạt sáng nổi", desc: "Chuyển động hạt nhẹ" },
  "beam": { label: "Tia sáng lướt", desc: "Vệt sáng quét ngang" },
  "constellation": { label: "Chòm sao kết nối", desc: "Mạng lưới điểm sáng" },
  "dot-grid-pulse": { label: "Lưới hạt sao", desc: "Điểm sáng chiều sâu" },
  "orbital-ring": { label: "Vòng quỹ đạo", desc: "Vòng sáng quay chậm" },
  "micro-ripple-confirm": { label: "Gợn sóng chạm", desc: "Phản hồi khi nhấn nút" },
  "micro-odometer-number-roll": { label: "Nhảy số KPI", desc: "Đếm số liệu tăng dần" },
  "micro-toast-stack-glide": { label: "Bật thông báo", desc: "Nảy gọn báo kết quả" },
  "micro-text-shimmer": { label: "Sóng chữ trạng thái", desc: "Nhấp nháy nhẹ lúc tải" },
};

export function resolveFriendlyFxLabels(item: CatalogMaterialItem, t: (k: string, d?: string) => string): { title: string; desc: string } {
  const curated = FX_VI_TITLES[item.id];
  if (curated) {
    return {
      title: t(`editPlane.fx.item.${item.id}.title`, curated.label),
      desc: t(`editPlane.fx.item.${item.id}.desc`, curated.desc),
    };
  }
  const readable = (item.title || item.id).replace(/[-_]+/g, " ");
  const fallbackDesc = GROUP_HEADERS.find((g) => g.group === item.uiGroup)?.shortFallback ?? "Hiệu ứng trực quan";
  return {
    title: item.titleKey ? t(item.titleKey, readable) : readable,
    desc: fallbackDesc,
  };
}

function pickBalancedProjectFx(
  catalogPool: readonly CatalogMaterialItem[],
  surface: EditPlaneSurface,
  archetype: ComponentArchetype,
): CatalogMaterialItem[] {
  const contextual = filterEffectsDualDimension({ items: catalogPool, surface, archetype, showAll: false });
  const surfaceOnly = filterEffectsDualDimension({ items: catalogPool, surface, archetype, showAll: true });
  const result: CatalogMaterialItem[] = [];
  for (const grp of GROUP_HEADERS) {
    const picked = contextual.filter((it) => it.uiGroup === grp.group).slice(0, 4);
    result.push(...(picked.length > 0 ? picked : surfaceOnly.filter((it) => it.uiGroup === grp.group).slice(0, 4)));
  }
  return result.length > 0 ? result : [...catalogPool.slice(0, 12)];
}

export interface UnifiedEditPlaneEffectsTabProps {
  surface: EditPlaneSurface;
  archetype: ComponentArchetype;
  disabled?: boolean;
  activeStack: FxStackEntry[];
  hasUnsavedCombo: boolean;
  speedMs: FxSpeedPreset;
  staggerDelayMs: FxStaggerDelay;
  easingPreset: FxEasingPreset;
  projectMaterials?: CatalogMaterialItem[];
  customizedKit?: CatalogMaterialItem[];
  userGlobalMaterials?: CatalogMaterialItem[];
  masterCatalog?: readonly CatalogMaterialItem[];
  onToggleEffect: (item: CatalogMaterialItem) => void;
  onApplyRecipe?: (items: CatalogMaterialItem[]) => void;
  onPreviewEffect?: (item: CatalogMaterialItem) => void;
  onClearPreviewEffect?: () => void;
  onRemoveFxId?: (fxId: string) => void;
  onRemoveChannel: (channel: FxChannel) => void;
  onChangeSpeed: (ms: FxSpeedPreset) => void;
  onChangeStagger: (ms: FxStaggerDelay) => void;
  onChangeEasing: (preset: FxEasingPreset) => void;
  onReplay: () => void;
  onSaveCombo: () => void;
  onToggleStarPersonal?: (item: CatalogMaterialItem) => void;
  onOpenShowroom: () => void;
}

const MINI_BTN: React.CSSProperties = {
  height: "24px", padding: "0 7px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)", fontSize: "10.5px",
  display: "inline-flex", alignItems: "center", gap: "4px", cursor: "pointer",
};

export function filterEffectsDualDimension(opts: {
  items: readonly CatalogMaterialItem[];
  surface: EditPlaneSurface;
  archetype: ComponentArchetype;
  showAll: boolean;
}): CatalogMaterialItem[] {
  const { items, surface, archetype, showAll } = opts;
  return items.filter((item) => {
    const surfaceOk = item.allowedSurfaces.length === 0 || item.allowedSurfaces.includes(surface);
    if (!surfaceOk) return false;
    return showAll || item.allowedContexts.length === 0 || item.allowedContexts.includes(archetype);
  });
}

const FxTimingControlsRow: React.FC<{
  activeCount: number;
  hasUnsavedCombo: boolean;
  disabled: boolean;
  speedMs: FxSpeedPreset;
  staggerDelayMs: FxStaggerDelay;
  easingPreset: FxEasingPreset;
  onChangeSpeed: (ms: FxSpeedPreset) => void;
  onChangeStagger: (ms: FxStaggerDelay) => void;
  onChangeEasing: (preset: FxEasingPreset) => void;
  onReplay: () => void;
  onSaveCombo: () => void;
}> = (p) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const saveDisabled = p.disabled || p.activeCount < 2 || !p.hasUnsavedCombo;
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", alignItems: "center" }}>
      <select aria-label={t("editPlane.fx.speedLabel", "Tốc độ")} disabled={p.disabled} value={p.speedMs} onChange={(e) => p.onChangeSpeed(Number(e.target.value) as FxSpeedPreset)} style={MINI_BTN}>
        {SPEED_OPTIONS.map((s) => <option key={s.ms} value={s.ms}>{`${formatNumber(s.ms)}ms · ${t(s.key, s.fallback)}`}</option>)}
      </select>
      <select aria-label={t("editPlane.fx.staggerLabel", "Độ trễ Stagger")} data-testid="uep-stagger-delay-select" disabled={p.disabled} value={p.staggerDelayMs} onChange={(e) => p.onChangeStagger(Number(e.target.value) as FxStaggerDelay)} style={MINI_BTN}>
        {STAGGER_OPTIONS.map((ms) => <option key={ms} value={ms}>{`Stagger ${formatNumber(ms)}ms`}</option>)}
      </select>
      <select aria-label={t("editPlane.fx.easingLabel", "Độ mượt Easing")} disabled={p.disabled} value={p.easingPreset} onChange={(e) => p.onChangeEasing(e.target.value as FxEasingPreset)} style={MINI_BTN}>
        {EASING_OPTIONS.map((e) => <option key={e.val} value={e.val}>{t(e.key, e.fallback)}</option>)}
      </select>
      <button type="button" disabled={p.disabled || p.activeCount === 0} data-testid="uep-replay-fx-btn" onClick={p.onReplay} style={MINI_BTN}>
        <BrandIcon name="play" size={11} strokeWidth={1.85} color="currentColor" />
        <span>{t("editPlane.fx.replayBtn", "Chạy thử")}</span>
      </button>
      <button type="button" disabled={saveDisabled} data-testid="uep-save-fx-combo-btn" title={saveDisabled ? t("editPlane.fx.saveComboDisabledTip", "Hãy kết hợp từ 2 hiệu ứng mới trở lên để lưu thành tổ hợp") : t("editPlane.fx.saveComboTip", "Lưu tổ hợp hiệu ứng này vào Kho Dự án")} onClick={p.onSaveCombo} style={{ ...MINI_BTN, opacity: saveDisabled ? 0.45 : 1, cursor: saveDisabled ? "not-allowed" : "pointer" }}>
        <span>{t("editPlane.fx.saveComboBtn", "Lưu Tổ Hợp")}</span>
      </button>
    </div>
  );
};

const ActiveFxStackPanel: React.FC<{
  p: UnifiedEditPlaneEffectsTabProps;
  disabled: boolean;
}> = ({ p, disabled }) => {
  const { t } = useTranslation();
  return (
    <div data-testid="uep-active-fx-stack" style={{ padding: "8px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-surface)", display: "flex", flexDirection: "column", gap: "6px" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", alignItems: "center" }}>
        {p.activeStack.length === 0 ? (
          <span style={{ fontSize: "10.5px", color: "var(--text-muted)" }}>{t("editPlane.fx.emptyStack", "Chưa kết hợp hiệu ứng nào trên khối này.")}</span>
        ) : (
          p.activeStack.map((entry) => {
            const [chKey, chFallback] = CHANNEL_LABELS[entry.channel];
            return (
              <span key={`${entry.channel}-${entry.fxId}`} data-testid={`uep-active-fx-chip-${entry.fxId}`} style={{ display: "inline-flex", alignItems: "center", gap: "4px", padding: "2px 6px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-selected)", border: "1px solid var(--action-primary)", fontSize: "10px", color: "var(--text-primary)" }}>
                <span>{`${t(chKey, chFallback)}: ${entry.fxId}`}</span>
                <button type="button" disabled={disabled} aria-label={t("editPlane.fx.removeChannel", "Gỡ hiệu ứng")} onClick={() => (p.onRemoveFxId ? p.onRemoveFxId(entry.fxId) : p.onRemoveChannel(entry.channel))} style={{ border: "none", background: "transparent", color: "var(--text-secondary)", cursor: "pointer", padding: 0, display: "inline-flex", alignItems: "center" }}>
                  <BrandIcon name="close" size={10} strokeWidth={1.85} color="currentColor" />
                </button>
              </span>
            );
          })
        )}
      </div>
      <FxTimingControlsRow activeCount={p.activeStack.length} hasUnsavedCombo={p.hasUnsavedCombo} disabled={disabled} speedMs={p.speedMs} staggerDelayMs={p.staggerDelayMs} easingPreset={p.easingPreset} onChangeSpeed={p.onChangeSpeed} onChangeStagger={p.onChangeStagger} onChangeEasing={p.onChangeEasing} onReplay={p.onReplay} onSaveCombo={p.onSaveCombo} />
    </div>
  );
};

function resolveTogglePresentation(action: FxCardActionState, t: (k: string, d?: string, vars?: Record<string, string>) => string) {
  if (action.kind === "active") {
    return { label: t("editPlane.fx.activeBtn", "Đang bật"), tip: undefined, borderColor: "var(--action-primary)", bg: "var(--action-primary)", fg: "var(--action-primary-fg)", blocked: false };
  }
  if (action.kind === "replace") {
    return {
      label: t("editPlane.fx.replaceBtn", "Thay thế"),
      tip: t("editPlane.fx.replaceTip", "Chọn hiệu ứng này sẽ thay thế {{current}} trong cùng kênh", { current: action.replacedEntry?.fxId ?? "" }),
      borderColor: "var(--state-warning)",
      bg: "var(--bg-workspace)",
      fg: "var(--state-warning)",
      blocked: false,
    };
  }
  if (action.kind === "limit") {
    return {
      label: t("editPlane.fx.limitBtn", "Đã đủ 3"),
      tip: t("editPlane.fx.limitTip", "Tối đa 3 hiệu ứng vi mô kết hợp trên cùng một khối"),
      borderColor: "var(--border-default)",
      bg: "var(--bg-workspace)",
      fg: "var(--text-muted)",
      blocked: true,
    };
  }
  if (action.kind === "select") {
    return { label: t("editPlane.fx.selectBtn", "Chọn"), tip: undefined, borderColor: "var(--border-default)", bg: "var(--bg-workspace)", fg: "var(--text-primary)", blocked: false };
  }
  return { label: t("editPlane.fx.combineBtn", "+ Kết hợp"), tip: undefined, borderColor: "var(--border-default)", bg: "var(--bg-workspace)", fg: "var(--text-primary)", blocked: false };
}

const FxCardRow: React.FC<{
  item: CatalogMaterialItem;
  actionState: FxCardActionState;
  disabled: boolean;
  onToggleEffect: (item: CatalogMaterialItem) => void;
  onPreviewEffect?: (item: CatalogMaterialItem) => void;
  onClearPreviewEffect?: () => void;
  onToggleStarPersonal?: (item: CatalogMaterialItem) => void;
}> = ({ item, actionState, disabled, onToggleEffect, onPreviewEffect, onClearPreviewEffect, onToggleStarPersonal }) => {
  const { t } = useTranslation();
  const labels = resolveFriendlyFxLabels(item, t);
  const isActive = actionState.kind === "active";
  const toggleUi = resolveTogglePresentation(actionState, t);
  const isBlocked = disabled || toggleUi.blocked;
  return (
    <div
      className="cowok-fx-card"
      data-active={isActive ? "true" : "false"}
      data-testid={`uep-fx-card-${item.id}`}
      onMouseEnter={() => { if (!disabled) onPreviewEffect?.(item); }}
      onMouseLeave={() => { if (!disabled) onClearPreviewEffect?.(); }}
      style={{ padding: "6px", borderRadius: "var(--radius-sm)", border: isActive ? "1.5px solid var(--action-primary)" : "1px solid var(--border-subtle)", backgroundColor: isActive ? "var(--bg-selected)" : "var(--bg-surface)", display: "flex", flexDirection: "column", justifyContent: "space-between", gap: "6px" }}
    >
      <FxVisualStage item={item} isActive={isActive} />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "4px", minWidth: 0 }}>
        <span style={{ fontSize: "11px", fontWeight: 600, color: "var(--text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{labels.title}</span>
        <button type="button" data-testid={`uep-fx-info-${item.id}`} title={labels.desc} aria-label={labels.desc} style={{ width: "16px", height: "16px", padding: 0, flexShrink: 0, borderRadius: "var(--radius-pill)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", color: "var(--text-muted)", cursor: "help", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
          <BrandIcon name="info" size={10} strokeWidth={1.85} color="currentColor" />
        </button>
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "4px" }}>
        {onToggleStarPersonal ? (
          <button type="button" disabled={disabled} aria-label={t("editPlane.fx.starPersonal", "Lưu vào kho Cá nhân")} title={t("editPlane.fx.starPersonal", "Lưu vào kho Cá nhân")} onClick={() => onToggleStarPersonal(item)} style={{ ...MINI_BTN, height: "22px", padding: "0 5px" }}>
            <BrandIcon name={item.isStarred ? "pinned" : "pin"} size={11} strokeWidth={1.85} color={item.isStarred ? "var(--action-primary)" : "currentColor"} />
          </button>
        ) : <span />}
        <button type="button" disabled={isBlocked} data-testid={`uep-fx-toggle-${item.id}`} data-fx-action={actionState.kind} aria-pressed={isActive} title={toggleUi.tip} onClick={() => onToggleEffect(item)} style={{ ...MINI_BTN, height: "22px", borderColor: toggleUi.borderColor, backgroundColor: toggleUi.bg, color: toggleUi.fg, opacity: isBlocked ? 0.48 : 1, cursor: isBlocked ? "not-allowed" : "pointer" }}>
          {toggleUi.label}
        </button>
      </div>
    </div>
  );
};

const FxRecipesStrip: React.FC<{
  catalogPool: readonly CatalogMaterialItem[];
  disabled: boolean;
  onApplyRecipe?: (items: CatalogMaterialItem[]) => void;
}> = ({ catalogPool, disabled, onApplyRecipe }) => {
  const { t } = useTranslation();
  if (!onApplyRecipe) return null;
  const pickItems = (ids: readonly string[]) =>
    ids.map((id) => catalogPool.find((c) => c.id === id)).filter((c): c is CatalogMaterialItem => Boolean(c));
  return (
    <div data-testid="uep-fx-recipes-strip" style={{ display: "flex", flexDirection: "column", gap: "4px", padding: "6px 8px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-surface)" }}>
      <span style={{ fontSize: "10px", fontWeight: 600, color: "var(--text-muted)" }}>{t("editPlane.fx.recipesTitle", "Bộ công thức nhanh 1 chạm")}</span>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
        {FX_RECIPES.map((rec) => (
          <button key={rec.id} type="button" disabled={disabled} data-testid={`uep-fx-recipe-${rec.id}`} onClick={() => onApplyRecipe(pickItems(rec.fxIds))} style={{ ...MINI_BTN, height: "22px", fontSize: "10px" }}>
            {t(rec.key, rec.fallback)}
          </button>
        ))}
      </div>
    </div>
  );
};

const FxScopeAndFilterHeader: React.FC<{
  surface: EditPlaneSurface;
  archetype: ComponentArchetype;
  showAllContexts: boolean;
  scopeTab: FxScopeTab;
  activeGroup: "all" | FxUiGroup;
  catalogCount: number;
  onToggleShowAll: (v: boolean) => void;
  onSelectScope: (s: FxScopeTab) => void;
  onSelectGroup: (g: "all" | FxUiGroup) => void;
  onOpenShowroom: () => void;
}> = (p) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <>
      <div data-testid="uep-fx-context-filter" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", flexWrap: "wrap", fontSize: "10.5px", color: "var(--text-secondary)" }}>
        <span>{t("editPlane.fx.dualFilterBadge", "Lọc cho: {{surface}} · {{archetype}}", { surface: p.surface === "slide-deck" ? t("editPlane.surface.slide", "Slide 16:9") : t("editPlane.surface.app", "App/Web"), archetype: p.archetype })}</span>
        <label style={{ display: "inline-flex", alignItems: "center", gap: "4px", cursor: "pointer" }}>
          <input type="checkbox" data-testid="uep-fx-show-all-toggle" checked={p.showAllContexts} onChange={(e) => p.onToggleShowAll(e.target.checked)} />
          <span>{t("editPlane.fx.showAllContexts", "Hiện tất cả")}</span>
        </label>
      </div>
      <div role="tablist" style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
        {([["project", t("editPlane.scope.project", "Dự án")], ["customized", t("editPlane.scope.customized", "Tinh chỉnh")], ["personal", t("editPlane.scope.personal", "Cá nhân")]] as const).map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={p.scopeTab === key} data-testid={`uep-fx-scope-${key}`} onClick={() => p.onSelectScope(key)} style={{ ...MINI_BTN, backgroundColor: p.scopeTab === key ? "var(--bg-selected)" : "var(--bg-workspace)", color: p.scopeTab === key ? "var(--action-primary)" : "var(--text-secondary)" }}>{label}</button>
        ))}
        <button type="button" data-testid="uep-open-fx-showroom-btn" onClick={p.onOpenShowroom} style={{ ...MINI_BTN, marginLeft: "auto", color: "var(--action-primary)" }}>
          <span>{t("editPlane.fx.openShowroom", "Tầng 2: Kho đầy đủ")}</span>
          <span>({formatNumber(p.catalogCount)}+)</span>
        </button>
      </div>
      <div data-testid="uep-fx-group-filter-bar" style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
        <button type="button" data-testid="uep-fx-group-filter-all" aria-pressed={p.activeGroup === "all"} onClick={() => p.onSelectGroup("all")} style={{ ...MINI_BTN, height: "21px", fontSize: "10px", backgroundColor: p.activeGroup === "all" ? "var(--bg-selected)" : "var(--bg-workspace)", color: p.activeGroup === "all" ? "var(--action-primary)" : "var(--text-secondary)" }}>{t("editPlane.fx.groupAll", "Tất cả (4 nhóm)")}</button>
        {GROUP_HEADERS.map((grp) => (
          <button key={grp.group} type="button" data-testid={`uep-fx-group-filter-${grp.group}`} aria-pressed={p.activeGroup === grp.group} onClick={() => p.onSelectGroup(grp.group)} style={{ ...MINI_BTN, height: "21px", fontSize: "10px", backgroundColor: p.activeGroup === grp.group ? "var(--bg-selected)" : "var(--bg-workspace)", color: p.activeGroup === grp.group ? "var(--action-primary)" : "var(--text-secondary)" }}>
            {t(grp.shortKey, grp.shortFallback)}
          </button>
        ))}
      </div>
    </>
  );
};

export const UnifiedEditPlaneEffectsTab: React.FC<UnifiedEditPlaneEffectsTabProps> = (p) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const [scopeTab, setScopeTab] = useState<FxScopeTab>("customized");
  const [activeGroup, setActiveGroup] = useState<"all" | FxUiGroup>("all");
  const [showAllContexts, setShowAllContexts] = useState(false);
  const catalogPool = p.masterCatalog ?? DEFAULT_MASTER_FX_CATALOG;

  const scopedItems = useMemo(() => {
    const scopeMap: Record<FxScopeTab, readonly CatalogMaterialItem[]> = {
      project: p.projectMaterials?.length ? p.projectMaterials : pickBalancedProjectFx(catalogPool, p.surface, p.archetype),
      personal: p.userGlobalMaterials ?? [],
      customized: p.customizedKit?.length ? p.customizedKit : catalogPool,
    };
    return filterEffectsDualDimension({ items: scopeMap[scopeTab], surface: p.surface, archetype: p.archetype, showAll: showAllContexts });
  }, [catalogPool, p.archetype, p.customizedKit, p.projectMaterials, p.surface, p.userGlobalMaterials, scopeTab, showAllContexts]);

  const visibleGroups = activeGroup === "all" ? GROUP_HEADERS : GROUP_HEADERS.filter((g) => g.group === activeGroup);
  return (
    <div data-testid="uep-effects-tab-body" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
      <style>{FX_STAGE_CSS}</style>
      <ActiveFxStackPanel p={p} disabled={Boolean(p.disabled)} />
      <FxRecipesStrip catalogPool={catalogPool} disabled={Boolean(p.disabled)} onApplyRecipe={p.onApplyRecipe} />
      <FxScopeAndFilterHeader surface={p.surface} archetype={p.archetype} showAllContexts={showAllContexts} scopeTab={scopeTab} activeGroup={activeGroup} catalogCount={catalogPool.length} onToggleShowAll={setShowAllContexts} onSelectScope={setScopeTab} onSelectGroup={setActiveGroup} onOpenShowroom={p.onOpenShowroom} />
      {visibleGroups.map((grp) => {
        const items = scopedItems.filter((it) => it.uiGroup === grp.group);
        if (items.length === 0) return null;
        const isMultiGroup = grp.group === "micro_interactions";
        return (
          <div key={grp.group} data-testid={`uep-fx-group-${grp.group}`} style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", flexWrap: "wrap" }}>
              <span style={{ fontSize: "10.5px", fontWeight: 600, color: "var(--text-secondary)" }}>{`${t(grp.key, grp.fallback)} (${formatNumber(items.length)})`}</span>
              <span data-testid={`uep-fx-group-rule-${grp.group}`} style={{ fontSize: "9.5px", fontWeight: 600, padding: "1px 6px", borderRadius: "var(--radius-pill)", border: `1px solid ${isMultiGroup ? "var(--action-primary)" : "var(--border-subtle)"}`, backgroundColor: isMultiGroup ? "var(--bg-selected)" : "var(--bg-subtle)", color: isMultiGroup ? "var(--action-primary)" : "var(--text-muted)" }}>
                {t(grp.ruleKey, grp.ruleFallback)}
              </span>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(136px, 1fr))", gap: "6px" }}>
              {items.slice(0, activeGroup === "all" ? 4 : 8).map((item) => <FxCardRow key={item.id} item={item} actionState={resolveFxCardActionState(item, p.activeStack)} disabled={Boolean(p.disabled)} onToggleEffect={p.onToggleEffect} onPreviewEffect={p.onPreviewEffect} onClearPreviewEffect={p.onClearPreviewEffect} onToggleStarPersonal={p.onToggleStarPersonal} />)}
            </div>
          </div>
        );
      })}
    </div>
  );
};
