// @story 04.1, 16.6
// cowok-design — Canonical Main Sidebar, Seamless Session Tree & Interactive Footer (DESIGN.md v4.3-OS)
import React, { useEffect, useRef, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useLocalAccount } from "../../../hooks/useLocalAccount";
import { setGlobalLocale, useTranslation } from "../../../hooks/useTranslation";
import type { ProjectDto } from "../../../lib/validations/harness-daemon";
import type { LegacySettingsTabId } from "../../../lib/validations/settings-workspace";
import { DEFAULT_FLOW_PROJECT_ID, type WorkbenchProject } from "../constants";
import { useV7NodeSubSessions } from "../hooks/useAgentChatConversation";
import type { ChatSession } from "../types";
import { SUPPORTED_LOCALES, THEME_OPTIONS } from "./SettingsGeneralModelsPane";
import { SidebarCollapsedRail } from "./SidebarCollapsedRail";
import { SidebarProjectGroup } from "./SidebarProjectGroup";
import { SidebarSessionRow } from "./SidebarSessionRow";
import { SidebarTrashJournalDrawer } from "./SidebarTrashJournalDrawer";
import type { ThemeMode } from "./WorkbenchTopNav";

export type { ChatSession };

export interface MainSidebarProps {
  projectName: string;
  projectId?: string;
  projects: WorkbenchProject[];
  trashedProjects?: ProjectDto[];
  restoringProjectId?: string | null;
  sessions: ChatSession[];
  activeSessionId: string;
  nodes?: Array<{ id: string; screenKey: string; title: string }>;
  activeSubSessionKey?: string | null;
  onSelectSession: (id: string) => void;
  onSelectNodeSubSession?: (compositeKey: string, projectId: string, sessionId: string, nodeId: string) => void;
  onOpenNewConversationModal: () => void;
  onOpenSettings: (tab?: LegacySettingsTabId) => void;
  currentLocale: string;
  onLocaleChange?: (locale: string) => void;
  themeMode: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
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
  onRestoreProject?: (projectId: string) => void;
  archivedProjectIds?: string[];
  archivedSessionIds?: string[];
  onLinkProjectFolder?: (projectId: string) => void;
}

const POPOVER_SURFACE_STYLE: React.CSSProperties = {
  position: "absolute",
  bottom: "calc(100% + 6px)",
  left: "8px",
  right: "8px",
  backgroundColor: "var(--bg-elevated)",
  border: "1px solid var(--border-default)",
  borderRadius: "var(--radius-sm)",
  boxShadow: "var(--shadow-lg)",
  padding: "6px",
  zIndex: 60,
  display: "flex",
  flexDirection: "column",
  gap: "2px",
};

function buildExtensionsHref(projectId?: string, activeSessionId?: string): string {
  const params = new URLSearchParams({ tab: "extensions", sub: "plugins" });
  if (projectId) params.set("projectId", projectId);
  if (activeSessionId) params.set("sessionId", activeSessionId);
  return `/settings?${params.toString()}`;
}

const SidebarTopActions: React.FC<{
  projectId?: string;
  activeSessionId?: string;
  onOpenNewConversationModal: () => void;
  onToggleCollapse?: () => void;
  onOpenSettings: (tab?: LegacySettingsTabId) => void;
}> = ({ projectId, activeSessionId, onOpenNewConversationModal, onToggleCollapse, onOpenSettings }) => {
  const { t } = useTranslation();
  const collapseLabel = t("workbench.collapseSidebar", "Thu gọn thanh bên");
  const extensionsHref = buildExtensionsHref(projectId, activeSessionId);

  return (
    <>
      <div style={{ padding: "8px 10px", borderBottom: "1px solid var(--border-subtle)", display: "flex", alignItems: "center", gap: "6px", backgroundColor: "var(--bg-workspace)" }}>
        <button type="button" onClick={onOpenNewConversationModal} className="btn-new-conversation cowok-btn" style={{ flex: 1, height: "28px", display: "flex", alignItems: "center", justifyContent: "flex-start", padding: "0 10px", gap: "7px", borderRadius: "var(--radius-sm)", fontSize: "12px", fontWeight: 600, cursor: "pointer", backgroundColor: "var(--bg-elevated)", border: "1px solid var(--border-subtle)", color: "var(--text-primary)" }}>
          <BrandIcon name="plus" size={13} color="var(--action-primary)" />
          <span>{t("workbench.newConversation", "New Conversation")}</span>
        </button>
        {onToggleCollapse && (
          <button type="button" onClick={onToggleCollapse} title={collapseLabel} aria-label={collapseLabel} className="cowok-btn cowok-btn-ghost" style={{ width: "28px", height: "28px", minWidth: "28px", padding: 0, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-secondary)", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-workspace)" }}>
            <BrandIcon name="panel-left-close" size={14} color="currentColor" />
          </button>
        )}
      </div>
      <div style={{ padding: "4px 8px 6px 8px", borderBottom: "1px solid var(--border-subtle)" }}>
        <button type="button" data-testid="sidebar-automations-btn" onClick={() => onOpenSettings("automations")} title={t("settings.tabAutomations", "Tự động hóa")} style={{ width: "100%", display: "flex", alignItems: "center", gap: "8px", padding: "5px 8px", fontSize: "12px", color: "var(--text-secondary)", borderRadius: "var(--radius-xs)", cursor: "pointer", border: "none", background: "transparent", textAlign: "left" }}>
          <BrandIcon name="clock" size={13} color="var(--text-muted)" />
          <span>{t("workbench.automations", "Automations")}</span>
        </button>
        <button
          type="button"
          data-testid="sidebar-customizations-btn"
          onClick={() => onOpenSettings("plugins")}
          title={t("plugins.centerTitle", "Skills, Plugins & Lesson Library")}
          data-href={extensionsHref}
          style={{ width: "100%", display: "flex", alignItems: "center", gap: "8px", padding: "5px 8px", fontSize: "12px", color: "var(--text-secondary)", borderRadius: "var(--radius-xs)", cursor: "pointer", border: "none", background: "transparent", textAlign: "left" }}
        >
          <BrandIcon name="customizations" size={13} color="var(--text-muted)" />
          <span>{t("workbench.customizations", "Customizations")}</span>
        </button>
      </div>
    </>
  );
};

const SidebarStandaloneGroup: React.FC<{
  sessions: ChatSession[];
  activeSessionId: string;
  isArchivedView?: boolean;
  emptyLabel?: string;
  onSelectSession: (id: string) => void;
  onOpenNewConversationModal: () => void;
  onTogglePinSession?: (id: string) => void;
  onRenameSession?: (id: string, title: string) => void;
  onArchiveSession?: (id: string) => void;
  onUnarchiveSession?: (id: string) => void;
  onDeleteSession?: (id: string) => void;
}> = (p) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(true);
  const newLabel = t("workbench.newStandaloneConvo", "Tạo hội thoại độc lập mới");
  return (
    <div>
      <div style={{ fontSize: "11px", fontWeight: 600, color: "var(--text-muted)", padding: "4px 8px", display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer", userSelect: "none" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "5px" }} onClick={() => setOpen((v) => !v)}>
          <span>{t("workbench.conversations", "Conversations")}</span>
          <BrandIcon name={open ? "chevron-down" : "chevron-right"} size={10} color="currentColor" />
        </div>
        <button type="button" onClick={(e) => { e.stopPropagation(); p.onOpenNewConversationModal(); }} title={newLabel} aria-label={newLabel} className="cowok-btn-ghost" style={{ border: "none", background: "transparent", cursor: "pointer", padding: "2px", color: "var(--text-muted)" }}>
          <BrandIcon name="plus" size={12} color="currentColor" />
        </button>
      </div>
      {open && (
        <div style={{ marginTop: "2px", paddingLeft: "4px" }}>
          {p.sessions.length === 0 ? (
            <div style={{ fontSize: "11px", color: "var(--text-muted)", padding: "4px 8px", fontStyle: "italic" }}>{p.emptyLabel ?? t("workbench.noStandaloneConversations", "Chưa có hội thoại độc lập")}</div>
          ) : (
            p.sessions.map((s) => (
              <SidebarSessionRow
                key={`standalone-${s.id}`}
                session={s}
                keyPrefix="standalone"
                activeSessionId={p.activeSessionId}
                isArchivedView={p.isArchivedView}
                onSelectSession={p.onSelectSession}
                onTogglePinSession={p.onTogglePinSession}
                onRenameSession={p.onRenameSession}
                onArchiveSession={p.onArchiveSession}
                onUnarchiveSession={p.onUnarchiveSession}
                onDeleteSession={p.onDeleteSession}
              />
            ))
          )}
        </div>
      )}
    </div>
  );
};

const SidebarArchivedFilterBanner: React.FC<{
  archivedOnly: boolean;
  onReset: () => void;
}> = ({ archivedOnly, onReset }) => {
  const { t } = useTranslation();
  if (!archivedOnly) return null;
  return (
    <div data-testid="sidebar-archived-filter-banner" style={{ margin: "0 2px 6px", padding: "4px 8px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-selected)", border: "1px solid var(--border-subtle)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", fontSize: "11px", color: "var(--text-primary)" }}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: "5px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        <BrandIcon name="box" size={11} color="var(--action-primary)" />
        <span>{t("workbench.archivedFilterActive", "Đang lọc: Đã lưu trữ")}</span>
      </span>
      <button type="button" data-testid="sidebar-clear-archived-filter-btn" onClick={onReset} style={{ border: "none", background: "transparent", color: "var(--action-primary)", fontSize: "10.5px", fontWeight: 600, cursor: "pointer", padding: 0, flexShrink: 0 }}>
        {t("workbench.clearFilter", "Xóa lọc")}
      </button>
    </div>
  );
};

function useFooterPopoverDismiss(
  containerRef: React.RefObject<HTMLDivElement | null>,
  openPopover: "theme" | "locale" | null,
  setOpenPopover: (next: "theme" | "locale" | null) => void
) {
  useEffect(() => {
    if (!openPopover) return undefined;
    const onMouseDown = (ev: MouseEvent) => {
      if (!containerRef.current?.contains(ev.target as Node)) setOpenPopover(null);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.stopPropagation();
        setOpenPopover(null);
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [containerRef, openPopover, setOpenPopover]);
}

const SidebarFooterThemePopover: React.FC<{
  themeMode: ThemeMode;
  onSelect: (theme: ThemeMode) => void;
}> = ({ themeMode, onSelect }) => {
  const { t } = useTranslation();
  return (
    <div role="menu" data-testid="sidebar-footer-theme-popover" style={POPOVER_SURFACE_STYLE}>
      <div style={{ fontSize: "10px", fontWeight: 700, color: "var(--text-muted)", padding: "3px 6px" }}>
        {t("settings.displayModeLabel", "Chế độ hiển thị")}
      </div>
      {THEME_OPTIONS.map((opt) => {
        const active = themeMode === opt.id;
        return (
          <button key={opt.id} type="button" role="menuitemradio" aria-checked={active} data-testid={`sidebar-theme-option-${opt.id}`} onClick={() => onSelect(opt.id)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "6px 8px", fontSize: "11.5px", fontWeight: active ? 600 : 400, color: active ? "var(--text-primary)" : "var(--text-secondary)", backgroundColor: active ? "var(--bg-selected)" : "transparent", borderRadius: "var(--radius-xs)", border: "none", cursor: "pointer", textAlign: "left" }}>
            <span>{t(opt.labelKey, opt.defaultLabel)}</span>
            {active && <BrandIcon name="check" size={12} color="var(--action-primary)" />}
          </button>
        );
      })}
    </div>
  );
};

const SidebarFooterLocalePopover: React.FC<{
  currentLocale: string;
  onSelect: (locale: string) => void;
}> = ({ currentLocale, onSelect }) => {
  const { t } = useTranslation();
  return (
    <div role="menu" data-testid="sidebar-footer-locale-popover" style={{ ...POPOVER_SURFACE_STYLE, maxHeight: "240px", overflowY: "auto" }}>
      <div style={{ fontSize: "10px", fontWeight: 700, color: "var(--text-muted)", padding: "3px 6px" }}>
        {t("settings.localeLabel", "Ngôn ngữ")}
      </div>
      {SUPPORTED_LOCALES.map((loc) => {
        const active = currentLocale === loc.code || currentLocale === loc.code.split("-")[0];
        return (
          <button key={loc.code} type="button" role="menuitemradio" aria-checked={active} data-testid={`sidebar-locale-option-${loc.code}`} onClick={() => onSelect(loc.code)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "6px 8px", fontSize: "11.5px", fontWeight: active ? 600 : 400, color: active ? "var(--text-primary)" : "var(--text-secondary)", backgroundColor: active ? "var(--bg-selected)" : "transparent", borderRadius: "var(--radius-xs)", border: "none", cursor: "pointer", textAlign: "left" }}>
            <span>{loc.label}</span>
            {active && <BrandIcon name="check" size={12} color="var(--action-primary)" />}
          </button>
        );
      })}
    </div>
  );
};

const SidebarFooter: React.FC<{
  currentLocale: string;
  onLocaleChange?: (locale: string) => void;
  themeMode: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
  onOpenSettings: (tab?: LegacySettingsTabId) => void;
}> = ({ currentLocale, onLocaleChange, themeMode, onThemeChange, onOpenSettings }) => {
  const { t } = useTranslation();
  const { state: accountState } = useLocalAccount();
  const [openPopover, setOpenPopover] = useState<"theme" | "locale" | null>(null);
  const footerRef = useRef<HTMLDivElement | null>(null);
  useFooterPopoverDismiss(footerRef, openPopover, setOpenPopover);

  const settingsLabel = t("workbench.settings", "Settings");
  const fullProfileLabel = accountState.signedIn && accountState.account
    ? [accountState.account.salutation, accountState.account.displayName].filter(Boolean).join(" ").trim() || accountState.account.displayName
    : "";
  const accountLabel = fullProfileLabel || t("account.localProfileCompact", "Hồ sơ");
  const isDarkTheme = themeMode === "night" || themeMode === "night-low" || themeMode === "monochrome";
  const applyLocale = (next: string) => {
    if (onLocaleChange) onLocaleChange(next);
    else setGlobalLocale(next);
    setOpenPopover(null);
  };

  return (
    <div ref={footerRef} data-testid="sidebar-seamless-footer" style={{ position: "relative", padding: "8px 10px", borderTop: "none", backgroundColor: "var(--bg-workspace)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "4px" }}>
      {openPopover === "theme" && (
        <SidebarFooterThemePopover themeMode={themeMode} onSelect={(next) => { onThemeChange(next); setOpenPopover(null); }} />
      )}
      {openPopover === "locale" && (
        <SidebarFooterLocalePopover currentLocale={currentLocale} onSelect={applyLocale} />
      )}
      <div style={{ display: "flex", alignItems: "center", gap: "4px", minWidth: 0, flex: 1 }}>
        <button type="button" data-testid="sidebar-footer-theme-btn" aria-expanded={openPopover === "theme"} aria-label={t("settings.displayModeLabel", "Chế độ hiển thị")} title={t("settings.displayModeLabel", "Chế độ hiển thị")} onClick={() => setOpenPopover((cur) => (cur === "theme" ? null : "theme"))} className="cowok-btn cowok-btn-ghost" style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "11px", color: "var(--text-secondary)", padding: "3px 5px", height: "24px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: openPopover === "theme" ? "var(--bg-selected)" : "var(--bg-surface)", cursor: "pointer", flexShrink: 0 }}>
          <BrandIcon name={isDarkTheme ? "moon" : "sun"} size={12} color="currentColor" />
        </button>
        <button type="button" data-testid="sidebar-footer-locale-btn" aria-expanded={openPopover === "locale"} aria-label={t("settings.localeLabel", "Ngôn ngữ")} title={t("settings.localeLabel", "Ngôn ngữ")} onClick={() => setOpenPopover((cur) => (cur === "locale" ? null : "locale"))} className="cowok-btn cowok-btn-ghost" style={{ display: "inline-flex", alignItems: "center", gap: "3px", fontSize: "10.5px", color: "var(--text-secondary)", fontFamily: "var(--font-mono)", padding: "3px 5px", height: "24px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: openPopover === "locale" ? "var(--bg-selected)" : "var(--bg-surface)", cursor: "pointer", flexShrink: 0 }}>
          <BrandIcon name="globe" size={11} color="var(--text-muted)" />
          <span>{currentLocale}</span>
        </button>
        <button type="button" data-testid="sidebar-footer-account-btn" onClick={() => onOpenSettings("account")} title={accountLabel} aria-label={accountLabel} className="cowok-btn cowok-btn-ghost" style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "11px", color: accountState.signedIn ? "var(--text-primary)" : "var(--text-secondary)", padding: "3px 7px", height: "24px", minWidth: 0, flex: 1, borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-surface)", cursor: "pointer", overflow: "hidden" }}>
          <BrandIcon name="user" size={11} color="currentColor" />
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{accountLabel}</span>
        </button>
      </div>
      <button type="button" data-testid="sidebar-footer-settings-btn" onClick={() => onOpenSettings("agents")} title={settingsLabel} aria-label={settingsLabel} className="cowok-btn cowok-btn-ghost" style={{ display: "flex", alignItems: "center", gap: "5px", fontSize: "11.5px", color: "var(--text-secondary)", padding: "3px 6px", height: "24px", borderRadius: "var(--radius-xs)", border: "none", backgroundColor: "transparent", cursor: "pointer", flexShrink: 0 }}>
        <BrandIcon name="settings" size={12} color="currentColor" />
      </button>
    </div>
  );
};

export const MainSidebar: React.FC<MainSidebarProps> = (p) => {
  const { t } = useTranslation();
  const [isPinnedOpen, setIsPinnedOpen] = useState(true);
  const [groupBy, setGroupBy] = useState<"project" | "flat">("project");
  const [sortBy, setSortBy] = useState<"updated" | "name">("updated");
  const [archivedOnly, setArchivedOnly] = useState(false);
  const v7SubMap = useV7NodeSubSessions(p.projectId, p.activeSessionId);

  if (p.isCollapsed) {
    return <SidebarCollapsedRail onToggleCollapse={p.onToggleCollapse} onOpenNewConversationModal={p.onOpenNewConversationModal} onOpenSettings={p.onOpenSettings} />;
  }

  const archivedProjSet = new Set(p.archivedProjectIds ?? []);
  const archivedSessSet = new Set(p.archivedSessionIds ?? []);
  const activeProjects = p.projects.filter((proj) => !archivedProjSet.has(proj.id));
  const archivedProjects = p.projects.filter((proj) => archivedProjSet.has(proj.id));

  const enrichedSessions = p.sessions.map((s) =>
    v7SubMap[s.id]?.length ? { ...s, subSessions: v7SubMap[s.id] } : s
  );
  const activeSessions = enrichedSessions.filter((s) => !s.isArchived && !archivedSessSet.has(s.id));
  const archivedSessions = enrichedSessions.filter((s) => s.isArchived || archivedSessSet.has(s.id));

  const sortProjects = (list: WorkbenchProject[]) =>
    sortBy === "name" ? [...list].sort((a, b) => a.name.localeCompare(b.name)) : list;
  const sortSessions = (list: ChatSession[]) =>
    sortBy === "name" ? [...list].sort((a, b) => a.title.localeCompare(b.title)) : list;

  const visibleProjects = sortProjects(archivedOnly ? archivedProjects : activeProjects);
  const visibleSessions = sortSessions(archivedOnly ? archivedSessions : activeSessions);
  const pinned = archivedOnly ? [] : activeSessions.filter((s) => s.isPinned);
  const conversationList = groupBy === "flat"
    ? visibleSessions
    : visibleSessions.filter((s) => !s.projectId || s.projectId === "general" || s.projectId === "standalone" || (archivedOnly && !visibleProjects.some((pr) => pr.id === s.projectId)));

  return (
    <aside className="workbench-main-sidebar" aria-label={t("workbench.sidebarAria", "Cây thư mục dự án và phiên hội thoại")} style={{ width: "240px", height: "100%", minHeight: 0, display: "flex", flexDirection: "column", backgroundColor: "var(--bg-workspace)", borderRight: "1px solid var(--border-subtle)", boxSizing: "border-box", flexShrink: 0, overflow: "hidden", fontFamily: "var(--font-sans)", position: "relative" }}>
      <SidebarTopActions projectId={p.projectId} activeSessionId={p.activeSessionId} onOpenNewConversationModal={p.onOpenNewConversationModal} onToggleCollapse={p.onToggleCollapse} onOpenSettings={p.onOpenSettings} />
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "8px 6px" }}>
        <SidebarArchivedFilterBanner archivedOnly={archivedOnly} onReset={() => setArchivedOnly(false)} />
        {pinned.length > 0 && (
          <div style={{ marginBottom: "12px" }}>
            <div style={{ fontSize: "11px", fontWeight: 600, color: "var(--text-muted)", padding: "3px 8px", display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer", userSelect: "none" }} onClick={() => setIsPinnedOpen((v) => !v)}>
              <span>{t("workbench.pinnedConversations", "Pinned Conversations")}</span>
            </div>
            {isPinnedOpen && (
              <div style={{ marginTop: "2px" }}>
                {pinned.map((s) => (
                  <SidebarSessionRow key={`pinned-${s.id}`} session={s} keyPrefix="pinned" activeSessionId={p.activeSessionId} projectId={p.projectId} nodes={p.nodes} activeSubSessionKey={p.activeSubSessionKey} onSelectSession={p.onSelectSession} onSelectNodeSubSession={p.onSelectNodeSubSession} onTogglePinSession={p.onTogglePinSession} onRenameSession={p.onRenameSession} onArchiveSession={p.onArchiveSession} onUnarchiveSession={p.onUnarchiveSession} onDeleteSession={p.onDeleteSession} />
                ))}
              </div>
            )}
          </div>
        )}
        <SidebarProjectGroup
          projectId={p.projectId || DEFAULT_FLOW_PROJECT_ID} projectName={p.projectName} projects={visibleProjects} sessions={visibleSessions}
          activeSessionId={p.activeSessionId} nodes={p.nodes} activeSubSessionKey={p.activeSubSessionKey}
          groupBy={groupBy} onToggleGroupBy={() => setGroupBy((g) => (g === "project" ? "flat" : "project"))}
          sortBy={sortBy} onToggleSortBy={() => setSortBy((s) => (s === "updated" ? "name" : "updated"))}
          archivedOnly={archivedOnly} archivedCount={archivedProjects.length + archivedSessions.length} isArchivedView={archivedOnly}
          onToggleArchivedOnly={() => setArchivedOnly((v) => !v)}
          onSelectSession={p.onSelectSession} onSelectNodeSubSession={p.onSelectNodeSubSession}
          onOpenNewConversationModal={p.onOpenNewConversationModal} onToggleProjectFolder={p.onToggleProjectFolder}
          onCreateSessionInProject={p.onCreateSessionInProject} onTogglePinSession={p.onTogglePinSession}
          onRenameSession={p.onRenameSession} onArchiveSession={p.onArchiveSession} onUnarchiveSession={p.onUnarchiveSession} onDeleteSession={p.onDeleteSession}
          onRenameProject={p.onRenameProject} onArchiveProject={p.onArchiveProject} onUnarchiveProject={p.onUnarchiveProject} onDeleteProject={p.onDeleteProject} onLinkProjectFolder={p.onLinkProjectFolder}
        />
        <SidebarStandaloneGroup
          sessions={conversationList}
          activeSessionId={p.activeSessionId}
          isArchivedView={archivedOnly}
          emptyLabel={archivedOnly ? t("workbench.noArchivedConversations", "Chưa có mục đã lưu trữ") : undefined}
          onSelectSession={p.onSelectSession}
          onOpenNewConversationModal={p.onOpenNewConversationModal}
          onTogglePinSession={p.onTogglePinSession}
          onRenameSession={p.onRenameSession}
          onArchiveSession={p.onArchiveSession}
          onUnarchiveSession={p.onUnarchiveSession}
          onDeleteSession={p.onDeleteSession}
        />
        <SidebarTrashJournalDrawer trashedProjects={p.trashedProjects} restoringProjectId={p.restoringProjectId} onRestoreProject={p.onRestoreProject} />
      </div>
      <SidebarFooter currentLocale={p.currentLocale} onLocaleChange={p.onLocaleChange} themeMode={p.themeMode} onThemeChange={p.onThemeChange} onOpenSettings={p.onOpenSettings} />
    </aside>
  );
};
