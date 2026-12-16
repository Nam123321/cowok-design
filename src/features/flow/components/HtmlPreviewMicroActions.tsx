// @story 04.1, 04.5, 05.1
// @implements AC-01, AC-03 (Canvas Stage Micro Actions: Brainstorm, Shell Lock, Component Gallery)
import React, { useEffect, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import { useSsotRegistryState } from "../../ssot-registry/useSsotRegistryState";
import { TOOLBAR_BTN_BASE } from "./HtmlPreviewToolbarControls";

const ICON_SIZE_SM = 12;
const ICON_STROKE = 1.85;
const WEIGHT_SEMIBOLD = 600;
const WEIGHT_BOLD = 700;
const DISABLED_LOCK_OPACITY = 0.65;

const BADGE_DOT_BASE: React.CSSProperties = {
  position: "absolute", top: "-4px", right: "-4px", minWidth: "13px", height: "13px",
  padding: "0 3px", borderRadius: "var(--radius-pill)", fontSize: "8.5px", fontWeight: WEIGHT_BOLD,
  display: "inline-flex", alignItems: "center", justifyContent: "center", lineHeight: 1,
};

const BrainstormTriggerBtn: React.FC<{ isCompactLabels: boolean; activeRuns: number }> = ({ isCompactLabels, activeRuns }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const label = t("tournament.brainstormShort", "Brainstorm");
  const title = t("tournament.brainstormTooltip", "Brainstorm & so sánh phương án thiết kế trên canvas");
  const active = activeRuns > 0;
  return (
    <button
      type="button" data-testid="canvas-brainstorm-btn" aria-label={label} title={title}
      onClick={() => { if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("cowok:open-tournament")); }}
      style={{
        ...TOOLBAR_BTN_BASE, padding: isCompactLabels ? "0 5px" : TOOLBAR_BTN_BASE.padding, position: "relative",
        border: active ? "1px solid var(--action-primary)" : "1px solid var(--border-default)",
        backgroundColor: active ? "var(--bg-selected)" : "var(--bg-workspace)",
        color: active ? "var(--action-primary)" : "var(--text-primary)", fontWeight: WEIGHT_SEMIBOLD,
      }}
    >
      <BrandIcon name="brainstorm" size={ICON_SIZE_SM} strokeWidth={ICON_STROKE} color="currentColor" />
      {!isCompactLabels && <span>{label}</span>}
      {active && <span data-testid="canvas-brainstorm-run-badge" style={{ ...BADGE_DOT_BASE, backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)" }}>{formatNumber(activeRuns)}</span>}
    </button>
  );
};

const ShellLockToggleBtn: React.FC<{ projectId?: string; isCompactLabels: boolean }> = ({ projectId, isCompactLabels }) => {
  const { t } = useTranslation();
  const ssot = useSsotRegistryState(projectId);
  const label = ssot.isLocked ? t("ssot.shell.lockedShort", "Đã khóa") : t("ssot.shell.lockShort", "Khóa khung");
  const title = ssot.isLocked ? t("ssot.shell.lockedHint", "Khung giao diện đã khóa — nhấn để mở") : t("ssot.shell.lockHint", "Khóa khung điều hướng & shell của canvas");
  const disabled = !projectId || ssot.isMutatingLock || ssot.isLoading;
  return (
    <button
      type="button" data-testid="canvas-shell-lock-btn" aria-pressed={ssot.isLocked} aria-label={label} title={title} disabled={disabled}
      onClick={() => { void ssot.toggleLock(); }}
      style={{
        ...TOOLBAR_BTN_BASE, padding: isCompactLabels ? "0 5px" : TOOLBAR_BTN_BASE.padding,
        border: ssot.isLocked ? "1px solid var(--state-success)" : "1px solid var(--border-default)",
        backgroundColor: ssot.isLocked ? "var(--state-success-soft, var(--bg-selected))" : "var(--bg-workspace)",
        color: ssot.isLocked ? "var(--state-success)" : "var(--text-primary)", fontWeight: WEIGHT_SEMIBOLD, opacity: disabled ? DISABLED_LOCK_OPACITY : 1,
      }}
    >
      <BrandIcon name={ssot.isLocked ? "lock" : "pin-off"} size={ICON_SIZE_SM} strokeWidth={ICON_STROKE} color="currentColor" />
      {!isCompactLabels && <span>{label}</span>}
    </button>
  );
};

const ComponentGalleryTriggerBtn: React.FC<{ isCompactLabels: boolean }> = ({ isCompactLabels }) => {
  const { t } = useTranslation();
  const label = t("componentsGallery.toolbarButton", "Component");
  const title = t("componentsGallery.toolbarTooltip", "Mở Thư viện Component trực quan (⌘⇧U)");
  return (
    <button
      type="button" data-testid="canvas-components-gallery-btn" aria-label={label} title={title}
      onClick={() => { if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("cowok:open-components-gallery")); }}
      style={{ ...TOOLBAR_BTN_BASE, padding: isCompactLabels ? "0 5px" : TOOLBAR_BTN_BASE.padding, border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)", fontWeight: WEIGHT_SEMIBOLD }}
    >
      <BrandIcon name="data-grid" size={ICON_SIZE_SM} strokeWidth={ICON_STROKE} color="currentColor" />
      {!isCompactLabels && <span>{label}</span>}
    </button>
  );
};

export const StageMicroActionsCluster: React.FC<{ projectId?: string; isCompactLabels: boolean }> = ({ projectId, isCompactLabels }) => {
  const [activeTournamentRuns, setActiveTournamentRuns] = useState(0);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onCount = (ev: Event) => {
      const count = (ev as CustomEvent<{ count?: number }>).detail?.count;
      if (typeof count === "number") setActiveTournamentRuns(count);
    };
    window.addEventListener("cowok:tournament-run-count", onCount as EventListener);
    return () => window.removeEventListener("cowok:tournament-run-count", onCount as EventListener);
  }, []);

  return (
    <div style={{ display: "inline-flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
      <BrainstormTriggerBtn isCompactLabels={isCompactLabels} activeRuns={activeTournamentRuns} />
      <ShellLockToggleBtn projectId={projectId} isCompactLabels={isCompactLabels} />
      <ComponentGalleryTriggerBtn isCompactLabels={isCompactLabels} />
      <span aria-hidden="true" style={{ width: "1px", height: "14px", backgroundColor: "var(--border-subtle)", flexShrink: 0 }} />
    </div>
  );
};
