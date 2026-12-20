// @story 18.4
// @implements Unified Extensions & Automations Tab inside Settings Shell (Plugins, MCP, Automations, Lessons)
import React from "react";
import { useTranslation } from "../../hooks/useTranslation";
import { ExternalActivityTable } from "../../features/mcp-gateway/ExternalActivityTable";
import { HostInstallerList } from "../../features/mcp-gateway/HostInstallerList";
import { McpToolPermissionTable } from "../../features/mcp-gateway/McpToolPermissionTable";
import { useMcpGatewayController } from "../../features/mcp-gateway/useMcpGatewayController";
import {
  validateLearnCards,
  validatePluginCards,
} from "../../features/plugin-center/cards";
import { DeToolsStatusList } from "../../features/plugin-center/DeToolsStatusList";
import { EphemeralToolAuditDrawerPanel } from "../../features/plugin-center/EphemeralToolAuditDrawerPanel";
import { LearnLedgerQueueList } from "../../features/plugin-center/LearnLedgerQueueList";
import { RepoImportForm } from "../../features/plugin-center/RepoImportForm";
import { ExternalGovernancePanel } from "../../features/plugins/ExternalGovernancePanel";
import { LearnCardReviewQueue } from "../../features/plugins/LearnCardReviewQueue";
import { LessonLibraryPanel } from "../../features/plugins/LessonLibraryPanel";
import { PluginRegistryPanel } from "../../features/plugins/PluginRegistryPanel";
import { usePluginRegistry } from "../../features/plugins/hooks/usePluginRegistry";
import type { ExtensionsSubTabId } from "../../lib/validations/settings-workspace";
import {
  McpClientRegistryList,
  McpHostNoticeCard,
  SettingsMcpAutomationsPane,
} from "../workbench/components/SettingsMcpAutomationsPane";

export interface SettingsExtensionsPaneProps {
  projectId: string;
  activeSubTab: ExtensionsSubTabId;
  initialLearnFilter?: "ALL" | "PROPOSED" | "ACCEPTED" | "REJECTED";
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

const PluginsRegistrySubPane: React.FC<{
  projectId: string;
  initialLearnFilter: "ALL" | "PROPOSED" | "ACCEPTED" | "REJECTED";
}> = ({ projectId, initialLearnFilter }) => {
  const registry = usePluginRegistry(projectId, "mcp");
  const pluginCheck = validatePluginCards(registry.plugins);
  const cardCheck = validateLearnCards(registry.learnCards);
  return (
    <div data-testid="settings-pane-plugins" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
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
      <LearnLedgerQueueList projectId={projectId} onCardProposed={() => void registry.refreshAll()} />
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
    </div>
  );
};

const McpAccessSubPane: React.FC = () => {
  const gateway = useMcpGatewayController(true);
  return (
    <div data-testid="settings-pane-mcp" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <McpHostNoticeCard />
      {gateway.error && <div role="alert" data-testid="mcp-gateway-error" style={BANNER_ERROR_STYLE}>{gateway.error}</div>}
      {gateway.feedback && <div role="status" data-testid="mcp-gateway-feedback" style={BANNER_SUCCESS_STYLE}>{gateway.feedback}</div>}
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
      <McpClientRegistryList />
    </div>
  );
};

function renderExtensionsSubPane(
  activeSubTab: ExtensionsSubTabId,
  projectId: string,
  initialLearnFilter: "ALL" | "PROPOSED" | "ACCEPTED" | "REJECTED"
): React.ReactNode {
  if (activeSubTab === "mcp") {
    return <McpAccessSubPane />;
  }
  if (activeSubTab === "automations") {
    return (
      <div data-testid="settings-pane-automations" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        <SettingsMcpAutomationsPane selectedTab="automations" projectId={projectId} />
      </div>
    );
  }
  if (activeSubTab === "lessons") {
    return (
      <div data-testid="settings-pane-lessons" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        <LessonLibraryPanel projectId={projectId} />
      </div>
    );
  }
  return <PluginsRegistrySubPane projectId={projectId} initialLearnFilter={initialLearnFilter} />;
}

export const SettingsExtensionsPane: React.FC<SettingsExtensionsPaneProps> = ({
  projectId,
  activeSubTab,
  initialLearnFilter = "ALL",
}) => {
  const { t } = useTranslation();
  return (
    <div
      data-testid="settings-pane-extensions"
      aria-label={t("settings.navExtensionsAutomation", "Tiện ích & Tự động hóa")}
      style={{ display: "flex", flexDirection: "column", gap: "12px" }}
    >
      {renderExtensionsSubPane(activeSubTab, projectId, initialLearnFilter)}
    </div>
  );
};
