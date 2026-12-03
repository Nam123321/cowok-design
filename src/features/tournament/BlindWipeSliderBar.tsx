// @story 10.3
// @implements AC-02 (Blind Wipe, Side-by-Side, 2x2 Grid & Onion-Skin Comparison Arena with 5-Icon Main Canvas Responsive Viewport Bar)
import React, { useEffect, useRef, useState } from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useFormatter } from "../../hooks/useFormatter";
import { useTranslation } from "../../hooks/useTranslation";
import type { ViewportPreset } from "../../lib/validations/screen-fixture";
import type { GeneratedVariant } from "../../lib/validations/tournament";
import {
  formatVariantDiversityBadge,
  normalizeTournamentViewport,
  type TournamentViewportMode,
} from "./useDesignTournament";

export type TournamentCompareMode = "wipe" | "side-by-side" | "grid" | "onion";

const DEFAULT_SPLIT_PERCENT = 50;
const MIN_SPLIT_PERCENT = 5;
const MAX_SPLIT_PERCENT = 95;
const PERCENT_MAX = 100;
const DEFAULT_ONION_OPACITY = 50;
const MIN_ONION_OPACITY = 0;
const DESKTOP_FRAME_WIDTH_PX = 1440;
const DESKTOP_FRAME_HEIGHT_PX = 900;
const TABLET_FRAME_WIDTH_PX = 768;
const TABLET_FRAME_HEIGHT_PX = 1024;
const FOLD_INNER_FRAME_WIDTH_PX = 712;
const FOLD_INNER_FRAME_HEIGHT_PX = 960;
const MOBILE_FRAME_WIDTH_PX = 390;
const MOBILE_FRAME_HEIGHT_PX = 844;
const FOLD_OUTER_FRAME_WIDTH_PX = 344;
const FOLD_OUTER_FRAME_HEIGHT_PX = 882;
const PREVIEW_MAX_HEIGHT_PX = 470;
const PREVIEW_MIN_HEIGHT_PX = 320;
const GRID_PREVIEW_MAX_HEIGHT_PX = 240;
const FALLBACK_STAGE_CONTAINER_WIDTH_PX = 760;
const WIPE_HANDLE_WIDTH_PX = 4;
const ICON_SIZE_SM = 13;
const ICON_STROKE_MONO = 1.85;
const FONT_MEDIUM = 500;
const FONT_SEMIBOLD = 600;
const Z_OVERLAY = 2;
const Z_HANDLE = 3;
const Z_PILL = 4;

interface ViewportPillOption {
  id: ViewportPreset;
  icon: "monitor" | "tablet" | "fold-inner" | "smartphone" | "fold-outer";
  testId: string;
  labelKey: string;
  labelFallback: string;
  widthPx: number;
}

const VIEWPORT_PILL_OPTIONS: ReadonlyArray<ViewportPillOption> = [
  { id: "desktop-1440", icon: "monitor", testId: "tournament-viewport-desktop", labelKey: "tournament.viewportDesktop", labelFallback: "Màn hình Desktop ({{width}}px)", widthPx: DESKTOP_FRAME_WIDTH_PX },
  { id: "tablet-768", icon: "tablet", testId: "tournament-viewport-tablet", labelKey: "tournament.viewportTablet", labelFallback: "Màn hình Tablet ({{width}}px)", widthPx: TABLET_FRAME_WIDTH_PX },
  { id: "fold-inner-712", icon: "fold-inner", testId: "tournament-viewport-fold-inner", labelKey: "tournament.viewportFoldInner", labelFallback: "Màn hình mở gập ({{width}}px)", widthPx: FOLD_INNER_FRAME_WIDTH_PX },
  { id: "mobile-390", icon: "smartphone", testId: "tournament-viewport-mobile", labelKey: "tournament.viewportMobile", labelFallback: "Màn hình Mobile ({{width}}px)", widthPx: MOBILE_FRAME_WIDTH_PX },
  { id: "fold-outer-344", icon: "fold-outer", testId: "tournament-viewport-fold-outer", labelKey: "tournament.viewportFoldOuter", labelFallback: "Màn hình ngoài gập ({{width}}px)", widthPx: FOLD_OUTER_FRAME_WIDTH_PX },
];

const COMPARE_MODE_OPTIONS: ReadonlyArray<{ id: TournamentCompareMode; testId: string; labelKey: string; labelFallback: string }> = [
  { id: "wipe", testId: "compare-mode-wipe", labelKey: "tournament.compareModeWipe", labelFallback: "Kéo rèm" },
  { id: "side-by-side", testId: "compare-mode-side-by-side", labelKey: "tournament.compareModeSideBySide", labelFallback: "Song song" },
  { id: "grid", testId: "compare-mode-grid", labelKey: "tournament.compareModeGrid", labelFallback: "Lưới 2×2" },
  { id: "onion", testId: "compare-mode-onion", labelKey: "tournament.compareModeOnion", labelFallback: "Chồng mờ" },
];

export interface BlindWipeSliderBarProps {
  leftVariant: GeneratedVariant;
  rightVariant: GeneratedVariant;
  viewportMode: TournamentViewportMode;
  onViewportModeChange: (mode: TournamentViewportMode) => void;
  allVariants: ReadonlyArray<GeneratedVariant>;
  onCompareVariantChange: (variantId: string) => void;
  onSelectVariant?: (variantId: string) => void;
}

const PILL_GROUP_STYLE: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", backgroundColor: "var(--bg-workspace)",
  border: "1px solid var(--border-default)", borderRadius: "var(--radius-xs)", padding: "2px", gap: "2px", flexWrap: "nowrap",
};
const LABEL_PILL_STYLE: React.CSSProperties = {
  position: "absolute", top: "10px", zIndex: Z_PILL, padding: "4px 10px", borderRadius: "999px",
  backgroundColor: "var(--bg-surface)", border: "1px solid var(--border-default)", color: "var(--text-primary)",
  fontSize: "11px", fontWeight: FONT_SEMIBOLD, boxShadow: "var(--shadow-sm)",
};
const STAGE_BOX_BASE: React.CSSProperties = {
  position: "relative", maxWidth: "100%", overflow: "hidden",
  borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-card)",
};

function wrapOpaquePreviewHtml(rawHtml: string): string {
  const baseStyle =
    "<style>html,body{margin:0;padding:0;min-height:100%;box-sizing:border-box;overflow-x:hidden;}</style>";
  if (rawHtml.toLowerCase().includes("<head>")) return rawHtml.replace(/<head>/i, `<head>${baseStyle}`);
  return `<!doctype html><html><head>${baseStyle}</head><body>${rawHtml}</body></html>`;
}

function resolveLogicalViewport(preset: ViewportPreset): { width: number; height: number } {
  if (preset === "tablet-768") return { width: TABLET_FRAME_WIDTH_PX, height: TABLET_FRAME_HEIGHT_PX };
  if (preset === "fold-inner-712") return { width: FOLD_INNER_FRAME_WIDTH_PX, height: FOLD_INNER_FRAME_HEIGHT_PX };
  if (preset === "mobile-390") return { width: MOBILE_FRAME_WIDTH_PX, height: MOBILE_FRAME_HEIGHT_PX };
  if (preset === "fold-outer-344") return { width: FOLD_OUTER_FRAME_WIDTH_PX, height: FOLD_OUTER_FRAME_HEIGHT_PX };
  return { width: DESKTOP_FRAME_WIDTH_PX, height: DESKTOP_FRAME_HEIGHT_PX };
}

function useContainerWidth(ref: React.RefObject<HTMLDivElement | null>, fallback = FALLBACK_STAGE_CONTAINER_WIDTH_PX): number {
  const [width, setWidth] = useState<number>(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const next = el.clientWidth;
      if (next > 0) setWidth(next);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const obs = new ResizeObserver(measure);
    obs.observe(el);
    return () => obs.disconnect();
  }, [ref]);
  return width;
}

function computeScaledGeometry(
  preset: ViewportPreset,
  containerWidth: number,
  maxHeight: number,
  minHeight: number
): { logicalWidth: number; logicalHeight: number; scale: number; boxWidth: number; boxHeight: number; zoomPercent: number } {
  const { width: logicalWidth, height: logicalHeight } = resolveLogicalViewport(preset);
  const safeContainer = Math.max(220, containerWidth);
  const scaleByWidth = Math.min(1, safeContainer / logicalWidth);
  const scaleByHeight = Math.min(1, maxHeight / logicalHeight);
  // On desktop/tablet wider than container, fit strictly to width so full 1440px desktop renders crisp and un-squished
  const scale = preset === "desktop-1440"
    ? Math.max(0.22, Math.min(1, safeContainer / logicalWidth))
    : Math.max(0.22, Math.min(scaleByWidth, scaleByHeight));
  const boxWidth = Math.round(logicalWidth * scale);
  const naturalHeight = Math.round(logicalHeight * scale);
  const boxHeight = Math.min(maxHeight, Math.max(minHeight, naturalHeight));
  return { logicalWidth, logicalHeight, scale, boxWidth, boxHeight, zoomPercent: Math.round(scale * PERCENT_MAX) };
}

const ScaledPreviewIframe: React.FC<{
  title: string;
  html: string;
  logicalWidth: number;
  logicalHeight: number;
  scale: number;
}> = ({ title, html, logicalWidth, logicalHeight, scale }) => (
  <iframe
    title={title}
    srcDoc={wrapOpaquePreviewHtml(html)}
    sandbox=""
    style={{
      position: "absolute",
      top: 0,
      left: 0,
      width: `${logicalWidth}px`,
      height: `${logicalHeight}px`,
      border: "none",
      backgroundColor: "var(--bg-card)",
      transform: `scale(${scale})`,
      transformOrigin: "top left",
    }}
  />
);

const ViewportPillBar: React.FC<{ activePreset: ViewportPreset; onChange: (mode: TournamentViewportMode) => void }> = ({
  activePreset,
  onChange,
}) => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatter();
  return (
    <div style={PILL_GROUP_STYLE} role="group" aria-label={t("tournament.viewportAria", "Chế độ khung nhìn")} data-testid="tournament-viewport-group">
      {VIEWPORT_PILL_OPTIONS.map((item) => {
        const active = activePreset === item.id;
        const label = t(item.labelKey, item.labelFallback, { width: formatNumber(item.widthPx) });
        return (
          <button
            key={item.id} type="button" data-testid={item.testId} aria-pressed={active} aria-label={label} title={label}
            onClick={() => onChange(item.id)}
            style={{
              width: "26px", height: "24px", padding: 0, border: "none", borderRadius: "var(--radius-xs)",
              backgroundColor: active ? "var(--bg-selected)" : "transparent", color: active ? "var(--action-primary)" : "var(--text-muted)",
              display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: "pointer",
            }}
          >
            <BrandIcon name={item.icon} size={ICON_SIZE_SM} strokeWidth={ICON_STROKE_MONO} color="currentColor" />
          </button>
        );
      })}
    </div>
  );
};

const CompareModeSwitcher: React.FC<{ mode: TournamentCompareMode; onChange: (next: TournamentCompareMode) => void }> = ({
  mode,
  onChange,
}) => {
  const { t } = useTranslation();
  return (
    <div role="group" aria-label={t("tournament.compareModeAria", "Chế độ so sánh giao diện")} data-testid="tournament-compare-mode-switcher" style={PILL_GROUP_STYLE}>
      {COMPARE_MODE_OPTIONS.map((opt) => {
        const active = mode === opt.id;
        return (
          <button
            key={opt.id} type="button" data-testid={opt.testId} aria-pressed={active} onClick={() => onChange(opt.id)}
            style={{
              height: "24px", padding: "0 8px", border: "none", borderRadius: "var(--radius-xs)",
              backgroundColor: active ? "var(--bg-selected)" : "transparent", color: active ? "var(--action-primary)" : "var(--text-muted)",
              fontSize: "11px", fontWeight: active ? FONT_SEMIBOLD : FONT_MEDIUM, cursor: "pointer", whiteSpace: "nowrap",
            }}
          >
            {t(opt.labelKey, opt.labelFallback)}
          </button>
        );
      })}
    </div>
  );
};

const ComparisonHeaderBar: React.FC<{
  compareMode: TournamentCompareMode;
  onCompareModeChange: (m: TournamentCompareMode) => void;
  compareChoices: ReadonlyArray<GeneratedVariant>;
  rightVariantId: string;
  onCompareVariantChange: (id: string) => void;
  activePreset: ViewportPreset;
  onViewportModeChange: (m: TournamentViewportMode) => void;
  scaleBadge: string;
}> = (p) => {
  const { t } = useTranslation();
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
      <CompareModeSwitcher mode={p.compareMode} onChange={p.onCompareModeChange} />
      <div style={{ display: "inline-flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
        <span
          data-testid="tournament-viewport-scale-pill"
          style={{
            padding: "2px 7px",
            borderRadius: "var(--radius-xs)",
            border: "1px solid var(--border-subtle)",
            backgroundColor: "var(--bg-workspace)",
            color: "var(--text-secondary)",
            fontSize: "10.5px",
            fontVariantNumeric: "tabular-nums",
            whiteSpace: "nowrap",
          }}
        >
          {p.scaleBadge}
        </span>
        {p.compareMode !== "grid" && p.compareChoices.length > 0 && (
          <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "11.5px", color: "var(--text-muted)" }}>
            <span>{t("tournament.compareAgainst", "So với")}:</span>
            <select
              data-testid="blind-wipe-compare-select" value={p.rightVariantId} onChange={(e) => p.onCompareVariantChange(e.target.value)}
              style={{ padding: "4px 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-card)", color: "var(--text-primary)", fontSize: "11.5px" }}
            >
              {p.compareChoices.map((v) => <option key={v.id} value={v.id}>{v.displayLabel}</option>)}
            </select>
          </label>
        )}
        <ViewportPillBar activePreset={p.activePreset} onChange={p.onViewportModeChange} />
      </div>
    </div>
  );
};

const WipeComparisonStage: React.FC<{
  leftVariant: GeneratedVariant;
  rightVariant: GeneratedVariant;
  geom: ReturnType<typeof computeScaledGeometry>;
  splitPercent: number;
  onSplitChange: (val: number) => void;
}> = ({ leftVariant, rightVariant, geom, splitPercent, onSplitChange }) => {
  const { t } = useTranslation();
  return (
    <>
      <div style={{ display: "flex", justifyContent: "center", width: "100%" }}>
        <div data-testid="blind-wipe-stage" data-logical-width={geom.logicalWidth} data-scale={geom.scale.toFixed(3)} style={{ ...STAGE_BOX_BASE, width: `${geom.boxWidth}px`, height: `${geom.boxHeight}px` }}>
          <span style={{ ...LABEL_PILL_STYLE, left: "10px", bottom: "10px", top: "auto" }} data-testid="blind-wipe-left-label">{leftVariant.displayLabel}</span>
          <span style={{ ...LABEL_PILL_STYLE, right: "10px", bottom: "10px", top: "auto" }} data-testid="blind-wipe-right-label">{rightVariant.displayLabel}</span>
          <ScaledPreviewIframe title={rightVariant.displayLabel} html={rightVariant.html} logicalWidth={geom.logicalWidth} logicalHeight={geom.logicalHeight} scale={geom.scale} />
          <div data-testid="blind-wipe-clip-overlay" style={{ position: "absolute", inset: 0, backgroundColor: "var(--bg-card)", clipPath: `inset(0 ${PERCENT_MAX - splitPercent}% 0 0)`, zIndex: Z_OVERLAY }}>
            <ScaledPreviewIframe title={leftVariant.displayLabel} html={leftVariant.html} logicalWidth={geom.logicalWidth} logicalHeight={geom.logicalHeight} scale={geom.scale} />
          </div>
          <div aria-hidden="true" style={{ position: "absolute", top: 0, bottom: 0, left: `${splitPercent}%`, width: `var(--wipe-handle-width, ${WIPE_HANDLE_WIDTH_PX}px)`, transform: "translateX(-50%)", backgroundColor: "var(--action-primary)", zIndex: Z_HANDLE, pointerEvents: "none" }} />
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
        <span style={{ fontSize: "11px", color: "var(--text-muted)", minWidth: "68px" }}>{leftVariant.displayLabel}</span>
        <input type="range" min={MIN_SPLIT_PERCENT} max={MAX_SPLIT_PERCENT} value={splitPercent} data-testid="blind-wipe-range-input" aria-label={t("tournament.wipeRangeAria", "Kéo để so sánh hai phương án")} onChange={(e) => onSplitChange(Number(e.target.value))} style={{ flex: 1, accentColor: "var(--action-primary)", cursor: "ew-resize" }} />
        <span style={{ fontSize: "11px", color: "var(--text-muted)", minWidth: "68px", textAlign: "right" }}>{rightVariant.displayLabel}</span>
      </div>
    </>
  );
};

const SideBySideStage: React.FC<{
  leftVariant: GeneratedVariant;
  rightVariant: GeneratedVariant;
  activePreset: ViewportPreset;
  containerWidth: number;
}> = ({ leftVariant, rightVariant, activePreset, containerWidth }) => {
  const halfWidth = Math.max(220, Math.floor((containerWidth - 10) / 2));
  const geom = computeScaledGeometry(activePreset, halfWidth, PREVIEW_MAX_HEIGHT_PX, 240);
  return (
    <div data-testid="compare-stage-side-by-side" style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "10px", width: "100%" }}>
      {[{ variant: leftVariant, testId: "side-by-side-left" }, { variant: rightVariant, testId: "side-by-side-right" }].map(({ variant, testId }) => (
        <div key={testId} data-testid={testId} style={{ display: "flex", justifyContent: "center", minWidth: 0 }}>
          <div style={{ ...STAGE_BOX_BASE, width: `${geom.boxWidth}px`, height: `${geom.boxHeight}px` }}>
            <span style={{ ...LABEL_PILL_STYLE, left: "10px", bottom: "10px", top: "auto" }}>{variant.displayLabel}</span>
            <ScaledPreviewIframe title={variant.displayLabel} html={variant.html} logicalWidth={geom.logicalWidth} logicalHeight={geom.logicalHeight} scale={geom.scale} />
          </div>
        </div>
      ))}
    </div>
  );
};

const GridVariantCard: React.FC<{
  variant: GeneratedVariant;
  isSelected: boolean;
  geom: ReturnType<typeof computeScaledGeometry>;
  onSelectVariant?: (variantId: string) => void;
}> = ({ variant, isSelected, geom, onSelectVariant }) => {
  useTranslation();
  const badge = formatVariantDiversityBadge(variant);
  return (
    <div data-testid={`compare-grid-card-${variant.id}`} style={{ display: "flex", flexDirection: "column", borderRadius: "var(--radius-sm)", border: isSelected ? "1.5px solid var(--action-primary)" : "1px solid var(--border-default)", backgroundColor: "var(--bg-card)", overflow: "hidden", minWidth: 0 }}>
      <button
        type="button" data-testid={`compare-grid-select-${variant.id}`} aria-pressed={isSelected} onClick={() => onSelectVariant?.(variant.id)}
        style={{
          display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", padding: "6px 10px", border: "none",
          borderBottom: "1px solid var(--border-subtle)", backgroundColor: isSelected ? "var(--bg-selected)" : "var(--bg-surface)",
          color: isSelected ? "var(--action-primary)" : "var(--text-primary)", fontSize: "11.5px", fontWeight: FONT_SEMIBOLD,
          cursor: onSelectVariant ? "pointer" : "default", textAlign: "left",
        }}
      >
        <span>{variant.displayLabel}</span>
        <span title={badge.tooltip} style={{ padding: "2px 6px", borderRadius: "999px", fontSize: "10px", backgroundColor: badge.passed ? "var(--state-success-soft, var(--bg-card))" : "var(--state-warning-soft, var(--bg-workspace))", color: badge.passed ? "var(--state-success)" : "var(--state-warning)" }}>
          {badge.label}
        </span>
      </button>
      <div style={{ display: "flex", justifyContent: "center", width: "100%", backgroundColor: "var(--bg-canvas)" }}>
        <div style={{ position: "relative", width: `${geom.boxWidth}px`, maxWidth: "100%", height: `${geom.boxHeight}px`, overflow: "hidden" }}>
          <ScaledPreviewIframe title={variant.displayLabel} html={variant.html} logicalWidth={geom.logicalWidth} logicalHeight={geom.logicalHeight} scale={geom.scale} />
        </div>
      </div>
    </div>
  );
};

const GridOverviewStage: React.FC<{
  variants: ReadonlyArray<GeneratedVariant>;
  activeVariantId: string;
  activePreset: ViewportPreset;
  containerWidth: number;
  onSelectVariant?: (variantId: string) => void;
}> = ({ variants, activeVariantId, activePreset, containerWidth, onSelectVariant }) => {
  const cellWidth = Math.max(200, Math.floor((containerWidth - 10) / 2));
  const geom = computeScaledGeometry(activePreset, cellWidth, GRID_PREVIEW_MAX_HEIGHT_PX, 180);
  return (
    <div data-testid="compare-stage-grid" style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "10px", width: "100%" }}>
      {variants.map((variant) => (
        <GridVariantCard key={variant.id} variant={variant} isSelected={variant.id === activeVariantId} geom={geom} onSelectVariant={onSelectVariant} />
      ))}
    </div>
  );
};

const OnionSkinStage: React.FC<{
  leftVariant: GeneratedVariant;
  rightVariant: GeneratedVariant;
  geom: ReturnType<typeof computeScaledGeometry>;
  opacityPercent: number;
  onOpacityChange: (val: number) => void;
}> = ({ leftVariant, rightVariant, geom, opacityPercent, onOpacityChange }) => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatter();
  const formattedPct = `${formatNumber(opacityPercent)}%`;
  return (
    <>
      <div style={{ display: "flex", justifyContent: "center", width: "100%" }}>
        <div data-testid="compare-stage-onion" style={{ ...STAGE_BOX_BASE, width: `${geom.boxWidth}px`, height: `${geom.boxHeight}px` }}>
          <span style={{ ...LABEL_PILL_STYLE, left: "10px", bottom: "10px", top: "auto" }}>{`${leftVariant.displayLabel} (${formattedPct})`}</span>
          <span style={{ ...LABEL_PILL_STYLE, right: "10px", bottom: "10px", top: "auto" }}>{`${rightVariant.displayLabel} ${t("tournament.baseBadge", "(nền)")}`}</span>
          <ScaledPreviewIframe title={rightVariant.displayLabel} html={rightVariant.html} logicalWidth={geom.logicalWidth} logicalHeight={geom.logicalHeight} scale={geom.scale} />
          <div data-testid="onion-overlay-layer" style={{ position: "absolute", inset: 0, opacity: opacityPercent / PERCENT_MAX, zIndex: Z_OVERLAY, pointerEvents: "none" }}>
            <ScaledPreviewIframe title={leftVariant.displayLabel} html={leftVariant.html} logicalWidth={geom.logicalWidth} logicalHeight={geom.logicalHeight} scale={geom.scale} />
          </div>
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
        <span style={{ fontSize: "11px", color: "var(--text-muted)", minWidth: "74px" }}>{t("tournament.onionOpacityLabel", "Độ mờ lớp trên")}</span>
        <input type="range" min={MIN_ONION_OPACITY} max={PERCENT_MAX} value={opacityPercent} data-testid="onion-opacity-range-input" aria-label={t("tournament.onionOpacityAria", "Độ mờ lớp chồng so sánh")} onChange={(e) => onOpacityChange(Number(e.target.value))} style={{ flex: 1, accentColor: "var(--action-primary)", cursor: "ew-resize" }} />
        <span data-testid="onion-opacity-value" style={{ fontSize: "11px", color: "var(--text-secondary)", fontVariantNumeric: "tabular-nums", minWidth: "36px", textAlign: "right" }}>
          {formattedPct}
        </span>
      </div>
    </>
  );
};

export const BlindWipeSliderBar: React.FC<BlindWipeSliderBarProps> = ({
  leftVariant,
  rightVariant,
  viewportMode,
  onViewportModeChange,
  allVariants,
  onCompareVariantChange,
  onSelectVariant,
}) => {
  const stageHostRef = useRef<HTMLDivElement>(null);
  const containerWidth = useContainerWidth(stageHostRef);
  const [compareMode, setCompareMode] = useState<TournamentCompareMode>("wipe");
  const [splitPercent, setSplitPercent] = useState<number>(DEFAULT_SPLIT_PERCENT);
  const [onionOpacity, setOnionOpacity] = useState<number>(DEFAULT_ONION_OPACITY);
  const activePreset = normalizeTournamentViewport(viewportMode);
  const geom = computeScaledGeometry(activePreset, containerWidth, PREVIEW_MAX_HEIGHT_PX, PREVIEW_MIN_HEIGHT_PX);
  const scaleBadge = `${geom.logicalWidth}×${geom.logicalHeight} · ${geom.zoomPercent}%`;
  const compareChoices = allVariants.filter((v) => v.id !== leftVariant.id);

  return (
    <section
      data-ff-id="tournament-blind-wipe-slider" data-viewport-mode={activePreset} data-compare-mode={compareMode}
      style={{ display: "flex", flexDirection: "column", gap: "12px", padding: "14px", backgroundColor: "var(--bg-surface)", border: "1px solid var(--border-default)", borderRadius: "var(--radius-md)" }}
    >
      <ComparisonHeaderBar
        compareMode={compareMode} onCompareModeChange={setCompareMode} compareChoices={compareChoices}
        rightVariantId={rightVariant.id} onCompareVariantChange={onCompareVariantChange}
        activePreset={activePreset} onViewportModeChange={onViewportModeChange}
        scaleBadge={scaleBadge}
      />
      <div ref={stageHostRef} style={{ width: "100%", minWidth: 0 }}>
        {compareMode === "wipe" && <WipeComparisonStage leftVariant={leftVariant} rightVariant={rightVariant} geom={geom} splitPercent={splitPercent} onSplitChange={setSplitPercent} />}
        {compareMode === "side-by-side" && <SideBySideStage leftVariant={leftVariant} rightVariant={rightVariant} activePreset={activePreset} containerWidth={containerWidth} />}
        {compareMode === "grid" && <GridOverviewStage variants={allVariants} activeVariantId={leftVariant.id} activePreset={activePreset} containerWidth={containerWidth} onSelectVariant={onSelectVariant} />}
        {compareMode === "onion" && <OnionSkinStage leftVariant={leftVariant} rightVariant={rightVariant} geom={geom} opacityPercent={onionOpacity} onOpacityChange={setOnionOpacity} />}
      </div>
    </section>
  );
};
