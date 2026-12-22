// @story 04.1
// @implements AC-04, AC-07, AC-08
import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "@/hooks/useTranslation";
import { useFormatter } from "@/hooks/useFormatter";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { WorkbenchNode, SemanticNodeType } from "../store/flow-workbench-store";
import type { NodeJobStatus } from "../store/keyed-parallel-coordinator";
import { PortType } from "../utils/dag-algorithms";

export interface PortMouseDownArgs {
  e: React.MouseEvent;
  nodeId: string;
  portType: PortType;
  startX: number;
  startY: number;
}

const PORT_SIZE = 12;
const PORT_HALF_SIZE = 6;
const ICON_COMMENT_SIZE = 13;

const NODE_TYPE_LABELS: Record<SemanticNodeType, { key: string; fallback: string; icon: string }> = {
  screen: { key: "flow.nodeTypeScreen", fallback: "Màn hình", icon: "layout" },
  modal: { key: "flow.nodeTypeModal", fallback: "Hộp thoại", icon: "layers" },
  condition: { key: "flow.nodeTypeCondition", fallback: "Ngoại lệ", icon: "warning" },
  decision: { key: "flow.nodeTypeCondition", fallback: "Ngoại lệ", icon: "warning" },
  action: { key: "flow.nodeTypeAction", fallback: "Thao tác", icon: "sparkles" },
};

const HEADER_STYLE: React.CSSProperties = {
  padding: "6px 10px", borderBottom: "1px solid var(--border-subtle)", display: "flex",
  alignItems: "center", justifyContent: "space-between", backgroundColor: "var(--bg-subtle)",
  borderTopLeftRadius: "var(--radius-md)", borderTopRightRadius: "var(--radius-md)",
};

const MENU_CONTAINER_STYLE: React.CSSProperties = {
  position: "absolute", top: "30px", right: "6px", zIndex: 30, backgroundColor: "var(--bg-surface)",
  border: "1px solid var(--border-default)", borderRadius: "var(--radius-sm)", boxShadow: "var(--shadow-md)",
  padding: "4px", display: "flex", flexDirection: "column", gap: "2px", minWidth: "132px",
};

const MENU_ITEM_STYLE: React.CSSProperties = {
  border: "none", background: "transparent", textAlign: "left", fontSize: "10.5px",
  padding: "4px 6px", cursor: "pointer", color: "var(--text-primary)", borderRadius: "var(--radius-xs)",
};

const BASE_PORT_STYLE: React.CSSProperties = {
  position: "absolute", width: `${PORT_SIZE}px`, height: `${PORT_SIZE}px`, borderRadius: "50%",
  border: "2px solid var(--bg-surface)", boxShadow: "var(--shadow-port)", pointerEvents: "auto",
};

const NodeContextMenu: React.FC<{
  nodeId: string;
  onStartRename: () => void;
  onStartEditNote?: () => void;
  onDuplicateNode?: (id: string) => void;
  onDeleteNode?: (id: string) => void;
  onClose: () => void;
}> = ({ nodeId, onStartRename, onStartEditNote, onDuplicateNode, onDeleteNode, onClose }) => {
  const { t } = useTranslation();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    menuRef.current?.focus();
    const onKey = (ev: KeyboardEvent) => { if (ev.key === "Escape") onCloseRef.current(); };
    const onOutside = (ev: MouseEvent) => {
      const targetEl = ev.target as HTMLElement | null;
      if (targetEl?.closest?.(".dag-node-menu-trigger")) return;
      if (menuRef.current && !menuRef.current.contains(targetEl)) onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onOutside);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("mousedown", onOutside); };
  }, []);
  return (
    <div ref={menuRef} tabIndex={-1} className="dag-node-context-menu" role="menu" onClick={(e) => e.stopPropagation()} style={MENU_CONTAINER_STYLE}>
      <button type="button" role="menuitem" style={MENU_ITEM_STYLE} onClick={() => { onClose(); onStartRename(); }}>
        {t("flow.renameNode", "Đổi tên Node")}
      </button>
      {onStartEditNote && (
        <button type="button" role="menuitem" style={MENU_ITEM_STYLE} onClick={() => { onClose(); onStartEditNote(); }}>
          {t("flow.editNote", "Ghi chú")}
        </button>
      )}
      {onDuplicateNode && (
        <button type="button" role="menuitem" style={MENU_ITEM_STYLE} onClick={() => { onDuplicateNode(nodeId); onClose(); }}>
          {t("flow.duplicateNode", "Nhân bản (⌘D)")}
        </button>
      )}
      {onDeleteNode && (
        <button type="button" role="menuitem" style={{ ...MENU_ITEM_STYLE, color: "var(--state-danger)" }} onClick={() => { onDeleteNode(nodeId); onClose(); }}>
          {t("flow.deleteNode", "Xóa Node (Delete)")}
        </button>
      )}
    </div>
  );
};

const NodeExecutionBadge: React.FC<{ executionStatus?: { status: NodeJobStatus; queuePosition?: number } }> = ({ executionStatus }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  if (!executionStatus) return null;
  if (executionStatus.status === "running") {
    return (
      <span className="dag-node-running-badge" style={{ fontSize: "9px", fontWeight: 700, backgroundColor: "var(--running-badge-bg)", color: "var(--action-primary)", border: "1px solid var(--action-primary)", padding: "1px 5px", borderRadius: "var(--radius-xs)", display: "flex", alignItems: "center", gap: "3px" }}>
        <span style={{ display: "inline-block", width: "5px", height: "5px", borderRadius: "50%", backgroundColor: "currentColor" }} />
        {t("flow.runningBadge", "RUNNING")}
      </span>
    );
  }
  if (executionStatus.status === "queued") {
    return (
      <span className="dag-node-queued-badge" style={{ fontSize: "9px", fontWeight: 600, backgroundColor: "var(--state-warning-soft)", color: "var(--state-warning)", border: "1px solid var(--state-warning)", padding: "1px 5px", borderRadius: "var(--radius-xs)" }}>
        {`${t("flow.queuedBadgePrefix", "QUEUED #")}${formatNumber(executionStatus.queuePosition ?? 1)}`}
      </span>
    );
  }
  if (executionStatus.status === "paused") {
    return (
      <span className="dag-node-paused-badge" style={{ fontSize: "9px", fontWeight: 600, backgroundColor: "var(--bg-subtle)", color: "var(--text-secondary)", border: "1px solid var(--border-default)", padding: "1px 5px", borderRadius: "var(--radius-xs)" }}>
        {t("flow.pausedBadge", "PAUSED")}
      </span>
    );
  }
  if (executionStatus.status === "interrupted") {
    return (
      <span className="dag-node-interrupted-badge" style={{ fontSize: "9px", fontWeight: 700, backgroundColor: "var(--state-danger-soft, var(--bg-subtle))", color: "var(--state-danger)", border: "1px solid var(--state-danger)", padding: "1px 5px", borderRadius: "var(--radius-xs)" }}>
        {t("flow.interruptedBadge", "INTERRUPTED")}
      </span>
    );
  }
  return null;
};

function resolveHeaderStepLabel(opts: {
  flowTier?: "PRIMARY" | "EDGE_CASE";
  stepIndex?: number;
  t: (k: string, fb?: string, vars?: Record<string, unknown>) => string;
}): string | null {
  if (opts.flowTier === "EDGE_CASE") return opts.t("flow.nodeTypeCondition", "Ngoại lệ");
  if (typeof opts.stepIndex === "number") return opts.t("flow.stepBadge", "Bước {{n}}", { n: opts.stepIndex });
  return null;
}

export type EdgeHighlightRole = "source" | "target-main" | "target-edge-case";

export const DagNodeHeader: React.FC<{
  node: WorkbenchNode;
  isDraft: boolean;
  isSelected?: boolean;
  edgeHighlightRole?: EdgeHighlightRole | null;
  compactMode?: boolean;
  readOnly?: boolean;
  stepIndex?: number;
  flowTier?: "PRIMARY" | "EDGE_CASE";
  onStartRename: () => void;
  onStartEditNote?: () => void;
  onCommentOnNode?: (screenKey: string) => void;
  onDuplicateNode?: (nodeId: string) => void;
  onDeleteNode?: (nodeId: string) => void;
  executionStatus?: { status: NodeJobStatus; queuePosition?: number };
}> = ({
  node,
  isDraft,
  isSelected = false,
  edgeHighlightRole = null,
  compactMode = false,
  readOnly = false,
  stepIndex,
  flowTier,
  onStartRename,
  onStartEditNote,
  onCommentOnNode,
  onDuplicateNode,
  onDeleteNode,
  executionStatus,
}) => {
  const { t } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);
  const nodeType: SemanticNodeType = node.nodeType || "screen";
  const typeMeta = NODE_TYPE_LABELS[nodeType];
  const typeLabel = t(typeMeta.key, typeMeta.fallback);
  const stepLabel = compactMode ? resolveHeaderStepLabel({ flowTier, stepIndex, t }) : null;

  const edgeRoleBadge = edgeHighlightRole === "source"
    ? { label: t("flow.edgeRoleSource", "Nguồn"), bg: "var(--bg-selected)", fg: "var(--action-primary)", border: "var(--action-primary)" }
    : edgeHighlightRole === "target-main"
      ? { label: t("flow.edgeRoleTarget", "Đích"), bg: "var(--state-success-soft)", fg: "var(--state-success)", border: "var(--state-success)" }
      : edgeHighlightRole === "target-edge-case"
        ? { label: t("flow.edgeRoleTargetEdgeCase", "Đích · Ngoại lệ"), bg: "var(--state-warning-soft)", fg: "var(--state-warning)", border: "var(--state-warning)" }
        : null;

  return (
    <div style={{
      ...HEADER_STYLE,
      backgroundColor: isSelected ? "var(--bg-selected)" : edgeRoleBadge ? edgeRoleBadge.bg : HEADER_STYLE.backgroundColor,
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: "5px", minWidth: 0, overflow: "hidden" }}>
        {isSelected && !edgeRoleBadge && (
          <span
            data-testid={`dag-node-active-dot-${node.id}`}
            title={t("flow.nodeActiveHtmlBadge", "Đang chọn / mở HTML")}
            style={{ width: "7px", height: "7px", borderRadius: "50%", backgroundColor: "var(--action-primary)", flexShrink: 0 }}
          />
        )}
        <BrandIcon name={typeMeta.icon} size={11} strokeWidth={1.85} color={isSelected ? "var(--action-primary)" : "var(--text-secondary)"} />
        {edgeRoleBadge && (
          <span
            data-testid={`dag-node-edge-role-${node.id}`}
            style={{
              fontSize: "9px",
              fontWeight: 700,
              color: edgeRoleBadge.fg,
              backgroundColor: "var(--bg-surface)",
              border: `1px solid ${edgeRoleBadge.border}`,
              padding: "0 5px",
              borderRadius: "var(--radius-pill)",
              whiteSpace: "nowrap",
              flexShrink: 0,
            }}
          >
            {edgeRoleBadge.label}
          </span>
        )}
        {stepLabel && (
          <span
            title={node.screenKey}
            data-testid={`dag-node-step-badge-${node.id}`}
            style={{
              fontSize: "10px",
              fontWeight: 600,
              color: "var(--action-primary)",
              backgroundColor: "var(--bg-selected)",
              border: "1px solid var(--border-subtle)",
              padding: "1px 5px",
              borderRadius: "var(--radius-xs)",
              whiteSpace: "nowrap",
            }}
          >
            {stepLabel}
          </span>
        )}
        <span className="dag-node-type-badge" style={{ fontSize: "10px", fontWeight: 600, color: "var(--text-muted)", whiteSpace: "nowrap" }}>
          {typeLabel}
        </span>
        {isDraft && (
          <span className="dag-node-draft-badge" style={{ fontFamily: "var(--font-mono)", fontSize: "9px", fontWeight: 700, backgroundColor: "var(--bg-elevated)", color: "var(--text-primary)", border: "1px dashed var(--action-primary)", padding: "0px 4px", borderRadius: "var(--radius-xs)", whiteSpace: "nowrap" }}>{t("flow.draftBadge", "Nháp")}</span>
        )}
        <NodeExecutionBadge executionStatus={executionStatus} />
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: "2px", position: "relative" }}>
        {onCommentOnNode && (
          <button type="button" title={t("flow.commentNode", "Bình luận trên Node này vào Chat")} onClick={(e) => { e.stopPropagation(); onCommentOnNode(node.screenKey); }} style={{ border: "none", background: "transparent", cursor: "pointer", padding: "2px", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-muted)" }}>
            <BrandIcon name="message-square" size={ICON_COMMENT_SIZE} color="currentColor" />
          </button>
        )}
        {!readOnly && (
          <>
            <button type="button" className="dag-node-menu-trigger" aria-label={`${t("flow.nodeContextMenu", "Menu ngữ cảnh")} ${node.screenKey}`} onMouseDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); setMenuOpen((prev) => !prev); }} style={{ border: "none", background: "transparent", cursor: "pointer", padding: "2px 4px", fontSize: "11px", fontWeight: 700, color: "var(--text-muted)" }}>
              ...
            </button>
            {menuOpen && <NodeContextMenu nodeId={node.id} onStartRename={onStartRename} onStartEditNote={onStartEditNote} onDuplicateNode={onDuplicateNode} onDeleteNode={onDeleteNode} onClose={() => setMenuOpen(false)} />}
          </>
        )}
      </div>
    </div>
  );
};

export const DagNodePorts: React.FC<{
  node: WorkbenchNode;
  nodeWidth: number;
  nodeHeight: number;
  readOnly?: boolean;
  onPortMouseDown: (args: PortMouseDownArgs) => void;
}> = ({ node, nodeWidth, nodeHeight, readOnly = false, onPortMouseDown }) => {
  const { t } = useTranslation();
  const portCursor = readOnly ? "default" : "crosshair";
  return (
    <>
      <div className="port-in" title={t("flow.portInputTitle", "Cổng vào (Luồng chính)")} style={{ ...BASE_PORT_STYLE, left: `-${PORT_HALF_SIZE}px`, top: "50%", transform: "translateY(-50%)", backgroundColor: "var(--human-accent)" }} />
      <div className="port-top" title={t("flow.portTopTitle", "Cổng trên (Vào dọc từ node cha / Kéo để rẽ nhánh)")} onMouseDown={readOnly ? undefined : (e) => onPortMouseDown({ e, nodeId: node.id, portType: "out-top", startX: node.posX + nodeWidth / 2, startY: node.posY })} style={{ ...BASE_PORT_STYLE, left: "50%", top: `-${PORT_HALF_SIZE}px`, transform: "translateX(-50%)", backgroundColor: "var(--human-accent)", cursor: portCursor }} />
      <div className="port-out-main" title={t("flow.portOutMainTitle", "Cổng ra luồng chính (Kéo để nối bước tiếp)")} onMouseDown={readOnly ? undefined : (e) => onPortMouseDown({ e, nodeId: node.id, portType: "out-main", startX: node.posX + nodeWidth, startY: node.posY + nodeHeight / 2 })} style={{ ...BASE_PORT_STYLE, right: `-${PORT_HALF_SIZE}px`, top: "50%", transform: "translateY(-50%)", backgroundColor: "var(--action-primary)", cursor: portCursor }} />
      <div className="port-out-branch" title={t("flow.portOutBranchTitle", "Cổng ra rẽ nhánh / Fallback (Kéo để nối nhánh phụ)")} onMouseDown={readOnly ? undefined : (e) => onPortMouseDown({ e, nodeId: node.id, portType: "out-branch", startX: node.posX + nodeWidth / 2, startY: node.posY + nodeHeight })} style={{ ...BASE_PORT_STYLE, left: "50%", bottom: `-${PORT_HALF_SIZE}px`, transform: "translateX(-50%)", backgroundColor: "var(--agent-accent)", cursor: portCursor }} />
    </>
  );
};
