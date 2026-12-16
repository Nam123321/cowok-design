// @story 17.5
// @implements AC-01, AC-04 (Prep Lab Dynamic-Aspect Canvas Stage, Checkerboard Backdrop, Colorized ASCII & Pixel Loupe)
import React, { useEffect, useRef, useState } from "react";
import { useFormatter } from "../../hooks/useFormatter";
import { useTranslation } from "../../hooks/useTranslation";
import type { FxExportPackageResponse } from "../../lib/validations/choreography";
import type { BuiltinPrepMode, FocalAnchor } from "../../lib/validations/prep-lab";
import { PREP_LAB_MODES, type LoupeZoomFactor } from "./PrepLabControlsPane";

const PERCENT_SCALE = 100;
const LOUPE_BOX_PX = 72;
const CHECKER_SIZE_PX = 16;

const CHECKERBOARD_BG =
  "repeating-conic-gradient(from 0deg, var(--bg-subtle) 0deg 90deg, var(--bg-workspace) 90deg 180deg)";

export interface PrepLabStagePreviewProps {
  activeMode: BuiltinPrepMode;
  focalAnchor: FocalAnchor;
  silhouetteTone: "light" | "dark";
  loupeZoom: LoupeZoomFactor;
  undoDepth: number;
  canvasWidth: number;
  canvasHeight: number;
  pixels: Uint8ClampedArray;
  renderVersion: number;
  asciiPreview: string;
  asciiColorized: boolean;
  statusMessage: string | null;
  exportPreview: FxExportPackageResponse["data"] | null;
}

function drawPreviewCanvas(opts: {
  canvas: HTMLCanvasElement | null;
  pixels: Uint8ClampedArray;
  width: number;
  height: number;
}): void {
  const { canvas, pixels, width, height } = opts;
  if (!canvas || pixels.length !== width * height * 4) return;
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx || typeof ImageData === "undefined") return;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
  } catch { /* headless jsdom lacks full 2d context */ }
}

function drawLoupeCanvas(opts: {
  canvas: HTMLCanvasElement | null;
  source: HTMLCanvasElement | null;
  anchor: FocalAnchor;
  zoom: LoupeZoomFactor;
  canvasWidth: number;
  canvasHeight: number;
}): void {
  const { canvas, source, anchor, zoom, canvasWidth, canvasHeight } = opts;
  if (!canvas || !source || zoom <= 1) return;
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    const sampleSpan = Math.max(8, Math.round(LOUPE_BOX_PX / zoom));
    const sx = Math.max(0, Math.min(canvasWidth - sampleSpan, Math.round(anchor.x * canvasWidth - sampleSpan / 2)));
    const sy = Math.max(0, Math.min(canvasHeight - sampleSpan, Math.round(anchor.y * canvasHeight - sampleSpan / 2)));
    ctx.clearRect(0, 0, LOUPE_BOX_PX, LOUPE_BOX_PX);
    ctx.drawImage(source, sx, sy, sampleSpan, sampleSpan, 0, 0, LOUPE_BOX_PX, LOUPE_BOX_PX);
  } catch { /* headless jsdom lacks full 2d context */ }
}

const PrepStageLoupeOverlay: React.FC<{
  loupeRef: React.RefObject<HTMLCanvasElement | null>;
  zoom: LoupeZoomFactor;
  focalAnchor: FocalAnchor;
}> = ({ loupeRef, zoom, focalAnchor }) => {
  const { locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  if (zoom <= 1) return null;
  return (
    <div data-testid="prep-lab-loupe-inset" style={{ position: "absolute", right: "10px", bottom: "10px", padding: "4px", borderRadius: "var(--radius-sm)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-surface)", display: "flex", flexDirection: "column", alignItems: "center", gap: "2px" }}>
      <canvas ref={loupeRef} width={LOUPE_BOX_PX} height={LOUPE_BOX_PX} style={{ width: `${LOUPE_BOX_PX}px`, height: `${LOUPE_BOX_PX}px`, imageRendering: "pixelated" }} />
      <span style={{ fontSize: "10px", color: "var(--text-secondary)" }}>{`${formatNumber(zoom)}× (${formatNumber(Math.round(focalAnchor.x * PERCENT_SCALE))}%, ${formatNumber(Math.round(focalAnchor.y * PERCENT_SCALE))}%)`}</span>
    </div>
  );
};

/** Renders the isolated semantic-token dynamic-aspect stage preview with transparency checkerboard & pixel loupe. */
export const PrepLabStagePreview: React.FC<PrepLabStagePreviewProps> = (p) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const loupeRef = useRef<HTMLCanvasElement | null>(null);
  const [backdropMode, setBackdropMode] = useState<"light" | "dark" | "checker">(
    p.silhouetteTone === "light" ? "light" : "checker",
  );
  useEffect(() => {
    setBackdropMode(p.silhouetteTone === "light" ? "light" : "checker");
  }, [p.silhouetteTone]);
  const modeMeta = PREP_LAB_MODES.find((m) => m.id === p.activeMode);
  const modeDisplay = modeMeta ? t(modeMeta.labelKey, modeMeta.defaultLabel) : p.activeMode;
  const stageBgVar = backdropMode === "light" ? "var(--bg-elevated)" : backdropMode === "dark" ? "var(--bg-workspace)" : "var(--bg-canvas)";
  const showChecker = backdropMode === "checker";
  const showCanvas = p.activeMode !== "ascii" || p.asciiColorized;

  useEffect(() => {
    if (!showCanvas) return;
    drawPreviewCanvas({ canvas: canvasRef.current, pixels: p.pixels, width: p.canvasWidth, height: p.canvasHeight });
    drawLoupeCanvas({ canvas: loupeRef.current, source: canvasRef.current, anchor: p.focalAnchor, zoom: p.loupeZoom, canvasWidth: p.canvasWidth, canvasHeight: p.canvasHeight });
  }, [showCanvas, p.pixels, p.renderVersion, p.focalAnchor, p.loupeZoom, p.canvasWidth, p.canvasHeight]);

  return (
    <div data-testid="prep-lab-stage-preview" data-silhouette-tone={p.silhouetteTone} data-loupe-zoom={p.loupeZoom} data-canvas-size={`${p.canvasWidth}x${p.canvasHeight}`} style={{ display: "flex", flexDirection: "column", gap: "12px", height: "100%", padding: "14px", backgroundColor: stageBgVar, color: "var(--text-primary)", overflowY: "auto" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap", fontSize: "11px", color: "var(--text-secondary)" }}>
        <span>{`${t("prepLab.activeModeLabel", "Chế độ")}: ${modeDisplay} (${formatNumber(p.canvasWidth)}×${formatNumber(p.canvasHeight)})`}</span>
        <div role="group" aria-label={t("prepLab.backdropGroupLabel", "Nền kiểm thử tách nền")} data-testid="prep-backdrop-toggle-group" style={{ display: "inline-flex", alignItems: "center", gap: "3px", padding: "2px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-surface)" }}>
          {(["light", "dark", "checker"] as const).map((mode) => {
            const active = backdropMode === mode;
            const label =
              mode === "light"
                ? t("prepLab.backdropLight", "Sáng")
                : mode === "dark"
                  ? t("prepLab.backdropDark", "Tối")
                  : t("prepLab.backdropChecker", "Caro");
            return (
              <button
                key={mode}
                type="button"
                data-testid={`prep-backdrop-${mode}`}
                aria-pressed={active}
                onClick={() => setBackdropMode(mode)}
                style={{
                  height: "20px",
                  padding: "0 7px",
                  borderRadius: "var(--radius-xs)",
                  border: active ? "1px solid var(--action-primary)" : "1px solid transparent",
                  backgroundColor: active ? "var(--bg-selected)" : "transparent",
                  color: active ? "var(--action-primary)" : "var(--text-secondary)",
                  fontSize: "10px",
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                {label}
              </button>
            );
          })}
        </div>
        <span>{`${t("prepLab.undoDepthLabel", "Undo 256px")}: ${formatNumber(p.undoDepth)}`}</span>
      </div>
      <div style={{ position: "relative", minHeight: "220px", borderRadius: "var(--radius-md)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "8px", overflow: "hidden", padding: "10px" }}>
        {showCanvas && (
          <canvas ref={canvasRef} width={p.canvasWidth} height={p.canvasHeight} data-testid="prep-lab-pixel-canvas" aria-label={modeDisplay} style={{ width: "100%", maxWidth: "360px", aspectRatio: `${p.canvasWidth} / ${p.canvasHeight}`, objectFit: "contain", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", backgroundImage: showChecker ? CHECKERBOARD_BG : "none", backgroundSize: showChecker ? `${CHECKER_SIZE_PX}px ${CHECKER_SIZE_PX}px` : "auto" }} />
        )}
        {p.activeMode === "ascii" && p.asciiPreview && (
          <pre data-testid="prep-lab-ascii-output" style={{ margin: 0, padding: "10px", fontSize: "8.5px", lineHeight: 1.05, overflowX: "auto", maxWidth: "100%", color: "var(--text-primary)", backgroundColor: "var(--bg-workspace)", borderRadius: "var(--radius-xs)" }}>{p.asciiPreview}</pre>
        )}
        {showCanvas && <PrepStageLoupeOverlay loupeRef={loupeRef} zoom={p.loupeZoom} focalAnchor={p.focalAnchor} />}
      </div>
      {p.statusMessage && <div data-testid="prep-lab-status-banner" style={{ padding: "8px 10px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-elevated)", fontSize: "11.5px" }}>{p.statusMessage}</div>}
      {p.exportPreview && <pre data-testid="prep-lab-export-snippet" style={{ margin: 0, padding: "10px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", fontSize: "11px", overflowX: "auto", minWidth: 0 }}>{p.exportPreview.snippet}</pre>}
    </div>
  );
};
