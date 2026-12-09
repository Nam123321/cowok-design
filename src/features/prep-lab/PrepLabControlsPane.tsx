// @story 17.5
// @implements AC-01, AC-02, AC-04, AC-05 (7-Mode Prep Lab Controls Pane, Pixel Loupe & 5+3 <cowok-*> Export Selector)
import React from "react";
import { useFormatter } from "../../hooks/useFormatter";
import { useTranslation } from "../../hooks/useTranslation";
import type { CowokFxElementTag, FxExportTarget } from "../../lib/validations/choreography";
import type { BuiltinPrepMode, FocalAnchor, PrepLabAsset } from "../../lib/validations/prep-lab";
import { PrepLabImageIntakeBar, type PrepOutputFormat, type PrepScaleFactor, type SourceImageMeta } from "./PrepLabImageIntakeBar";
import {
  PrepAsciiPanel,
  PrepCutoutPanel,
  PrepDitherPanel,
  PrepDuotonePanel,
  PrepFocalPanel,
  PrepGlassPanel,
  PrepRelightPanel,
} from "./PrepLabModePanels";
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

export const PREP_LAB_MODES: ReadonlyArray<{
  id: BuiltinPrepMode;
  labelKey: string;
  defaultLabel: string;
  elementTag: CowokFxElementTag;
}> = [
  { id: "media_focal_crop", labelKey: "prepLab.modeMediaFocalCrop", defaultLabel: "Media & Focal Crop", elementTag: "cowok-parallax" },
  { id: "glass", labelKey: "prepLab.modeGlass", defaultLabel: "Glass", elementTag: "cowok-glass" },
  { id: "ascii", labelKey: "prepLab.modeAscii", defaultLabel: "ASCII", elementTag: "cowok-ascii" },
  { id: "depth_relight", labelKey: "prepLab.modeDepthRelight", defaultLabel: "Depth Relight", elementTag: "cowok-relight" },
  { id: "cutout", labelKey: "prepLab.modeCutout", defaultLabel: "Cutout", elementTag: "cowok-cutout" },
  { id: "dither_halftone", labelKey: "prepLab.modeDitherHalftone", defaultLabel: "Dither & Halftone", elementTag: "cowok-shimmer" },
  { id: "duotone_grain", labelKey: "prepLab.modeDuotoneGrain", defaultLabel: "Duotone & Grain", elementTag: "cowok-morph" },
];

export const FX_EXPORT_TARGETS: ReadonlyArray<{ id: FxExportTarget; label: string }> = [
  { id: "html", label: "HTML" }, { id: "react", label: "React" }, { id: "vue", label: "Vue" }, { id: "svelte", label: "Svelte" },
  { id: "webcomponent", label: "WebComponent" }, { id: "ai_builder_prompt", label: "AI Builder Prompt" }, { id: "framer", label: "Framer" }, { id: "webflow", label: "Webflow" },
];

const FONT_SEMIBOLD = 600;
const MAX_ASSET_HISTORY = 8;
export type LoupeZoomFactor = 1 | 4 | 8;
const LOUPE_ZOOM_OPTIONS: readonly LoupeZoomFactor[] = [1, 4, 8];

export interface PrepLabControlsPaneProps {
  activeMode: BuiltinPrepMode;
  onSelectMode: (mode: BuiltinPrepMode) => void;
  sourceImageMeta: SourceImageMeta | null;
  onUploadFile: (file: File) => void;
  focalAnchor: FocalAnchor;
  onChangeFocalAnchor: (next: FocalAnchor) => void;
  aspectPreset: PrepAspectPreset;
  onChangeAspectPreset: (preset: PrepAspectPreset) => void;
  outputFormat: PrepOutputFormat;
  onChangeOutputFormat: (fmt: PrepOutputFormat) => void;
  scaleFactor: PrepScaleFactor;
  onChangeScaleFactor: (scale: PrepScaleFactor) => void;
  refractionPx: number;
  onChangeRefractionPx: (px: number) => void;
  glassStyle: GlassStyleKind;
  onChangeGlassStyle: (style: GlassStyleKind) => void;
  glassChromatic: number;
  onChangeGlassChromatic: (px: number) => void;
  asciiCols: number;
  onChangeAsciiCols: (cols: number) => void;
  asciiCharset: AsciiCharsetKind;
  onChangeAsciiCharset: (cs: AsciiCharsetKind) => void;
  asciiInvert: boolean;
  onChangeAsciiInvert: (inv: boolean) => void;
  asciiColorized: boolean;
  onChangeAsciiColorized: (col: boolean) => void;
  lightAzimuthDeg: number;
  onChangeLightAzimuthDeg: (deg: number) => void;
  lightElevationDeg: number;
  onChangeLightElevationDeg: (deg: number) => void;
  relightOutput: RelightOutputKind;
  onChangeRelightOutput: (ro: RelightOutputKind) => void;
  featherPx: number;
  onChangeFeatherPx: (px: number) => void;
  cutoutMethod: CutoutMethodKind;
  onChangeCutoutMethod: (cm: CutoutMethodKind) => void;
  chromaThreshold: number;
  onChangeChromaThreshold: (th: number) => void;
  invertCutout: boolean;
  onChangeInvertCutout: (inv: boolean) => void;
  variantTone: CutoutVariantTone;
  onChangeVariantTone: (vt: CutoutVariantTone) => void;
  silhouetteTone: "light" | "dark";
  onChangeSilhouetteTone: (tone: "light" | "dark") => void;
  ditherAlgorithm: DitherAlgorithmKind;
  onChangeDitherAlgorithm: (alg: DitherAlgorithmKind) => void;
  ditherCellPx: number;
  onChangeDitherCellPx: (px: number) => void;
  duotonePreset: DuotonePresetKind;
  onChangeDuotonePreset: (preset: DuotonePresetKind) => void;
  grainIntensity: number;
  onChangeGrainIntensity: (val: number) => void;
  chromaticShiftPx: number;
  onChangeChromaticShiftPx: (px: number) => void;
  crtScanlines: boolean;
  onChangeCrtScanlines: (on: boolean) => void;
  loupeZoom: LoupeZoomFactor;
  onChangeLoupeZoom: (zoom: LoupeZoomFactor) => void;
  exportTarget: FxExportTarget;
  onChangeExportTarget: (target: FxExportTarget) => void;
  onExportSnippet: () => void;
  onSaveToProject: () => void;
  isSaving: boolean;
  assets: PrepLabAsset[];
  loadedAssetPath: string | null;
  onSelectAsset: (asset: PrepLabAsset) => void;
}

const PrepModeTabStrip: React.FC<{ activeMode: BuiltinPrepMode; onSelectMode: (m: BuiltinPrepMode) => void }> = ({ activeMode, onSelectMode }) => {
  const { t } = useTranslation();
  return (
    <div role="tablist" data-testid="prep-lab-mode-tabs" aria-label={t("prepLab.modesLabel", "Chế độ xử lý ảnh")} style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
      {PREP_LAB_MODES.map((m) => {
        const active = activeMode === m.id;
        return (
          <button
            key={m.id} type="button" role="tab" aria-selected={active} data-testid={`prep-lab-tab-${m.id}`} onClick={() => onSelectMode(m.id)}
            style={{ padding: "5px 8px", borderRadius: "var(--radius-xs)", border: active ? "1px solid var(--action-primary)" : "1px solid var(--border-default)", backgroundColor: active ? "var(--bg-selected)" : "var(--bg-workspace)", color: active ? "var(--action-primary)" : "var(--text-secondary)", fontSize: "11px", fontWeight: FONT_SEMIBOLD, cursor: "pointer" }}
          >
            {t(m.labelKey, m.defaultLabel)}
          </button>
        );
      })}
    </div>
  );
};

const PrepLoupeSelector: React.FC<{ loupeZoom: LoupeZoomFactor; onChangeLoupeZoom: (z: LoupeZoomFactor) => void }> = ({ loupeZoom, onChangeLoupeZoom }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <div data-testid="prep-lab-pixel-loupe" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
      <span style={{ color: "var(--text-secondary)" }}>{t("prepLab.loupeLabel", "Kính lúp Pixel")}</span>
      <div style={{ display: "inline-flex", gap: "4px" }}>
        {LOUPE_ZOOM_OPTIONS.map((zoom) => (
          <button key={zoom} type="button" aria-pressed={loupeZoom === zoom} data-testid={`prep-lab-loupe-${zoom}x`} onClick={() => onChangeLoupeZoom(zoom)} style={{ padding: "3px 8px", borderRadius: "var(--radius-xs)", border: loupeZoom === zoom ? "1px solid var(--action-primary)" : "1px solid var(--border-default)", backgroundColor: loupeZoom === zoom ? "var(--bg-selected)" : "var(--bg-workspace)", color: loupeZoom === zoom ? "var(--action-primary)" : "var(--text-secondary)", fontSize: "11px", cursor: "pointer" }}>
            {`${formatNumber(zoom)}×`}
          </button>
        ))}
      </div>
    </div>
  );
};

const PrepExportActionRow: React.FC<{
  exportTarget: FxExportTarget; onChangeExportTarget: (target: FxExportTarget) => void;
  onExportSnippet: () => void; onSaveToProject: () => void; isSaving: boolean;
}> = ({ exportTarget, onChangeExportTarget, onExportSnippet, onSaveToProject, isSaving }) => {
  const { t } = useTranslation();
  return (
    <>
      <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
        <select aria-label={t("prepLab.exportTargetLabel", "Định dạng xuất")} data-testid="prep-lab-export-target" value={exportTarget} onChange={(e) => onChangeExportTarget(e.target.value as FxExportTarget)} style={{ flex: 1, height: "28px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)", padding: "0 6px", fontSize: "11.5px" }}>
          {FX_EXPORT_TARGETS.map((tgt) => (<option key={tgt.id} value={tgt.id}>{tgt.label}</option>))}
        </select>
        <button type="button" data-testid="prep-lab-export-btn" onClick={onExportSnippet} style={{ height: "28px", padding: "0 10px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)", fontSize: "11.5px", fontWeight: FONT_SEMIBOLD, cursor: "pointer" }}>
          {t("prepLab.exportAction", "Xuất <cowok-*>")}
        </button>
      </div>
      <button type="button" data-testid="prep-lab-save-btn" disabled={isSaving} onClick={onSaveToProject} style={{ height: "30px", padding: "0 12px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", fontSize: "12px", fontWeight: FONT_SEMIBOLD, cursor: isSaving ? "wait" : "pointer" }}>
        {isSaving ? t("prepLab.saving", "Đang lưu...") : t("prepLab.saveToProject", "Lưu vào Dự án")}
      </button>
    </>
  );
};

const PrepAssetHistoryList: React.FC<{
  assets: PrepLabAsset[]; loadedAssetPath: string | null; onSelectAsset: (asset: PrepLabAsset) => void;
}> = ({ assets, loadedAssetPath, onSelectAsset }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  if (assets.length === 0) return null;
  return (
    <div data-testid="prep-lab-asset-history" style={{ display: "grid", gap: "4px", borderTop: "1px solid var(--border-subtle)", paddingTop: "8px" }}>
      <span style={{ fontSize: "11px", color: "var(--text-secondary)", fontWeight: FONT_SEMIBOLD }}>
        {`${t("prepLab.savedAssetsTitle", "Tài nguyên đã chuẩn hóa")} (${formatNumber(assets.length)})`}
      </span>
      {assets.slice(0, MAX_ASSET_HISTORY).map((asset) => {
        const selected = loadedAssetPath === asset.outputRelativePath;
        return (
          <button
            key={asset.id} type="button" data-testid={`prep-lab-asset-item-${asset.prepMode}`} onClick={() => onSelectAsset(asset)}
            title={t("prepLab.loadAssetHint", "Bấm để nạp lại vào Canvas")}
            style={{ display: "flex", justifyContent: "space-between", alignItems: "center", width: "100%", padding: "5px 6px", borderRadius: "var(--radius-xs)", border: selected ? "1px solid var(--action-primary)" : "1px solid var(--border-default)", backgroundColor: selected ? "var(--bg-selected)" : "var(--bg-workspace)", color: "var(--text-primary)", fontSize: "11px", cursor: "pointer" }}
          >
            <code>{asset.prepMode}</code>
            <span data-testid={`prep-lab-producer-${asset.producerKind}`} style={{ color: "var(--text-muted)" }}>{asset.producerKind}</span>
          </button>
        );
      })}
    </div>
  );
};

const ActiveModeParamsPanel: React.FC<{ p: PrepLabControlsPaneProps }> = ({ p }) => {
  if (p.activeMode === "media_focal_crop") return <PrepFocalPanel focalAnchor={p.focalAnchor} onChangeFocalAnchor={p.onChangeFocalAnchor} aspectPreset={p.aspectPreset} onChangeAspectPreset={p.onChangeAspectPreset} outputFormat={p.outputFormat} onChangeOutputFormat={p.onChangeOutputFormat} scaleFactor={p.scaleFactor} onChangeScaleFactor={p.onChangeScaleFactor} />;
  if (p.activeMode === "glass") return <PrepGlassPanel refractionPx={p.refractionPx} onChangeRefractionPx={p.onChangeRefractionPx} glassStyle={p.glassStyle} onChangeGlassStyle={p.onChangeGlassStyle} glassChromatic={p.glassChromatic} onChangeGlassChromatic={p.onChangeGlassChromatic} />;
  if (p.activeMode === "ascii") return <PrepAsciiPanel asciiCols={p.asciiCols} onChangeAsciiCols={p.onChangeAsciiCols} asciiCharset={p.asciiCharset} onChangeAsciiCharset={p.onChangeAsciiCharset} asciiInvert={p.asciiInvert} onChangeAsciiInvert={p.onChangeAsciiInvert} asciiColorized={p.asciiColorized} onChangeAsciiColorized={p.onChangeAsciiColorized} />;
  if (p.activeMode === "depth_relight") return <PrepRelightPanel lightAzimuthDeg={p.lightAzimuthDeg} onChangeLightAzimuthDeg={p.onChangeLightAzimuthDeg} lightElevationDeg={p.lightElevationDeg} onChangeLightElevationDeg={p.onChangeLightElevationDeg} relightOutput={p.relightOutput} onChangeRelightOutput={p.onChangeRelightOutput} />;
  if (p.activeMode === "dither_halftone") return <PrepDitherPanel ditherAlgorithm={p.ditherAlgorithm} onChangeDitherAlgorithm={p.onChangeDitherAlgorithm} ditherCellPx={p.ditherCellPx} onChangeDitherCellPx={p.onChangeDitherCellPx} />;
  if (p.activeMode === "duotone_grain") return <PrepDuotonePanel duotonePreset={p.duotonePreset} onChangeDuotonePreset={p.onChangeDuotonePreset} grainIntensity={p.grainIntensity} onChangeGrainIntensity={p.onChangeGrainIntensity} chromaticShiftPx={p.chromaticShiftPx} onChangeChromaticShiftPx={p.onChangeChromaticShiftPx} crtScanlines={p.crtScanlines} onChangeCrtScanlines={p.onChangeCrtScanlines} />;
  return <PrepCutoutPanel cutoutMethod={p.cutoutMethod} onChangeCutoutMethod={p.onChangeCutoutMethod} chromaThreshold={p.chromaThreshold} onChangeChromaThreshold={p.onChangeChromaThreshold} featherPx={p.featherPx} onChangeFeatherPx={p.onChangeFeatherPx} variantTone={p.variantTone} onChangeVariantTone={p.onChangeVariantTone} invertCutout={p.invertCutout} onChangeInvertCutout={p.onChangeInvertCutout} silhouetteTone={p.silhouetteTone} onChangeSilhouetteTone={p.onChangeSilhouetteTone} />;
};

/** Controls column for real-image intake, 7 Prep Lab v2 modes, Pixel Loupe, saved asset reload, and 5+3 export matrix. */
export const PrepLabControlsPane: React.FC<PrepLabControlsPaneProps> = (p) => (
  <div data-testid="prep-lab-controls-pane" style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, overflowY: "auto", gap: "10px", padding: "2px", fontSize: "12px", color: "var(--text-primary)" }}>
    <PrepLabImageIntakeBar sourceImageMeta={p.sourceImageMeta} onSelectFile={p.onUploadFile} />
    <PrepModeTabStrip activeMode={p.activeMode} onSelectMode={p.onSelectMode} />
    <ActiveModeParamsPanel p={p} />
    <PrepLoupeSelector loupeZoom={p.loupeZoom} onChangeLoupeZoom={p.onChangeLoupeZoom} />
    <PrepExportActionRow exportTarget={p.exportTarget} onChangeExportTarget={p.onChangeExportTarget} onExportSnippet={p.onExportSnippet} onSaveToProject={p.onSaveToProject} isSaving={p.isSaving} />
    <PrepAssetHistoryList assets={p.assets} loadedAssetPath={p.loadedAssetPath} onSelectAsset={p.onSelectAsset} />
  </div>
);
