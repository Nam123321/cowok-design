// @story 04.1, 07.1, 10.3, 13.1
// @implements PA-3 2-Tier Scope Separation — Tab-Local Contextual Stage Toolbar
import React, { useEffect, useRef, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { SsotToolbarStrip } from "../../../features/ssot-registry";
import { DEFAULT_TABS } from "../../../features/flow/components/companion-canvas-data";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";

export type StageTabKind = "html" | "slide" | "md" | "code";
export type StageToolbarVariant = "standalone" | "inline";

export interface ContextualStageToolbarProps {
  projectId?: string;
  activeTabId: string;
  activeFormatTab?: "dag" | "slide-cms" | "md" | "assets" | "code";
  variant?: StageToolbarVariant;
  onOpenVisualQc?: () => void;
  onOpenTournament?: () => void;
  onOpenCertification?: () => void;
  activeTournamentRunCount?: number;
}

const ICON_SIZE_SM = 11;
const ICON_SIZE_MD = 12;
const ICON_STROKE = 1.85;
const FONT_WEIGHT_MEDIUM = 500;
const FONT_WEIGHT_SEMIBOLD = 600;
const POPOVER_OFFSET_PX = 6;
const POPOVER_MARGIN_PX = 8;
const POPOVER_Z_INDEX = 90;
const INLINE_MENU_MIN_WIDTH_PX = 188;

export function resolveStageTabKind(
  activeTabId: string,
  activeFormatTab?: string
): StageTabKind {
  const idLower = activeTabId.toLowerCase();
  if (
    activeFormatTab === "md" ||
    idLower === "tab-design-md" ||
    idLower === "tab-prd" ||
    idLower.includes("md")
  ) {
    return "md";
  }
  if (
    activeFormatTab === "code" ||
    idLower === "tab-code" ||
    idLower.includes("tsx") ||
    idLower.includes("code")
  ) {
    return "code";
  }
  if (
    activeFormatTab === "slide-cms" ||
    idLower.includes("slide") ||
    idLower.includes("deck")
  ) {
    return "slide";
  }
  return "html";
}

export function resolveStageTabTitle(
  activeTabId: string,
  activeFormatTab?: string,
  activeTabTitle?: string
): string {
  const explicitTitle = activeTabTitle?.trim();
  if (explicitTitle) return explicitTitle;
  const matched = DEFAULT_TABS.find((tab) => tab.id === activeTabId);
  if (matched) return matched.title;
  const kind = resolveStageTabKind(activeTabId, activeFormatTab);
  if (kind === "md") return "DESIGN.md";
  if (kind === "code") return "Screen.tsx";
  if (kind === "slide") return "presentation-deck.html";
  return "app-flow.html";
}

const TOOLBAR_ROOT_STYLE: React.CSSProperties = {
  height: "34px",
  minHeight: "34px",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "8px",
  padding: "0 10px",
  backgroundColor: "var(--bg-surface)",
  borderBottom: "1px solid var(--border-subtle)",
  boxSizing: "border-box",
  flexShrink: 0,
  overflowX: "auto",
  overflowY: "hidden",
  whiteSpace: "nowrap",
  userSelect: "none",
};

const ACTION_GROUP_STYLE: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "6px",
  flexShrink: 0,
};

const ACTION_BTN_STYLE: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "5px",
  height: "24px",
  padding: "0 8px",
  fontSize: "11px",
  fontWeight: FONT_WEIGHT_MEDIUM,
  color: "var(--text-secondary)",
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--border-subtle)",
  backgroundColor: "var(--bg-workspace)",
  cursor: "pointer",
  whiteSpace: "nowrap",
  flexShrink: 0,
};

const CONTEXT_BADGE_STYLE: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "5px",
  height: "22px",
  padding: "0 8px",
  fontSize: "11px",
  fontWeight: FONT_WEIGHT_MEDIUM,
  color: "var(--text-secondary)",
  borderRadius: "var(--radius-pill)",
  border: "1px solid var(--border-subtle)",
  backgroundColor: "var(--bg-workspace)",
  whiteSpace: "nowrap",
  flexShrink: 0,
};

const RUN_COUNT_PILL_STYLE: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  minWidth: "16px",
  height: "15px",
  padding: "0 4px",
  fontSize: "10px",
  fontWeight: FONT_WEIGHT_SEMIBOLD,
  borderRadius: "var(--radius-pill)",
  backgroundColor: "var(--action-primary)",
  color: "var(--action-primary-fg)",
};

const StageContextBadge: React.FC<{ iconName: string; label: string }> = ({
  iconName,
  label,
}) => (
  <span data-testid="contextual-stage-badge" style={CONTEXT_BADGE_STYLE}>
    <BrandIcon name={iconName} size={ICON_SIZE_SM} strokeWidth={ICON_STROKE} color="currentColor" />
    <span>{label}</span>
  </span>
);

const VisualQcTriggerButton: React.FC<{ label: string; onClick: () => void }> = ({
  label,
  onClick,
}) => (
  <button
    type="button"
    data-testid="nav-visual-qc-btn"
    aria-label={label}
    title={label}
    onClick={onClick}
    style={ACTION_BTN_STYLE}
  >
    <BrandIcon name="check" size={ICON_SIZE_SM} strokeWidth={ICON_STROKE} color="currentColor" />
    <span>{label}</span>
  </button>
);

const CertificationLauncherButton: React.FC<{
  label: string;
  onClick: () => void;
  fullWidth?: boolean;
}> = ({ label, onClick, fullWidth = false }) => (
  <button
    type="button"
    data-testid="nav-certification-btn"
    aria-label={label}
    title={label}
    onClick={onClick}
    style={fullWidth ? { ...ACTION_BTN_STYLE, width: "100%", justifyContent: "flex-start" } : ACTION_BTN_STYLE}
  >
    <BrandIcon
      name="shield-check"
      size={ICON_SIZE_SM}
      strokeWidth={ICON_STROKE}
      color="currentColor"
    />
    <span>{label}</span>
  </button>
);

const TournamentLauncherButton: React.FC<{
  label: string;
  activeRunCount: number;
  onClick: () => void;
  fullWidth?: boolean;
}> = ({ label, activeRunCount, onClick, fullWidth = false }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const hasActiveRuns = activeRunCount > 0;
  const formattedRunCount = formatNumber(activeRunCount);
  const accessibleLabel = hasActiveRuns
    ? t("workbench.tournamentActiveRunsAria", "{{label}} ({{count}} phiên đang chạy)", {
        label,
        count: formattedRunCount,
      })
    : label;
  return (
    <button
      type="button"
      data-testid="nav-tournament-btn"
      data-active-runs={activeRunCount}
      aria-label={accessibleLabel}
      title={accessibleLabel}
      onClick={onClick}
      style={{
        ...ACTION_BTN_STYLE,
        ...(fullWidth ? { width: "100%", justifyContent: "flex-start" } : {}),
        color: hasActiveRuns ? "var(--action-primary)" : "var(--text-secondary)",
        backgroundColor: hasActiveRuns ? "var(--bg-selected)" : "var(--bg-workspace)",
        border: hasActiveRuns
          ? "1px solid var(--action-primary)"
          : "1px solid var(--border-subtle)",
      }}
    >
      <BrandIcon name="layers" size={ICON_SIZE_SM} strokeWidth={ICON_STROKE} color="currentColor" />
      <span>{label}</span>
      {hasActiveRuns && (
        <span data-testid="tournament-active-run-badge" style={RUN_COUNT_PILL_STYLE}>
          {formattedRunCount}
        </span>
      )}
    </button>
  );
};

const StageMoreToolsMenu: React.FC<{
  activeTournamentRunCount: number;
  onOpenTournament?: () => void;
  onOpenCertification?: () => void;
}> = ({ activeTournamentRunCount, onOpenTournament, onOpenCertification }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState({ top: 42, right: 16 });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const onPointerDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!onOpenTournament && !onOpenCertification) return null;

  const label = t("workbench.moreStageTools", "Thêm công cụ");
  const handleToggle = () => {
    if (!open && triggerRef.current && typeof window !== "undefined") {
      const rect = triggerRef.current.getBoundingClientRect();
      setCoords({
        top: Math.round(rect.bottom + POPOVER_OFFSET_PX),
        right: Math.max(POPOVER_MARGIN_PX, Math.round(window.innerWidth - rect.right)),
      });
    }
    setOpen((prev) => !prev);
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-testid="nav-stage-more-btn"
        aria-label={label}
        title={label}
        aria-expanded={open}
        onClick={handleToggle}
        style={{
          ...ACTION_BTN_STYLE,
          padding: "0 7px",
          borderColor: open ? "var(--action-primary)" : "var(--border-subtle)",
          backgroundColor: open ? "var(--bg-selected)" : "var(--bg-workspace)",
          color: open ? "var(--action-primary)" : "var(--text-secondary)",
        }}
      >
        <BrandIcon name="more-horizontal" size={ICON_SIZE_MD} strokeWidth={ICON_STROKE} color="currentColor" />
        {activeTournamentRunCount > 0 && (
          <span data-testid="tournament-active-run-badge" style={RUN_COUNT_PILL_STYLE}>
            {formatNumber(activeTournamentRunCount)}
          </span>
        )}
      </button>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          data-testid="nav-stage-more-menu"
          style={{
            position: "fixed",
            top: `${coords.top}px`,
            right: `${coords.right}px`,
            zIndex: POPOVER_Z_INDEX,
            minWidth: `${INLINE_MENU_MIN_WIDTH_PX}px`,
            padding: "4px",
            borderRadius: "var(--radius-sm)",
            border: "1px solid var(--border-default)",
            backgroundColor: "var(--bg-surface)",
            boxShadow: "var(--shadow-md)",
            display: "flex",
            flexDirection: "column",
            gap: "4px",
          }}
        >
          {onOpenTournament && (
            <TournamentLauncherButton
              fullWidth
              label={t("tournament.navButton", "Đấu trường Thiết kế")}
              activeRunCount={activeTournamentRunCount}
              onClick={() => { setOpen(false); onOpenTournament(); }}
            />
          )}
          {onOpenCertification && (
            <CertificationLauncherButton
              fullWidth
              label={t("evalCertification.navButton", "Chứng nhận Phát hành")}
              onClick={() => { setOpen(false); onOpenCertification(); }}
            />
          )}
        </div>
      )}
    </>
  );
};

const INLINE_TOOLBAR_ROOT_STYLE: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "6px",
  minWidth: 0,
  height: "100%",
  whiteSpace: "nowrap",
  userSelect: "none",
};

const StageToolbarFrame: React.FC<{
  tabKind: StageTabKind;
  variant: StageToolbarVariant;
  leftSlot: React.ReactNode;
  rightSlot: React.ReactNode;
}> = ({ tabKind, variant, leftSlot, rightSlot }) => {
  const { t } = useTranslation();
  return (
    <div
      role="toolbar"
      aria-label={t("workbench.contextualStageToolbar", "Thanh công cụ theo tab")}
      data-testid="contextual-stage-toolbar"
      data-tab-kind={tabKind}
      data-toolbar-variant={variant}
      style={variant === "inline" ? INLINE_TOOLBAR_ROOT_STYLE : TOOLBAR_ROOT_STYLE}
    >
      <div style={ACTION_GROUP_STYLE}>{leftSlot}</div>
      <div style={ACTION_GROUP_STYLE}>{rightSlot}</div>
    </div>
  );
};

export const ContextualStageToolbar: React.FC<ContextualStageToolbarProps> = ({
  projectId,
  activeTabId,
  activeFormatTab,
  variant = "standalone",
  onOpenVisualQc,
  onOpenTournament,
  onOpenCertification,
  activeTournamentRunCount = 0,
}) => {
  const { t } = useTranslation();
  const tabKind = resolveStageTabKind(activeTabId, activeFormatTab);
  const certBtn = onOpenCertification ? (
    <CertificationLauncherButton
      label={t("evalCertification.navButton", "Chứng nhận Phát hành")}
      onClick={onOpenCertification}
    />
  ) : null;

  if (tabKind === "md") {
    return (
      <StageToolbarFrame
        tabKind={tabKind}
        variant={variant}
        leftSlot={<StageContextBadge iconName="wiki" label={t("workbench.stageContextMd", "Ngữ cảnh Đặc tả · Markdown")} />}
        rightSlot={
          <>
            {onOpenTournament && <TournamentLauncherButton label={t("tournament.launchFromSpecButton", "Tạo Đấu trường từ Spec")} activeRunCount={activeTournamentRunCount} onClick={onOpenTournament} />}
            {certBtn}
          </>
        }
      />
    );
  }

  if (tabKind === "code") {
    return (
      <StageToolbarFrame
        tabKind={tabKind}
        variant={variant}
        leftSlot={<StageContextBadge iconName="code" label={t("workbench.stageContextCode", "Ngữ cảnh Mã nguồn · TSX")} />}
        rightSlot={
          <>
            {onOpenVisualQc && <VisualQcTriggerButton label={t("visualQc.checkTokenButton", "Kiểm tra Token (QC)")} onClick={onOpenVisualQc} />}
            {certBtn}
          </>
        }
      />
    );
  }

  return (
    <StageToolbarFrame
      tabKind={tabKind}
      variant={variant}
      leftSlot={<SsotToolbarStrip projectId={projectId} />}
      rightSlot={
        <>
          {onOpenVisualQc && <VisualQcTriggerButton label={t("visualQc.navReadinessPill", "Kiểm định QC")} onClick={onOpenVisualQc} />}
          {variant === "inline" ? (
            <StageMoreToolsMenu
              activeTournamentRunCount={activeTournamentRunCount}
              onOpenTournament={onOpenTournament}
              onOpenCertification={onOpenCertification}
            />
          ) : (
            <>
              {onOpenTournament && <TournamentLauncherButton label={t("tournament.navButton", "Đấu trường Thiết kế")} activeRunCount={activeTournamentRunCount} onClick={onOpenTournament} />}
              {certBtn}
            </>
          )}
        </>
      }
    />
  );
};
