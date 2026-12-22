// @story 04.1, 05.1
// @implements AC-04, AC-07, AC-08, Law-of-Simplicity Compact 2-3 Row DAG Card
import React, { useEffect, useRef, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useTranslation } from "@/hooks/useTranslation";
import { WorkbenchNode, NodeSubState } from "../store/flow-workbench-store";
import type { NodeJobStatus } from "../store/keyed-parallel-coordinator";
import { DagNodeHeader, DagNodePorts, type EdgeHighlightRole, PortMouseDownArgs } from "./DagNodeHeaderAndPorts";

export type { PortMouseDownArgs };

export interface ExtendedWorkbenchNode extends WorkbenchNode {
  ctaFfId?: string;
  sourceCtaFfId?: string;
  ctaLabel?: string;
  metadata?: Record<string, unknown>;
}

export interface DagNodeCardProps {
  node: WorkbenchNode;
  isSelected: boolean;
  isOrphan?: boolean;
  compactMode?: boolean;
  readOnly?: boolean;
  stepIndex?: number;
  onNodeMouseDown: (e: React.MouseEvent, node: WorkbenchNode) => void;
  onPortMouseDown: (args: PortMouseDownArgs) => void;
  onUpdateNote: (nodeId: string, note: string) => void;
  onDuplicateNode?: (nodeId: string) => void;
  onRenameNode?: (nodeId: string, title: string) => void;
  onDeleteNode?: (nodeId: string) => void;
  onCommentOnNode?: (screenKey: string) => void;
  nodeWidth: number;
  nodeHeight: number;
  onMeasureNodeSize?: (nodeId: string, width: number, height: number) => void;
  flowTier?: "PRIMARY" | "EDGE_CASE";
  severityBand?: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  edgeHighlightRole?: EdgeHighlightRole | null;
  executionStatus?: { status: NodeJobStatus; queuePosition?: number };
}

const getNodeVisualFrame = (
  isSelected: boolean,
  isDraft: boolean,
  flowTier?: "PRIMARY" | "EDGE_CASE",
  edgeHighlightRole?: EdgeHighlightRole | null
): { border: string; boxShadow: string; zIndex: number } => {
  if (edgeHighlightRole === "source") {
    return { border: "2.5px solid var(--action-primary)", boxShadow: "0 0 0 4px var(--dag-source-ring), var(--shadow-md)", zIndex: 11 };
  }
  if (edgeHighlightRole === "target-edge-case") {
    return { border: "2.5px dashed var(--state-warning)", boxShadow: "0 0 0 4px var(--dag-edgecase-ring), var(--shadow-md)", zIndex: 11 };
  }
  if (edgeHighlightRole === "target-main") {
    return { border: "2.5px solid var(--state-success)", boxShadow: "0 0 0 4px var(--dag-target-ring), var(--shadow-md)", zIndex: 11 };
  }
  if (isSelected) {
    return { border: "2.5px solid var(--action-primary)", boxShadow: "0 0 0 4px var(--dag-selected-ring), var(--shadow-lg)", zIndex: 12 };
  }
  if (flowTier === "EDGE_CASE") {
    return { border: "1.5px dashed var(--state-warning)", boxShadow: "var(--shadow-sm)", zIndex: IDLE_CARD_Z_INDEX };
  }
  if (isDraft) {
    return { border: "1.5px dashed var(--action-primary)", boxShadow: "var(--shadow-sm)", zIndex: IDLE_CARD_Z_INDEX };
  }
  return { border: "1px solid var(--border-subtle)", boxShadow: "var(--shadow-sm)", zIndex: IDLE_CARD_Z_INDEX };
};

const WARNING_ICON_SIZE = 10;
const EDGE_CASE_FONT_WEIGHT = 600;
const IDLE_CARD_Z_INDEX = 2;

const TITLE_INPUT_STYLE: React.CSSProperties = {
  width: "100%", fontSize: "12px", fontWeight: 600, padding: "2px 6px", marginBottom: "4px",
  borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)",
  backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)", boxSizing: "border-box",
};

const TITLE_DISPLAY_STYLE: React.CSSProperties = {
  fontSize: "12.5px", fontWeight: 600, lineHeight: 1.32, color: "var(--text-primary)", marginBottom: "4px",
  display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", wordBreak: "break-word",
};

function splitNoteMetadataPrefix(note?: string): { metaPrefix: string | null; userText: string | null } {
  if (!note) return { metaPrefix: null, userText: null };
  if (/^tier:(PRIMARY|EDGE_CASE)\b/i.test(note.trimStart())) {
    const sepIdx = note.indexOf("|");
    if (sepIdx === -1) return { metaPrefix: note.trim(), userText: null };
    const meta = note.slice(0, sepIdx).trim();
    const rawBody = note.slice(sepIdx + 1);
    const userText = rawBody.startsWith(" ") ? rawBody.slice(1) : rawBody;
    return { metaPrefix: meta, userText: userText.length > 0 ? userText : null };
  }
  return { metaPrefix: null, userText: note.length > 0 ? note : null };
}

function composeNoteWithPrefix(metaPrefix: string | null, nextUserText: string): string {
  if (!metaPrefix) return nextUserText;
  return nextUserText.length > 0 ? `${metaPrefix} | ${nextUserText}` : metaPrefix;
}

const DagNodeOrphanBadge: React.FC<{ nodeId: string }> = ({ nodeId }) => {
  const { t } = useTranslation();
  return (
    <span
      data-testid={`dag-node-orphan-badge-${nodeId}`}
      title={t("flow.orphanNodeTooltip", "Màn hình chưa nối vào luồng")}
      style={{
        display: "inline-flex", alignItems: "center", gap: "3px", fontSize: "9.5px", fontWeight: EDGE_CASE_FONT_WEIGHT,
        padding: "1px 6px", borderRadius: "var(--radius-xs)",
        backgroundColor: "var(--state-warning-soft)", color: "var(--state-warning)", border: "1px solid var(--state-warning)",
      }}
    >
      <BrandIcon name="warning" size={WARNING_ICON_SIZE} color="currentColor" strokeWidth={1.85} />
      <span>{t("flow.orphanNodeLabel", "Cô lập")}</span>
    </span>
  );
};

const DagNodeEdgeCaseBadge: React.FC<{ nodeId: string; severityBand?: string }> = ({ nodeId, severityBand }) => {
  const { t } = useTranslation();
  const severityLabel = severityBand ? t(`flowSynthesize.severity.${severityBand}`, severityBand) : "";
  return (
    <span
      data-testid={`dag-node-edgecase-badge-${nodeId}`}
      style={{
        fontSize: "9px", fontFamily: "var(--font-mono)", fontWeight: EDGE_CASE_FONT_WEIGHT, padding: "1px 5px",
        borderRadius: "var(--radius-xs)", backgroundColor: "var(--state-warning-soft)", color: "var(--state-warning)",
        border: "1px dashed var(--state-warning)", display: "inline-flex", alignItems: "center", gap: "3px",
      }}
    >
      <BrandIcon name="warning" size={9} strokeWidth={1.85} color="currentColor" />
      <span>{t("flowSynthesize.edgeCaseBadge", "Ngoại lệ")}{severityLabel ? ` · ${severityLabel}` : ""}</span>
    </span>
  );
};

const DagNodeTitleSlot: React.FC<{
  nodeId: string;
  title: string;
  isRenaming: boolean;
  readOnly?: boolean;
  renameDraft: string;
  onChangeRenameDraft: (v: string) => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onStartRename: () => void;
}> = (p) =>
  p.isRenaming && !p.readOnly ? (
    <input
      type="text" data-testid={`rename-node-input-${p.nodeId}`} autoFocus value={p.renameDraft}
      onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}
      onChange={(e) => p.onChangeRenameDraft(e.target.value)} onBlur={p.onCommitRename}
      onKeyDown={(e) => { if (e.key === "Enter") p.onCommitRename(); if (e.key === "Escape") p.onCancelRename(); }}
      style={TITLE_INPUT_STYLE}
    />
  ) : (
    <div onDoubleClick={(e) => { e.stopPropagation(); if (!p.readOnly) p.onStartRename(); }} style={TITLE_DISPLAY_STYLE} title={p.title}>
      {p.title}
    </div>
  );

const DagNodeNoteSlot: React.FC<{
  nodeId: string;
  visibleNote: string | null;
  isEditingNote: boolean;
  readOnly?: boolean;
  onCloseNoteEditor: () => void;
  onUpdateNote: (nodeId: string, note: string) => void;
}> = ({ nodeId, visibleNote, isEditingNote, readOnly, onCloseNoteEditor, onUpdateNote }) => {
  const { t } = useTranslation();
  if (isEditingNote && !readOnly) {
    return (
      <input
        type="text" autoFocus placeholder={t("flow.addNotePlaceholder", "Thêm ghi chú...")}
        value={visibleNote ?? ""}
        onChange={(e) => onUpdateNote(nodeId, e.target.value)}
        onBlur={onCloseNoteEditor}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === "Escape") onCloseNoteEditor(); }}
        onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}
        style={{ width: "100%", fontSize: "10px", border: "1px solid var(--action-primary)", borderRadius: "var(--radius-xs)", padding: "2px 6px", backgroundColor: "var(--bg-canvas)", color: "var(--text-primary)", boxSizing: "border-box" }}
      />
    );
  }
  if (!visibleNote) return null;
  return <div style={{ fontSize: "10.5px", color: "var(--text-secondary)", lineHeight: 1.3, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={visibleNote}>{visibleNote}</div>;
};

const DagNodeBody: React.FC<{
  node: WorkbenchNode;
  isOrphan?: boolean;
  readOnly?: boolean;
  isRenaming: boolean;
  renameDraft: string;
  onChangeRenameDraft: (v: string) => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onStartRename: () => void;
  isEditingNote: boolean;
  onCloseNoteEditor: () => void;
  onUpdateNote: (nodeId: string, note: string) => void;
  flowTier?: "PRIMARY" | "EDGE_CASE";
  severityBand?: string;
}> = (p) => {
  const { metaPrefix, userText: visibleNote } = splitNoteMetadataPrefix(p.node.note);
  const metaLabel = p.node.routePath || p.node.screenKey;
  return (
    <div style={{ padding: "8px 10px 9px", flex: 1, display: "flex", flexDirection: "column", gap: "4px" }}>
      <DagNodeTitleSlot nodeId={p.node.id} title={p.node.title} isRenaming={p.isRenaming} readOnly={p.readOnly} renameDraft={p.renameDraft} onChangeRenameDraft={p.onChangeRenameDraft} onCommitRename={p.onCommitRename} onCancelRename={p.onCancelRename} onStartRename={p.onStartRename} />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", flexWrap: "wrap" }}>
        {metaLabel && <span style={{ fontSize: "10px", fontFamily: "var(--font-mono)", color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "128px" }}>{metaLabel}</span>}
        {p.isOrphan && <DagNodeOrphanBadge nodeId={p.node.id} />}
        {p.flowTier === "EDGE_CASE" && <DagNodeEdgeCaseBadge nodeId={p.node.id} severityBand={p.severityBand} />}
      </div>
      <DagNodeNoteSlot nodeId={p.node.id} visibleNote={visibleNote} isEditingNote={p.isEditingNote} readOnly={p.readOnly} onCloseNoteEditor={p.onCloseNoteEditor} onUpdateNote={(nid, next) => p.onUpdateNote(nid, composeNoteWithPrefix(metaPrefix, next))} />
    </div>
  );
};

function useMeasuredNodeSize(opts: { cardRef: React.RefObject<HTMLDivElement | null>; nodeId: string; nodeWidth: number; nodeHeight: number; onMeasureNodeSize?: (nodeId: string, width: number, height: number) => void }) {
  const { cardRef, nodeId, nodeWidth, nodeHeight, onMeasureNodeSize } = opts;
  const [measuredSize, setMeasuredSize] = useState({ width: nodeWidth, height: nodeHeight });
  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const syncSize = () => {
      const w = el.offsetWidth || nodeWidth;
      const h = el.offsetHeight || nodeHeight;
      if (w > 0 && h > 0) {
        setMeasuredSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
        onMeasureNodeSize?.(nodeId, w, h);
      }
    };
    syncSize();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(syncSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [cardRef, nodeId, nodeWidth, nodeHeight, onMeasureNodeSize]);
  return measuredSize;
}

export const DagNodeCard = React.memo(function DagNodeCard(props: DagNodeCardProps) {
  const { t } = useTranslation();
  const cardRef = useRef<HTMLDivElement>(null);
  const measuredSize = useMeasuredNodeSize({ cardRef, nodeId: props.node.id, nodeWidth: props.nodeWidth, nodeHeight: props.nodeHeight, onMeasureNodeSize: props.onMeasureNodeSize });
  const isDraft = props.node.status === "draft";
  const isReadOnly = Boolean(props.readOnly);
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState(props.node.title);
  const [isEditingNote, setIsEditingNote] = useState(false);
  const startRename = () => { if (!isReadOnly) { setRenameDraft(props.node.title); setIsRenaming(true); } };
  const commitRename = () => { setIsRenaming(false); const trimmed = renameDraft.trim(); if (trimmed && trimmed !== props.node.title) props.onRenameNode?.(props.node.id, trimmed); };

  const visualFrame = getNodeVisualFrame(props.isSelected, isDraft, props.flowTier, props.edgeHighlightRole);
  return (
    <div
      ref={cardRef}
      className="dag-node-card"
      data-testid={`dag-node-${props.node.id}`}
      data-flow-tier={props.flowTier || "PRIMARY"}
      data-selected={props.isSelected ? "true" : undefined}
      data-edge-role={props.edgeHighlightRole || undefined}
      data-measured-height={measuredSize.height}
      aria-label={t("flow.nodeCardNamed", "{{label}} · {{title}}", { label: t("flow.nodeCard", "Screen Node Card"), title: props.node.title || props.node.screenKey })}
      onMouseDown={(e) => props.onNodeMouseDown(e, props.node)}
      style={{
        position: "absolute", left: `${props.node.posX}px`, top: `${props.node.posY}px`,
        width: `${props.nodeWidth}px`, minHeight: `${props.nodeHeight}px`,
        zIndex: visualFrame.zIndex,
        backgroundColor: "var(--bg-surface)", border: visualFrame.border,
        borderRadius: "var(--radius-md)", boxShadow: visualFrame.boxShadow,
        pointerEvents: "auto", cursor: isReadOnly ? "default" : "move",
        display: "flex", flexDirection: "column", justifyContent: "space-between", boxSizing: "border-box",
      }}
    >
      <DagNodeHeader node={props.node} isDraft={isDraft} isSelected={props.isSelected} edgeHighlightRole={props.edgeHighlightRole} compactMode={props.compactMode} readOnly={isReadOnly} stepIndex={props.stepIndex} flowTier={props.flowTier} onStartRename={startRename} onStartEditNote={() => setIsEditingNote(true)} onCommentOnNode={props.onCommentOnNode} onDuplicateNode={isReadOnly ? undefined : props.onDuplicateNode} onDeleteNode={isReadOnly ? undefined : props.onDeleteNode} executionStatus={props.executionStatus} />
      <DagNodeBody node={props.node} isOrphan={props.isOrphan} readOnly={isReadOnly} isRenaming={isRenaming} renameDraft={renameDraft} onChangeRenameDraft={setRenameDraft} onCommitRename={commitRename} onCancelRename={() => setIsRenaming(false)} onStartRename={startRename} isEditingNote={isEditingNote} onCloseNoteEditor={() => setIsEditingNote(false)} onUpdateNote={props.onUpdateNote} flowTier={props.flowTier} severityBand={props.severityBand} />
      <DagNodePorts node={props.node} nodeWidth={measuredSize.width} nodeHeight={measuredSize.height} readOnly={isReadOnly} onPortMouseDown={props.onPortMouseDown} />
    </div>
  );
});
