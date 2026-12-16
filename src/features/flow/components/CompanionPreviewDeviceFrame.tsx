// @story 06.1
// @implements AC-03, AC-04, AC-05
import React, { useEffect, useRef, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import { MarqueeSelectionOverlay } from "./MarqueeSelectionOverlay";
import { CommentPinMarker } from "../../../components/comments/CommentPinMarker";
import type { ElementCommentResponse } from "../../../lib/validations/element-comment";
import { IFRAME_SANDBOX_PERMISSIONS } from "../utils/html-sandbox-wrapper";
import type { ElementRectBox, IframeKeepAliveSlot, SpatialTargetSelection } from "../hooks/useSandboxedIframeBridge";
import {
  normalizeViewportPreset,
  type FixtureVariant,
  type ViewportPreset,
} from "../../../lib/validations/screen-fixture";

export const SLIDE_STAGE_BASE_WIDTH_PX = 1280;
export const SLIDE_STAGE_MIN_FIT_WIDTH_PX = 576;
export const SLIDE_STAGE_MIN_SCALE = 0.45;
export const SLIDE_STAGE_DEFAULT_WIDTH_PX = 960;
export const SLIDE_STAGE_GUTTER_PX = 28;
const PIN_EDGE_PADDING_PX = 4;
const PIN_OFFSET_PX = 14;
const PIN_Z_INDEX = 15;
const SLIDE_STAGE_MIN_HEIGHT_PX = 240;
const DEFAULT_FRAME_MIN_HEIGHT_PX = 320;
const DEFAULT_DEVICE_FRAME_MIN_HEIGHT_PX = 360;
const SCALE_PCT_MULTIPLIER = 100;
const LEGACY_DEVICE_FRAME_MAX_WIDTH_PX = 820;
const FONT_WEIGHT_SEMIBOLD = 600;

const VIEWPORT_WIDTHS: Record<ViewportPreset, string> = {
  "fold-outer-344": "344px",
  "mobile-390": "390px",
  "fold-inner-712": "712px",
  "tablet-768": "768px",
  "laptop-1280x720": "1280px",
  "desktop-1440": "100%",
};
const ASPECT_RATIO_VALUES: Record<"auto" | "16-9" | "16-10", string | undefined> = {
  auto: undefined,
  "16-9": "16 / 9",
  "16-10": "16 / 10",
};
const SLIDE_ASPECT_DIMENSIONS: Record<"auto" | "16-9" | "16-10", { w: string; h: string }> = {
  "16-9": { w: "1920px", h: "1080px" },
  "16-10": { w: "1920px", h: "1200px" },
  auto: { w: "1440px", h: "900px" },
};

const FOLD_OUTER_W = 344;
const FOLD_OUTER_H = 882;
const MOBILE_W = 390;
const MOBILE_H = 844;
const FOLD_INNER_W = 712;
const FOLD_INNER_H = 960;
const TABLET_W = 768;
const TABLET_H = 1024;
const LAPTOP_W = 1280;
const LAPTOP_H = 720;
const DESKTOP_W = 1440;
const DESKTOP_H = 900;

const LOGICAL_VIEWPORT_DIMS: Record<ViewportPreset, { w: number; h: number }> = {
  "fold-outer-344": { w: FOLD_OUTER_W, h: FOLD_OUTER_H },
  "mobile-390": { w: MOBILE_W, h: MOBILE_H },
  "fold-inner-712": { w: FOLD_INNER_W, h: FOLD_INNER_H },
  "tablet-768": { w: TABLET_W, h: TABLET_H },
  "laptop-1280x720": { w: LAPTOP_W, h: LAPTOP_H },
  "desktop-1440": { w: DESKTOP_W, h: DESKTOP_H },
};

function buildIframeLayerStyle(opts: {
  scaledViewport?: { logicalWidth: number; logicalHeight: number; scale: number } | null;
  frameBg: string;
  frameMinHeight: string;
}): React.CSSProperties {
  const { scaledViewport, frameBg, frameMinHeight } = opts;
  if (!scaledViewport) {
    return { width: "100%", height: "100%", minHeight: frameMinHeight, border: "none", backgroundColor: frameBg };
  }
  return {
    position: "absolute",
    top: 0,
    left: 0,
    width: `${scaledViewport.logicalWidth}px`,
    height: `${scaledViewport.logicalHeight}px`,
    transform: `scale(${scaledViewport.scale})`,
    transformOrigin: "top left",
    border: "none",
    backgroundColor: frameBg,
  };
}

function resolveSlotPosition(hasScaledViewport: boolean, isActive: boolean): React.CSSProperties["position"] {
  if (hasScaledViewport) return "absolute";
  return isActive ? "relative" : "absolute";
}

const KeepAliveIframePool: React.FC<{
  title: string;
  poolSlots: IframeKeepAliveSlot[];
  activeSlotId?: string;
  hasScaledViewport: boolean;
  baseStyle: React.CSSProperties;
  onSlotLoad?: (slotId: string, el: HTMLIFrameElement | null) => void;
}> = ({ title, poolSlots, activeSlotId, hasScaledViewport, baseStyle, onSlotLoad }) => (
  <>
    {poolSlots.map((slot) => {
      const isActive = slot.slotId === activeSlotId;
      const position = resolveSlotPosition(hasScaledViewport, isActive);
      return (
        <iframe
          key={slot.slotId}
          ref={slot.iframeRef}
          title={title}
          data-testid={isActive ? "sandboxed-html-iframe" : `sandboxed-html-iframe-cached-${slot.nodeId}`}
          sandbox={IFRAME_SANDBOX_PERMISSIONS}
          referrerPolicy="no-referrer"
          srcDoc={slot.wrappedSrcDoc}
          onLoad={(e) => onSlotLoad?.(slot.slotId, e.currentTarget)}
          style={{
            ...baseStyle,
            visibility: isActive ? "visible" : "hidden",
            pointerEvents: isActive ? "auto" : "none",
            position,
            left: 0,
            top: 0,
          }}
        />
      );
    })}
  </>
);

const PreviewIframeLayer: React.FC<{
  title: string;
  isSlideStage?: boolean;
  scaledViewport?: { logicalWidth: number; logicalHeight: number; scale: number } | null;
  poolSlots?: IframeKeepAliveSlot[];
  activeSlotId?: string;
  wrappedSrcDoc: string;
  iframeRef: React.RefObject<HTMLIFrameElement | null>;
  onLoad: () => void;
  onSlotLoad?: (slotId: string, el: HTMLIFrameElement | null) => void;
}> = ({ title, isSlideStage, scaledViewport, poolSlots, activeSlotId, wrappedSrcDoc, iframeRef, onLoad, onSlotLoad }) => {
  const frameBg = isSlideStage ? "var(--deck-stage-mat-bg)" : "var(--bg-surface)";
  const frameMinHeight = isSlideStage ? `${SLIDE_STAGE_MIN_HEIGHT_PX}px` : `${DEFAULT_FRAME_MIN_HEIGHT_PX}px`;
  const frameStyle = buildIframeLayerStyle({ scaledViewport, frameBg, frameMinHeight });
  if (!poolSlots || poolSlots.length === 0) {
    return (
      <iframe
        ref={iframeRef}
        title={title}
        data-testid="sandboxed-html-iframe"
        sandbox={IFRAME_SANDBOX_PERMISSIONS}
        referrerPolicy="no-referrer"
        srcDoc={wrappedSrcDoc}
        onLoad={onLoad}
        style={frameStyle}
      />
    );
  }
  return (
    <KeepAliveIframePool
      title={title}
      poolSlots={poolSlots}
      activeSlotId={activeSlotId}
      hasScaledViewport={Boolean(scaledViewport)}
      baseStyle={frameStyle}
      onSlotLoad={onSlotLoad}
    />
  );
};

const PreviewCommentPinsLayer: React.FC<{
  visiblePins: ElementCommentResponse[];
  elementRects: Record<string, ElementRectBox>;
  onOpenComments: () => void;
}> = ({ visiblePins, elementRects, onOpenComments }) => (
  <>
    {visiblePins.map((c, idx) => {
      const rect = elementRects[c.elementFfId];
      if (!rect) return null;
      return (
        <div key={c.id} style={{ position: "absolute", left: `${Math.max(PIN_EDGE_PADDING_PX, rect.left + rect.width - PIN_OFFSET_PX)}px`, top: `${Math.max(PIN_EDGE_PADDING_PX, rect.top)}px`, zIndex: PIN_Z_INDEX }}>
          <CommentPinMarker index={idx + 1} anchorStatus={c.anchorStatus} elementFfId={c.elementFfId} onClick={onOpenComments} />
        </div>
      );
    })}
  </>
);

function buildPreviewFrameStyle(opts: {
  isSlideStage: boolean;
  isPan100: boolean;
  viewportPreset: ViewportPreset | "desktop" | "tablet" | "mobile";
  aspectRatio: "auto" | "16-9" | "16-10";
  slideScale: number;
}): React.CSSProperties & { "--slide-scale": string; "--slide-w": string; "--slide-h": string } {
  const { isSlideStage, isPan100, viewportPreset, aspectRatio, slideScale } = opts;
  const width = isSlideStage
    ? (isPan100 ? `${SLIDE_STAGE_BASE_WIDTH_PX}px` : "100%")
    : VIEWPORT_WIDTHS[normalizeViewportPreset(viewportPreset)];
  const minWidth = isSlideStage
    ? (isPan100 ? `${SLIDE_STAGE_BASE_WIDTH_PX}px` : "0px")
    : undefined;
  const maxWidth = isSlideStage
    ? (isPan100 ? "none" : `${SLIDE_STAGE_BASE_WIDTH_PX}px`)
    : `${LEGACY_DEVICE_FRAME_MAX_WIDTH_PX}px`;
  const dims = SLIDE_ASPECT_DIMENSIONS[aspectRatio];

  return {
    position: "relative",
    width,
    minWidth,
    maxWidth,
    minHeight: isSlideStage ? "0px" : `${DEFAULT_DEVICE_FRAME_MIN_HEIGHT_PX}px`,
    flex: isSlideStage ? "0 0 auto" : 1,
    aspectRatio: ASPECT_RATIO_VALUES[aspectRatio],
    backgroundColor: isSlideStage ? "var(--deck-stage-mat-bg)" : "var(--bg-surface)",
    border: isSlideStage ? "1px solid var(--deck-stage-border)" : "1px solid var(--border-default)",
    borderRadius: "var(--radius-md)",
    boxShadow: "var(--shadow-sm)",
    overflow: "hidden",
    display: "flex",
    flexDirection: "column",
    transition: "width var(--duration-fast) var(--ease-standard)",
    "--slide-scale": String(slideScale),
    "--slide-w": dims.w,
    "--slide-h": dims.h,
  };
}

function useStageAreaMeasurement(ref: React.RefObject<HTMLDivElement | null>) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const sync = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) setSize({ width: Math.round(r.width), height: Math.round(r.height) });
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

function buildDeviceStatusLabel(opts: {
  isSlideStage: boolean;
  scaledViewport: { logicalWidth: number; logicalHeight: number; scale: number } | null;
  aspectRatio: "auto" | "16-9" | "16-10";
  activeSubState: FixtureVariant;
  normalizedPreset: ViewportPreset;
  isPortVerified: boolean;
  slideScale: number;
  formatNumber: (v: number) => string;
}): string {
  const statusTag = opts.isPortVerified ? "CSPRNG_VERIFIED" : "STRICT_OFFLINE";
  const scalePct = Math.round((opts.scaledViewport ? opts.scaledViewport.scale : opts.slideScale) * SCALE_PCT_MULTIPLIER);
  if (opts.isSlideStage) return `${opts.aspectRatio.toUpperCase()} • ${opts.formatNumber(scalePct)}% • ${statusTag}`;
  if (opts.scaledViewport) return `${opts.normalizedPreset.toUpperCase()} • ${opts.formatNumber(scalePct)}% • ${opts.activeSubState} • ${statusTag}`;
  return `${opts.normalizedPreset.toUpperCase()} • ${opts.activeSubState} • ${statusTag}`;
}

export const PreviewDeviceFrame: React.FC<{
  routeBadge: string; viewportPreset: ViewportPreset | "desktop" | "tablet" | "mobile"; structureLens: "userflow" | "slide-cms";
  zoomMode: "fit" | "pan-100"; slideScale: number;
  activeSubState: FixtureVariant; aspectRatio: "auto" | "16-9" | "16-10";
  isPortVerified: boolean; protocolError?: string | null; wrappedSrcDoc: string; iframeRef: React.RefObject<HTMLIFrameElement | null>;
  onLoad: () => void; pointerMode: "interact" | "click-dom" | "drag-box";
  visiblePins: ElementCommentResponse[]; elementRects: Record<string, ElementRectBox>;
  poolSlots?: IframeKeepAliveSlot[]; activeSlotId?: string;
  onSlotLoad?: (slotId: string, el: HTMLIFrameElement | null) => void;
  onOpenComments: () => void; onRegionClick: (regionId: string, label: string) => void;
  onSpatialTargetSelect?: (target: SpatialTargetSelection) => void;
  spatialOverlayNode?: React.ReactNode;
  has3dFx?: boolean;
  isLive3dActive?: boolean;
  isLive3dStarting?: boolean;
  onToggleLive3dPreview?: () => void;
  live3dFrameNode?: React.ReactNode;
}> = (p) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const isSlideStage = p.structureLens === "slide-cms";
  const stageAreaRef = useRef<HTMLDivElement>(null);
  const stageAreaSize = useStageAreaMeasurement(stageAreaRef);
  const normalizedPreset = normalizeViewportPreset(p.viewportPreset);
  const logicalDims = LOGICAL_VIEWPORT_DIMS[normalizedPreset];
  const scaledViewport = !isSlideStage && p.zoomMode !== "pan-100" && stageAreaSize && stageAreaSize.width > 0 && stageAreaSize.width < logicalDims.w
    ? { logicalWidth: logicalDims.w, logicalHeight: Math.max(logicalDims.h, Math.round(stageAreaSize.height / (stageAreaSize.width / logicalDims.w))), scale: Math.max(0.22, stageAreaSize.width / logicalDims.w) }
    : null;
  const pillLabel = buildDeviceStatusLabel({ isSlideStage, scaledViewport, aspectRatio: p.aspectRatio, activeSubState: p.activeSubState, normalizedPreset, isPortVerified: p.isPortVerified, slideScale: p.slideScale, formatNumber });
  const frameStyle = buildPreviewFrameStyle({ isSlideStage, isPan100: isSlideStage && p.zoomMode === "pan-100", viewportPreset: p.viewportPreset, aspectRatio: p.aspectRatio, slideScale: p.slideScale });
  const previewScale = scaledViewport?.scale ?? 1;
  const overlayElementRects = React.useMemo(() => {
    if (previewScale === 1) return p.elementRects;
    const out: Record<string, ElementRectBox> = {};
    for (const [k, r] of Object.entries(p.elementRects)) {
      out[k] = {
        ...r,
        left: Math.round(r.left * previewScale),
        top: Math.round(r.top * previewScale),
        width: Math.round(r.width * previewScale),
        height: Math.round(r.height * previewScale),
      };
    }
    return out;
  }, [p.elementRects, previewScale]);

  return (
    <div className="live-html-frame" data-quotable="true" data-project-preview="true" data-slide-stage={isSlideStage ? "true" : undefined} data-aspect={isSlideStage ? p.aspectRatio : undefined} data-zoom-mode={isSlideStage ? p.zoomMode : undefined} style={frameStyle}>
      <span data-testid="bridge-status-pill" aria-label={pillLabel} style={{ position: "absolute", width: "1px", height: "1px", padding: 0, margin: "-1px", overflow: "hidden", clip: "rect(0, 0, 0, 0)", whiteSpace: "nowrap", border: 0 }}>{pillLabel}</span>
      {p.protocolError && <div role="alert" data-testid="deck-protocol-error-banner" style={{ padding: "6px 12px", backgroundColor: "var(--state-danger)", color: "var(--text-on-action)", fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD }}>{p.protocolError}</div>}
      <div ref={stageAreaRef} style={{ position: "relative", flex: 1, width: "100%", height: "100%", overflow: "hidden", minHeight: isSlideStage ? `${SLIDE_STAGE_MIN_HEIGHT_PX}px` : `${DEFAULT_FRAME_MIN_HEIGHT_PX}px` }}>
        {p.isLive3dActive && p.live3dFrameNode ? (
          p.live3dFrameNode
        ) : (
          <>
            <PreviewIframeLayer title={t("canvas.sandboxIframeTitle", "Sandboxed Live HTML Preview")} isSlideStage={isSlideStage} scaledViewport={scaledViewport} poolSlots={p.poolSlots} activeSlotId={p.activeSlotId} wrappedSrcDoc={p.wrappedSrcDoc} iframeRef={p.iframeRef} onLoad={p.onLoad} onSlotLoad={p.onSlotLoad} />
            <PreviewCommentPinsLayer visiblePins={p.visiblePins} elementRects={overlayElementRects} onOpenComments={p.onOpenComments} />
            {(p.pointerMode === "click-dom" || p.pointerMode === "drag-box") && <MarqueeSelectionOverlay nodeLabel={p.routeBadge} elementRects={overlayElementRects} onRegionClick={p.onRegionClick} onSpatialTargetSelect={p.onSpatialTargetSelect} />}
            {stageAreaSize && React.isValidElement<{ stageWidth?: number; stageHeight?: number }>(p.spatialOverlayNode) ? React.cloneElement(p.spatialOverlayNode, { stageWidth: stageAreaSize.width, stageHeight: stageAreaSize.height }) : p.spatialOverlayNode}
          </>
        )}
      </div>
    </div>
  );
};
