// @story 04.1
// @implements AC-04, AC-07, AC-08
import React, { useCallback, useState, useEffect, useRef } from "react";
import {
  WorkbenchNode,
  WorkbenchTransition,
  WorkbenchViewport,
  FlowWorkbenchState,
} from "../store/flow-workbench-store";
import { calculateZoomPan, Point2D, PortType } from "../utils/dag-algorithms";
import { PortMouseDownArgs } from "./DagNodeCard";
import { useDagKeyboardShortcuts } from "./useDagKeyboardShortcuts";

export const NODE_WIDTH = 220;
export const NODE_HEIGHT = 96;
const ZOOM_BUTTON_STEP = 0.2;
const ZOOM_MIN = 0.2;
const ZOOM_MAX = 2.0;
const FIT_VIEW_ZOOM = 0.78;
const FIT_VIEW_PAN_X = 24;
const FIT_VIEW_PAN_Y = 58;
const WHEEL_ZOOM_SENSITIVITY = 0.005;
const PORT_SNAP_RADIUS = 18;

export interface WiringSourceState {
  nodeId: string;
  portType: PortType;
  startX: number;
  startY: number;
}

const getContainerOffset = (containerRef: React.RefObject<HTMLDivElement | null>): Point2D => {
  const rect = containerRef.current?.getBoundingClientRect();
  return { x: rect?.left ?? 0, y: rect?.top ?? 0 };
};

const clientToWorld = (clientX: number, clientY: number, offset: Point2D, vp: WorkbenchViewport): Point2D => ({
  x: (clientX - offset.x - vp.panX) / vp.zoom,
  y: (clientY - offset.y - vp.panY) / vp.zoom,
});

const findTargetNodeUnderCursor = (nodes: WorkbenchNode[], sourceId: string, mouseX: number, mouseY: number) =>
  nodes.find(
    (n) =>
      n.id !== sourceId &&
      mouseX >= n.posX - PORT_SNAP_RADIUS &&
      mouseX <= n.posX + NODE_WIDTH + PORT_SNAP_RADIUS &&
      mouseY >= n.posY - PORT_SNAP_RADIUS &&
      mouseY <= n.posY + NODE_HEIGHT + PORT_SNAP_RADIUS
  );

export function resolveCanvasCursor(isPanning: boolean, isSpacePressed: boolean, hasDraggedNode: boolean): string {
  if (isPanning || isSpacePressed) return "grabbing";
  if (hasDraggedNode) return "move";
  return "default";
}

export interface UseDagCanvasInteractionsParams {
  state: FlowWorkbenchState;
  visibleNodes?: WorkbenchNode[];
  containerRef: React.RefObject<HTMLDivElement | null>;
  isReadOnly?: boolean;
  defaultNewNodeTitle?: string;
  handleUpdateNodePos: (nodeId: string, posX: number, posY: number) => void;
  handleUpdateVp: (viewport: Partial<WorkbenchViewport>) => void;
  onSelectNode: (nodeId: string | null, isMulti?: boolean) => void;
  onSelectTransition: (transitionId: string | null) => void;
  onAddNode?: (title: string, posX?: number, posY?: number) => void;
  onAddTransition: (sourceNodeId: string, targetNodeId: string, edgeType?: WorkbenchTransition["edgeType"]) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onDuplicateNode?: (nodeId: string) => void;
  onDeleteNode?: (nodeId: string) => void;
  onDeleteTransition?: (transitionId: string) => void;
  onToggleMinimap?: () => void;
}

interface WindowPointerListenerArgs {
  p: UseDagCanvasInteractionsParams;
  draggedNode: { id: string; offsetX: number; offsetY: number } | null;
  setDraggedNode: React.Dispatch<React.SetStateAction<{ id: string; offsetX: number; offsetY: number } | null>>;
  isPanning: boolean;
  setIsPanning: React.Dispatch<React.SetStateAction<boolean>>;
  panStart: Point2D;
  wiringSource: WiringSourceState | null;
  setWiringSource: React.Dispatch<React.SetStateAction<WiringSourceState | null>>;
  setWiringCurrentPos: React.Dispatch<React.SetStateAction<Point2D | null>>;
}

function useCanvasWindowPointerListeners(args: WindowPointerListenerArgs) {
  const { p, draggedNode, setDraggedNode, isPanning, setIsPanning, panStart, wiringSource, setWiringSource, setWiringCurrentPos } = args;
  const latestParamsRef = useRef(p);
  latestParamsRef.current = p;
  useEffect(() => {
    if (!draggedNode && !isPanning && !wiringSource) return;
    const onMove = (e: MouseEvent) => {
      const cur = latestParamsRef.current;
      const offset = getContainerOffset(cur.containerRef);
      if (draggedNode) {
        const w = clientToWorld(e.clientX, e.clientY, offset, cur.state.viewport);
        cur.handleUpdateNodePos(draggedNode.id, Math.round(w.x - draggedNode.offsetX), Math.round(w.y - draggedNode.offsetY));
      } else if (wiringSource) {
        setWiringCurrentPos(clientToWorld(e.clientX, e.clientY, offset, cur.state.viewport));
      } else if (isPanning) {
        cur.handleUpdateVp({ panX: e.clientX - panStart.x, panY: e.clientY - panStart.y });
      }
    };
    const onUp = (e: MouseEvent) => {
      const cur = latestParamsRef.current;
      if (draggedNode) setDraggedNode(null);
      if (isPanning) setIsPanning(false);
      if (wiringSource) {
        const w = clientToWorld(e.clientX, e.clientY, getContainerOffset(cur.containerRef), cur.state.viewport);
        const target = findTargetNodeUnderCursor(cur.visibleNodes ?? cur.state.nodes, wiringSource.nodeId, w.x, w.y);
        if (target) {
          const edgeType =
            wiringSource.portType === "out-branch"
              ? "fallback"
              : wiringSource.portType === "out-top"
                ? "branch"
                : "main";
          cur.onAddTransition(wiringSource.nodeId, target.id, edgeType);
        }
        setWiringSource(null);
        setWiringCurrentPos(null);
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => { window.removeEventListener("mousemove", onMove); window.removeEventListener("mouseup", onUp); };
  }, [draggedNode, isPanning, wiringSource, panStart, setDraggedNode, setIsPanning, setWiringSource, setWiringCurrentPos]);
}

interface WebKitGestureEvent extends Event {
  scale?: number;
  clientX?: number;
  clientY?: number;
}

interface PendingViewportDelta {
  dx: number;
  dy: number;
  zoomScale: number;
  cursorX: number;
  cursorY: number;
}

function resolveGestureCursor(
  ev: WebKitGestureEvent,
  el: HTMLDivElement,
  offset: Point2D
): Point2D {
  if (typeof ev.clientX === "number" && typeof ev.clientY === "number" && (ev.clientX !== 0 || ev.clientY !== 0)) {
    return { x: ev.clientX - offset.x, y: ev.clientY - offset.y };
  }
  const rect = el.getBoundingClientRect();
  return { x: (rect.width || 860) / 2, y: (rect.height || 620) / 2 };
}

function flushPendingViewportDelta(
  pendingRef: React.MutableRefObject<PendingViewportDelta | null>,
  latestParamsRef: React.MutableRefObject<UseDagCanvasInteractionsParams>
): void {
  const pending = pendingRef.current;
  if (!pending) return;
  pendingRef.current = null;
  const cur = latestParamsRef.current;
  const vp = cur.state.viewport;
  if (pending.zoomScale !== 1) {
    const zoomed = calculateZoomPan({
      oldZoom: vp.zoom,
      newZoom: vp.zoom * pending.zoomScale,
      panX: vp.panX,
      panY: vp.panY,
      cursorClientX: pending.cursorX,
      cursorClientY: pending.cursorY,
    });
    cur.handleUpdateVp({
      zoom: zoomed.zoom,
      panX: zoomed.panX - pending.dx,
      panY: zoomed.panY - pending.dy,
    });
    return;
  }
  if (pending.dx !== 0 || pending.dy !== 0) {
    cur.handleUpdateVp({ panX: vp.panX - pending.dx, panY: vp.panY - pending.dy });
  }
}

function useNonPassiveWheelAndGesture(
  containerRef: React.RefObject<HTMLDivElement | null>,
  latestParamsRef: React.MutableRefObject<UseDagCanvasInteractionsParams>
) {
  const pendingRef = useRef<PendingViewportDelta | null>(null);
  const rafIdRef = useRef<number | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    let lastGestureScale = 1;

    const scheduleFlush = () => {
      if (rafIdRef.current !== null) return;
      flushPendingViewportDelta(pendingRef, latestParamsRef);
      if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
        rafIdRef.current = window.requestAnimationFrame(() => {
          rafIdRef.current = null;
          flushPendingViewportDelta(pendingRef, latestParamsRef);
        });
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const offset = getContainerOffset(containerRef);
      const cx = e.clientX - offset.x;
      const cy = e.clientY - offset.y;
      const prev = pendingRef.current ?? { dx: 0, dy: 0, zoomScale: 1, cursorX: cx, cursorY: cy };
      if (e.ctrlKey || e.metaKey) {
        const factor = Math.max(0.25, 1 + -e.deltaY * WHEEL_ZOOM_SENSITIVITY);
        prev.zoomScale *= factor;
        prev.cursorX = cx;
        prev.cursorY = cy;
      } else {
        prev.dx += e.deltaX;
        prev.dy += e.deltaY;
      }
      pendingRef.current = prev;
      scheduleFlush();
    };

    const onGestureStart = (rawEv: Event) => {
      rawEv.preventDefault();
      const ev = rawEv as WebKitGestureEvent;
      lastGestureScale = typeof ev.scale === "number" && ev.scale > 0 ? ev.scale : 1;
    };

    const onGestureChange = (rawEv: Event) => {
      rawEv.preventDefault();
      const ev = rawEv as WebKitGestureEvent;
      const nextScale = typeof ev.scale === "number" && ev.scale > 0 ? ev.scale : 1;
      const ratio = nextScale / lastGestureScale;
      lastGestureScale = nextScale;
      if (!Number.isFinite(ratio) || ratio === 1) return;
      const pt = resolveGestureCursor(ev, el, getContainerOffset(containerRef));
      const prev = pendingRef.current ?? { dx: 0, dy: 0, zoomScale: 1, cursorX: pt.x, cursorY: pt.y };
      prev.zoomScale *= ratio;
      prev.cursorX = pt.x;
      prev.cursorY = pt.y;
      pendingRef.current = prev;
      scheduleFlush();
    };

    const onGestureEnd = (rawEv: Event) => {
      rawEv.preventDefault();
      lastGestureScale = 1;
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", onGestureStart, { passive: false });
    el.addEventListener("gesturechange", onGestureChange, { passive: false });
    el.addEventListener("gestureend", onGestureEnd, { passive: false });

    return () => {
      if (rafIdRef.current !== null && typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      pendingRef.current = null;
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGestureStart);
      el.removeEventListener("gesturechange", onGestureChange);
      el.removeEventListener("gestureend", onGestureEnd);
    };
  }, [containerRef, latestParamsRef]);
}

function computeFitViewport(p: UseDagCanvasInteractionsParams): Partial<WorkbenchViewport> {
  const nodes = p.visibleNodes ?? p.state.nodes;
  if (nodes.length === 0) {
    return { zoom: FIT_VIEW_ZOOM, panX: FIT_VIEW_PAN_X, panY: FIT_VIEW_PAN_Y };
  }
  const rect = p.containerRef.current?.getBoundingClientRect();
  const cw = rect && rect.width > 120 ? rect.width : 860;
  const ch = rect && rect.height > 120 ? rect.height : 620;
  const minX = Math.min(...nodes.map((n) => n.posX));
  const maxX = Math.max(...nodes.map((n) => n.posX + NODE_WIDTH));
  const minY = Math.min(...nodes.map((n) => n.posY));
  const maxY = Math.max(...nodes.map((n) => n.posY + NODE_HEIGHT));
  const spanX = Math.max(maxX - minX, NODE_WIDTH);
  const spanY = Math.max(maxY - minY, NODE_HEIGHT);
  const zoom = Math.max(0.42, Math.min(0.92, Math.min((cw - 96) / spanX, (ch - 136) / spanY)));
  const panX = Math.round((cw - spanX * zoom) / 2 - minX * zoom);
  const panY = Math.round(Math.max(56, (ch - spanY * zoom) / 2) - minY * zoom);
  return { zoom: Number(zoom.toFixed(2)), panX, panY };
}

export function useDagCanvasInteractions(p: UseDagCanvasInteractionsParams) {
  const latestParamsRef = useRef(p);
  latestParamsRef.current = p;
  const [isPanning, setIsPanning] = useState(false);
  const [panStart, setPanStart] = useState<Point2D>({ x: 0, y: 0 });
  const [isSpacePressed, setIsSpacePressed] = useState(false);
  const [draggedNode, setDraggedNode] = useState<{ id: string; offsetX: number; offsetY: number } | null>(null);
  const [wiringSource, setWiringSource] = useState<WiringSourceState | null>(null);
  const [wiringCurrentPos, setWiringCurrentPos] = useState<Point2D | null>(null);
  const isSpaceRef = useRef(isSpacePressed);
  isSpaceRef.current = isSpacePressed;

  const handleFitView = useCallback(
    () => latestParamsRef.current.handleUpdateVp(computeFitViewport(latestParamsRef.current)),
    []
  );

  useDagKeyboardShortcuts({
    state: p.state, handleUpdateVp: p.handleUpdateVp, setIsSpacePressed,
    onUndo: p.onUndo, onRedo: p.onRedo, onDuplicateNode: p.onDuplicateNode,
    onDeleteNode: p.onDeleteNode, onDeleteTransition: p.onDeleteTransition, onToggleMinimap: p.onToggleMinimap,
    onFitView: handleFitView,
  });
  useCanvasWindowPointerListeners({
    p, draggedNode, setDraggedNode, isPanning, setIsPanning, panStart, wiringSource, setWiringSource, setWiringCurrentPos,
  });
  useNonPassiveWheelAndGesture(p.containerRef, latestParamsRef);

  const isBgTarget = (t: EventTarget | null) => {
    const curContainer = latestParamsRef.current.containerRef.current;
    return t === curContainer || (t as HTMLElement)?.classList.contains("dag-canvas-bg");
  };

  const handleCanvasMouseDown = useCallback((e: React.MouseEvent) => {
    const cur = latestParamsRef.current;
    if (!isBgTarget(e.target) && e.button !== 1 && !isSpaceRef.current) return;
    e.preventDefault();
    setIsPanning(true);
    setPanStart({ x: e.clientX - cur.state.viewport.panX, y: e.clientY - cur.state.viewport.panY });
    cur.onSelectNode(null);
    cur.onSelectTransition(null);
  }, []);

  const handleCanvasDoubleClick = useCallback((e: React.MouseEvent) => {
    if (!isBgTarget(e.target)) return;
    const cur = latestParamsRef.current;
    const w = clientToWorld(e.clientX, e.clientY, getContainerOffset(cur.containerRef), cur.state.viewport);
    cur.onAddNode?.(cur.defaultNewNodeTitle || "Màn hình mới", Math.round(w.x), Math.round(w.y));
  }, []);

  const handleNodeMouseDown = useCallback((e: React.MouseEvent, node: WorkbenchNode) => {
    e.stopPropagation();
    const cur = latestParamsRef.current;
    const isMulti = e.shiftKey || e.metaKey || e.ctrlKey;
    cur.onSelectNode(node.id, isMulti);
    cur.onSelectTransition(null);
    if (cur.isReadOnly) return;
    const w = clientToWorld(e.clientX, e.clientY, getContainerOffset(cur.containerRef), cur.state.viewport);
    setDraggedNode({ id: node.id, offsetX: w.x - node.posX, offsetY: w.y - node.posY });
  }, []);

  const handlePortMouseDown = useCallback((args: PortMouseDownArgs) => {
    args.e.stopPropagation();
    setWiringSource({ nodeId: args.nodeId, portType: args.portType, startX: args.startX, startY: args.startY });
    setWiringCurrentPos({ x: args.startX, y: args.startY });
  }, []);

  const handleZoomIn = useCallback(() => {
    const cur = latestParamsRef.current;
    cur.handleUpdateVp({ zoom: Math.min(cur.state.viewport.zoom + ZOOM_BUTTON_STEP, ZOOM_MAX) });
  }, []);

  const handleZoomOut = useCallback(() => {
    const cur = latestParamsRef.current;
    cur.handleUpdateVp({ zoom: Math.max(cur.state.viewport.zoom - ZOOM_BUTTON_STEP, ZOOM_MIN) });
  }, []);

  const handleResetZoom = useCallback(() => {
    latestParamsRef.current.handleUpdateVp({ zoom: 1.0, panX: 0, panY: 0 });
  }, []);

  return {
    isPanning, isSpacePressed, draggedNode, wiringSource, wiringCurrentPos,
    handleCanvasMouseDown,
    handleCanvasDoubleClick,
    handleNodeMouseDown,
    handlePortMouseDown,
    handleZoomIn,
    handleZoomOut,
    handleResetZoom,
    handleFitView,
  };
}
