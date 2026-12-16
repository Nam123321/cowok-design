// cowok-design — Canonical Workbench Top Window Bar (DESIGN.md v4.3-OS & Section 9.3 / Hình 2 & Hình 5)
import React from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import { isMacTauriOverlay } from "../../../utils/desktop-window-chrome";

export type ThemeMode = "warm" | "dim" | "night" | "night-low" | "monochrome";

export interface WorkbenchTopNavProps {
  projectId?: string;
  projectName: string;
  activeSessionTitle?: string;
  isStandaloneConversation?: boolean;
  themeMode?: ThemeMode;
  isDraftDirty?: boolean;
  onDeployDraft?: () => void;
  onDiscardDraft?: () => void;
  // Backward-compatible optional props
  isSidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  isChatCollapsed?: boolean;
  onToggleChat?: () => void;
  metrics?: Record<string, unknown>;
  onThemeChange?: (theme: ThemeMode) => void;
  onOpenSupportDrawer?: () => void;
  isSessionOverviewOpen?: boolean;
  onToggleSessionOverview?: () => void;
  overviewCount?: number;
  stageToolbarSlot?: React.ReactNode;
  /** @deprecated Moved to ContextualStageToolbar (PA 1 inline top-bar slot). Kept optional for backward compatibility. */
  onOpenVisualQc?: () => void;
  /** @deprecated Moved to ContextualStageToolbar (PA 1 inline top-bar slot). Kept optional for backward compatibility. */
  onOpenTournament?: () => void;
}

export const WorkbenchTopNav: React.FC<WorkbenchTopNavProps> = ({
  projectId,
  projectName,
  activeSessionTitle,
  isStandaloneConversation = false,
  onOpenSupportDrawer,
  isSessionOverviewOpen = false,
  onToggleSessionOverview,
  overviewCount = 0,
  stageToolbarSlot,
}) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const isMacOverlay = isMacTauriOverlay();
  const useCompactProjectBreadcrumb = Boolean(stageToolbarSlot) && !isStandaloneConversation;
  const fullProjectPathTitle = activeSessionTitle ? `${projectName} / ${activeSessionTitle}` : projectName;

  return (
    <header
      className="workbench-top-nav"
      data-testid="workbench-top-nav"
      data-tauri-drag-region={isMacOverlay ? "" : undefined}
      data-tauri-overlay={isMacOverlay ? "true" : undefined}
      style={{
        height: isMacOverlay ? "38px" : "36px",
        minHeight: isMacOverlay ? "38px" : "36px",
        borderBottom: "1px solid var(--border-default)",
        padding: isMacOverlay ? "0 14px 0 80px" : "0 14px",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "8px",
        overflow: "hidden",
        backgroundColor: "var(--bg-surface)",
        zIndex: 40,
        flexShrink: 0,
        boxSizing: "border-box",
        userSelect: "none",
      }}
    >
      {/* Left Zone: Canonical Path Breadcrumb */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "12px",
          paddingLeft: "4px",
          minWidth: 0,
          flex: "1 1 auto",
          overflow: "hidden",
        }}
      >
        {/* Canonical Context Path: compact single-segment title when inline stageToolbarSlot is active */}
        <nav
          aria-label={t("workbench.breadcrumbNav", "Đường dẫn ngữ cảnh")}
          data-testid="workbench-breadcrumb-nav"
          style={{
            display: "flex",
            alignItems: "center",
            gap: "6px",
            fontSize: "12px",
            fontFamily: "var(--font-sans)",
            minWidth: 0,
            flex: useCompactProjectBreadcrumb ? "0 1 auto" : "1 1 auto",
            overflow: "hidden",
            whiteSpace: "nowrap",
            textOverflow: "ellipsis",
          }}
        >
          {useCompactProjectBreadcrumb ? (
            <span
              title={fullProjectPathTitle}
              style={{
                fontWeight: 600,
                color: "var(--text-primary)",
                fontSize: "12px",
                minWidth: "56px",
                maxWidth: "180px",
                overflow: "hidden",
                whiteSpace: "nowrap",
                textOverflow: "ellipsis",
              }}
            >
              {projectName}
            </span>
          ) : (
            <>
              <span
                style={{
                  color: "var(--text-muted)",
                  fontWeight: 500,
                  fontFamily: "var(--font-mono)",
                  fontSize: "11px",
                  minWidth: 0,
                  maxWidth: "88px",
                  flexShrink: 3,
                  overflow: "hidden",
                  whiteSpace: "nowrap",
                  textOverflow: "ellipsis",
                }}
              >
                {t("workbench.appName", "cowok-design")}
              </span>
              <span style={{ color: "var(--border-strong)", fontSize: "11px", flexShrink: 0 }}>/</span>

              {isStandaloneConversation ? (
                <>
                  <span
                    style={{
                      color: "var(--text-secondary)",
                      fontWeight: 500,
                      fontFamily: "var(--font-mono)",
                      fontSize: "11.5px",
                      minWidth: 0,
                      flexShrink: 1,
                      overflow: "hidden",
                      whiteSpace: "nowrap",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {t("workbench.conversationSegment", "conversation")}
                  </span>
                  {activeSessionTitle && (
                    <>
                      <span style={{ color: "var(--border-strong)", fontSize: "11px", flexShrink: 0 }}>/</span>
                      <span
                        title={activeSessionTitle}
                        style={{
                          fontWeight: 600,
                          color: "var(--text-primary)",
                          fontSize: "12px",
                          minWidth: 0,
                          flexShrink: 2,
                          overflow: "hidden",
                          whiteSpace: "nowrap",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {activeSessionTitle}
                      </span>
                    </>
                  )}
                </>
              ) : (
                <>
                  <span
                    style={{
                      color: "var(--text-muted)",
                      fontWeight: 500,
                      fontFamily: "var(--font-mono)",
                      fontSize: "11.5px",
                      minWidth: 0,
                      flexShrink: 1,
                      overflow: "hidden",
                      whiteSpace: "nowrap",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {t("workbench.projectsSegment", "projects")}
                  </span>
                  <span style={{ color: "var(--border-strong)", fontSize: "11px", flexShrink: 0 }}>/</span>
                  <span
                    title={projectName}
                    style={{
                      fontWeight: 600,
                      color: "var(--text-primary)",
                      fontSize: "12px",
                      minWidth: "68px",
                      flexShrink: 0,
                      maxWidth: "42vw",
                      overflow: "hidden",
                      whiteSpace: "nowrap",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {projectName}
                  </span>
                  {activeSessionTitle && (
                    <>
                      <span style={{ color: "var(--border-strong)", fontSize: "11px", flexShrink: 0 }}>/</span>
                      <span
                        title={activeSessionTitle}
                        style={{
                          fontWeight: 500,
                          color: "var(--text-secondary)",
                          fontSize: "12px",
                          minWidth: 0,
                          flexShrink: 2,
                          overflow: "hidden",
                          whiteSpace: "nowrap",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {activeSessionTitle}
                      </span>
                    </>
                  )}
                </>
              )}
            </>
          )}
        </nav>
      </div>

      {/* Right Zone: Inline Contextual Stage Tools + Global Window Controls */}
      <div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0, flexShrink: 1, whiteSpace: "nowrap" }}>
        {stageToolbarSlot && (
          <>
            <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", minWidth: 0, overflowX: "auto", scrollbarWidth: "none", flexShrink: 1 }}>
              {stageToolbarSlot}
            </div>
            <span aria-hidden="true" style={{ width: "1px", height: "16px", backgroundColor: "var(--border-subtle)", flexShrink: 0 }} />
          </>
        )}
        {onToggleSessionOverview && (
          <button
            type="button"
            data-testid="nav-session-overview-btn"
            aria-label={t("overview.toggleBtn", "Tổng quan phiên & Đặc tả")}
            title={t("overview.toggleBtn", "Tổng quan phiên & Đặc tả")}
            aria-expanded={isSessionOverviewOpen}
            onClick={onToggleSessionOverview}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "5px",
              height: "24px",
              padding: "0 8px",
              color: isSessionOverviewOpen ? "var(--action-primary)" : "var(--text-secondary)",
              borderRadius: "var(--radius-pill)",
              border: `1px solid ${isSessionOverviewOpen ? "var(--action-primary)" : "var(--border-subtle)"}`,
              backgroundColor: isSessionOverviewOpen ? "var(--bg-selected)" : "var(--bg-workspace)",
              fontSize: "11px",
              fontWeight: 500,
              cursor: "pointer",
              flexShrink: 0,
              whiteSpace: "nowrap",
            }}
          >
            <BrandIcon name="layers" size={12} strokeWidth={1.85} color="currentColor" />
            <span>{t("overview.navPill", "Tệp & Đặc tả")}</span>
            {overviewCount > 0 && (
              <span
                data-testid="nav-session-overview-count"
                style={{
                  fontFamily: "var(--font-mono)",
                  fontSize: "10px",
                  lineHeight: 1,
                  padding: "1px 5px",
                  borderRadius: "var(--radius-pill)",
                  backgroundColor: "var(--bg-subtle)",
                  border: "1px solid var(--border-subtle)",
                  color: "var(--text-primary)",
                }}
              >
                {formatNumber(overviewCount)}
              </span>
            )}
          </button>
        )}
        <button
          type="button"
          data-testid="nav-support-drawer-btn"
          aria-label={t("support.navButton", "Trợ giúp & Góp ý")}
          title={t("support.navButton", "Trợ giúp & Góp ý")}
          onClick={onOpenSupportDrawer}
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: "24px",
            height: "24px",
            padding: 0,
            color: "var(--text-secondary)",
            borderRadius: "var(--radius-xs)",
            border: "1px solid var(--border-subtle)",
            backgroundColor: "var(--bg-workspace)",
            cursor: "pointer",
            flexShrink: 0,
          }}
        >
          <BrandIcon name="help" size={12} strokeWidth={1.85} color="currentColor" />
        </button>
      </div>
    </header>
  );
};
