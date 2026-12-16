// @story 04.1, 04.3, 04.4
// @implements AC-03, AC-04 (MainSidebar 3-Level Sub-Sessions & Composite Scope Key)
import React, { useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useTranslation } from "../../../hooks/useTranslation";
import type { ChatSession, NodeSubSessionItem } from "../types";
import { SidebarNodeSubSessionList } from "./SidebarNodeSubSessionList";
import { SidebarRowMenu, type SidebarRowMenuItem } from "./SidebarRowMenu";

export interface SidebarSessionRowProps {
  session: ChatSession;
  keyPrefix: string;
  activeSessionId: string;
  projectId?: string;
  nodes?: Array<{ id: string; screenKey: string; title: string }>;
  activeSubSessionKey?: string | null;
  isArchivedView?: boolean;
  onSelectSession: (id: string) => void;
  onSelectNodeSubSession?: (compositeKey: string, projectId: string, sessionId: string, nodeId: string) => void;
  onTogglePinSession?: (sessionId: string) => void;
  onRenameSession?: (sessionId: string, newTitle: string) => void;
  onArchiveSession?: (sessionId: string) => void;
  onUnarchiveSession?: (sessionId: string) => void;
  onDeleteSession?: (sessionId: string) => void;
}

const HOVER_ACTION_BTN_STYLE: React.CSSProperties = {
  width: "18px", height: "18px", border: "none", background: "transparent", cursor: "pointer",
  display: "inline-flex", alignItems: "center", justifyContent: "center", padding: 0, borderRadius: "var(--radius-xs)",
};

const SessionRowActions: React.FC<{
  session: ChatSession;
  menuOpen: boolean;
  isArchivedView?: boolean;
  onArchiveSession?: (id: string) => void;
  onUnarchiveSession?: (id: string) => void;
  onToggleMenu: (pt: { x: number; y: number }) => void;
}> = ({ session, menuOpen, isArchivedView, onArchiveSession, onUnarchiveSession, onToggleMenu }) => {
  const { t } = useTranslation();
  const quickActionLabel = isArchivedView
    ? t("workbench.unarchiveBtn", "Khôi phục")
    : t("workbench.archiveShort", "Lưu trữ");
  const quickIcon = isArchivedView ? "undo" : "box";
  const moreLabel = t("workbench.moreActions", "Thao tác khác");
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "2px", flexShrink: 0 }} onClick={(e) => e.stopPropagation()}>
      {(isArchivedView ? Boolean(onUnarchiveSession) : Boolean(onArchiveSession)) && (
        <button
          type="button"
          data-testid={isArchivedView ? `session-quick-unarchive-btn-${session.id}` : `session-quick-archive-btn-${session.id}`}
          onClick={() => (isArchivedView ? onUnarchiveSession?.(session.id) : onArchiveSession?.(session.id))}
          title={quickActionLabel}
          aria-label={quickActionLabel}
          style={{ ...HOVER_ACTION_BTN_STYLE, color: isArchivedView ? "var(--action-primary)" : "var(--text-muted)" }}
        >
          <BrandIcon name={quickIcon} size={11} color="currentColor" />
        </button>
      )}
      <button
        type="button"
        data-testid={`session-more-btn-${session.id}`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          onToggleMenu({ x: rect.left, y: rect.bottom + 4 });
        }}
        title={moreLabel}
        aria-label={moreLabel}
        style={{
          ...HOVER_ACTION_BTN_STYLE,
          color: menuOpen ? "var(--action-primary)" : "var(--text-muted)",
          backgroundColor: menuOpen ? "var(--bg-selected)" : "transparent",
        }}
      >
        <BrandIcon name="more-horizontal" size={11} color="currentColor" />
      </button>
    </div>
  );
};

function resolveSessionNodes(session: ChatSession, nodes: Array<{ id: string; screenKey: string; title: string }>): NodeSubSessionItem[] {
  const nodeTitleMap = new Map(nodes.map((n) => [n.id, n]));
  if (session.subSessions && session.subSessions.length > 0) {
    return session.subSessions.map((sub) => {
      const matched = nodeTitleMap.get(sub.nodeId);
      return matched ? { ...sub, screenKey: matched.screenKey, nodeTitle: matched.title } : sub;
    });
  }
  return [];
}

export const SidebarSessionRow: React.FC<SidebarSessionRowProps> = ({
  session, keyPrefix, activeSessionId, projectId = "default-project", nodes = [], activeSubSessionKey,
  isArchivedView = false, onSelectSession, onSelectNodeSubSession, onTogglePinSession, onRenameSession,
  onArchiveSession, onUnarchiveSession, onDeleteSession,
}) => {
  const { t } = useTranslation();
  const [isHovered, setIsHovered] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [isSubTreeOpen, setIsSubTreeOpen] = useState(true);
  const [editingTitle, setEditingTitle] = useState(session.title);
  const [menuPoint, setMenuPoint] = useState<{ x: number; y: number } | null>(null);
  const isActive = session.id === activeSessionId;
  const commitRename = () => { onRenameSession?.(session.id, editingTitle); setIsEditing(false); };
  const resolvedSubSessions = resolveSessionNodes(session, nodes);
  const rowStyle: React.CSSProperties = {
    padding: "4px 8px", borderRadius: "var(--radius-xs)", fontSize: "12px", cursor: "pointer",
    color: isActive ? "var(--text-primary)" : "var(--text-secondary)",
    backgroundColor: isActive ? "var(--bg-selected)" : isHovered ? "var(--bg-subtle)" : "transparent",
    fontWeight: isActive ? 600 : 400, display: "flex", alignItems: "center", justifyContent: "space-between",
    gap: "6px", marginBottom: "1px", borderLeft: isActive ? "2px solid var(--action-primary)" : "2px solid transparent",
    transition: "all var(--duration-fast)",
  };
  const pinMenuItem: SidebarRowMenuItem = session.isPinned
    ? { id: "unpin", label: t("workbench.unpinShort", "Bỏ ghim"), icon: "pin-off", testId: `unpin-session-btn-${session.id}`, onSelect: () => onTogglePinSession?.(session.id) }
    : { id: "pin", label: t("workbench.pinShort", "Ghim"), icon: "pin", testId: `pin-session-btn-${session.id}`, onSelect: () => onTogglePinSession?.(session.id) };
  const menuItems: SidebarRowMenuItem[] = isArchivedView
    ? [
        ...(onUnarchiveSession
          ? [{ id: "unarchive", label: t("workbench.unarchiveBtn", "Khôi phục"), icon: "undo", testId: `unarchive-session-btn-${session.id}`, onSelect: () => onUnarchiveSession(session.id) }]
          : []),
        ...(onDeleteSession
          ? [{ id: "delete", label: t("workbench.deleteItem", "Xóa"), icon: "trash", tone: "danger" as const, testId: `delete-session-btn-${session.id}`, onSelect: () => onDeleteSession(session.id) }]
          : []),
      ]
    : [
        pinMenuItem,
        { id: "rename", label: t("workbench.renameItem", "Đổi tên"), icon: "edit", onSelect: () => { setEditingTitle(session.title); setIsEditing(true); } },
        ...(onArchiveSession
          ? [{ id: "archive", label: t("workbench.archiveShort", "Lưu trữ"), icon: "box", testId: `archive-session-btn-${session.id}`, onSelect: () => onArchiveSession(session.id) }]
          : []),
        ...(onDeleteSession
          ? [{ id: "delete", label: t("workbench.deleteItem", "Xóa"), icon: "trash", tone: "danger" as const, testId: `delete-session-btn-${session.id}`, onSelect: () => onDeleteSession(session.id) }]
          : []),
      ];

  return (
    <div key={`${keyPrefix}-${session.id}`} style={{ display: "flex", flexDirection: "column" }}>
      <div
        role="button"
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        onClick={() => onSelectSession(session.id)}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setMenuPoint({ x: e.clientX, y: e.clientY });
        }}
        style={rowStyle}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "5px", overflow: "hidden", flex: 1 }}>
          {resolvedSubSessions.length > 0 && (
            <span onClick={(e) => { e.stopPropagation(); setIsSubTreeOpen((p) => !p); }} style={{ fontSize: "10px", color: "var(--text-muted)", display: "inline-flex", alignItems: "center", cursor: "pointer" }}>
              <BrandIcon name={isSubTreeOpen ? "chevron-down" : "chevron-right"} size={10} color="currentColor" />
            </span>
          )}
          {isEditing ? (
            <input type="text" value={editingTitle} autoFocus onClick={(e) => e.stopPropagation()} onChange={(e) => setEditingTitle(e.target.value)} onBlur={commitRename} onKeyDown={(e) => { if (e.key === "Enter") commitRename(); else if (e.key === "Escape") setIsEditing(false); }} style={{ width: "100%", height: "20px", fontSize: "11.5px", padding: "0 4px", borderRadius: "3px", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)" }} />
          ) : (
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>{session.title}</span>
          )}
        </div>
        {(isHovered || isActive || Boolean(menuPoint)) && !isEditing ? (
          <SessionRowActions
            session={session}
            menuOpen={Boolean(menuPoint)}
            isArchivedView={isArchivedView}
            onArchiveSession={onArchiveSession}
            onUnarchiveSession={onUnarchiveSession}
            onToggleMenu={(pt) => setMenuPoint((cur) => (cur ? null : pt))}
          />
        ) : (
          <span style={{ fontSize: "10px", color: "var(--text-muted)", fontFamily: "var(--font-mono)", flexShrink: 0 }}>{session.updatedAt}</span>
        )}
      </div>
      <SidebarRowMenu anchorPoint={menuPoint} items={menuItems} onClose={() => setMenuPoint(null)} />
      {isActive && isSubTreeOpen && resolvedSubSessions.length > 0 && (
        <SidebarNodeSubSessionList projectId={projectId} sessionId={session.id} items={resolvedSubSessions} activeSubSessionKey={activeSubSessionKey} onSelectNodeSubSession={onSelectNodeSubSession} />
      )}
    </div>
  );
};
