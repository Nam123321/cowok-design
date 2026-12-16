// @story 04.1
import React, { useEffect, useRef, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useTranslation } from "../../../hooks/useTranslation";
import type { WorkbenchProject } from "../constants";
import type { ChatSession } from "../types";
import { generateUniqueSessionTitle } from "../utils/session-defaults";
import { ProjectQuickSessionPopup } from "./ProjectQuickSessionPopup";
import { SidebarRowMenu, type SidebarRowMenuItem } from "./SidebarRowMenu";
import { SidebarSessionRow } from "./SidebarSessionRow";

interface SidebarProjectGroupProps {
  projectId: string;
  projectName: string;
  projects: WorkbenchProject[];
  sessions: ChatSession[];
  activeSessionId: string;
  nodes?: Array<{ id: string; screenKey: string; title: string }>;
  activeSubSessionKey?: string | null;
  onSelectSession: (id: string) => void;
  onSelectNodeSubSession?: (compositeKey: string, projectId: string, sessionId: string, nodeId: string) => void;
  onOpenNewConversationModal: () => void;
  onToggleProjectFolder?: (projectId: string) => void;
  onCreateSessionInProject?: (projectId: string, title?: string, entryKind?: "fe-dag" | "presentation") => void;
  onTogglePinSession?: (sessionId: string) => void;
  onRenameSession?: (sessionId: string, newTitle: string) => void;
  onArchiveSession?: (sessionId: string) => void;
  onUnarchiveSession?: (sessionId: string) => void;
  onDeleteSession?: (sessionId: string) => void;
  onRenameProject?: (projectId: string, newName: string) => void;
  onArchiveProject?: (projectId: string) => void;
  onUnarchiveProject?: (projectId: string) => void;
  onDeleteProject?: (projectId: string) => void;
  onLinkProjectFolder?: (projectId: string) => void;
  groupBy?: "project" | "flat";
  onToggleGroupBy?: () => void;
  sortBy?: "updated" | "name";
  onToggleSortBy?: () => void;
  archivedOnly?: boolean;
  archivedCount?: number;
  isArchivedView?: boolean;
  onToggleArchivedOnly?: () => void;
}

const ICON_SIZE_XS = 10;
const ICON_SIZE_SM = 11;
const ICON_SIZE_MD = 12;
const FONT_WEIGHT_MEDIUM = 500;
const FONT_WEIGHT_SEMIBOLD = 600;
const FILTER_POPOVER_Z = 40;

const MINI_BTN_STYLE: React.CSSProperties = {
  width: "16px", height: "16px", border: "none", background: "transparent", cursor: "pointer",
  display: "inline-flex", alignItems: "center", justifyContent: "center", padding: 0,
};

const ProjectRowHoverActions: React.FC<{
  proj: WorkbenchProject;
  menuOpen: boolean;
  onToggleMenu: (pt: { x: number; y: number }) => void;
}> = ({ proj, menuOpen, onToggleMenu }) => {
  const { t } = useTranslation();
  const moreLabel = t("workbench.moreActions", "Thao tác khác");
  return (
    <button
      type="button"
      data-testid={`project-more-btn-${proj.id}`}
      aria-haspopup="menu"
      aria-expanded={menuOpen}
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        onToggleMenu({ x: rect.left, y: rect.bottom + 4 });
      }}
      title={moreLabel}
      aria-label={moreLabel}
      style={{
        ...MINI_BTN_STYLE,
        color: menuOpen ? "var(--action-primary)" : "var(--text-muted)",
        borderRadius: "var(--radius-xs)",
        backgroundColor: menuOpen ? "var(--bg-selected)" : "transparent",
      }}
    >
      <BrandIcon name="more-horizontal" size={ICON_SIZE_SM} color="currentColor" />
    </button>
  );
};

const ProjectFolderHeaderRow: React.FC<{
  proj: WorkbenchProject;
  isActive: boolean;
  hovered: boolean;
  editing: boolean;
  draftName: string;
  canDelete: boolean;
  isExpanded: boolean;
  isArchivedView?: boolean;
  menuPoint: { x: number; y: number } | null;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onToggleExpand: () => void;
  onChangeDraft: (v: string) => void;
  onCommitEdit: () => void;
  onCancelEdit: () => void;
  onStartEdit: () => void;
  onQuickAdd: () => void;
  onSetMenuPoint: (pt: { x: number; y: number } | null) => void;
  onLinkProjectFolder?: (id: string) => void;
  onArchiveProject?: (id: string) => void;
  onUnarchiveProject?: (id: string) => void;
  onDeleteProject?: (id: string) => void;
}> = (p) => {
  const { t } = useTranslation();
  const quickAddLabel = t("workbench.newSessionInProject", "New Conversation in Project");
  const provenanceLabel = p.proj.provenance === "scratch"
    ? t("workbench.provenanceScratch", "scratch")
    : t("workbench.provenanceGit", "git");
  const menuItems: SidebarRowMenuItem[] = p.isArchivedView
    ? [
        ...(p.onUnarchiveProject
          ? [{ id: "unarchive", label: t("workbench.unarchiveBtn", "Khôi phục"), icon: "undo", testId: `unarchive-project-btn-${p.proj.id}`, onSelect: () => p.onUnarchiveProject?.(p.proj.id) }]
          : []),
        ...(p.canDelete && p.onDeleteProject
          ? [{ id: "delete", label: t("workbench.deleteItem", "Xóa"), icon: "trash", tone: "danger" as const, testId: `delete-project-btn-${p.proj.id}`, onSelect: () => p.onDeleteProject?.(p.proj.id) }]
          : []),
      ]
    : [
        { id: "rename", label: t("workbench.renameItem", "Đổi tên"), icon: "edit", onSelect: p.onStartEdit },
        ...(p.proj.provenance === "scratch" && p.onLinkProjectFolder
          ? [{ id: "link", label: t("workbench.linkLocalFolder", "Liên kết thư mục Git cục bộ"), icon: "git-branch", onSelect: () => p.onLinkProjectFolder?.(p.proj.id) }]
          : []),
        ...(p.onArchiveProject
          ? [{ id: "archive", label: t("workbench.archiveShort", "Lưu trữ"), icon: "box", testId: `archive-project-btn-${p.proj.id}`, onSelect: () => p.onArchiveProject?.(p.proj.id) }]
          : []),
        ...(p.canDelete && p.onDeleteProject
          ? [{ id: "delete", label: t("workbench.deleteItem", "Xóa"), icon: "trash", tone: "danger" as const, testId: `delete-project-btn-${p.proj.id}`, onSelect: () => p.onDeleteProject?.(p.proj.id) }]
          : []),
      ];
  return (
    <div
      role="button"
      onMouseEnter={p.onMouseEnter}
      onMouseLeave={p.onMouseLeave}
      onClick={p.onToggleExpand}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        p.onSetMenuPoint({ x: e.clientX, y: e.clientY });
      }}
      style={{ padding: "5px 8px", borderRadius: "var(--radius-xs)", fontSize: "12px", color: p.isActive ? "var(--text-primary)" : "var(--text-secondary)", backgroundColor: p.isActive || p.hovered ? "var(--bg-subtle)" : "transparent", fontWeight: p.isActive ? FONT_WEIGHT_SEMIBOLD : FONT_WEIGHT_MEDIUM, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "4px" }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "6px", overflow: "hidden", flex: 1 }}>
        <BrandIcon name="folder" size={ICON_SIZE_MD} color={p.isActive ? "var(--action-primary)" : "currentColor"} />
        {p.editing ? (
          <input type="text" value={p.draftName} autoFocus onClick={(e) => e.stopPropagation()} onChange={(e) => p.onChangeDraft(e.target.value)} onBlur={p.onCommitEdit} onKeyDown={(e) => { if (e.key === "Enter") p.onCommitEdit(); else if (e.key === "Escape") p.onCancelEdit(); }} style={{ width: "100%", height: "20px", fontSize: "11.5px", padding: "0 4px", borderRadius: "3px", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)" }} />
        ) : (
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.proj.name}</span>
        )}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: "3px", flexShrink: 0 }} onClick={(e) => e.stopPropagation()}>
        {(p.hovered || p.isActive) && (
          <button type="button" data-testid={`project-quick-add-btn-${p.proj.id}`} onClick={p.onQuickAdd} title={quickAddLabel} aria-label={quickAddLabel} className="cowok-sidebar-quick-add">
            <BrandIcon name="plus" size={ICON_SIZE_SM} color="currentColor" />
          </button>
        )}
        {p.hovered || p.isActive || Boolean(p.menuPoint) ? (
          <ProjectRowHoverActions
            proj={p.proj}
            menuOpen={Boolean(p.menuPoint)}
            onToggleMenu={(pt) => p.onSetMenuPoint(p.menuPoint ? null : pt)}
          />
        ) : (
          <span style={{ fontSize: "9.5px", fontFamily: "var(--font-mono)", color: "var(--text-muted)", marginRight: "2px" }}>{provenanceLabel}</span>
        )}
        <BrandIcon name={p.isExpanded ? "chevron-down" : "chevron-right"} size={ICON_SIZE_XS} color="var(--text-muted)" />
      </div>
      <SidebarRowMenu anchorPoint={p.menuPoint} items={menuItems} onClose={() => p.onSetMenuPoint(null)} />
    </div>
  );
};

const SingleProjectFolderBlock: React.FC<{
  proj: WorkbenchProject;
  isCurrentActiveProj: boolean;
  canDelete: boolean;
  sessions: ChatSession[];
  activeSessionId: string;
  nodes?: Array<{ id: string; screenKey: string; title: string }>;
  activeSubSessionKey?: string | null;
  onSelectSession: (id: string) => void;
  onSelectNodeSubSession?: (compositeKey: string, projectId: string, sessionId: string, nodeId: string) => void;
  onToggleProjectFolder?: (id: string) => void;
  onQuickAddInProject: (proj: WorkbenchProject) => void;
  onTogglePinSession?: (id: string) => void;
  onRenameSession?: (id: string, title: string) => void;
  onArchiveSession?: (id: string) => void;
  onUnarchiveSession?: (id: string) => void;
  onDeleteSession?: (id: string) => void;
  onRenameProject?: (id: string, name: string) => void;
  onArchiveProject?: (id: string) => void;
  onUnarchiveProject?: (id: string) => void;
  onDeleteProject?: (id: string) => void;
  onLinkProjectFolder?: (id: string) => void;
  isArchivedView?: boolean;
}> = (p) => {
  const [hovered, setHovered] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(p.proj.name);
  const [menuPoint, setMenuPoint] = useState<{ x: number; y: number } | null>(null);
  const isExpanded = p.proj.isExpanded !== false;
  const commit = () => { p.onRenameProject?.(p.proj.id, draftName); setEditing(false); };
  return (
    <div style={{ marginBottom: "4px" }} data-testid={p.isArchivedView ? `archived-project-row-${p.proj.id}` : `project-row-${p.proj.id}`}>
      <ProjectFolderHeaderRow
        proj={p.proj} isActive={p.isCurrentActiveProj} hovered={hovered} editing={editing}
        draftName={draftName} canDelete={p.canDelete} isExpanded={isExpanded} isArchivedView={p.isArchivedView} menuPoint={menuPoint}
        onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
        onToggleExpand={() => p.onToggleProjectFolder?.(p.proj.id)}
        onChangeDraft={setDraftName} onCommitEdit={commit} onCancelEdit={() => setEditing(false)}
        onStartEdit={() => { setDraftName(p.proj.name); setEditing(true); }}
        onQuickAdd={() => p.onQuickAddInProject(p.proj)}
        onSetMenuPoint={setMenuPoint}
        onLinkProjectFolder={p.onLinkProjectFolder} onArchiveProject={p.onArchiveProject} onUnarchiveProject={p.onUnarchiveProject} onDeleteProject={p.onDeleteProject}
      />
      {isExpanded && (
        <div style={{ paddingLeft: "10px", marginLeft: "10px", marginTop: "2px", borderLeft: "1px solid var(--border-subtle)" }}>
          {p.sessions.map((s) => (
            <SidebarSessionRow
              key={`proj-${s.id}`} session={s} keyPrefix="proj" projectId={p.proj.id}
              nodes={p.nodes} activeSubSessionKey={p.activeSubSessionKey} activeSessionId={p.activeSessionId}
              isArchivedView={p.isArchivedView}
              onSelectSession={p.onSelectSession} onSelectNodeSubSession={p.onSelectNodeSubSession}
              onTogglePinSession={p.onTogglePinSession} onRenameSession={p.onRenameSession} onArchiveSession={p.onArchiveSession} onUnarchiveSession={p.onUnarchiveSession} onDeleteSession={p.onDeleteSession}
            />
          ))}
        </div>
      )}
    </div>
  );
};

const POPOVER_ROW_BTN_STYLE: React.CSSProperties = {
  width: "100%",
  minWidth: 0,
  padding: "6px 8px",
  border: "none",
  background: "transparent",
  borderRadius: "var(--radius-xs)",
  cursor: "pointer",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "8px",
  fontSize: "11.5px",
  color: "var(--text-primary)",
  textAlign: "left",
  boxSizing: "border-box",
};

const POPOVER_LEFT_LABEL_STYLE: React.CSSProperties = {
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const POPOVER_RIGHT_VALUE_STYLE: React.CSSProperties = {
  color: "var(--text-muted)",
  fontSize: "11px",
  flexShrink: 0,
  whiteSpace: "nowrap",
};

const ProjectFilterPopover: React.FC<{
  popoverRef: React.RefObject<HTMLDivElement | null>;
  groupBy: "project" | "flat";
  sortBy: "updated" | "name";
  archivedOnly: boolean;
  archivedCount: number;
  onToggleGroupBy?: () => void;
  onToggleSortBy?: () => void;
  onToggleArchivedOnly?: () => void;
}> = ({ popoverRef, groupBy, sortBy, archivedOnly, archivedCount, onToggleGroupBy, onToggleSortBy, onToggleArchivedOnly }) => {
  const { t } = useTranslation();
  const groupLabel = groupBy === "flat" ? t("workbench.groupByFlat", "Danh sách") : t("workbench.groupByProject", "Dự án");
  const sortLabel = sortBy === "name" ? t("workbench.sortByName", "Tên A–Z") : t("workbench.sortLastUpdated", "Mới cập nhật");
  return (
    <div
      ref={popoverRef}
      role="menu"
      data-testid="sidebar-filter-popover"
      style={{
        position: "absolute", top: "28px", left: "4px", right: "4px", width: "auto", maxWidth: "calc(100% - 8px)", boxSizing: "border-box",
        backgroundColor: "var(--bg-elevated)", border: "1px solid var(--border-strong)",
        borderRadius: "var(--radius-sm)", boxShadow: "var(--shadow-lg)",
        padding: "5px", zIndex: FILTER_POPOVER_Z, fontSize: "11.5px", color: "var(--text-primary)",
        display: "flex", flexDirection: "column", gap: "2px",
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <button type="button" data-testid="sidebar-filter-groupby" onClick={onToggleGroupBy} className="cowok-btn-ghost" style={POPOVER_ROW_BTN_STYLE}>
        <span style={POPOVER_LEFT_LABEL_STYLE}>{t("workbench.groupByLabelShort", "Nhóm theo")}</span>
        <span style={POPOVER_RIGHT_VALUE_STYLE}>{`${groupLabel.replace(/\s*[›>]+$/g, "")} ›`}</span>
      </button>
      <button type="button" data-testid="sidebar-filter-sortby" onClick={onToggleSortBy} className="cowok-btn-ghost" style={POPOVER_ROW_BTN_STYLE}>
        <span style={POPOVER_LEFT_LABEL_STYLE}>{t("workbench.sortByShort", "Sắp xếp")}</span>
        <span style={POPOVER_RIGHT_VALUE_STYLE}>{`${sortLabel.replace(/\s*[›>]+$/g, "")} ›`}</span>
      </button>
      <div style={{ height: "1px", backgroundColor: "var(--border-subtle)", margin: "2px 4px" }} />
      <button
        type="button"
        role="switch"
        aria-checked={archivedOnly}
        data-testid="sidebar-filter-archived-only"
        onClick={onToggleArchivedOnly}
        className="cowok-btn-ghost"
        style={POPOVER_ROW_BTN_STYLE}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: "5px", minWidth: 0, flex: 1 }}>
          <span style={POPOVER_LEFT_LABEL_STYLE}>{t("workbench.archivedOnlyLabel", "Chỉ xem đã lưu trữ")}</span>
          {archivedCount > 0 && <span style={{ fontSize: "10px", color: "var(--text-muted)", fontFamily: "var(--font-mono)", flexShrink: 0, whiteSpace: "nowrap" }}>({archivedCount})</span>}
        </span>
        <span
          aria-hidden="true"
          style={{
            width: "28px", height: "16px", borderRadius: "var(--radius-pill)",
            backgroundColor: archivedOnly ? "var(--action-primary)" : "var(--bg-subtle)",
            border: "1px solid var(--border-default)", position: "relative",
            transition: "background-color 140ms ease", flexShrink: 0,
          }}
        >
          <span
            style={{
              position: "absolute", top: "1.5px", left: archivedOnly ? "13px" : "2px",
              width: "11px", height: "11px", borderRadius: "50%",
              backgroundColor: archivedOnly ? "var(--action-primary-fg)" : "var(--text-muted)",
              transition: "left 140ms ease",
            }}
          />
        </span>
      </button>
    </div>
  );
};

export const SidebarProjectGroup: React.FC<SidebarProjectGroupProps> = (p) => {
  const { t } = useTranslation();
  const [isGroupOpen, setIsGroupOpen] = useState(true);
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [quickPopupProj, setQuickPopupProj] = useState<{ id: string; name: string } | null>(null);
  const filterBtnRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const filterLabel = t("workbench.filterProjects", "Lọc và sắp xếp dự án");
  const newProjLabel = t("workbench.newProjectOrLink", "Tạo dự án mới hoặc Liên kết thư mục Git");
  const groupBy = p.groupBy ?? "project";
  const sortBy = p.sortBy ?? "updated";
  const archivedOnly = Boolean(p.archivedOnly);
  const hasActiveFilter = archivedOnly || groupBy !== "project" || sortBy !== "updated";

  useEffect(() => {
    if (!isFilterOpen) return undefined;
    const onDown = (ev: MouseEvent) => {
      const target = ev.target as Node;
      if (filterBtnRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setIsFilterOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setIsFilterOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [isFilterOpen]);

  const handleQuickPickIntent = (projectId: string, entryKind: "fe-dag" | "presentation") => {
    const targetProj = p.projects.find((proj) => proj.id === projectId);
    const projSessions = p.sessions.filter((s) => s.projectId === projectId);
    const title = generateUniqueSessionTitle({
      projectName: targetProj?.name || p.projectName,
      existingTitles: projSessions.map((s) => s.title),
      existingCount: projSessions.length,
    });
    if (p.onCreateSessionInProject) p.onCreateSessionInProject(projectId, title, entryKind);
    else p.onOpenNewConversationModal();
  };

  return (
    <div style={{ marginBottom: "12px", position: "relative" }}>
      <div style={{ fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-muted)", padding: "4px 8px", display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer", userSelect: "none" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "5px" }} onClick={() => setIsGroupOpen((v) => !v)}>
          <span>{t("workbench.projects", "Projects")}</span>
          <BrandIcon name={isGroupOpen ? "chevron-down" : "chevron-right"} size={ICON_SIZE_XS} color="currentColor" />
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
          <button
            ref={filterBtnRef}
            type="button"
            data-testid="sidebar-filter-btn"
            aria-haspopup="menu"
            aria-expanded={isFilterOpen}
            onClick={(e) => { e.stopPropagation(); setIsFilterOpen((v) => !v); }}
            title={filterLabel}
            aria-label={filterLabel}
            className="cowok-btn-ghost"
            style={{ position: "relative", border: "none", background: isFilterOpen || hasActiveFilter ? "var(--bg-subtle)" : "transparent", cursor: "pointer", padding: "3px", borderRadius: "4px", color: hasActiveFilter ? "var(--action-primary)" : "var(--text-muted)" }}
          >
            <BrandIcon name="filter" size={ICON_SIZE_SM} color="currentColor" />
            {hasActiveFilter && <span aria-hidden="true" style={{ position: "absolute", top: "2px", right: "2px", width: "5px", height: "5px", borderRadius: "50%", backgroundColor: "var(--action-primary)" }} />}
          </button>
          <button type="button" onClick={(e) => { e.stopPropagation(); p.onOpenNewConversationModal(); }} title={newProjLabel} aria-label={newProjLabel} className="cowok-btn-ghost" style={{ border: "none", background: "transparent", cursor: "pointer", padding: "3px", borderRadius: "4px", color: "var(--text-muted)" }}>
            <BrandIcon name="folder-plus" size={ICON_SIZE_MD} color="currentColor" />
          </button>
        </div>
      </div>
      {isFilterOpen && (
        <ProjectFilterPopover
          popoverRef={popoverRef}
          groupBy={groupBy}
          sortBy={sortBy}
          archivedOnly={archivedOnly}
          archivedCount={p.archivedCount ?? 0}
          onToggleGroupBy={p.onToggleGroupBy}
          onToggleSortBy={p.onToggleSortBy}
          onToggleArchivedOnly={p.onToggleArchivedOnly}
        />
      )}
      {isGroupOpen && groupBy === "project" && (
        <div style={{ marginTop: "2px" }}>
          {p.projects.map((proj) => (
            <SingleProjectFolderBlock
              key={proj.id} proj={proj} isCurrentActiveProj={proj.id === p.projectId || proj.name === p.projectName}
              canDelete={Boolean(p.onDeleteProject)} sessions={p.sessions.filter((s) => s.projectId === proj.id)}
              activeSessionId={p.activeSessionId} onSelectSession={p.onSelectSession}
              nodes={p.nodes} activeSubSessionKey={p.activeSubSessionKey} onSelectNodeSubSession={p.onSelectNodeSubSession}
              onToggleProjectFolder={p.onToggleProjectFolder}
              onQuickAddInProject={(targetProj) => setQuickPopupProj({ id: targetProj.id, name: targetProj.name })}
              onTogglePinSession={p.onTogglePinSession}
              onRenameSession={p.onRenameSession} onArchiveSession={p.onArchiveSession} onUnarchiveSession={p.onUnarchiveSession} onDeleteSession={p.onDeleteSession}
              onRenameProject={p.onRenameProject} onArchiveProject={p.onArchiveProject} onUnarchiveProject={p.onUnarchiveProject} onDeleteProject={p.onDeleteProject} onLinkProjectFolder={p.onLinkProjectFolder}
              isArchivedView={p.isArchivedView}
            />
          ))}
        </div>
      )}
      <ProjectQuickSessionPopup
        project={quickPopupProj}
        onClose={() => setQuickPopupProj(null)}
        onPickIntent={handleQuickPickIntent}
      />
    </div>
  );
};
