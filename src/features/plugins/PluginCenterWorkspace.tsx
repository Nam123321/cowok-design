// @story 08.4, 11.2
// @implements AC-01, AC-04, AC-05
import React, { useEffect, useState } from "react";
import { apiHarnessDaemon } from "../../api/harness-daemon";
import { useTranslation } from "../../hooks/useTranslation";
import { isMacTauriOverlay } from "../../utils/desktop-window-chrome";
import {
  validateCronSchedules,
  validateLearnCards,
  validatePluginCards,
} from "../plugin-center/cards";
import { CronSyncStatus } from "./CronSyncStatus";
import { ExternalGovernancePanel } from "./ExternalGovernancePanel";
import { HarnessTelemetryPanel } from "./HarnessTelemetryPanel";
import { LearnCardReviewQueue } from "./LearnCardReviewQueue";
import { LessonLibraryPanel } from "./LessonLibraryPanel";
import { PluginRegistryPanel } from "./PluginRegistryPanel";
import { TenantHarnessHudPanel, type TenantHudSessionOption } from "./TenantHarnessHudPanel";
import { usePluginRegistry } from "./hooks/usePluginRegistry";
import { DeToolsStatusList } from "../plugin-center/DeToolsStatusList";
import { EphemeralToolAuditDrawerPanel } from "../plugin-center/EphemeralToolAuditDrawerPanel";
import { LearnLedgerQueueList } from "../plugin-center/LearnLedgerQueueList";
import { RepoImportForm } from "../plugin-center/RepoImportForm";
import { ExternalActivityTable } from "../mcp-gateway/ExternalActivityTable";
import { HostInstallerList } from "../mcp-gateway/HostInstallerList";
import { McpToolPermissionTable } from "../mcp-gateway/McpToolPermissionTable";
import { useMcpGatewayController } from "../mcp-gateway/useMcpGatewayController";

export type PluginCenterTabScope = "mcp" | "automations" | "telemetry" | "lessons";

export interface PluginCenterWorkspaceProps {
  projectId: string;
  activeSessionId?: string;
  hostSlotId: string;
  cardSchemaVersion: number;
  initialScope?: PluginCenterTabScope;
  initialLearnFilter?: "ALL" | "PROPOSED" | "ACCEPTED" | "REJECTED";
  headerTabIds?: readonly string[];
}

function resolveActiveSessionId(explicitSessionId?: string, projectId?: string): string {
  if (explicitSessionId?.trim()) return explicitSessionId.trim();
  if (typeof window === "undefined") return "";
  const fromQuery = new URLSearchParams(window.location.search).get("sessionId")?.trim();
  if (fromQuery) return fromQuery;
  try {
    const scopedKey = projectId?.trim() ? `cowok.activeSessionId.${projectId.trim()}` : "";
    const stored =
      (scopedKey ? window.localStorage.getItem(scopedKey)?.trim() : "") ||
      window.localStorage.getItem("cowok.activeSessionId")?.trim() ||
      window.localStorage.getItem("cowok:active-session-id")?.trim();
    if (stored) return stored;
  } catch { /* ignore storage restrictions */ }
  return "";
}

function syncSessionQueryAndStorage(projectId: string, nextSessionId: string): void {
  if (typeof window === "undefined") return;
  try {
    if (projectId.trim() && nextSessionId.trim()) {
      window.localStorage.setItem(`cowok.activeSessionId.${projectId.trim()}`, nextSessionId.trim());
    }
  } catch { /* ignore storage restrictions */ }
  const url = new URL(window.location.href);
  if (url.pathname !== "/plugins" && url.pathname !== "/plugins/") return;
  if (nextSessionId.trim()) url.searchParams.set("sessionId", nextSessionId.trim());
  else url.searchParams.delete("sessionId");
  window.history.replaceState({}, "", `${url.pathname}${url.search}`);
}

function useProjectSessionPicker(projectId: string, explicitSessionId?: string) {
  const [selectedSessionId, setSelectedSessionId] = useState<string>(() =>
    resolveActiveSessionId(explicitSessionId, projectId)
  );
  const [sessions, setSessions] = useState<TenantHudSessionOption[]>([]);

  useEffect(() => {
    const nextResolved = resolveActiveSessionId(explicitSessionId, projectId);
    if (nextResolved) setSelectedSessionId(nextResolved);
  }, [explicitSessionId, projectId]);

  useEffect(() => {
    if (!projectId.trim()) {
      setSessions([]);
      return;
    }
    let cancelled = false;
    apiHarnessDaemon
      .listSessions(projectId)
      .then((rows) => {
        if (cancelled) return;
        const mapped = Array.isArray(rows)
          ? rows.map((row) => ({ id: row.id, title: row.title || row.id }))
          : [];
        setSessions(mapped);
      })
      .catch(() => {
        if (!cancelled) setSessions([]);
      });
    return () => { cancelled = true; };
  }, [projectId]);

  const onSelectSession = (nextId: string) => {
    setSelectedSessionId(nextId);
    syncSessionQueryAndStorage(projectId, nextId);
  };

  return { selectedSessionId, sessions, onSelectSession };
}

function updateTabQueryParam(nextScope: PluginCenterTabScope, preserveLearnTab: boolean): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (url.pathname !== "/plugins" && url.pathname !== "/plugins/") return;
  if (nextScope === "automations") url.searchParams.set("tab", "cron");
  else if (nextScope === "telemetry") url.searchParams.set("tab", "telemetry");
  else if (nextScope === "lessons") url.searchParams.set("tab", "lessons");
  else if (preserveLearnTab) url.searchParams.set("tab", "learn");
  else url.searchParams.delete("tab");
  window.history.replaceState({}, "", `${url.pathname}${url.search}`);
}

const BANNER_ERROR_STYLE: React.CSSProperties = {
  padding: "8px 12px",
  borderRadius: "var(--radius-xs)",
  backgroundColor: "var(--state-danger-soft)",
  border: "1px solid var(--state-danger)",
  color: "var(--state-danger)",
  fontSize: "11.5px",
};

const BANNER_SUCCESS_STYLE: React.CSSProperties = {
  padding: "8px 12px",
  borderRadius: "var(--radius-xs)",
  backgroundColor: "var(--state-success-soft)",
  border: "1px solid var(--state-success)",
  color: "var(--state-success)",
  fontSize: "11.5px",
};

const PluginCenterMcpGatewaySection: React.FC<{
  gateway: ReturnType<typeof useMcpGatewayController>;
}> = ({ gateway }) => (
  <div className="plugin-eco-section" data-testid="plugin-center-mcp-gateway">
    {gateway.error && (
      <div role="alert" data-testid="mcp-gateway-error" style={BANNER_ERROR_STYLE}>
        {gateway.error}
      </div>
    )}
    {gateway.feedback && (
      <div role="status" data-testid="mcp-gateway-feedback" style={BANNER_SUCCESS_STYLE}>
        {gateway.feedback}
      </div>
    )}
    <HostInstallerList
      hosts={gateway.hosts}
      serverUrl={gateway.serverUrl}
      busyHostId={gateway.busyHostId}
      loading={gateway.loading}
      onInstall={(hostId) => void gateway.installHost(hostId)}
      onRollback={(hostId, backupId) => void gateway.rollbackHost(hostId, backupId)}
    />
    <McpToolPermissionTable
      policies={gateway.policies}
      busyToolName={gateway.busyToolName}
      onToggle={(policy, nextEnabled) => void gateway.toggleTool(policy, nextEnabled)}
    />
    <ExternalActivityTable
      activities={gateway.activities}
      loading={gateway.loading}
      statusFilter={gateway.statusFilter}
      onFilterChange={gateway.setStatusFilter}
      onRefresh={() => void gateway.refresh()}
    />
  </div>
);

const PluginCenterMcpContent: React.FC<{
  projectId: string;
  activeSessionId: string;
  sessions: TenantHudSessionOption[];
  onSelectSession: (sessionId: string) => void;
  registry: ReturnType<typeof usePluginRegistry>;
  gateway: ReturnType<typeof useMcpGatewayController>;
  initialLearnFilter: "ALL" | "PROPOSED" | "ACCEPTED" | "REJECTED";
}> = ({ projectId, activeSessionId, sessions, onSelectSession, registry, gateway, initialLearnFilter }) => {
  const pluginCheck = validatePluginCards(registry.plugins);
  const cardCheck = validateLearnCards(registry.learnCards);
  return (
    <>
      <PluginCenterMcpGatewaySection gateway={gateway} />
      <PluginRegistryPanel
        plugins={pluginCheck.valid}
        loading={registry.loading}
        error={registry.pluginError ?? pluginCheck.error}
        pendingActionId={registry.actionPendingId}
        actionFeedback={registry.actionFeedback}
        onRefresh={() => void registry.refreshAll()}
        onTransition={(plugin, target) => void registry.transitionPlugin(plugin, target)}
        onQuarantine={(plugin, reason) => void registry.quarantinePlugin(plugin, reason)}
        onPromoteStaging={(plugin, reason) => void registry.promoteStaging(plugin, reason)}
        onDiscardStaging={(plugin, reason) => void registry.discardStaging(plugin, reason)}
      />
      <DeToolsStatusList projectId={projectId} />
      <ExternalGovernancePanel projectId={projectId} />
      <RepoImportForm projectId={projectId} />
      <EphemeralToolAuditDrawerPanel projectId={projectId} />
      <LearnLedgerQueueList
        projectId={projectId}
        onCardProposed={() => void registry.refreshAll()}
      />
      <LearnCardReviewQueue
        cards={cardCheck.valid}
        loading={registry.loading}
        error={registry.learnError ?? cardCheck.error}
        pendingActionId={registry.actionPendingId}
        actionFeedback={registry.actionFeedback}
        initialFilter={initialLearnFilter}
        onRefresh={() => void registry.refreshAll()}
        onApprove={(card, reason) => void registry.approveLearnCard(card, reason)}
        onReject={(card, reason) => void registry.rejectLearnCard(card, reason)}
      />
      <HarnessTelemetryPanel projectId={projectId} />
      <TenantHarnessHudPanel
        activeSessionId={activeSessionId}
        sessions={sessions}
        onSelectSession={onSelectSession}
      />
    </>
  );
};

const PluginCenterHeader: React.FC<{
  scope: PluginCenterTabScope;
  onSwitchScope: (next: PluginCenterTabScope) => void;
}> = ({ scope, onSwitchScope }) => {
  const { t } = useTranslation();
  return (
    <div className="plugin-eco-header">
      <div className="plugin-eco-title-group">
        <a href="/" className="plugin-eco-btn" data-testid="btn-back-to-workbench" style={{ textDecoration: "none" }}>
          {t("plugins.backToWorkbench", "Workbench")}
        </a>
        <h1 className="plugin-eco-title">{t("plugins.registryTitle", "AgentSkills Registry & Staging")}</h1>
      </div>
      <div className="plugin-eco-tabs" role="tablist">
        <button type="button" className={`plugin-eco-tab ${scope === "mcp" ? "plugin-eco-tab-active" : ""}`} onClick={() => onSwitchScope("mcp")}>
          {t("settings.tabMcp", "MCP & Tiện ích")}
        </button>
        <button type="button" className={`plugin-eco-tab ${scope === "automations" ? "plugin-eco-tab-active" : ""}`} onClick={() => onSwitchScope("automations")}>
          {t("settings.tabAutomations", "Tự động hóa")}
        </button>
        <button
          type="button"
          data-testid="plugin-center-tab-telemetry"
          className={`plugin-eco-tab ${scope === "telemetry" ? "plugin-eco-tab-active" : ""}`}
          onClick={() => onSwitchScope("telemetry")}
        >
          {t("harnessTelemetry.tabLabel", "Observability")}
        </button>
        <button
          type="button"
          data-testid="plugin-center-tab-lessons"
          className={`plugin-eco-tab ${scope === "lessons" ? "plugin-eco-tab-active" : ""}`}
          onClick={() => onSwitchScope("lessons")}
        >
          {t("lessonLibrary.tabLabel", "Lesson Library")}
        </button>
      </div>
    </div>
  );
};

const PluginCenterAutomationsBody: React.FC<{
  registry: ReturnType<typeof usePluginRegistry>;
}> = ({ registry }) => {
  const cronPlugins = registry.plugins.filter((p) => p.sourceType !== "builtin" || Boolean(p.upstreamRepoUrl));
  const cronScheduleCheck = validateCronSchedules(registry.schedulesByPlugin);
  return (
    <CronSyncStatus
      plugins={cronPlugins}
      schedulesByPlugin={cronScheduleCheck.valid}
      loading={registry.loading}
      error={registry.cronError ?? cronScheduleCheck.error}
      pendingActionId={registry.actionPendingId}
      actionFeedback={registry.actionFeedback}
      onRefresh={() => void registry.refreshAll()}
      onSyncNow={(plugin, refreshAuth) => void registry.triggerSyncNow(plugin, refreshAuth)}
      onSaveSchedule={(plugin, cronExpr, url) => registry.saveSchedule(plugin, cronExpr, url)}
    />
  );
};

const MAC_DRAG_REGION_Z_INDEX = 55;
const MAC_DRAG_REGION_HEIGHT = "32px";

const MacOverlayDragBar: React.FC = () => (
  <div
    data-tauri-drag-region=""
    style={{
      position: "fixed",
      top: 0,
      left: 0,
      right: 0,
      height: MAC_DRAG_REGION_HEIGHT,
      zIndex: MAC_DRAG_REGION_Z_INDEX,
      WebkitAppRegion: "drag",
    } as React.CSSProperties}
  />
);

const PluginCenterScopeBody: React.FC<{
  scope: PluginCenterTabScope;
  projectId: string;
  activeSessionId: string;
  sessions: TenantHudSessionOption[];
  onSelectSession: (sessionId: string) => void;
  registry: ReturnType<typeof usePluginRegistry>;
  gateway: ReturnType<typeof useMcpGatewayController>;
  initialLearnFilter: "ALL" | "PROPOSED" | "ACCEPTED" | "REJECTED";
}> = ({ scope, projectId, activeSessionId, sessions, onSelectSession, registry, gateway, initialLearnFilter }) => {
  if (scope === "mcp") {
    return (
      <PluginCenterMcpContent
        projectId={projectId}
        activeSessionId={activeSessionId}
        sessions={sessions}
        onSelectSession={onSelectSession}
        registry={registry}
        gateway={gateway}
        initialLearnFilter={initialLearnFilter}
      />
    );
  }
  if (scope === "automations") return <PluginCenterAutomationsBody registry={registry} />;
  if (scope === "telemetry") {
    return (
      <>
        <HarnessTelemetryPanel projectId={projectId} />
        <TenantHarnessHudPanel
          activeSessionId={activeSessionId}
          sessions={sessions}
          onSelectSession={onSelectSession}
        />
      </>
    );
  }
  return <LessonLibraryPanel projectId={projectId} activeSessionId={activeSessionId} />;
};

export const PluginCenterWorkspace: React.FC<PluginCenterWorkspaceProps> = ({
  projectId,
  activeSessionId,
  hostSlotId,
  cardSchemaVersion,
  initialScope = "mcp",
  initialLearnFilter = "ALL",
  headerTabIds = [],
}) => {
  const [scope, setScope] = useState<PluginCenterTabScope>(initialScope);
  const { selectedSessionId, sessions, onSelectSession } = useProjectSessionPicker(
    projectId,
    activeSessionId
  );
  const registryScope: "mcp" | "automations" = scope === "automations" ? "automations" : "mcp";
  const registry = usePluginRegistry(projectId, registryScope);
  const mcpGateway = useMcpGatewayController(scope === "mcp");
  const switchScope = (next: PluginCenterTabScope) => {
    setScope(next);
    updateTabQueryParam(next, initialLearnFilter === "PROPOSED");
  };

  const isMacOverlay = isMacTauriOverlay();
  return (
    <main
      className="plugin-eco-section"
      data-host-slot={hostSlotId}
      data-host-tabs={headerTabIds.join(",")}
      data-card-schema={cardSchemaVersion}
      data-project-id={projectId}
      style={{
        maxWidth: "1120px",
        margin: isMacOverlay ? "38px auto 24px" : "24px auto",
      }}
    >
      {isMacOverlay && <MacOverlayDragBar />}
      <PluginCenterHeader scope={scope} onSwitchScope={switchScope} />
      <PluginCenterScopeBody
        scope={scope}
        projectId={projectId}
        activeSessionId={selectedSessionId}
        sessions={sessions}
        onSelectSession={onSelectSession}
        registry={registry}
        gateway={mcpGateway}
        initialLearnFilter={initialLearnFilter}
      />
    </main>
  );
};
