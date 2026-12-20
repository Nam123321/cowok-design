// @story 18.4
// @implements Tenant Advanced KV-Cache & FinOps Diagnostics HUD Panel (Opt-In Progressive Disclosure)
import React from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useTranslation } from "../../hooks/useTranslation";
import type { FinopsCounterfactualData, SessionMetricsData } from "../../lib/validations/harness-telemetry";
import {
  type TenantAdvancedHudPort,
  type TenantHudTab,
  useTenantAdvancedHud,
} from "./hooks/useHarnessTelemetry";
import {
  CacheMissInspectorView,
  FinopsCounterfactualView,
  SessionHudView,
} from "./TenantHarnessHudViews";
import "./plugins.css";

const ICON_SIZE = 14;
const ICON_STROKE_WIDTH = 1.85;

export interface TenantHudSessionOption {
  id: string;
  title: string;
}

export interface TenantHarnessHudPanelProps {
  activeSessionId: string;
  sessions?: TenantHudSessionOption[];
  onSelectSession?: (sessionId: string) => void;
  initialTab?: TenantHudTab;
  port?: TenantAdvancedHudPort;
}

function hasSessionActivity(m: SessionMetricsData | null): boolean {
  if (!m) return false;
  return (
    m.activeTurns > 0 ||
    m.supersededTurns > 0 ||
    m.providerActualTurns > 0 ||
    m.unmeasuredCliTurns > 0
  );
}

function hasFinopsActivity(f: FinopsCounterfactualData | null): boolean {
  if (!f) return false;
  return (
    f.providerActualTurns > 0 ||
    f.unmeasuredCliTurnsExcluded > 0 ||
    f.cachedInputTokens > 0 ||
    f.uncachedInputTokens > 0
  );
}

const TenantHudTabBar: React.FC<{
  activeTab: TenantHudTab;
  loading: boolean;
  onTabChange: (tab: TenantHudTab) => void;
  onRefresh: () => void;
}> = ({ activeTab, loading, onTabChange, onRefresh }) => {
  const { t } = useTranslation();
  const tabs: Array<{ id: TenantHudTab; label: string }> = [
    { id: "hud", label: t("harnessTelemetry.tenantTabHud", "Session KV-Cache") },
    { id: "misses", label: t("harnessTelemetry.tenantTabMisses", "Cache-Miss Inspector") },
    { id: "finops", label: t("harnessTelemetry.tenantTabFinops", "Counterfactual FinOps") },
  ];
  return (
    <div className="plugin-eco-actions" style={{ justifyContent: "space-between" }}>
      <div className="plugin-eco-tabs" role="tablist" aria-label={t("harnessTelemetry.tenantTabsAria", "Tenant Advanced Diagnostics Views")}>
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            data-testid={`tenant-hud-tab-${tab.id}`}
            className={`plugin-eco-tab ${activeTab === tab.id ? "plugin-eco-tab-active" : ""}`}
            onClick={() => onTabChange(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="plugin-eco-btn"
        data-testid="tenant-hud-refresh-btn"
        disabled={loading}
        onClick={onRefresh}
      >
        {t("harnessTelemetry.refreshBtn", "Refresh")}
      </button>
    </div>
  );
};

type TranslateFn = (key: string, fallback: string) => string;

const HudErrorBox: React.FC<{ message: string; onRetry: () => void; t: TranslateFn }> = ({
  message,
  onRetry,
  t,
}) => (
  <div className="plugin-eco-error-box" role="alert" data-testid="tenant-advanced-hud-error">
    <span>{message}</span>
    <button type="button" className="plugin-eco-btn" onClick={onRetry}>
      {t("learn.retryBtn", "Retry")}
    </button>
  </div>
);

const HudLoadingBox: React.FC<{ t: TranslateFn }> = ({ t }) => (
  <div className="plugin-eco-state-box" data-testid="tenant-advanced-hud-loading">
    {t("harnessTelemetry.tenantHudLoading", "Loading session KV-cache & FinOps diagnostics...")}
  </div>
);

const HudNoSessionBox: React.FC<{ t: TranslateFn }> = ({ t }) => (
  <div className="plugin-eco-state-box" data-testid="tenant-advanced-hud-no-session">
    {t(
      "harnessTelemetry.tenantHudNoSession",
      "Select or open a session to view session KV-cache metrics and invalidation traces."
    )}
  </div>
);

function renderSessionHudTab(hud: ReturnType<typeof useTenantAdvancedHud>, t: TranslateFn): React.ReactNode {
  if (!hud.hasActiveSession) return <HudNoSessionBox t={t} />;
  if (hud.metricsError) return <HudErrorBox message={hud.metricsError} onRetry={() => void hud.refresh()} t={t} />;
  if (hud.loading && !hud.sessionMetrics) return <HudLoadingBox t={t} />;
  if (!hasSessionActivity(hud.sessionMetrics)) {
    return (
      <div className="plugin-eco-state-box" data-testid="tenant-advanced-hud-empty">
        {t("harnessTelemetry.tenantHudEmpty", "No session KV-cache turns recorded for this session yet.")}
      </div>
    );
  }
  return <SessionHudView data={hud.sessionMetrics!} />;
}

function renderMissesTab(hud: ReturnType<typeof useTenantAdvancedHud>, t: TranslateFn): React.ReactNode {
  if (!hud.hasActiveSession) return <HudNoSessionBox t={t} />;
  if (hud.missesError) return <HudErrorBox message={hud.missesError} onRetry={() => void hud.refresh()} t={t} />;
  if (hud.loading && !hud.cacheMisses) return <HudLoadingBox t={t} />;
  if (!hud.cacheMisses) {
    return (
      <div className="plugin-eco-state-box" data-testid="tenant-hud-misses-empty">
        {t("harnessTelemetry.noMissEvents", "No KV-cache invalidation events recorded for this session.")}
      </div>
    );
  }
  return <CacheMissInspectorView data={hud.cacheMisses} />;
}

function renderFinopsTab(hud: ReturnType<typeof useTenantAdvancedHud>, t: TranslateFn): React.ReactNode {
  if (hud.finopsError) return <HudErrorBox message={hud.finopsError} onRetry={() => void hud.refresh()} t={t} />;
  if (hud.loading && !hud.finops) return <HudLoadingBox t={t} />;
  if (!hasFinopsActivity(hud.finops)) {
    return (
      <div className="plugin-eco-state-box" data-testid="tenant-hud-finops-empty">
        {t(
          "harnessTelemetry.finopsEmpty",
          "No provider-actual or unmeasured CLI turns recorded for counterfactual FinOps yet."
        )}
      </div>
    );
  }
  return <FinopsCounterfactualView data={hud.finops!} />;
}

const TenantHudActiveContent: React.FC<{
  hud: ReturnType<typeof useTenantAdvancedHud>;
}> = ({ hud }) => {
  const { t } = useTranslation();
  if (hud.activeTab === "hud") return <>{renderSessionHudTab(hud, t)}</>;
  if (hud.activeTab === "misses") return <>{renderMissesTab(hud, t)}</>;
  return <>{renderFinopsTab(hud, t)}</>;
};

const SESSION_SELECT_STYLE: React.CSSProperties = {
  padding: "4px 8px",
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-workspace)",
  color: "var(--text-primary)",
  fontSize: "11.5px",
  maxWidth: "220px",
};

const TenantHudSessionSelect: React.FC<{
  activeSessionId: string;
  sessions: TenantHudSessionOption[];
  onSelectSession: (sessionId: string) => void;
}> = ({ activeSessionId, sessions, onSelectSession }) => {
  const { t } = useTranslation();
  return (
    <label style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
      <span className="plugin-eco-meta">{t("harnessTelemetry.sessionPickerLabel", "Session")}</span>
      <select
        data-testid="tenant-hud-session-select"
        aria-label={t("harnessTelemetry.sessionPickerAria", "Select session for KV-cache diagnostics")}
        value={activeSessionId}
        onChange={(e) => onSelectSession(e.target.value)}
        style={SESSION_SELECT_STYLE}
      >
        {!activeSessionId && (
          <option value="">{t("harnessTelemetry.sessionPickerPlaceholder", "Select a session...")}</option>
        )}
        {sessions.map((s) => (
          <option key={s.id} value={s.id}>{s.title || s.id}</option>
        ))}
      </select>
    </label>
  );
};

const TenantHudHeader: React.FC<{
  enabled: boolean;
  activeSessionId: string;
  sessions?: TenantHudSessionOption[];
  onSelectSession?: (sessionId: string) => void;
  onToggle: (next: boolean) => void;
}> = ({ enabled, activeSessionId, sessions, onSelectSession, onToggle }) => {
  const { t } = useTranslation();
  const hasPicker = Boolean(sessions && sessions.length > 0 && onSelectSession);
  return (
    <div className="plugin-eco-header" style={{ flexWrap: "wrap", gap: "8px" }}>
      <div className="plugin-eco-title-group">
        <BrandIcon name="execution-pipeline" size={ICON_SIZE} strokeWidth={ICON_STROKE_WIDTH} color="var(--state-info)" />
        <h3 className="plugin-eco-title">
          {t("harnessTelemetry.tenantHudTitle", "Tenant Advanced KV-Cache & FinOps HUD")}
        </h3>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
        {enabled && hasPicker && sessions && onSelectSession && (
          <TenantHudSessionSelect activeSessionId={activeSessionId} sessions={sessions} onSelectSession={onSelectSession} />
        )}
        <label className="plugin-eco-check-label">
          <input type="checkbox" data-testid="tenant-advanced-hud-toggle" checked={enabled} onChange={(e) => onToggle(e.target.checked)} />
          <span className="plugin-eco-meta">{t("harnessTelemetry.tenantHudToggleLabel", "Enable Advanced Diagnostics")}</span>
        </label>
      </div>
    </div>
  );
};

export const TenantHarnessHudPanel: React.FC<TenantHarnessHudPanelProps> = ({
  activeSessionId,
  sessions,
  onSelectSession,
  initialTab = "hud",
  port,
}) => {
  const { t } = useTranslation();
  const hud = useTenantAdvancedHud({ activeSessionId, initialTab, port });

  return (
    <section
      className="plugin-eco-section"
      data-testid="tenant-harness-hud-panel"
      style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
    >
      <TenantHudHeader
        enabled={hud.enabled}
        activeSessionId={activeSessionId}
        sessions={sessions}
        onSelectSession={onSelectSession}
        onToggle={hud.setEnabled}
      />
      {!hud.enabled ? (
        <div className="plugin-eco-state-box" data-testid="tenant-advanced-hud-collapsed">
          {t(
            "harnessTelemetry.tenantHudCollapsedSummary",
            "Opt-in local session KV-cache efficiency, invalidation trace, and counterfactual USD FinOps diagnostics are collapsed by default."
          )}
        </div>
      ) : (
        <>
          <TenantHudTabBar
            activeTab={hud.activeTab}
            loading={hud.loading}
            onTabChange={hud.setActiveTab}
            onRefresh={() => void hud.refresh()}
          />
          <TenantHudActiveContent hud={hud} />
        </>
      )}
    </section>
  );
};
