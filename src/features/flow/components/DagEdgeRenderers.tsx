// @story 04.1, 05.1, 05.5
// @implements AC-04, Story 05.5 Native EDGE_CASE Dashed & Loopback Arc Rendering
import React from "react";
import { useTranslation } from "@/hooks/useTranslation";
import { WorkbenchNode, WorkbenchTransition } from "../store/flow-workbench-store";
import { calculateCubicBezier, Point2D, PortType } from "../utils/dag-algorithms";
import { resolveEffectiveSourcePortType, type RoutedEdgeResult } from "../utils/dag-edge-router";

const LABEL_WIDTH = 94;
const LABEL_HEIGHT = 22;
const LABEL_CORNER_RADIUS = 11;
const MAX_CONDITION_LABEL_LENGTH = 14;
const TRUNCATED_LABEL_LENGTH = 12;
const HITBOX_STROKE_WIDTH = 16;
const LOOPBACK_ARC_DROP_PX = 76;
const LOOPBACK_HALF_OFFSET = 0.5;
const CUBIC_END_WEIGHT = 0.125;
const CUBIC_CTRL_WEIGHT = 0.375;

export const getPortCoordinates = (
  node: WorkbenchNode,
  portType: PortType,
  nodeWidth: number,
  nodeHeight: number
): Point2D => {
  if (portType === "in") return { x: node.posX, y: node.posY + nodeHeight / 2 };
  if (portType === "in-top" || portType === "out-top") return { x: node.posX + nodeWidth / 2, y: node.posY };
  if (portType === "out-branch") return { x: node.posX + nodeWidth / 2, y: node.posY + nodeHeight };
  return { x: node.posX + nodeWidth, y: node.posY + nodeHeight / 2 };
};

export const getEdgeStyle = (
  edgeType?: WorkbenchTransition["edgeType"],
  isDraft?: boolean,
  flowTier?: string
) => {
  if (edgeType === "loopback") return { strokeColor: "var(--agent-accent)", strokeDasharray: "4,3", markerId: "url(#arrow-loopback)" };
  if (flowTier === "EDGE_CASE" || edgeType === "fallback") return { strokeColor: "var(--state-warning)", strokeDasharray: "6,4", markerId: "url(#arrow-edge-case)" };
  if (edgeType === "branch") return { strokeColor: "var(--human-accent)", strokeDasharray: "6,4", markerId: "url(#arrow-branch)" };
  return { strokeColor: "var(--action-primary)", strokeDasharray: isDraft ? "5,3" : "none", markerId: "url(#arrow-main)" };
};

const buildLoopbackArc = (p0: Point2D, p3: Point2D): { d: string; midpoint: Point2D } => {
  const dropY = Math.max(p0.y, p3.y) + LOOPBACK_ARC_DROP_PX;
  const spanX = Math.max(Math.abs(p0.x - p3.x) * LOOPBACK_HALF_OFFSET, LOOPBACK_ARC_DROP_PX);
  const c1 = { x: p0.x + spanX, y: dropY };
  const c2 = { x: p3.x - spanX, y: dropY };
  return {
    d: `M ${p0.x} ${p0.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${p3.x} ${p3.y}`,
    midpoint: {
      x: CUBIC_END_WEIGHT * (p0.x + p3.x) + CUBIC_CTRL_WEIGHT * (c1.x + c2.x),
      y: CUBIC_END_WEIGHT * (p0.y + p3.y) + CUBIC_CTRL_WEIGHT * (c1.y + c2.y),
    },
  };
};

const formatConditionLabel = (label?: string): string | null => {
  if (!label) return null;
  return label.length > MAX_CONDITION_LABEL_LENGTH ? `${label.slice(0, TRUNCATED_LABEL_LENGTH)}…` : label;
};

const PORT_DOT_RADIUS_PX = 6;

export const DagSvgDefs: React.FC = () => (
  <defs>
    <marker id="arrow-main" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--action-primary)" />
    </marker>
    <marker id="arrow-branch" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--human-accent)" />
    </marker>
    <marker id="arrow-fallback" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--agent-accent)" />
    </marker>
    <marker id="arrow-edge-case" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--state-warning)" />
    </marker>
    <marker id="arrow-loopback" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--agent-accent)" />
    </marker>
  </defs>
);

const LOOPBACK_CURVE_DY_RATIO = 0.45;
const LOOPBACK_CURVE_MIN_DY = 36;
const SATELLITE_MODAL_MIN_DY_PX = 60;
const LOOPBACK_IDLE_OPACITY = 0.65;
const EDGE_OPACITY_FOCUSED = 1;
const EDGE_OPACITY_INTRA = 0.85;
const EDGE_OPACITY_CROSS_DIM = 0.18;
const EDGE_STROKE_SELECTED = "2.5";
const EDGE_STROKE_FOCUSED = "2.2";
const EDGE_STROKE_INTRA = "1.75";
const EDGE_STROKE_DIM = "1.5";

const buildVerticalModalCurve = (p0: Point2D, p3: Point2D): { d: string; midpoint: Point2D } => {
  const dy = Math.max(Math.abs(p3.y - p0.y) * LOOPBACK_CURVE_DY_RATIO, LOOPBACK_CURVE_MIN_DY);
  const c1 = { x: p0.x, y: p0.y + dy };
  const c2 = { x: p3.x, y: p3.y - dy };
  return {
    d: `M ${p0.x} ${p0.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${p3.x} ${p3.y}`,
    midpoint: {
      x: CUBIC_END_WEIGHT * (p0.x + p3.x) + CUBIC_CTRL_WEIGHT * (c1.x + c2.x),
      y: CUBIC_END_WEIGHT * (p0.y + p3.y) + CUBIC_CTRL_WEIGHT * (c1.y + c2.y),
    },
  };
};

interface TransitionCurveInput {
  isLoopback: boolean;
  isSatelliteModal: boolean;
  p0: Point2D;
  p3: Point2D;
  sourcePortType: PortType;
}

function computeTransitionCurve({ isLoopback, isSatelliteModal, p0, p3, sourcePortType }: TransitionCurveInput): { d: string; midpoint: Point2D } {
  if (isLoopback) return buildLoopbackArc(p0, p3);
  if (isSatelliteModal) return buildVerticalModalCurve(p0, p3);
  return calculateCubicBezier(p0, p3, sourcePortType, "in");
}

function resolveEdgeVisualWeights(opts: {
  isSelected: boolean;
  isFocused: boolean;
  isDimmed: boolean;
  isLoopback: boolean;
}) {
  if (opts.isSelected) return { opacity: EDGE_OPACITY_FOCUSED, strokeWidth: EDGE_STROKE_SELECTED };
  if (opts.isFocused) return { opacity: EDGE_OPACITY_FOCUSED, strokeWidth: EDGE_STROKE_FOCUSED };
  if (opts.isDimmed) return { opacity: EDGE_OPACITY_CROSS_DIM, strokeWidth: EDGE_STROKE_DIM };
  if (opts.isLoopback) return { opacity: LOOPBACK_IDLE_OPACITY, strokeWidth: EDGE_STROKE_INTRA };
  return { opacity: EDGE_OPACITY_INTRA, strokeWidth: EDGE_STROKE_INTRA };
}

interface EdgeRenderInput {
  transition: WorkbenchTransition;
  source: WorkbenchNode;
  target: WorkbenchNode;
  isSelected: boolean;
  isFocused: boolean;
  isDimmed: boolean;
  showLabel: boolean;
  nodeWidth: number;
  nodeHeight: number;
  sourceSize?: { width: number; height: number };
  targetSize?: { width: number; height: number };
  flowTier?: string;
  routedCurve?: RoutedEdgeResult;
  labelPos?: Point2D;
}

function resolveFallbackEndpoints(p: EdgeRenderInput, basePort: PortType, isLoopback: boolean) {
  const srcW = p.sourceSize?.width ?? p.nodeWidth;
  const srcH = p.sourceSize?.height ?? p.nodeHeight;
  const dstW = p.targetSize?.width ?? p.nodeWidth;
  const dstH = p.targetSize?.height ?? p.nodeHeight;
  const isSat = !isLoopback && p.target.nodeType === "modal" && p.target.posY >= p.source.posY + SATELLITE_MODAL_MIN_DY_PX;
  const p0 = isSat ? { x: p.source.posX + srcW / 2, y: p.source.posY + srcH } : getPortCoordinates(p.source, basePort, srcW, srcH);
  const rawP3 = isSat ? { x: p.target.posX + dstW / 2, y: p.target.posY - PORT_DOT_RADIUS_PX } : getPortCoordinates(p.target, "in", dstW, dstH);
  const p3 = isSat ? rawP3 : { x: rawP3.x - PORT_DOT_RADIUS_PX, y: rawP3.y };
  return computeTransitionCurve({ isLoopback, isSatelliteModal: isSat, p0, p3, sourcePortType: basePort });
}

function buildTransitionRenderModel(p: EdgeRenderInput) {
  const isLoopback = p.transition.edgeType === "loopback";
  const resolvedTier = p.flowTier || (p.transition.edgeType === "fallback" || isLoopback ? "EDGE_CASE" : "PRIMARY");
  const basePort: PortType = p.transition.edgeType === "fallback" || resolvedTier === "EDGE_CASE" ? "out-branch" : "out-main";
  const sourcePortType = p.routedCurve ? resolveEffectiveSourcePortType(p.routedCurve, basePort) : basePort;
  const curve = p.routedCurve ?? resolveFallbackEndpoints(p, basePort, isLoopback);
  return {
    resolvedTier,
    sourcePortType,
    curve,
    labelPt: p.labelPos ?? curve.midpoint,
    edgeStyle: getEdgeStyle(p.transition.edgeType, p.transition.status === "draft", resolvedTier),
    visual: resolveEdgeVisualWeights({ isSelected: p.isSelected, isFocused: p.isFocused, isDimmed: p.isDimmed, isLoopback }),
    displayLabel: p.showLabel ? formatConditionLabel(p.transition.conditionLabel) : null,
  };
}

export interface DagTransitionEdgeProps {
  transition: WorkbenchTransition;
  source: WorkbenchNode;
  target: WorkbenchNode;
  isSelected: boolean;
  onSelectTransition: (transitionId: string) => void;
  nodeWidth: number;
  nodeHeight: number;
  sourceSize?: { width: number; height: number };
  targetSize?: { width: number; height: number };
  flowTier?: string;
  routedCurve?: RoutedEdgeResult;
  labelPos?: Point2D;
  isFocused?: boolean;
  isDimmed?: boolean;
  showLabel?: boolean;
  onHoverChange?: (hovered: boolean) => void;
}

export const DagTransitionEdge = React.memo(function DagTransitionEdge(props: DagTransitionEdgeProps) {
  const { transition, source, target, isSelected, onSelectTransition, routedCurve, isFocused = false, onHoverChange } = props;
  const { t } = useTranslation();
  const model = buildTransitionRenderModel({ ...props, isFocused, isDimmed: Boolean(props.isDimmed), showLabel: props.showLabel ?? true });
  const strokeColor = isSelected || isFocused ? "var(--action-primary)" : model.edgeStyle.strokeColor;
  const handleClick = (e: React.MouseEvent) => { e.stopPropagation(); onSelectTransition(transition.id); };

  return (
    <g
      className="dag-edge-group"
      data-testid={`dag-edge-${transition.id}`}
      data-source-id={source.id}
      data-target-id={target.id}
      data-source-port={model.sourcePortType}
      data-flow-tier={model.resolvedTier}
      data-edge-type={transition.edgeType}
      data-route-kind={routedCurve?.routeKind}
      opacity={model.visual.opacity}
      onMouseEnter={() => onHoverChange?.(true)}
      onMouseLeave={() => onHoverChange?.(false)}
      aria-label={t("flow.dagEdge", `Transition ${transition.triggerEvent}`)}
    >
      <path d={model.curve.d} fill="none" stroke="transparent" strokeWidth={HITBOX_STROKE_WIDTH} style={{ cursor: "pointer", pointerEvents: "stroke" }} onClick={handleClick} />
      <path d={model.curve.d} fill="none" stroke={strokeColor} strokeWidth={model.visual.strokeWidth} strokeDasharray={model.edgeStyle.strokeDasharray} strokeLinejoin="round" strokeLinecap="round" markerEnd={model.edgeStyle.markerId} style={{ pointerEvents: "none" }} />
      {model.displayLabel && (
        <g transform={`translate(${model.labelPt.x}, ${model.labelPt.y})`} style={{ cursor: "pointer", pointerEvents: "auto" }} onClick={handleClick}>
          <rect x={-LABEL_WIDTH / 2} y={-LABEL_HEIGHT / 2} width={LABEL_WIDTH} height={LABEL_HEIGHT} rx={LABEL_CORNER_RADIUS} fill="var(--bg-surface)" stroke={strokeColor} strokeWidth="1" />
          <text x="0" y="3" textAnchor="middle" fontSize="10" fontWeight="500" fill="var(--text-secondary)" fontFamily="var(--font-sans)">{model.displayLabel}</text>
        </g>
      )}
    </g>
  );
});
