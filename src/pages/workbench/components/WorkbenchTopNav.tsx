// cowok-design — Canonical Workbench Top Window Bar (DESIGN.md v4.3-OS & Section 9.3 / Hình 2 & Hình 5)
import React from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { ContextMeterWidget } from "../../../features/context-meter/ContextMeterWidget";
import { useTranslation } from "../../../hooks/useTranslation";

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
  /** @deprecated Moved to tab-local ContextualStageToolbar (PA 3). Kept optional for backward compatibility. */
  onOpenVisualQc?: () => void;
  /** @deprecated Moved to tab-local ContextualStageToolbar (PA 3). Kept optional for backward compatibility. */
  onOpenTournament?: () => void;
}

export const WorkbenchTopNav: React.FC<WorkbenchTopNavProps> = ({
  projectId,
  projectName,
  activeSessionTitle,
  isStandaloneConversation = false,
  onOpenSupportDrawer,
}) => {
  const { t } = useTranslation();
  const pluginCenterHref = projectId ? `/plugins?projectId=${encodeURIComponent(projectId)}` : "/plugins";

  return (
    <header
      className="workbench-top-nav"
      data-testid="workbench-top-nav"
      style={{
        height: "36px",
        minHeight: "36px",
        borderBottom: "1px solid var(--border-default)",
        padding: "0 14px",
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
      {/* Left Zone: Global Window Controls (Red / Yellow / Green) + Canonical Path Breadcrumb */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "12px",
          minWidth: 0,
          flex: "1 1 auto",
          overflow: "hidden",
        }}
      >
        {/* macOS Global Window Traffic Lights (Hình 2 / Item 4) */}
        <div
          className="window-traffic-lights"
          aria-label={t("workbench.windowControls", "Điều khiển cửa sổ")}
          style={{
            display: "flex",
            alignItems: "center",
            gap: "7px",
            paddingRight: "4px",
            flexShrink: 0,
          }}
        >
          <span
            title={t("workbench.closeWindow", "Đóng")}
            style={{
              width: "11px",
              height: "11px",
              borderRadius: "50%",
              backgroundColor: "var(--window-dot-close)",
              border: "1px solid var(--window-dot-border)",
              display: "inline-block",
            }}
          />
          <span
            title={t("workbench.minimizeWindow", "Thu nhỏ")}
            style={{
              width: "11px",
              height: "11px",
              borderRadius: "50%",
              backgroundColor: "var(--window-dot-minimize)",
              border: "1px solid var(--window-dot-border)",
              display: "inline-block",
            }}
          />
          <span
            title={t("workbench.maximizeWindow", "Phóng to")}
            style={{
              width: "11px",
              height: "11px",
              borderRadius: "50%",
              backgroundColor: "var(--window-dot-maximize)",
              border: "1px solid var(--window-dot-border)",
              display: "inline-block",
            }}
          />
        </div>

        {/* Canonical Context Path: cowok-design / projects / <project_name> OR cowok-design / conversation */}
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
            flex: "1 1 auto",
            overflow: "hidden",
            whiteSpace: "nowrap",
            textOverflow: "ellipsis",
          }}
        >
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
                  minWidth: 0,
                  flexShrink: 1,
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
        </nav>
      </div>

      {/* Right Zone: Slim 3-Item Global Window Controls (Tab-local tools live in ContextualStageToolbar) */}
      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexShrink: 0, whiteSpace: "nowrap" }}>
        <ContextMeterWidget projectId={projectId} />
        <a
          href={pluginCenterHref}
          data-testid="nav-plugin-center"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "5px",
            padding: "3px 8px",
            fontSize: "11px",
            fontWeight: 500,
            color: "var(--text-secondary)",
            textDecoration: "none",
            borderRadius: "var(--radius-xs)",
            border: "1px solid var(--border-subtle)",
            backgroundColor: "var(--bg-workspace)",
          }}
        >
          <BrandIcon name="plugin" size={11} color="currentColor" />
          <span>{t("plugins.navLink", "Tiện ích")}</span>
        </a>
        <button
          type="button"
          data-testid="nav-support-drawer-btn"
          onClick={onOpenSupportDrawer}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "5px",
            padding: "3px 8px",
            fontSize: "11px",
            fontWeight: 500,
            color: "var(--text-secondary)",
            borderRadius: "var(--radius-xs)",
            border: "1px solid var(--border-subtle)",
            backgroundColor: "var(--bg-workspace)",
            cursor: "pointer",
          }}
        >
          <BrandIcon name="help" size={11} color="currentColor" />
          <span>{t("support.navButton", "Trợ giúp & Góp ý")}</span>
        </button>
      </div>
    </header>
  );
};
