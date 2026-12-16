// @story 17.2
// @implements AC-01, AC-03, AC-04
import React, { useEffect, useMemo, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type { CatalogMaterialItem, FxEasingPreset, FxSpeedPreset, FxStackEntry, FxStaggerDelay } from "../../../lib/validations/material-vault";
import { isWebGlShaderEffect, readCatalogStringField, resolveWebGlUniforms } from "../../../lib/validations/live-preview";
import {
  CHANNEL_LABELS, EASING_OPTIONS, ICON_STROKE_WIDTH, ICON_XS, ICON_XXS, MINI_BTN,
  SPEED_OPTIONS, STAGGER_OPTIONS, resolveEntryTitle, type UnifiedEditPlaneEffectsTabProps,
} from "./editPlaneEffectsConstants";
import { GpuStageWysiwygBanner, ParametricSlidersSection } from "./FxParametricSlidersSection";

const PERCENT_SCALE = 100;
const DISABLED_OPACITY = 0.45;
const BADGE_WEIGHT = 600;

const FxQuickActionBar: React.FC<{
  activeCount: number; hasUnsavedCombo: boolean; disabled: boolean; showAdvancedView: boolean;
  showHowItWorks: boolean; onReplay: () => void; onSaveCombo: () => void; onToggleAdvancedView: () => void; onToggleHowItWorks: () => void;
}> = (p) => {
  const { t } = useTranslation();
  const saveDisabled = p.disabled || p.activeCount < 2 || !p.hasUnsavedCombo;
  const helpTip = t("editPlane.fx.howItWorksTooltip", "Hướng dẫn phối hợp hiệu ứng");
  const saveTip = saveDisabled ? t("editPlane.fx.saveComboDisabledTip", "Hãy kết hợp từ 2 hiệu ứng mới trở lên để lưu thành tổ hợp") : t("editPlane.fx.saveComboTip", "Lưu tổ hợp hiệu ứng này vào Kho Dự án");
  const advStyle: React.CSSProperties = {
    ...MINI_BTN,
    backgroundColor: p.showAdvancedView ? "var(--bg-selected)" : "var(--bg-workspace)",
    color: p.showAdvancedView ? "var(--action-primary)" : "var(--text-secondary)",
    borderColor: p.showAdvancedView ? "var(--action-primary)" : "var(--border-default)",
  };
  return (
    <div style={{ display: "flex", flexWrap: "nowrap", gap: "4px", alignItems: "center", minWidth: 0 }}>
      <button type="button" disabled={p.disabled || p.activeCount === 0} data-testid="uep-replay-fx-btn" onClick={p.onReplay} style={{ ...MINI_BTN, padding: "0 6px", flexShrink: 0, whiteSpace: "nowrap" }}>
        <BrandIcon name="play" size={ICON_XS} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" />
        <span>{t("editPlane.fx.replayBtn", "Chạy thử")}</span>
      </button>
      <button type="button" disabled={saveDisabled} data-testid="uep-save-fx-combo-btn" title={saveTip} onClick={p.onSaveCombo} style={{ ...MINI_BTN, padding: "0 6px", flexShrink: 0, whiteSpace: "nowrap", opacity: saveDisabled ? DISABLED_OPACITY : 1, cursor: saveDisabled ? "not-allowed" : "pointer" }}>
        <span>{t("editPlane.fx.saveShortBtn", "Lưu")}</span>
      </button>
      <div style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: "4px", flexShrink: 0, minWidth: 0 }}>
        <button type="button" data-testid="uep-how-it-works-btn" aria-expanded={p.showHowItWorks} aria-label={helpTip} title={helpTip} onClick={p.onToggleHowItWorks} style={{ ...MINI_BTN, width: "24px", padding: 0, justifyContent: "center", flexShrink: 0, backgroundColor: p.showHowItWorks ? "var(--bg-selected)" : "var(--bg-workspace)", color: p.showHowItWorks ? "var(--action-primary)" : "var(--text-secondary)" }}>
          <BrandIcon name="info" size={ICON_XS} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" />
        </button>
        <button type="button" data-testid="uep-fx-advanced-toggle" aria-expanded={p.showAdvancedView} title={t("editPlane.fx.customizeAdvanced", "Tùy chỉnh nâng cao")} onClick={p.onToggleAdvancedView} style={{ ...advStyle, padding: "0 6px", whiteSpace: "nowrap", flexShrink: 0 }}>
          <BrandIcon name="sliders" size={ICON_XS} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" />
          <span>{t("editPlane.fx.advancedShortBtn", "Nâng cao")}</span>
          <BrandIcon name="chevron-down" size={ICON_XXS} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" style={{ transform: p.showAdvancedView ? "rotate(180deg)" : undefined }} />
        </button>
      </div>
    </div>
  );
};

const FxAdvancedTimingRow: React.FC<{
  disabled: boolean; speedMs: FxSpeedPreset; staggerDelayMs: FxStaggerDelay; easingPreset: FxEasingPreset;
  onChangeSpeed: (ms: FxSpeedPreset) => void; onChangeStagger: (ms: FxStaggerDelay) => void; onChangeEasing: (preset: FxEasingPreset) => void;
}> = (p) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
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
    </div>
  );
};

const ActiveFxStackChips: React.FC<{
  activeStack: FxStackEntry[]; catalogPool: readonly CatalogMaterialItem[]; primaryFxId?: string; disabled: boolean;
  onSelectFx: (fxId: string) => void; onRemoveEntry: (entry: FxStackEntry) => void;
}> = ({ activeStack, catalogPool, primaryFxId, disabled, onSelectFx, onRemoveEntry }) => {
  const { t } = useTranslation();
  if (activeStack.length === 0) {
    return <span style={{ fontSize: "10.5px", color: "var(--text-muted)" }}>{t("editPlane.fx.emptyStack", "Chưa kết hợp hiệu ứng nào trên khối này.")}</span>;
  }
  return (
    <>
      {activeStack.map((entry) => {
        const [chKey, chFallback] = CHANNEL_LABELS[entry.channel];
        const isSelected = primaryFxId === entry.fxId;
        const chipLabel = resolveEntryTitle(entry.fxId, catalogPool.find((c) => c.id === entry.fxId), t);
        return (
          <span key={`${entry.channel}-${entry.fxId}`} data-testid={`uep-active-fx-chip-${entry.fxId}`} style={{ display: "inline-flex", alignItems: "center", gap: "4px", padding: "2px 6px", borderRadius: "var(--radius-pill)", backgroundColor: isSelected ? "var(--bg-selected)" : "var(--bg-workspace)", border: isSelected ? "1px solid var(--action-primary)" : "1px solid var(--border-default)", fontSize: "10px", color: "var(--text-primary)" }}>
            <button type="button" data-testid={`uep-select-fx-target-${entry.fxId}`} onClick={() => onSelectFx(entry.fxId)} style={{ border: "none", background: "transparent", padding: 0, cursor: "pointer", font: "inherit", color: "inherit" }}>
              {`${t(chKey, chFallback)}: ${chipLabel}`}
            </button>
            <button type="button" disabled={disabled} aria-label={t("editPlane.fx.removeChannel", "Gỡ hiệu ứng")} onClick={() => onRemoveEntry(entry)} style={{ border: "none", background: "transparent", color: "var(--text-secondary)", cursor: "pointer", padding: 0, display: "inline-flex", alignItems: "center" }}>
              <BrandIcon name="close" size={ICON_XXS} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" />
            </button>
          </span>
        );
      })}
    </>
  );
};

const FxAdvancedControlsPanel: React.FC<{
  p: UnifiedEditPlaneEffectsTabProps; disabled: boolean; reducedMotionEmulated: boolean; effectiveScrubPct: number;
  scrubbedMs: number; ffKeyPrefix: string; primaryEntry?: FxStackEntry; primaryCatalogItem?: CatalogMaterialItem;
  onToggleReducedMotion: () => void; onScrubChange: (pct: number) => void;
  onParamChange: (fxId: string, over: Record<string, number>, cssVars: Record<string, string>) => void;
}> = ({ p, disabled, reducedMotionEmulated, effectiveScrubPct, scrubbedMs, ffKeyPrefix, primaryEntry, primaryCatalogItem, onToggleReducedMotion, onScrubChange, onParamChange }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <div data-testid="uep-fx-advanced-panel" style={{ display: "flex", flexDirection: "column", gap: "6px", borderTop: "1px solid var(--border-subtle)", paddingTop: "6px" }}>
      <FxAdvancedTimingRow disabled={disabled} speedMs={p.speedMs} staggerDelayMs={p.staggerDelayMs} easingPreset={p.easingPreset} onChangeSpeed={p.onChangeSpeed} onChangeStagger={p.onChangeStagger} onChangeEasing={p.onChangeEasing} />
      <button type="button" data-testid="toolbar-reduced-motion-btn" aria-pressed={reducedMotionEmulated} disabled={disabled} onClick={onToggleReducedMotion} style={{ ...MINI_BTN, justifyContent: "space-between", width: "100%", backgroundColor: reducedMotionEmulated ? "var(--bg-selected)" : "var(--bg-workspace)", borderColor: reducedMotionEmulated ? "var(--action-primary)" : "var(--border-default)", color: reducedMotionEmulated ? "var(--action-primary)" : "var(--text-secondary)" }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
          <BrandIcon name="eye" size={ICON_XS} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" />
          <span>{t("editPlane.fx.reducedMotionToggle", "Giả lập giảm chuyển động (A11y)")}</span>
        </span>
        <span style={{ fontSize: "9.5px", fontWeight: BADGE_WEIGHT }}>{reducedMotionEmulated ? t("common.on", "Bật") : t("common.off", "Tắt")}</span>
      </button>
      <label data-testid="uep-timeline-scrubber" style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "10px", color: "var(--text-secondary)", borderTop: "1px solid var(--border-subtle)", paddingTop: "5px" }}>
        <span style={{ whiteSpace: "nowrap" }}>{t("editPlane.fx.timelineScrubberLabel", "Kéo mốc nhịp")}</span>
        <input type="range" min={0} max={PERCENT_SCALE} step={1} value={effectiveScrubPct} disabled={disabled || p.activeStack.length === 0} data-testid="uep-timeline-scrubber-input" onChange={(e) => onScrubChange(Number(e.target.value))} style={{ flex: 1, accentColor: "var(--action-primary)", cursor: disabled || p.activeStack.length === 0 ? "not-allowed" : "pointer" }} />
        <span style={{ minWidth: "50px", textAlign: "right", fontFamily: "var(--font-mono)", fontVariantNumeric: "tabular-nums", color: "var(--text-primary)" }}>{`${formatNumber(scrubbedMs)}ms`}</span>
      </label>
      {primaryEntry && <ParametricSlidersSection key={`${ffKeyPrefix}:${primaryEntry.fxId}`} activeEntry={primaryEntry} catalogItem={primaryCatalogItem} disabled={disabled} onChangeParamOverride={onParamChange} />}
    </div>
  );
};

export const ActiveFxStackPanel: React.FC<{
  p: UnifiedEditPlaneEffectsTabProps; catalogPool: readonly CatalogMaterialItem[]; disabled: boolean;
  showHowItWorks: boolean; onToggleHowItWorks: () => void;
}> = ({ p, catalogPool, disabled, showHowItWorks, onToggleHowItWorks }) => {
  const [localScrubPct, setLocalScrubPct] = useState(0);
  const [selectedFxId, setSelectedFxId] = useState<string | null>(null);
  const [localOverrides, setLocalOverrides] = useState<Record<string, Record<string, number>>>({});
  const [showAdvancedView, setShowAdvancedView] = useState(false);
  const [reducedMotionEmulated, setReducedMotionEmulated] = useState(false);
  const effectiveScrubPct = p.scrubProgress ?? localScrubPct;
  const scrubbedMs = Math.round((effectiveScrubPct / PERCENT_SCALE) * (p.speedMs + p.staggerDelayMs));
  const ffKeyPrefix = p.elementFfId || "default";
  const primaryEntryRaw =
    (selectedFxId ? p.activeStack.find((e) => e.fxId === selectedFxId) : undefined) ??
    p.activeStack.find((e) => isWebGlShaderEffect(e.fxId, catalogPool.find((item) => item.id === e.fxId))) ??
    p.activeStack[0];
  const primaryEntry = primaryEntryRaw ? { ...primaryEntryRaw, over: primaryEntryRaw.over ?? localOverrides[`${ffKeyPrefix}:${primaryEntryRaw.fxId}`] } : undefined;
  const primaryCatalogItem = primaryEntry ? catalogPool.find((item) => item.id === primaryEntry.fxId) : undefined;
  const showWebGlStage = Boolean(primaryEntry && isWebGlShaderEffect(primaryEntry.fxId, primaryCatalogItem));
  const webglUniforms = useMemo(() => resolveWebGlUniforms(primaryEntry, primaryCatalogItem, p.speedMs), [p.speedMs, primaryCatalogItem, primaryEntry]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!showWebGlStage || !primaryEntry) {
      window.dispatchEvent(new CustomEvent("cowok:apply-webgl-stage-fx", { detail: { fxId: null } }));
      return;
    }
    window.dispatchEvent(new CustomEvent("cowok:apply-webgl-stage-fx", {
      detail: {
        fxId: primaryEntry.fxId,
        ffId: p.elementFfId,
        cssVars: primaryEntry.cssVars ?? {},
        fxStack: p.activeStack,
        uniforms: webglUniforms,
        glslFragment: readCatalogStringField(primaryCatalogItem, "glslFragment"),
        threeTslSnippet: readCatalogStringField(primaryCatalogItem, "threeTslSnippet"),
        activate3d: false,
      },
    }));
  }, [p.activeStack, p.elementFfId, primaryCatalogItem, primaryEntry, showWebGlStage, webglUniforms]);

  useEffect(() => () => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("cowok:apply-webgl-stage-fx", { detail: { fxId: null } }));
    }
  }, []);

  return (
    <div data-testid="uep-active-fx-stack" style={{ padding: "8px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-surface)", display: "flex", flexDirection: "column", gap: "6px" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", alignItems: "center" }}>
        <ActiveFxStackChips activeStack={p.activeStack} catalogPool={catalogPool} primaryFxId={primaryEntry?.fxId} disabled={disabled} onSelectFx={setSelectedFxId} onRemoveEntry={(entry) => (p.onRemoveFxId ? p.onRemoveFxId(entry.fxId) : p.onRemoveChannel(entry.channel))} />
      </div>
      <FxQuickActionBar activeCount={p.activeStack.length} hasUnsavedCombo={p.hasUnsavedCombo} disabled={disabled} showAdvancedView={showAdvancedView} showHowItWorks={showHowItWorks} onReplay={p.onReplay} onSaveCombo={p.onSaveCombo} onToggleAdvancedView={() => setShowAdvancedView((v) => !v)} onToggleHowItWorks={onToggleHowItWorks} />
      {showWebGlStage && primaryEntry && <GpuStageWysiwygBanner fxId={primaryEntry.fxId} elementFfId={p.elementFfId} cssVars={primaryEntry.cssVars ?? {}} uniforms={webglUniforms} glslFragment={readCatalogStringField(primaryCatalogItem, "glslFragment")} threeTslSnippet={readCatalogStringField(primaryCatalogItem, "threeTslSnippet")} />}
      {showAdvancedView && (
        <FxAdvancedControlsPanel
          p={p} disabled={disabled} reducedMotionEmulated={reducedMotionEmulated} effectiveScrubPct={effectiveScrubPct}
          scrubbedMs={scrubbedMs} ffKeyPrefix={ffKeyPrefix} primaryEntry={primaryEntry} primaryCatalogItem={primaryCatalogItem}
          onToggleReducedMotion={() => { const next = !reducedMotionEmulated; setReducedMotionEmulated(next); if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("cowok:reduced-motion-change", { detail: { enabled: next } })); }}
          onScrubChange={(pct) => { setLocalScrubPct(pct); p.onScrubTimeline?.(pct); }}
          onParamChange={(fxId, over, cssVars) => { setLocalOverrides((prev) => ({ ...prev, [`${ffKeyPrefix}:${fxId}`]: over })); p.onChangeParamOverride?.(fxId, over, cssVars); }}
        />
      )}
    </div>
  );
};
