// @story 17.5
// @implements AC-01, AC-05 (Modular Parameter Subpanels for All 7 Prep Lab v2 Modes, 9-Locale & Formatted Metrics)
import React from "react";
import { useFormatter } from "../../hooks/useFormatter";
import { useTranslation } from "../../hooks/useTranslation";
import type { FocalAnchor } from "../../lib/validations/prep-lab";
import type { PrepOutputFormat, PrepScaleFactor } from "./PrepLabImageIntakeBar";
import type {
  AsciiCharsetKind,
  CutoutMethodKind,
  CutoutVariantTone,
  DitherAlgorithmKind,
  DuotonePresetKind,
  GlassStyleKind,
  PrepAspectPreset,
  RelightOutputKind,
} from "./workers/prep-lab-types";

const PERCENT_FACTOR = 100;
const MIN_RADIUS_PCT = 10;
const MAX_FEATHER_PX = 32;
const MAX_CHROMA_THRESHOLD = 120;
const MIN_CHROMA_THRESHOLD = 6;
const MAX_GLASS_PX = 12;
const MAX_GLASS_CHROMA_PX = 8;
const MIN_ASCII_COLS = 12;
const MAX_ASCII_COLS = 96;
const MAX_AZIMUTH_DEG = 360;
const MAX_ELEVATION_DEG = 90;
const MIN_DITHER_CELL_PX = 2;
const MAX_DITHER_CELL_PX = 16;
const MAX_GRAIN_PCT = 100;
const MAX_CHROMATIC_SHIFT_PX = 12;

export const BOX_CARD_STYLE: React.CSSProperties = {
  display: "grid", gap: "6px", padding: "8px", borderRadius: "var(--radius-sm)",
  border: "1px solid var(--border-default)", backgroundColor: "var(--bg-subtle)", color: "var(--text-primary)",
};

const SELECT_STYLE: React.CSSProperties = {
  height: "26px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)", padding: "0 6px", fontSize: "11px",
};

const ASPECT_PRESETS: readonly PrepAspectPreset[] = ["auto", "1:1", "16:9", "2:1", "4:3"];
const OUTPUT_FORMATS: readonly PrepOutputFormat[] = ["png", "webp", "avif"];
const SCALE_FACTORS: readonly PrepScaleFactor[] = [1, 2];
const GLASS_STYLES: readonly GlassStyleKind[] = ["fluted", "liquid", "frosted"];
const ASCII_CHARSETS: readonly AsciiCharsetKind[] = ["dense", "blocks", "minimal"];
const RELIGHT_OUTPUTS: readonly RelightOutputKind[] = ["lit", "normal_map", "depth_map"];
const CUTOUT_METHODS: readonly CutoutMethodKind[] = ["chroma_luma_key", "oval_mask", "hybrid"];
const CUTOUT_VARIANTS: readonly CutoutVariantTone[] = ["original", "light_ink", "dark_ink"];
const DITHER_ALGORITHMS: readonly DitherAlgorithmKind[] = [
  "bayer8", "bayer4", "floyd_steinberg", "atkinson", "halftone_dots", "halftone_cmyk",
];
const DUOTONE_PRESETS: readonly DuotonePresetKind[] = [
  "brand_electric", "editorial_amber", "cyber_violet", "monochrome_ink",
];

function SliderRow(opts: { testId: string; label: string; valueText: string; min: number; max: number; value: number; onChange: (v: number) => void }) {
  return (
    <>
      <label htmlFor={opts.testId} style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span>{opts.label}</span>
        <strong>{opts.valueText}</strong>
      </label>
      <input id={opts.testId} aria-label={opts.label} data-testid={opts.testId} type="range" min={opts.min} max={opts.max} value={opts.value} onChange={(e) => opts.onChange(Number(e.target.value))} />
    </>
  );
}

export const PrepFocalPanel: React.FC<{
  focalAnchor: FocalAnchor; onChangeFocalAnchor: (next: FocalAnchor) => void;
  aspectPreset: PrepAspectPreset; onChangeAspectPreset: (p: PrepAspectPreset) => void;
  outputFormat: PrepOutputFormat; onChangeOutputFormat: (f: PrepOutputFormat) => void;
  scaleFactor: PrepScaleFactor; onChangeScaleFactor: (s: PrepScaleFactor) => void;
}> = (p) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <div data-testid="prep-lab-focal-controls" style={BOX_CARD_STYLE}>
      <SliderRow testId="prep-lab-focal-x-slider" label={t("prepLab.focalX", "Điểm nhấn X")} valueText={`${formatNumber(Math.round(p.focalAnchor.x * PERCENT_FACTOR))}%`} min={0} max={PERCENT_FACTOR} value={Math.round(p.focalAnchor.x * PERCENT_FACTOR)} onChange={(v) => p.onChangeFocalAnchor({ ...p.focalAnchor, x: v / PERCENT_FACTOR })} />
      <SliderRow testId="prep-lab-focal-y-slider" label={t("prepLab.focalY", "Điểm nhấn Y")} valueText={`${formatNumber(Math.round(p.focalAnchor.y * PERCENT_FACTOR))}%`} min={0} max={PERCENT_FACTOR} value={Math.round(p.focalAnchor.y * PERCENT_FACTOR)} onChange={(v) => p.onChangeFocalAnchor({ ...p.focalAnchor, y: v / PERCENT_FACTOR })} />
      <SliderRow testId="prep-lab-focal-radius-slider" label={t("prepLab.focalRadius", "Bán kính vùng nét")} valueText={`${formatNumber(Math.round(p.focalAnchor.radius * PERCENT_FACTOR))}%`} min={MIN_RADIUS_PCT} max={PERCENT_FACTOR} value={Math.round(p.focalAnchor.radius * PERCENT_FACTOR)} onChange={(v) => p.onChangeFocalAnchor({ ...p.focalAnchor, radius: v / PERCENT_FACTOR })} />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", flexWrap: "wrap" }}>
        <select aria-label={t("prepLab.aspectPresetLabel", "Tỷ lệ khung hình")} data-testid="prep-lab-aspect-select" value={p.aspectPreset} onChange={(e) => p.onChangeAspectPreset(e.target.value as PrepAspectPreset)} style={SELECT_STYLE}>
          {ASPECT_PRESETS.map((ap) => (<option key={ap} value={ap}>{ap === "auto" ? t("prepLab.aspectAuto", "Tự động") : ap}</option>))}
        </select>
        <select aria-label={t("prepLab.outputFormatLabel", "Định dạng ảnh")} data-testid="prep-lab-format-select" value={p.outputFormat} onChange={(e) => p.onChangeOutputFormat(e.target.value as PrepOutputFormat)} style={SELECT_STYLE}>
          {OUTPUT_FORMATS.map((fmt) => (<option key={fmt} value={fmt}>{fmt.toUpperCase()}</option>))}
        </select>
        <div style={{ display: "inline-flex", gap: "4px" }}>
          {SCALE_FACTORS.map((sf) => (
            <button key={sf} type="button" aria-pressed={p.scaleFactor === sf} data-testid={`prep-lab-scale-${sf}x`} onClick={() => p.onChangeScaleFactor(sf)} style={{ padding: "2px 8px", borderRadius: "var(--radius-xs)", border: p.scaleFactor === sf ? "1px solid var(--action-primary)" : "1px solid var(--border-default)", backgroundColor: p.scaleFactor === sf ? "var(--bg-selected)" : "var(--bg-workspace)", color: p.scaleFactor === sf ? "var(--action-primary)" : "var(--text-secondary)", fontSize: "11px", cursor: "pointer" }}>
              {`@${formatNumber(sf)}×`}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

export const PrepGlassPanel: React.FC<{
  refractionPx: number; onChangeRefractionPx: (v: number) => void;
  glassStyle: GlassStyleKind; onChangeGlassStyle: (v: GlassStyleKind) => void;
  glassChromatic: number; onChangeGlassChromatic: (v: number) => void;
}> = (p) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <div data-testid="prep-lab-glass-controls" style={BOX_CARD_STYLE}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px" }}>
        <span>{t("prepLab.glassStyleLabel", "Kiểu kính")}</span>
        <select aria-label={t("prepLab.glassStyleLabel", "Kiểu kính")} data-testid="prep-lab-glass-style-select" value={p.glassStyle} onChange={(e) => p.onChangeGlassStyle(e.target.value as GlassStyleKind)} style={SELECT_STYLE}>
          {GLASS_STYLES.map((gs) => (<option key={gs} value={gs}>{gs}</option>))}
        </select>
      </div>
      <SliderRow testId="prep-lab-glass-slider" label={t("prepLab.glassRefraction", "Bước khúc xạ Glass")} valueText={`${formatNumber(p.refractionPx)}px`} min={1} max={MAX_GLASS_PX} value={p.refractionPx} onChange={p.onChangeRefractionPx} />
      <SliderRow testId="prep-lab-glass-chroma-slider" label={t("prepLab.glassChromaLabel", "Tán sắc RGB")} valueText={`${formatNumber(p.glassChromatic)}px`} min={0} max={MAX_GLASS_CHROMA_PX} value={p.glassChromatic} onChange={p.onChangeGlassChromatic} />
    </div>
  );
};

export const PrepAsciiPanel: React.FC<{
  asciiCols: number; onChangeAsciiCols: (v: number) => void;
  asciiCharset: AsciiCharsetKind; onChangeAsciiCharset: (v: AsciiCharsetKind) => void;
  asciiInvert: boolean; onChangeAsciiInvert: (v: boolean) => void;
  asciiColorized: boolean; onChangeAsciiColorized: (v: boolean) => void;
}> = (p) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <div data-testid="prep-lab-ascii-controls" style={BOX_CARD_STYLE}>
      <SliderRow testId="prep-lab-ascii-slider" label={t("prepLab.asciiDensity", "Mật độ cột ASCII")} valueText={`${formatNumber(p.asciiCols)}`} min={MIN_ASCII_COLS} max={MAX_ASCII_COLS} value={p.asciiCols} onChange={p.onChangeAsciiCols} />
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
        <select aria-label={t("prepLab.asciiCharsetLabel", "Bộ ký tự ASCII")} data-testid="prep-lab-ascii-charset-select" value={p.asciiCharset} onChange={(e) => p.onChangeAsciiCharset(e.target.value as AsciiCharsetKind)} style={SELECT_STYLE}>
          {ASCII_CHARSETS.map((cs) => (<option key={cs} value={cs}>{cs}</option>))}
        </select>
        <button type="button" aria-pressed={p.asciiInvert} data-testid="prep-lab-ascii-invert-toggle" onClick={() => p.onChangeAsciiInvert(!p.asciiInvert)} style={{ padding: "3px 8px", borderRadius: "var(--radius-xs)", border: p.asciiInvert ? "1px solid var(--action-primary)" : "1px solid var(--border-default)", backgroundColor: p.asciiInvert ? "var(--bg-selected)" : "var(--bg-workspace)", color: "var(--text-primary)", cursor: "pointer", fontSize: "11px" }}>
          {t("prepLab.asciiInvertLabel", "Đảo ngược nền")}
        </button>
        <button type="button" aria-pressed={p.asciiColorized} data-testid="prep-lab-ascii-color-toggle" onClick={() => p.onChangeAsciiColorized(!p.asciiColorized)} style={{ padding: "3px 8px", borderRadius: "var(--radius-xs)", border: p.asciiColorized ? "1px solid var(--action-primary)" : "1px solid var(--border-default)", backgroundColor: p.asciiColorized ? "var(--bg-selected)" : "var(--bg-workspace)", color: "var(--text-primary)", cursor: "pointer", fontSize: "11px" }}>
          {t("prepLab.asciiColorLabel", "Giữ màu gốc")}
        </button>
      </div>
    </div>
  );
};

export const PrepRelightPanel: React.FC<{
  lightAzimuthDeg: number; onChangeLightAzimuthDeg: (v: number) => void;
  lightElevationDeg: number; onChangeLightElevationDeg: (v: number) => void;
  relightOutput: RelightOutputKind; onChangeRelightOutput: (v: RelightOutputKind) => void;
}> = (p) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <div data-testid="prep-lab-relight-controls" style={BOX_CARD_STYLE}>
      <SliderRow testId="prep-lab-relight-slider" label={t("prepLab.relightAngle", "Góc chiếu sáng Depth")} valueText={`${formatNumber(p.lightAzimuthDeg)}°`} min={0} max={MAX_AZIMUTH_DEG} value={p.lightAzimuthDeg} onChange={p.onChangeLightAzimuthDeg} />
      <SliderRow testId="prep-lab-relight-elevation-slider" label={t("prepLab.relightElevationLabel", "Độ cao nguồn sáng")} valueText={`${formatNumber(p.lightElevationDeg)}°`} min={5} max={MAX_ELEVATION_DEG} value={p.lightElevationDeg} onChange={p.onChangeLightElevationDeg} />
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px" }}>
        <span>{t("prepLab.relightOutputLabel", "Bản đồ xuất")}</span>
        <select aria-label={t("prepLab.relightOutputLabel", "Bản đồ xuất")} data-testid="prep-lab-relight-output-select" value={p.relightOutput} onChange={(e) => p.onChangeRelightOutput(e.target.value as RelightOutputKind)} style={SELECT_STYLE}>
          {RELIGHT_OUTPUTS.map((ro) => (<option key={ro} value={ro}>{ro}</option>))}
        </select>
      </div>
    </div>
  );
};

export const PrepCutoutPanel: React.FC<{
  cutoutMethod: CutoutMethodKind; onChangeCutoutMethod: (v: CutoutMethodKind) => void;
  chromaThreshold: number; onChangeChromaThreshold: (v: number) => void;
  featherPx: number; onChangeFeatherPx: (v: number) => void;
  variantTone: CutoutVariantTone; onChangeVariantTone: (v: CutoutVariantTone) => void;
  invertCutout: boolean; onChangeInvertCutout: (v: boolean) => void;
  silhouetteTone: "light" | "dark"; onChangeSilhouetteTone: (v: "light" | "dark") => void;
}> = (p) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <div data-testid="prep-lab-cutout-controls" style={BOX_CARD_STYLE}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px" }}>
        <select aria-label={t("prepLab.cutoutMethodLabel", "Phương pháp tách nền")} data-testid="prep-lab-cutout-method-select" value={p.cutoutMethod} onChange={(e) => p.onChangeCutoutMethod(e.target.value as CutoutMethodKind)} style={SELECT_STYLE}>
          {CUTOUT_METHODS.map((cm) => (<option key={cm} value={cm}>{cm}</option>))}
        </select>
        <select aria-label={t("prepLab.variantToneLabel", "Biến thể chữ")} data-testid="prep-lab-cutout-variant-select" value={p.variantTone} onChange={(e) => p.onChangeVariantTone(e.target.value as CutoutVariantTone)} style={SELECT_STYLE}>
          {CUTOUT_VARIANTS.map((vt) => (<option key={vt} value={vt}>{vt}</option>))}
        </select>
      </div>
      <SliderRow testId="prep-lab-chroma-threshold-slider" label={t("prepLab.chromaThresholdLabel", "Ngưỡng tách nền")} valueText={`${formatNumber(p.chromaThreshold)}`} min={MIN_CHROMA_THRESHOLD} max={MAX_CHROMA_THRESHOLD} value={p.chromaThreshold} onChange={p.onChangeChromaThreshold} />
      <SliderRow testId="prep-lab-feather-slider" label={t("prepLab.featherLabel", "Độ mượt viền (Feather)")} valueText={`${formatNumber(p.featherPx)}px`} min={0} max={MAX_FEATHER_PX} value={p.featherPx} onChange={p.onChangeFeatherPx} />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
        <button type="button" aria-pressed={p.invertCutout} data-testid="prep-lab-cutout-invert-toggle" onClick={() => p.onChangeInvertCutout(!p.invertCutout)} style={{ padding: "3px 8px", borderRadius: "var(--radius-xs)", border: p.invertCutout ? "1px solid var(--action-primary)" : "1px solid var(--border-default)", backgroundColor: p.invertCutout ? "var(--bg-selected)" : "var(--bg-workspace)", color: "var(--text-primary)", cursor: "pointer", fontSize: "11px" }}>
          {t("prepLab.invertCutoutLabel", "Đảo vùng tách")}
        </button>
        <button type="button" aria-pressed={p.silhouetteTone === "light"} data-testid="prep-lab-silhouette-toggle" onClick={() => p.onChangeSilhouetteTone(p.silhouetteTone === "dark" ? "light" : "dark")} style={{ padding: "3px 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)", cursor: "pointer", fontSize: "11px" }}>
          {p.silhouetteTone === "dark" ? t("prepLab.toneDark", "Nền Tối") : t("prepLab.toneLight", "Nền Sáng")}
        </button>
      </div>
    </div>
  );
};

export const PrepDitherPanel: React.FC<{
  ditherAlgorithm: DitherAlgorithmKind; onChangeDitherAlgorithm: (v: DitherAlgorithmKind) => void;
  ditherCellPx: number; onChangeDitherCellPx: (v: number) => void;
}> = (p) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <div data-testid="prep-lab-dither-controls" style={BOX_CARD_STYLE}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px" }}>
        <span>{t("prepLab.ditherAlgorithmLabel", "Thuật toán Dither / Halftone")}</span>
        <select aria-label={t("prepLab.ditherAlgorithmLabel", "Thuật toán Dither / Halftone")} data-testid="prep-lab-dither-algorithm-select" value={p.ditherAlgorithm} onChange={(e) => p.onChangeDitherAlgorithm(e.target.value as DitherAlgorithmKind)} style={SELECT_STYLE}>
          {DITHER_ALGORITHMS.map((da) => (<option key={da} value={da}>{da}</option>))}
        </select>
      </div>
      <SliderRow testId="prep-lab-dither-cell-slider" label={t("prepLab.ditherCellLabel", "Kích thước hạt lưới")} valueText={`${formatNumber(p.ditherCellPx)}px`} min={MIN_DITHER_CELL_PX} max={MAX_DITHER_CELL_PX} value={p.ditherCellPx} onChange={p.onChangeDitherCellPx} />
    </div>
  );
};

export const PrepDuotonePanel: React.FC<{
  duotonePreset: DuotonePresetKind; onChangeDuotonePreset: (v: DuotonePresetKind) => void;
  grainIntensity: number; onChangeGrainIntensity: (v: number) => void;
  chromaticShiftPx: number; onChangeChromaticShiftPx: (v: number) => void;
  crtScanlines: boolean; onChangeCrtScanlines: (v: boolean) => void;
}> = (p) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <div data-testid="prep-lab-duotone-controls" style={BOX_CARD_STYLE}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px" }}>
        <span>{t("prepLab.duotonePresetLabel", "Bảng màu Duotone")}</span>
        <select aria-label={t("prepLab.duotonePresetLabel", "Bảng màu Duotone")} data-testid="prep-lab-duotone-preset-select" value={p.duotonePreset} onChange={(e) => p.onChangeDuotonePreset(e.target.value as DuotonePresetKind)} style={SELECT_STYLE}>
          {DUOTONE_PRESETS.map((dp) => (<option key={dp} value={dp}>{dp}</option>))}
        </select>
      </div>
      <SliderRow testId="prep-lab-duotone-grain-slider" label={t("prepLab.grainIntensityLabel", "Hạt nhiễu phim")} valueText={`${formatNumber(p.grainIntensity)}%`} min={0} max={MAX_GRAIN_PCT} value={p.grainIntensity} onChange={p.onChangeGrainIntensity} />
      <SliderRow testId="prep-lab-duotone-chromatic-slider" label={t("prepLab.chromaticShiftLabel", "Lệch kênh RGB")} valueText={`${formatNumber(p.chromaticShiftPx)}px`} min={0} max={MAX_CHROMATIC_SHIFT_PX} value={p.chromaticShiftPx} onChange={p.onChangeChromaticShiftPx} />
      <button type="button" aria-pressed={p.crtScanlines} data-testid="prep-lab-duotone-scanlines-toggle" onClick={() => p.onChangeCrtScanlines(!p.crtScanlines)} style={{ padding: "3px 8px", borderRadius: "var(--radius-xs)", border: p.crtScanlines ? "1px solid var(--action-primary)" : "1px solid var(--border-default)", backgroundColor: p.crtScanlines ? "var(--bg-selected)" : "var(--bg-workspace)", color: "var(--text-primary)", cursor: "pointer", fontSize: "11px" }}>
        {t("prepLab.crtScanlinesLabel", "Quét dòng CRT")}
      </button>
    </div>
  );
};
