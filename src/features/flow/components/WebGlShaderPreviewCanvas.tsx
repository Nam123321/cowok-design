// @story 17.8
// @implements AC-04, AC-07 (Edit Studio 1-Context WebGL2 Live Shader Stage, dpr<=2, Reduced Motion Freeze, Deep Dispose & 1-Click Snippet Export)
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type { WebGlShaderUniformValues } from "../../../lib/validations/live-preview";
import { buildShaderSnippet } from "../utils/webgl-shader-snippets";
import {
  MAX_WEBGL_DPR,
  POINTER_CENTER_COORD,
  STAGE_HEIGHT_PX,
  useWebGlShaderLifecycle,
} from "./webglShaderLoop";

export { buildShaderSnippet, type WebGlShaderUniformValues };

const COPY_FEEDBACK_MS = 1600;
const ICON_SIZE_SM = 11;
const ICON_SIZE_XS = 10;
const ICON_STROKE = 1.85;
const WEIGHT_SEMIBOLD = 600;
const FALLBACK_MIN_OPACITY = 0.35;
const FALLBACK_DEFAULT_OPACITY = 0.7;
const PRINT_HIDE_CANVAS_CSS = "@media print { [data-testid=\"webgl-shader-canvas\"] { display: none !important; } }";

export interface WebGlShaderPreviewCanvasProps {
  fxId: string;
  uniforms: WebGlShaderUniformValues;
  glslFragment?: string;
  threeTslSnippet?: string;
  reducedMotionOverride?: boolean;
}

function detectPrefersReducedMotion(override?: boolean): boolean {
  if (typeof override === "boolean") return override;
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function useShaderSnippetCopy(opts: {
  fxId: string;
  uniforms: WebGlShaderUniformValues;
  glslFragment?: string;
  threeTslSnippet?: string;
}) {
  const { fxId, uniforms, glslFragment, threeTslSnippet } = opts;
  const copyTimerRef = useRef<number | null>(null);
  const [copiedMode, setCopiedMode] = useState<"webgl2-inline" | "three-tsl" | null>(null);
  useEffect(() => () => {
    if (copyTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, []);
  const handleCopy = useCallback((mode: "webgl2-inline" | "three-tsl") => {
    const snippet = buildShaderSnippet({ fxId, mode, uniforms, glslFragment, threeTslSnippet });
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) void navigator.clipboard.writeText(snippet).catch(() => undefined);
    setCopiedMode(mode);
    if (typeof window !== "undefined") {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedMode((cur) => (cur === mode ? null : cur));
      }, COPY_FEEDBACK_MS);
    }
  }, [fxId, glslFragment, threeTslSnippet, uniforms]);
  return { copiedMode, handleCopy };
}

const StaticShaderFallbackStage: React.FC<{ uniforms: WebGlShaderUniformValues; reason: string }> = ({ uniforms, reason }) => (
  <div data-testid="webgl-shader-static-fallback" style={{ height: `${STAGE_HEIGHT_PX}px`, width: "100%", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", background: "radial-gradient(circle at 25% 30%, color-mix(in srgb, var(--action-primary) 28%, var(--bg-elevated)), var(--bg-workspace))", display: "flex", alignItems: "center", justifyContent: "center", padding: "8px", textAlign: "center", fontSize: "10px", color: "var(--text-secondary)", opacity: Math.max(FALLBACK_MIN_OPACITY, Math.min(1, uniforms.k || FALLBACK_DEFAULT_OPACITY)) }}>
    <span>{reason}</span>
  </div>
);

const ShaderCopyButtonsBar: React.FC<{
  fxId: string;
  isReducedMotion: boolean;
  copiedMode: "webgl2-inline" | "three-tsl" | null;
  onCopy: (mode: "webgl2-inline" | "three-tsl") => void;
}> = ({ fxId, isReducedMotion, copiedMode, onCopy }) => {
  const { t } = useTranslation();
  const btnStyle: React.CSSProperties = { height: "20px", padding: "0 6px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)", fontSize: "9.5px", display: "inline-flex", alignItems: "center", gap: "3px", cursor: "pointer" };
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", flexWrap: "wrap" }}>
      {isReducedMotion ? <span data-testid="webgl-reduced-motion-badge" style={{ fontSize: "9.5px", color: "var(--state-warning)", fontWeight: WEIGHT_SEMIBOLD }}>{t("editPlane.fx.webgl.reducedMotionPaused", "Reduced Motion: Paused at Frame 0")}</span> : <span style={{ fontSize: "9.5px", color: "var(--text-muted)" }}>{fxId}</span>}
      <div style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
        <button type="button" data-testid="webgl-copy-inline-btn" onClick={() => onCopy("webgl2-inline")} style={btnStyle}>
          <BrandIcon name={copiedMode === "webgl2-inline" ? "check" : "copy"} size={ICON_SIZE_XS} strokeWidth={ICON_STROKE} color="currentColor" />
          <span>{copiedMode === "webgl2-inline" ? t("editPlane.fx.webgl.copied", "Copied") : t("editPlane.fx.webgl.copyInline", "WebGL2 Inline")}</span>
        </button>
        <button type="button" data-testid="webgl-copy-tsl-btn" onClick={() => onCopy("three-tsl")} style={btnStyle}>
          <BrandIcon name={copiedMode === "three-tsl" ? "check" : "copy"} size={ICON_SIZE_XS} strokeWidth={ICON_STROKE} color="currentColor" />
          <span>{copiedMode === "three-tsl" ? t("editPlane.fx.webgl.copied", "Copied") : t("editPlane.fx.webgl.copyTsl", "Three.js TSL")}</span>
        </button>
      </div>
    </div>
  );
};

export const WebGlShaderPreviewCanvas: React.FC<WebGlShaderPreviewCanvasProps> = ({ fxId, uniforms, glslFragment, threeTslSnippet, reducedMotionOverride }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const uniformsRef = useRef(uniforms);
  uniformsRef.current = uniforms;
  const pointerRef = useRef<{ x: number; y: number }>({ x: POINTER_CENTER_COORD, y: POINTER_CENTER_COORD });
  const isReducedMotion = detectPrefersReducedMotion(reducedMotionOverride);
  const webGlAvailable = useMemo(() => typeof window !== "undefined" && (typeof WebGL2RenderingContext !== "undefined" || typeof WebGLRenderingContext !== "undefined"), []);
  const [contextLost, setContextLost] = useState(false);
  const [fallbackActive, setFallbackActive] = useState(!webGlAvailable);
  const drawFrameRef = useWebGlShaderLifecycle({ canvasRef, uniformsRef, pointerRef, webGlAvailable, isReducedMotion, fxId, glslFragment, setContextLost, setFallbackActive });
  const { copiedMode, handleCopy } = useShaderSnippetCopy({ fxId, uniforms, glslFragment, threeTslSnippet });
  useEffect(() => { if (isReducedMotion) drawFrameRef.current?.(); }, [drawFrameRef, isReducedMotion, uniforms.k, uniforms.p1, uniforms.p2, uniforms.p3, uniforms.speedMs]);
  const handlePointerMove = useCallback((ev: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = ev.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    pointerRef.current = { x: Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width)), y: Math.max(0, Math.min(1, 1 - (ev.clientY - rect.top) / rect.height)) };
    if (isReducedMotion) drawFrameRef.current?.();
  }, [drawFrameRef, isReducedMotion]);
  const dprDisplay = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, MAX_WEBGL_DPR) : 1;

  return (
    <div data-testid="webgl-shader-preview-stage" data-fx-id={fxId} data-reduced-motion={isReducedMotion ? "true" : "false"} data-frame-frozen={isReducedMotion ? "true" : "false"} data-dpr={String(dprDisplay)} style={{ display: "flex", flexDirection: "column", gap: "5px", padding: "6px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-workspace)" }}>
      <style>{PRINT_HIDE_CANVAS_CSS}</style>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", flexWrap: "wrap" }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "10px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>
          <BrandIcon name="sparkles" size={ICON_SIZE_SM} strokeWidth={ICON_STROKE} color="var(--action-primary)" />
          <span>{t("editPlane.fx.webgl.stageTitle", "WebGL2 Live Shader Stage")}</span>
        </span>
        <span style={{ fontSize: "9.5px", fontFamily: "var(--font-mono)", color: "var(--text-muted)" }}>{`k=${formatNumber(uniforms.k, 2)} · ${formatNumber(uniforms.speedMs)}ms`}</span>
      </div>
      {fallbackActive || contextLost ? (
        <StaticShaderFallbackStage uniforms={uniforms} reason={t("editPlane.fx.webgl.fallbackLabel", "Static CSS Fallback (WebGL unavailable or context lost)")} />
      ) : (
        <canvas ref={canvasRef} data-testid="webgl-shader-canvas" onPointerMove={handlePointerMove} style={{ width: "100%", height: `${STAGE_HEIGHT_PX}px`, borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", display: "block", backgroundColor: "var(--bg-surface)" }} />
      )}
      <ShaderCopyButtonsBar fxId={fxId} isReducedMotion={isReducedMotion} copiedMode={copiedMode} onCopy={handleCopy} />
    </div>
  );
};

export default WebGlShaderPreviewCanvas;
