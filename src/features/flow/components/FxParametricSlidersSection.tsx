// @story 17.2
// @implements AC-01, AC-03, AC-04
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import {
  CORE_PARAM_SLIDERS_LIMIT,
  buildCssVarsFromParamSpecs,
  buildSparseFxOverride,
  resolveDefaultParamSpecsForFx,
  type CatalogMaterialItem,
  type FxParamSpec,
  type FxStackEntry,
} from "../../../lib/validations/material-vault";
import type { WebGlShaderUniformValues } from "../../../lib/validations/live-preview";
import { buildShaderSnippet } from "../utils/webgl-shader-snippets";
import { ICON_STROKE_WIDTH, ICON_XS, ICON_XXS, MINI_BTN, resolveEntryTitle } from "./editPlaneEffectsConstants";

const COPY_RESET_MS = 1600;
const SECTION_TITLE_WEIGHT = 600;

const ParametricSliderRow: React.FC<{
  spec: FxParamSpec; tierTag: "core" | "advanced"; current: number; disabled: boolean;
  onChange: (spec: FxParamSpec, val: number) => void;
}> = ({ spec, tierTag, current, disabled, onChange }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <label data-testid={`uep-param-slider-${spec.key}`} data-param-tier={tierTag} style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "10px", color: "var(--text-secondary)" }}>
      <span style={{ minWidth: "74px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t(spec.labelKey, spec.key.toUpperCase())}</span>
      <input type="range" min={spec.min} max={spec.max} step={spec.step} value={current} disabled={disabled} data-testid={`uep-param-input-${spec.key}`} onChange={(e) => onChange(spec, Number(e.target.value))} style={{ flex: 1, accentColor: "var(--action-primary)", cursor: disabled ? "not-allowed" : "pointer" }} />
      <span style={{ minWidth: "46px", textAlign: "right", fontFamily: "var(--font-mono)", fontVariantNumeric: "tabular-nums", color: "var(--text-primary)" }}>{`${formatNumber(current)}${spec.unit}`}</span>
    </label>
  );
};

function useParametricSpecState(activeEntry: FxStackEntry, catalogItem?: CatalogMaterialItem) {
  const specs: readonly FxParamSpec[] = useMemo(
    () => (catalogItem?.paramSpecs?.length ? catalogItem.paramSpecs : resolveDefaultParamSpecsForFx(activeEntry.fxId, activeEntry.channel)),
    [activeEntry.channel, activeEntry.fxId, catalogItem?.paramSpecs]
  );
  const coreSpecs = useMemo(() => specs.filter((s) => s.tier === "core").slice(0, CORE_PARAM_SLIDERS_LIMIT), [specs]);
  const advancedSpecs = useMemo(
    () => [...specs.filter((s) => s.tier === "core").slice(CORE_PARAM_SLIDERS_LIMIT), ...specs.filter((s) => s.tier === "advanced")],
    [specs]
  );
  const currentValues = useMemo(() => {
    const out: Record<string, number> = {};
    for (const s of specs) {
      const overrideVal = activeEntry.over?.[s.key];
      out[s.key] = typeof overrideVal === "number" && Number.isFinite(overrideVal) ? overrideVal : s.default;
    }
    return out;
  }, [activeEntry.over, specs]);
  return { specs, coreSpecs, advancedSpecs, currentValues };
}

export const ParametricSlidersSection: React.FC<{
  activeEntry: FxStackEntry; catalogItem?: CatalogMaterialItem; disabled: boolean;
  onChangeParamOverride: (fxId: string, over: Record<string, number>, cssVars: Record<string, string>) => void;
}> = ({ activeEntry, catalogItem, disabled, onChangeParamOverride }) => {
  const { t } = useTranslation();
  const [showAdvanced, setShowAdvanced] = useState(false);
  const { specs, coreSpecs, advancedSpecs, currentValues } = useParametricSpecState(activeEntry, catalogItem);
  const handleSliderChange = (spec: FxParamSpec, rawVal: number) => {
    const sparse = buildSparseFxOverride(activeEntry.fxId, specs, { ...currentValues, [spec.key]: rawVal });
    onChangeParamOverride(activeEntry.fxId, sparse.over, buildCssVarsFromParamSpecs(specs, sparse.over, activeEntry.cssVars));
  };
  return (
    <div data-testid="uep-parametric-sliders" style={{ display: "flex", flexDirection: "column", gap: "4px", borderTop: "1px solid var(--border-subtle)", paddingTop: "6px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
        <span style={{ fontSize: "10px", fontWeight: SECTION_TITLE_WEIGHT, color: "var(--text-secondary)" }}>{`${t("editPlane.fx.parametricTitle", "Tham số hiệu ứng")}: ${resolveEntryTitle(activeEntry.fxId, catalogItem, t)}`}</span>
        {advancedSpecs.length > 0 && (
          <button type="button" data-testid="uep-parametric-advanced-toggle" aria-expanded={showAdvanced} onClick={() => setShowAdvanced((v) => !v)} style={{ ...MINI_BTN, height: "20px", fontSize: "9.5px" }}>
            <span>{t("editPlane.fx.advancedToggle", "Nâng cao")}</span>
            <BrandIcon name="chevron-down" size={ICON_XXS} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" style={{ transform: showAdvanced ? "rotate(180deg)" : undefined }} />
          </button>
        )}
      </div>
      {coreSpecs.map((spec) => <ParametricSliderRow key={`${activeEntry.fxId}-${spec.key}`} spec={spec} tierTag="core" current={currentValues[spec.key] ?? spec.default} disabled={disabled} onChange={handleSliderChange} />)}
      {showAdvanced && advancedSpecs.length > 0 && (
        <div data-testid="uep-parametric-advanced-section" style={{ display: "flex", flexDirection: "column", gap: "4px", paddingTop: "2px" }}>
          {advancedSpecs.map((spec) => <ParametricSliderRow key={`${activeEntry.fxId}-${spec.key}`} spec={spec} tierTag="advanced" current={currentValues[spec.key] ?? spec.default} disabled={disabled} onChange={handleSliderChange} />)}
        </div>
      )}
    </div>
  );
};

const ShaderCodePopover: React.FC<{
  fxId: string; copiedMode: "webgl2-inline" | "three-tsl" | null; onCopy: (mode: "webgl2-inline" | "three-tsl") => void;
}> = ({ fxId, copiedMode, onCopy }) => {
  const { t } = useTranslation();
  const copiedText = t("editPlane.fx.webgl.copied", "Đã chép");
  return (
    <div data-testid="uep-shader-code-popover" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", paddingTop: "4px", borderTop: "1px solid var(--border-subtle)" }}>
      <span style={{ fontSize: "9.5px", fontFamily: "var(--font-mono)", color: "var(--text-muted)" }}>{fxId}</span>
      <div style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
        <button type="button" data-testid="webgl-copy-inline-btn" onClick={() => onCopy("webgl2-inline")} style={{ ...MINI_BTN, height: "20px", fontSize: "9.5px" }}>
          <BrandIcon name={copiedMode === "webgl2-inline" ? "check" : "copy"} size={ICON_XXS} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" />
          <span>{copiedMode === "webgl2-inline" ? copiedText : t("editPlane.fx.webgl.copyInline", "WebGL2 Inline")}</span>
        </button>
        <button type="button" data-testid="webgl-copy-tsl-btn" onClick={() => onCopy("three-tsl")} style={{ ...MINI_BTN, height: "20px", fontSize: "9.5px" }}>
          <BrandIcon name={copiedMode === "three-tsl" ? "check" : "copy"} size={ICON_XXS} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" />
          <span>{copiedMode === "three-tsl" ? copiedText : t("editPlane.fx.webgl.copyTsl", "Three.js TSL")}</span>
        </button>
      </div>
    </div>
  );
};

export const GpuStageWysiwygBanner: React.FC<{
  fxId: string; elementFfId?: string; cssVars: Record<string, string>;
  uniforms: WebGlShaderUniformValues; glslFragment?: string; threeTslSnippet?: string;
}> = ({ fxId, elementFfId, cssVars, uniforms, glslFragment, threeTslSnippet }) => {
  const { t } = useTranslation();
  const [showCode, setShowCode] = useState(false);
  const [copiedMode, setCopiedMode] = useState<"webgl2-inline" | "three-tsl" | null>(null);
  const timerRef = useRef<number | null>(null);
  useEffect(() => () => { if (timerRef.current !== null && typeof window !== "undefined") window.clearTimeout(timerRef.current); }, []);
  const handleCopy = useCallback((mode: "webgl2-inline" | "three-tsl") => {
    const code = buildShaderSnippet({ fxId, mode, uniforms, glslFragment, threeTslSnippet });
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) navigator.clipboard.writeText(code).catch(() => undefined);
    setCopiedMode(mode);
    if (typeof window !== "undefined") {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => { timerRef.current = null; setCopiedMode(null); }, COPY_RESET_MS);
    }
  }, [fxId, glslFragment, threeTslSnippet, uniforms]);

  return (
    <div data-testid="uep-gpu-stage-applied-banner" style={{ display: "flex", flexDirection: "column", gap: "4px", padding: "5px 7px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-workspace)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "10px", color: "var(--action-primary)", fontWeight: SECTION_TITLE_WEIGHT, minWidth: 0 }}>
          <BrandIcon name="sparkles" size={ICON_XS} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" />
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t("editPlane.fx.gpuAppliedBanner", "Hiệu ứng GPU 3D đang áp dụng trực tiếp lên Canvas")}</span>
        </span>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
          <button type="button" data-testid="uep-open-live-3d-from-fx-btn" onClick={() => { if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("cowok:apply-webgl-stage-fx", { detail: { fxId, ffId: elementFfId, cssVars, uniforms, glslFragment, threeTslSnippet, activate3d: true } })); }} style={{ ...MINI_BTN, height: "20px", fontSize: "9.5px", color: "var(--action-primary)", borderColor: "var(--action-primary)" }}>
            <span>{t("editPlane.fx.openLive3dCta", "Xem 3D Live")}</span>
          </button>
          <button type="button" data-testid="uep-shader-code-popover-btn" aria-expanded={showCode} title={t("editPlane.fx.codeSnippetBtn", "Mã nguồn Shader")} aria-label={t("editPlane.fx.codeSnippetBtn", "Mã nguồn Shader")} onClick={() => setShowCode((v) => !v)} style={{ ...MINI_BTN, width: "22px", height: "20px", padding: 0, justifyContent: "center", backgroundColor: showCode ? "var(--bg-selected)" : "var(--bg-surface)" }}>
            <BrandIcon name="code" size={ICON_XS} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" />
          </button>
        </div>
      </div>
      {showCode && <ShaderCodePopover fxId={fxId} copiedMode={copiedMode} onCopy={handleCopy} />}
    </div>
  );
};
