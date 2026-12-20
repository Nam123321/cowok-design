// @story 06.1
// Shared trackpad pinch & Ctrl/Cmd+wheel zoom math matching useDagCanvasInteractions.ts
import { clampPreviewZoom } from "../hooks/useCompanionViewportHooks";

export const PREVIEW_WHEEL_ZOOM_SENSITIVITY = 0.005;
const MIN_WHEEL_FACTOR = 0.25;

export interface ZoomGestureTrackerState {
  lastPropZoom: number | "fit" | undefined;
  liveScale: number;
  emittedScales: Set<number>;
  lastGestureScale: number;
}

const isFitPropZoom = (z: number | "fit" | undefined): boolean => z === undefined || z === "fit";

export function createZoomGestureTrackerState(
  initialPropZoom: number | "fit" | undefined,
  initialFitScale: number,
): ZoomGestureTrackerState {
  return {
    lastPropZoom: initialPropZoom,
    liveScale: typeof initialPropZoom === "number" ? initialPropZoom : initialFitScale,
    emittedScales: new Set<number>(),
    lastGestureScale: 1,
  };
}

export function syncZoomTrackerWithProps(
  st: ZoomGestureTrackerState,
  propZoom: number | "fit" | undefined,
  fitScale: number,
): void {
  if (st.lastPropZoom !== propZoom) {
    st.lastPropZoom = propZoom;
    if (typeof propZoom === "number" && st.emittedScales.has(propZoom)) {
      for (const s of st.emittedScales) {
        st.emittedScales.delete(s);
        if (s === propZoom) break;
      }
    } else {
      st.emittedScales.clear();
      st.liveScale = typeof propZoom === "number" ? propZoom : fitScale;
    }
    return;
  }
  if (isFitPropZoom(propZoom) && st.emittedScales.size === 0) {
    st.liveScale = fitScale;
  }
}

export function recordEmittedZoomScale(st: ZoomGestureTrackerState, val: number): void {
  if (st.emittedScales.size >= 16) {
    const first = st.emittedScales.values().next().value;
    if (first !== undefined) st.emittedScales.delete(first);
  }
  st.emittedScales.add(val);
}

export function computeWheelZoomScale(currentScale: number, deltaY: number): number {
  const factor = Math.max(MIN_WHEEL_FACTOR, 1 + -deltaY * PREVIEW_WHEEL_ZOOM_SENSITIVITY);
  return clampPreviewZoom(currentScale * factor);
}

export function applyGestureZoomDelta(
  st: ZoomGestureTrackerState,
  gesture: { kind: "wheel" | "gesturestart" | "gesturechange" | "gestureend"; deltaY?: number; scale?: number },
  currentFitScale: number,
): number | null {
  if (isFitPropZoom(st.lastPropZoom) && st.emittedScales.size === 0) {
    st.liveScale = currentFitScale;
  }
  if (gesture.kind === "wheel" && typeof gesture.deltaY === "number" && Number.isFinite(gesture.deltaY)) {
    const next = computeWheelZoomScale(st.liveScale, gesture.deltaY);
    if (next === st.liveScale && !isFitPropZoom(st.lastPropZoom)) return null;
    st.liveScale = next;
    recordEmittedZoomScale(st, next);
    return next;
  }
  if (gesture.kind === "gesturestart") {
    st.lastGestureScale = typeof gesture.scale === "number" && gesture.scale > 0 ? gesture.scale : 1;
    return null;
  }
  if (gesture.kind === "gesturechange" && typeof gesture.scale === "number" && Number.isFinite(gesture.scale)) {
    const nextRaw = gesture.scale > 0 ? gesture.scale : 1;
    const prevRaw = st.lastGestureScale > 0 ? st.lastGestureScale : 1;
    const ratio = nextRaw / prevRaw;
    st.lastGestureScale = nextRaw;
    if (!Number.isFinite(ratio) || ratio === 1) return null;
    const next = clampPreviewZoom(st.liveScale * ratio);
    if (next === st.liveScale && !isFitPropZoom(st.lastPropZoom)) return null;
    st.liveScale = next;
    recordEmittedZoomScale(st, next);
    return next;
  }
  if (gesture.kind === "gestureend") {
    st.lastGestureScale = 1;
  }
  return null;
}

const IFRAME_GESTURE_DEDUPE_MS = 28;
let lastIframePreviewGestureTs = 0;

export function markIframePreviewGestureHandled(): void {
  lastIframePreviewGestureTs = Date.now();
}

export function wasIframePreviewGestureRecent(): boolean {
  return Date.now() - lastIframePreviewGestureTs < IFRAME_GESTURE_DEDUPE_MS;
}
