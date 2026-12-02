// @story 04.1, 04.2, 16.2
// @implements AC-04 (Extracted Models, BYOS, Decision Engine & Runtime Section View)
import React, { useCallback, useMemo, useState } from "react";
import { ModelVisibilitySelector } from "../../../components/workbench/ModelVisibilitySelector";
import { DecisionEngineOnboardingCard } from "../../../features/chat-vault/DecisionEngineOnboardingCard";
import {
  collectSelectableModels,
  splitProviderAndModelId,
  useDoctorProvidersUsage,
  type SelectableChatModel,
} from "../../../hooks/useDoctorProvidersUsage";
import { useTranslation } from "../../../hooks/useTranslation";
import type { CliDiagnosticItem } from "../../../lib/validations/workbench-settings";
import {
  normalizeVaultStorage,
  useAgentRuntimePrefsController,
  useApiKeyVerifier,
  useByosAccountsController,
  useDecisionConfigController,
} from "../hooks/useModelsByosControllers";
import { SettingsApiBentoPanel } from "./SettingsApiBentoPanel";
import { SettingsDetectedProvidersPanel } from "./SettingsDetectedProvidersPanel";
import { SettingsProviderQuotaPanel } from "./SettingsProviderQuotaPanel";
import { SettingsRuntimeSummaryBento } from "./SettingsRuntimeSummaryBento";

const WEIGHT_SEMIBOLD = 600;
const LINE_HEIGHT_COMPACT = 1.4;
const MAX_BATCH_MODEL_UPDATES = 256;

export interface ModelsByosSectionProps {
  defaultModel: string;
  onDefaultModelChange: (model: string) => void;
  byosEndpoint: string;
  onByosEndpointChange: (url: string) => void;
  ephemeralApiKeys: {
    gemini: string;
    claude: string;
    openai: string;
    openrouter?: string;
    deepseek?: string;
    byosToken: string;
  };
  onEphemeralKeyChange: (
    key: "gemini" | "claude" | "openai" | "openrouter" | "deepseek" | "byosToken",
    val: string
  ) => void;
  showKeys: boolean;
  onToggleShowKeys: () => void;
  onAgentPrefsChange?: (vaultMode: string, permissionMode: string) => void;
  includeQuota?: boolean;
  includeRuntime?: boolean;
}

const ModelsSectionHeader: React.FC<{ daemonNotice: string | null }> = ({ daemonNotice }) => {
  const { t } = useTranslation();
  return (
    <div>
      <div style={{ fontSize: "12px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)", marginBottom: "2px" }}>
        {t("settings.modelsTitle", "Kết nối Mô hình AI & Quyền Runtime")}
      </div>
      <div style={{ fontSize: "11px", color: "var(--text-muted)", marginBottom: "4px", lineHeight: LINE_HEIGHT_COMPACT }}>
        {t("settings.modelsDesc", "Tự động phát hiện công cụ AI trên máy, khóa API nhà cung cấp và chính sách Runtime. Chọn mô hình theo từng tác vụ ngay tại khung Chat.")}
      </div>
      {daemonNotice && (
        <div role="status" data-testid="settings-models-daemon-notice" style={{ padding: "6px 10px", marginTop: "6px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-subtle)", border: "1px solid var(--state-warning)", color: "var(--state-warning)", fontSize: "11px" }}>
          {daemonNotice}
        </div>
      )}
    </div>
  );
};

const ModelVisibilityCard: React.FC<{
  models: SelectableChatModel[];
  disabledIds: Set<string>;
  saving: boolean;
  onToggleModel: (model: SelectableChatModel, enabled: boolean) => void;
  onBatchToggle: (models: SelectableChatModel[], enabled: boolean) => void;
}> = ({ models, disabledIds, saving, onToggleModel, onBatchToggle }) => {
  const { t } = useTranslation();
  return (
    <div
      data-testid="settings-model-visibility-section"
      style={{ padding: "12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-workspace)", display: "flex", flexDirection: "column", gap: "8px" }}
    >
      <div>
        <div style={{ fontSize: "12px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>
          {t("settings.modelVisibilityTitle", "Mô hình hiển thị trên khung Chat")}
        </div>
        <div style={{ fontSize: "10.5px", color: "var(--text-muted)", marginTop: "2px" }}>
          {t("settings.modelVisibilityDesc", "Tick bật hoặc bỏ chọn các mô hình bạn muốn hiển thị trong menu chọn mô hình tại khung Chat Input (lưu bền vững trên SQLite).")}
        </div>
      </div>
      <ModelVisibilitySelector models={models} disabledIds={disabledIds} onToggleModel={onToggleModel} onBatchToggle={onBatchToggle} saving={saving} compact testIdPrefix="settings-models" />
    </div>
  );
};

const UnifiedProviderGroups: React.FC<{
  props: ModelsByosSectionProps;
  doctor: ReturnType<typeof useDoctorProvidersUsage>;
  connectedIds: string[];
  onToggleConnect: (tool: CliDiagnosticItem) => void;
  byos: ReturnType<typeof useByosAccountsController>;
  verifier: ReturnType<typeof useApiKeyVerifier>;
  decision: ReturnType<typeof useDecisionConfigController>;
  storageMode: string;
}> = ({ props: p, doctor, connectedIds, onToggleConnect, byos, verifier, decision, storageMode }) => (
  <div data-testid="unified-provider-groups" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
    <SettingsDetectedProvidersPanel
      readyTools={doctor.readyTools.filter((tool) => tool.id !== "gemini")}
      setupTools={doctor.setupTools.filter((tool) => tool.id !== "gemini")}
      moreTools={doctor.moreTools.filter((tool) => tool.id !== "gemini")}
      connectedIds={connectedIds}
      loading={doctor.loading}
      probingId={doctor.probingId}
      onToggleConnect={onToggleConnect}
      onRecheckAll={() => { doctor.refresh({ active: true, refreshUsage: true }).catch(() => undefined); }}
      onProbeTool={(cliId) => { doctor.probeTool(cliId).catch(() => undefined); }}
      byosAccounts={byos.byosAccounts}
      byosSetupNotice={byos.byosSetupNotice}
      onSwitchByosAccount={byos.handleSwitchByosAccount}
      onRenameByosAccount={byos.handleRenameByosAccount}
      onDisconnectByosAccount={byos.handleDisconnectByosAccount}
      onRefreshByosAccounts={byos.refreshByosListAndDoctor}
    />
    <SettingsApiBentoPanel
      ephemeralApiKeys={p.ephemeralApiKeys}
      onEphemeralKeyChange={p.onEphemeralKeyChange}
      byosEndpoint={p.byosEndpoint}
      onByosEndpointChange={p.onByosEndpointChange}
      showKeys={p.showKeys}
      onToggleShowKeys={p.onToggleShowKeys}
      verifyStates={verifier.verifyStates}
      onVerifyProvider={(provider, val, tok) => { verifier.verifyEndpoint(provider, val, tok).catch(() => undefined); }}
      allowCrossProviderFailover={Boolean(decision.decisionConfig.allowCrossProviderFailover)}
      onToggleCrossProviderFailover={decision.handleToggleCrossProviderFailover}
    />
    <DecisionEngineOnboardingCard
      enterpriseLocalOnlyLock={decision.decisionConfig.decisionMode === "local_only"}
      onToggleLocalOnlyLock={decision.handleToggleDecisionLocalOnly}
      selectedModel={decision.decisionConfig.selectedDecisionModel}
      onSelectModel={decision.handleSelectDecisionModel}
      activeStatus={decision.decisionConfig.activeStatus}
      hasConfiguredKey={decision.decisionConfig.hasConfiguredKey}
      maskedKeyHint={decision.decisionConfig.maskedKeyHint}
      vaultMode={normalizeVaultStorage(storageMode)}
      onConfigUpdated={decision.setDecisionConfig}
    />
  </div>
);

function useModelVisibilityActions(updateModelVisibility: ReturnType<typeof useDoctorProvidersUsage>["updateModelVisibility"]) {
  const handleToggleModel = (model: SelectableChatModel, enabled: boolean) => {
    const split = splitProviderAndModelId(model.id, model.providerId);
    updateModelVisibility([{ providerId: split.providerId, modelId: split.modelId, displayName: model.label, enabled }]).catch(() => undefined);
  };
  const handleBatchToggle = (models: SelectableChatModel[], enabled: boolean) => {
    const updates = models.slice(0, MAX_BATCH_MODEL_UPDATES).map((m) => {
      const split = splitProviderAndModelId(m.id, m.providerId);
      return { providerId: split.providerId, modelId: split.modelId, displayName: m.label, enabled };
    });
    updateModelVisibility(updates).catch(() => undefined);
  };
  return { handleToggleModel, handleBatchToggle };
}

export const ModelsByosSection: React.FC<ModelsByosSectionProps> = (p) => {
  const includeQuota = p.includeQuota ?? true;
  const includeRuntime = p.includeRuntime ?? true;
  const [daemonNotice, setDaemonNotice] = useState<string | null>(null);
  const [disconnectedIds, setDisconnectedIds] = useState<string[]>([]);
  const doctor = useDoctorProvidersUsage(true);

  const refreshUsageQuietly = useCallback(async () => {
    await doctor.refresh({ active: false, refreshUsage: true }).catch(() => undefined);
  }, [doctor.refresh]);

  const decision = useDecisionConfigController(setDaemonNotice);
  const byos = useByosAccountsController(refreshUsageQuietly);
  const runtime = useAgentRuntimePrefsController(p, setDaemonNotice);
  const verifier = useApiKeyVerifier(refreshUsageQuietly);
  const visibility = useModelVisibilityActions(doctor.updateModelVisibility);

  const connectedIds = doctor.readyTools.map((tool) => tool.id).filter((id) => !disconnectedIds.includes(id));
  const allConnectedModels = useMemo(
    () => collectSelectableModels(doctor.readyTools, doctor.usageProviders, doctor.allRegistryModels, doctor.disabledModelIds, { includeDisabled: true }),
    [doctor.readyTools, doctor.usageProviders, doctor.allRegistryModels, doctor.disabledModelIds]
  );

  const handleToggleConnectTool = (tool: CliDiagnosticItem) => {
    const isConnected = connectedIds.includes(tool.id);
    setDisconnectedIds((prev) => (isConnected ? [...prev, tool.id] : prev.filter((id) => id !== tool.id)));
    if (!isConnected && tool.models?.[0]?.id) p.onDefaultModelChange(tool.models[0].id);
  };

  return (
    <>
      <ModelsSectionHeader daemonNotice={daemonNotice} />
      {includeQuota && (
        <SettingsProviderQuotaPanel usageProviders={doctor.usageProviders} checkedAtMs={doctor.checkedAtEpochMs} loading={doctor.loading} onRefresh={() => { refreshUsageQuietly().catch(() => undefined); }} byosAccounts={byos.byosAccounts} onSwitchByosAccount={byos.handleSwitchByosAccount} onRenameByosAccount={byos.handleRenameByosAccount} onDisconnectByosAccount={byos.handleDisconnectByosAccount} />
      )}
      <ModelVisibilityCard models={allConnectedModels} disabledIds={doctor.disabledModelIds} saving={doctor.savingVisibility} onToggleModel={visibility.handleToggleModel} onBatchToggle={visibility.handleBatchToggle} />
      <UnifiedProviderGroups props={p} doctor={doctor} connectedIds={connectedIds} onToggleConnect={handleToggleConnectTool} byos={byos} verifier={verifier} decision={decision} storageMode={runtime.storageMode} />
      {includeRuntime && (
        <SettingsRuntimeSummaryBento storageMode={runtime.storageMode} permissionLevel={runtime.permissionLevel} onChangeStorageMode={(mode) => { runtime.handleStorageModeChange(mode).catch(() => undefined); }} onChangePermissionLevel={(lvl) => { runtime.handlePermissionLevelChange(lvl).catch(() => undefined); }} />
      )}
    </>
  );
};
