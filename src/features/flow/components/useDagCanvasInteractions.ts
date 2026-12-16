// @story 04.1
// @implements AC-04, AC-07, AC-08
import React, { useState, useEffect, useRef } from "react";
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
        if (target) cur.onAddTransition(wiringSource.nodeId, target.id, wiringSource.portType === "out-branch" ? "fallback" : "main");
        setWiringSource(null);
        setWiringCurrentPos(null);
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => { window.removeEventListener("mousemove", onMove); window.removeEventListener("mouseup", onUp); };
  }, [draggedNode, isPanning, wiringSource, panStart, setDraggedNode, setIsPanning, setWiringSource, setWiringCurrentPos]);
}

function buildWheelHandler(p: UseDagCanvasInteractionsParams) {
  return (e: React.WheelEvent) => {
    e.preventDefault();
    const offset = getContainerOffset(p.containerRef);
    if (e.ctrlKey || e.metaKey) {
      p.handleUpdateVp(
        calculateZoomPan({
          oldZoom: p.state.viewport.zoom,
          newZoom: p.state.viewport.zoom * (1 + -e.deltaY * WHEEL_ZOOM_SENSITIVITY),
          panX: p.state.viewport.panX,
          panY: p.state.viewport.panY,
          cursorClientX: e.clientX - offset.x,
          cursorClientY: e.clientY - offset.y,
        })
      );
    } else {
      p.handleUpdateVp({ panX: p.state.viewport.panX - e.deltaX, panY: p.state.viewport.panY - e.deltaY });
    }
  };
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
  const [isPanning, setIsPanning] = useState(false);
  const [panStart, setPanStart] = useState<Point2D>({ x: 0, y: 0 });
  const [isSpacePressed, setIsSpacePressed] = useState(false);
  const [draggedNode, setDraggedNode] = useState<{ id: string; offsetX: number; offsetY: number } | null>(null);
  const [wiringSource, setWiringSource] = useState<WiringSourceState | null>(null);
  const [wiringCurrentPos, setWiringCurrentPos] = useState<Point2D | null>(null);
  const handleFitView = () => p.handleUpdateVp(computeFitViewport(p));

  useDagKeyboardShortcuts({
    state: p.state, handleUpdateVp: p.handleUpdateVp, setIsSpacePressed,
    onUndo: p.onUndo, onRedo: p.onRedo, onDuplicateNode: p.onDuplicateNode,
    onDeleteNode: p.onDeleteNode, onDeleteTransition: p.onDeleteTransition, onToggleMinimap: p.onToggleMinimap,
    onFitView: handleFitView,
  });
  useCanvasWindowPointerListeners({
    p, draggedNode, setDraggedNode, isPanning, setIsPanning, panStart, wiringSource, setWiringSource, setWiringCurrentPos,
  });
  const isBg = (t: EventTarget | null) => t === p.containerRef.current || (t as HTMLElement)?.classList.contains("dag-canvas-bg");

  return {
    isPanning, isSpacePressed, draggedNode, wiringSource, wiringCurrentPos,
    handleWheel: buildWheelHandler(p),
    handleCanvasMouseDown: (e: React.MouseEvent) => {
      if (!isBg(e.target) && e.button !== 1 && !isSpacePressed) return;
      e.preventDefault();
      setIsPanning(true);
      setPanStart({ x: e.clientX - p.state.viewport.panX, y: e.clientY - p.state.viewport.panY });
      p.onSelectNode(null); p.onSelectTransition(null);
    },
    handleCanvasDoubleClick: (e: React.MouseEvent) => {
      if (!isBg(e.target)) return;
      const w = clientToWorld(e.clientX, e.clientY, getContainerOffset(p.containerRef), p.state.viewport);
      p.onAddNode?.(p.defaultNewNodeTitle || "Màn hình mới", Math.round(w.x), Math.round(w.y));
    },
    handleNodeMouseDown: (e: React.MouseEvent, node: WorkbenchNode) => {
      e.stopPropagation();
      const isMulti = e.shiftKey || e.metaKey || e.ctrlKey;
      p.onSelectNode(node.id, isMulti);
      p.onSelectTransition(null);
      if (p.isReadOnly) return;
      const w = clientToWorld(e.clientX, e.clientY, getContainerOffset(p.containerRef), p.state.viewport);
      setDraggedNode({ id: node.id, offsetX: w.x - node.posX, offsetY: w.y - node.posY });
    },
    handlePortMouseDown: (args: PortMouseDownArgs) => {
      args.e.stopPropagation();
      setWiringSource({ nodeId: args.nodeId, portType: args.portType, startX: args.startX, startY: args.startY });
      setWiringCurrentPos({ x: args.startX, y: args.startY });
    },
    handleZoomIn: () => p.handleUpdateVp({ zoom: Math.min(p.state.viewport.zoom + ZOOM_BUTTON_STEP, ZOOM_MAX) }),
    handleZoomOut: () => p.handleUpdateVp({ zoom: Math.max(p.state.viewport.zoom - ZOOM_BUTTON_STEP, ZOOM_MIN) }),
    handleResetZoom: () => p.handleUpdateVp({ zoom: 1.0, panX: 0, panY: 0 }),
    handleFitView,
  };
}
