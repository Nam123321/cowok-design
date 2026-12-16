// @story 04.2, 04.3, 08.7
// @implements Gate H6 (4-Step Onboarding: BYOS CLI + Multi-Provider BYOK -> Model Visibility -> Workspace/Vault -> Permissions)
import React, { useEffect, useMemo, useRef, useState } from "react";
import { updateModelsVisibility } from "../../../api/ai-harness";
import { apiDecision } from "../../../api/decision";
import { apiWorkbenchSettings } from "../../../api/workbench-settings";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import {
  canonicalModelVisibilityKey,
  collectSelectableModels,
  isModelVisibilityDisabled,
  splitProviderAndModelId,
  type SelectableChatModel,
} from "../../../hooks/useDoctorProvidersUsage";
import { useTranslation } from "../../../hooks/useTranslation";
import type {
  ByosAccountDto,
  DecisionConfigDto,
  DecisionModelId,
} from "../../../lib/validations/decision";
import type {
  CliDiagnosticItem,
  ProviderUsageDto,
} from "../../../lib/validations/workbench-settings";
import { savePersistedSettings } from "../../../utils/workbench-settings-storage";
import {
  OnboardingStepsContent,
  type VerifiedByokProviderItem,
} from "./OnboardingStepsContent";

export interface OnboardingWizardModalProps {
  isOpen: boolean;
  onClose: () => void;
  onComplete: (config: OnboardingResult) => void;
  onDaemonSyncWarning?: (message: string) => void;
}

export interface OnboardingResult {
  preferredCli: string;
  storageMode: "vault_0600" | "ram_only";
  permissionLevel: "auto_sandbox" | "ask_risky" | "ask_all";
  workspaceMode: "sandboxed" | "linked";
}

const STEP_COUNT = 4;
const BYOK_PROVIDER_ORDER = ["openai", "anthropic", "gemini", "deepseek", "openrouter"] as const;

function providerDisplayName(providerId: string): string {
  switch (providerId) {
    case "openai":
      return "OpenAI API";
    case "anthropic":
      return "Anthropic Claude API";
    case "gemini":
      return "Google Gemini API";
    case "deepseek":
      return "DeepSeek API";
    case "openrouter":
      return "OpenRouter API";
    default:
      return providerId;
  }
}

export const OnboardingWizardModal: React.FC<OnboardingWizardModalProps> = ({
  isOpen,
  onClose,
  onComplete,
  onDaemonSyncWarning,
}) => {
  const { t } = useTranslation();
  const [currentStep, setCurrentStep] = useState<number>(1);
  const [loadingDoctor, setLoadingDoctor] = useState<boolean>(true);
  const [doctorError, setDoctorError] = useState<string | null>(null);
  const [cliItems, setCliItems] = useState<CliDiagnosticItem[]>([]);
  const [usageProviders, setUsageProviders] = useState<ProviderUsageDto[]>([]);
  const [selectedCli, setSelectedCli] = useState<string>("agy");
  const [storageMode, setStorageMode] = useState<"vault_0600" | "ram_only">("vault_0600");
  const [permissionLevel, setPermissionLevel] = useState<"auto_sandbox" | "ask_risky" | "ask_all">("auto_sandbox");
  const [workspaceMode, setWorkspaceMode] = useState<"sandboxed" | "linked">("sandboxed");
  const [isFinishing, setIsFinishing] = useState<boolean>(false);

  // Step 1 BYOS & Multi-Provider BYOK enhancements
  const [autoConnectedCliIds, setAutoConnectedCliIds] = useState<string[]>([]);
  const [probingCliId, setProbingCliId] = useState<string | null>(null);
  const [byokProvider, setByokProvider] = useState<string>("openai");
  const [byokApiKey, setByokApiKey] = useState<string>("");
  const [isVerifyingByok, setIsVerifyingByok] = useState<boolean>(false);
  const [byokVerifyStatus, setByokVerifyStatus] = useState<{ valid: boolean; message: string } | null>(null);
  const [verifiedByokProviders, setVerifiedByokProviders] = useState<VerifiedByokProviderItem[]>([]);

  // Step 2 Model Visibility selection (disabled model IDs)
  const [disabledModelIds, setDisabledModelIds] = useState<Set<string>>(() => new Set());
  // Step 4 Optional Ecosystem & Motion Repo setup selection (clean empty defaults; built-ins already active)
  const [selectedOptionalPacks, setSelectedOptionalPacks] = useState<string[]>([]);
  // Step 1 Decision Engine + Rust 1-Click BYOS ManualOnly state
  const [decisionConfig, setDecisionConfig] = useState<DecisionConfigDto>({
    decisionMode: "local_only",
    selectedDecisionModel: "typesafe_jev",
    activeStatus: "local_only_offline",
    hasConfiguredKey: false,
    allowCrossProviderFailover: false,
  });
  const decisionConfigRef = useRef(decisionConfig);
  decisionConfigRef.current = decisionConfig;
  const [byosAccounts, setByosAccounts] = useState<ByosAccountDto[]>([]);
  const [settingUpByosId, setSettingUpByosId] = useState<string | null>(null);
  const [byosSetupNotice, setByosSetupNotice] = useState<string | null>(null);
  const handleToggleOptionalPack = (packId: string) => {
    setSelectedOptionalPacks((prev) =>
      prev.includes(packId) ? prev.filter((id) => id !== packId) : [...prev, packId]
    );
  };

  const runDoctorScan = async () => {
    setLoadingDoctor(true);
    setDoctorError(null);
    try {
      const [data, usageRes, decCfgRes, accountsRes] = await Promise.all([
        apiWorkbenchSettings.scanDoctor(),
        apiWorkbenchSettings.getDoctorUsage(false).catch(() => null),
        apiDecision.getDecisionConfig().catch(() => null),
        apiDecision.listByosAccounts().catch(() => null),
      ]);
      const items = (data.clis || data.tools || []).filter((c) => c.id !== "gemini");
      setCliItems(items);
      if (usageRes?.providers) {
        setUsageProviders(usageRes.providers);
      }
      if (decCfgRes?.data) {
        setDecisionConfig(decCfgRes.data);
      }
      if (accountsRes?.data?.accounts) {
        setByosAccounts(accountsRes.data.accounts);
      }

      // Auto-detect & auto-connect ready local BYOS subscriptions (Zero-Click UX Pattern)
      const readyTools = items.filter((c) => c.installed && (c.authenticated || c.status === "ready"));
      const readyIds = readyTools.map((c) => c.id);
      setAutoConnectedCliIds(readyIds);

      if (readyIds.length > 0) {
        setSelectedCli((prev) => (verifiedByokProviders.length > 0 ? prev : readyIds[0]));
      } else {
        const firstInstalled = items.find((c) => c.installed);
        if (firstInstalled) {
          setSelectedCli((prev) => (verifiedByokProviders.length > 0 ? prev : firstInstalled.id));
        }
      }
    } catch (err) {
      const detail = err instanceof Error ? `: ${err.message}` : "";
      setDoctorError(`${t("onboarding.doctorError", "Không thể quét trạng thái CLI từ daemon")}${detail}`);
    } finally {
      setLoadingDoctor(false);
    }
  };

  const handleProbeCli = async (cliId: string) => {
    setProbingCliId(cliId);
    try {
      const updated = await apiWorkbenchSettings.probeCliTool(cliId);
      setCliItems((prev) =>
        prev.map((item) => (item.id === cliId ? { ...item, ...updated } : item))
      );
      if (updated.status === "ready" || updated.authenticated) {
        setAutoConnectedCliIds((prev) => Array.from(new Set([...prev, cliId])));
      }
    } catch (err) {
      const detail = err instanceof Error ? `: ${err.message}` : "";
      setDoctorError(`${t("onboarding.probeError", "Không thể kiểm tra CLI trên daemon")}${detail}`);
    } finally {
      setProbingCliId(null);
    }
  };

  const handleVerifyByok = async () => {
    const trimmedKey = byokApiKey.trim();
    if (!trimmedKey) return;
    setIsVerifyingByok(true);
    setByokVerifyStatus(null);
    try {
      const res = await apiWorkbenchSettings.verifyProviderKey({
        providerId: byokProvider,
        apiKey: trimmedKey,
        endpointUrl: "",
      });
      const message =
        res.message ||
        (res.valid
          ? t("onboarding.keyValid", "API Key hợp lệ!")
          : t("onboarding.keyInvalid", "API Key không hợp lệ"));
      setByokVerifyStatus({ valid: res.valid, message });

      if (res.valid) {
        const nextEntry: VerifiedByokProviderItem = {
          providerId: byokProvider,
          providerLabel: providerDisplayName(byokProvider),
          apiKey: trimmedKey,
          message,
          discoveredModels: res.discoveredModels || [],
        };
        setVerifiedByokProviders((prev) => {
          const withoutCurrent = prev.filter((item) => item.providerId !== byokProvider);
          return [...withoutCurrent, nextEntry];
        });
        setSelectedCli(byokProvider);
        setByokApiKey("");

        // Auto-select next unadded provider so user can add another provider effortlessly
        const alreadyAdded = new Set([...verifiedByokProviders.map((v) => v.providerId), byokProvider]);
        const nextProvider = BYOK_PROVIDER_ORDER.find((pId) => !alreadyAdded.has(pId));
        if (nextProvider) {
          setByokProvider(nextProvider);
        }
      }
    } catch (err) {
      setByokVerifyStatus({
        valid: false,
        message: err instanceof Error ? err.message : t("onboarding.verifyError", "Lỗi xác thực"),
      });
    } finally {
      setIsVerifyingByok(false);
    }
  };

  const handleRemoveVerifiedByok = (providerId: string) => {
    setVerifiedByokProviders((prev) => {
      const next = prev.filter((p) => p.providerId !== providerId);
      if (selectedCli === providerId) {
        setSelectedCli(next[0]?.providerId || autoConnectedCliIds[0] || "agy");
      }
      return next;
    });
  };

  const handleOneClickByosSetup = async (
    providerId: "agy" | "claude" | "codex",
    action: "detect" | "install" | "login" = "install"
  ) => {
    setSettingUpByosId(providerId);
    setByosSetupNotice(null);
    try {
      const res = await apiDecision.setupByosCli({ providerId, action });
      setByosSetupNotice(res.data.message);
      const acctRes = await apiDecision.listByosAccounts().catch(() => null);
      if (acctRes?.data?.accounts) {
        setByosAccounts(acctRes.data.accounts);
      }
      if (res.data.authenticated) {
        setAutoConnectedCliIds((prev) => Array.from(new Set([...prev, providerId])));
      }
    } catch (err) {
      setByosSetupNotice(
        err instanceof Error ? err.message : t("onboarding.byosSetupErr", "Không thể thiết lập BYOS CLI")
      );
    } finally {
      setSettingUpByosId(null);
    }
  };

  const handleSwitchByosAccount = async (providerId: string, accountId: string) => {
    try {
      const res = await apiDecision.switchByosAccount({
        providerId: providerId as ByosAccountDto["providerId"],
        accountId,
      });
      setByosSetupNotice(res.data.message);
      const acctRes = await apiDecision.listByosAccounts().catch(() => null);
      if (acctRes?.data?.accounts) {
        setByosAccounts(acctRes.data.accounts);
      }
    } catch (err) {
      setByosSetupNotice(
        err instanceof Error ? err.message : t("onboarding.byosSwitchErr", "Không thể chuyển tài khoản thủ công")
      );
    }
  };

  const handleToggleDecisionLocalOnly = (nextLocalOnly: boolean) => {
    const nextMode = nextLocalOnly ? "local_only" : "third_party_allowed";
    const cur = decisionConfigRef.current;
    let nextActiveStatus: DecisionConfigDto["activeStatus"] = "not_configured";
    if (nextLocalOnly) {
      nextActiveStatus = "local_only_offline";
    } else if (cur.hasConfiguredKey) {
      nextActiveStatus = "active";
    }
    const optimistic: DecisionConfigDto = {
      ...cur,
      decisionMode: nextMode,
      activeStatus: nextActiveStatus,
    };
    decisionConfigRef.current = optimistic;
    setDecisionConfig(optimistic);
    void apiDecision
      .updateDecisionConfig({
        decisionMode: nextMode,
        selectedDecisionModel: cur.selectedDecisionModel,
      })
      .then((res) => {
        decisionConfigRef.current = res.data;
        setDecisionConfig(res.data);
      })
      .catch(() => null);
  };

  const handleSelectDecisionModel = (model: DecisionModelId) => {
    const cur = decisionConfigRef.current;
    const optimistic: DecisionConfigDto = {
      ...cur,
      selectedDecisionModel: model,
    };
    decisionConfigRef.current = optimistic;
    setDecisionConfig(optimistic);
    void apiDecision
      .updateDecisionConfig({
        decisionMode: cur.decisionMode,
        selectedDecisionModel: model,
      })
      .then((res) => {
        decisionConfigRef.current = res.data;
        setDecisionConfig(res.data);
      })
      .catch(() => null);
  };

  useEffect(() => {
    if (isOpen) {
      runDoctorScan().catch(() => undefined);
    }
  }, [isOpen]);

  // Combine all live-discovered models from verified BYOK providers + auto-connected BYOS CLIs for Step 2
  const step2AvailableModels: SelectableChatModel[] = useMemo(() => {
    const readyTools = cliItems.filter(
      (c) => c.status === "ready" || (c.installed && (c.authenticated || autoConnectedCliIds.includes(c.id)))
    );
    const syntheticByokUsage: ProviderUsageDto[] = verifiedByokProviders.map((vp) => ({
      id: `byok-${vp.providerId}`,
      name: vp.providerLabel,
      providerGroup: "byok",
      status: "ready",
      accountLabel: "BYOK Key",
      plan: "API Key",
      ok: true,
      note: vp.message,
      checkedAt: new Date().toISOString(),
      checkedAtEpochMs: Date.now(),
      complianceLane: "byok_api",
      complianceNote: null,
      models: vp.discoveredModels,
    }));

    const existingNonDupUsage = usageProviders.filter(
      (u) => !syntheticByokUsage.some((s) => s.id === u.id)
    );
    return collectSelectableModels(
      readyTools,
      [...syntheticByokUsage, ...existingNonDupUsage],
      [],
      undefined,
      { includeDisabled: true }
    );
  }, [cliItems, autoConnectedCliIds, verifiedByokProviders, usageProviders]);

  const handleToggleModelVisibility = (model: SelectableChatModel, enabled: boolean) => {
    setDisabledModelIds((prev) => {
      const next = new Set(prev);
      const canon = canonicalModelVisibilityKey(model.id, model.providerId);
      if (enabled) {
        next.delete(model.id);
        next.delete(canon);
      } else {
        next.add(model.id);
        next.add(canon);
      }
      return next;
    });
  };

  const handleBatchToggleModels = (models: SelectableChatModel[], enabled: boolean) => {
    setDisabledModelIds((prev) => {
      const next = new Set(prev);
      for (const model of models) {
        const canon = canonicalModelVisibilityKey(model.id, model.providerId);
        if (enabled) {
          next.delete(model.id);
          next.delete(canon);
        } else {
          next.add(model.id);
          next.add(canon);
        }
      }
      return next;
    });
  };

  const handleBatchUpdateModels = (updates: Array<{ model: SelectableChatModel; enabled: boolean }>) => {
    setDisabledModelIds((prev) => {
      const next = new Set(prev);
      for (const { model, enabled } of updates) {
        const canon = canonicalModelVisibilityKey(model.id, model.providerId);
        if (enabled) {
          next.delete(model.id);
          next.delete(canon);
        } else {
          next.add(model.id);
          next.add(canon);
        }
      }
      return next;
    });
  };

  if (!isOpen) return null;

  const resolveConnectedModelId = (): string => {
    // 1. Prefer the first enabled model from verified BYOK providers (user explicitly entered key in Step 1)
    for (const vp of verifiedByokProviders) {
      const firstEnabledByok = vp.discoveredModels.find(
        (m) => !isModelVisibilityDisabled(m, disabledModelIds)
      );
      if (firstEnabledByok?.id) return firstEnabledByok.id;
    }
    // 2. Else pick first enabled model in Step 2 list matching selectedCli or recommended
    const enabledModels = step2AvailableModels.filter(
      (m) => !isModelVisibilityDisabled(m, disabledModelIds)
    );
    const matchingSelected = enabledModels.find((m) => m.providerId === selectedCli);
    if (matchingSelected?.id) return matchingSelected.id;
    const recommended = enabledModels.find((m) => m.recommended);
    if (recommended?.id) return recommended.id;
    if (enabledModels[0]?.id) return enabledModels[0].id;
    // 3. Fallback to first CLI model if available
    const matchedTool = cliItems.find((c) => c.id === selectedCli);
    return matchedTool?.models?.[0]?.id || "";
  };

  const handleFinish = async () => {
    if (isFinishing) return;
    setIsFinishing(true);
    setDoctorError(null);
    try {
      await apiWorkbenchSettings.updateVaultConfig({ vaultMode: storageMode });

      let resolvedCredentialRef = `vault://${storageMode}/${selectedCli}`;
      const keysToStore: Array<{ providerId: string; apiKey: string }> = verifiedByokProviders.map((vp) => ({
        providerId: vp.providerId,
        apiKey: vp.apiKey,
      }));
      const pendingTypedKey = byokApiKey.trim();
      if (pendingTypedKey && !keysToStore.some((k) => k.providerId === byokProvider)) {
        keysToStore.push({ providerId: byokProvider, apiKey: pendingTypedKey });
      }

      for (const entry of keysToStore) {
        const storedKey = await apiWorkbenchSettings.upsertVaultKey({
          providerId: entry.providerId,
          apiKey: entry.apiKey,
          vaultMode: storageMode,
        });
        if (storedKey.vaultRef && (entry.providerId === selectedCli || resolvedCredentialRef.startsWith("vault://"))) {
          resolvedCredentialRef = storedKey.vaultRef;
        }
      }

      // Persist explicit Step 2 model visibility selections to SQLite model_registry_profiles
      if (disabledModelIds.size > 0 && step2AvailableModels.length > 0) {
        const visibilityUpdates = step2AvailableModels
          .filter((m) => isModelVisibilityDisabled(m, disabledModelIds))
          .slice(0, 256)
          .map((m) => {
            const split = splitProviderAndModelId(m.id, m.providerId);
            return {
              providerId: split.providerId,
              modelId: split.modelId,
              displayName: m.label,
              enabled: false,
            };
          });
        if (visibilityUpdates.length > 0) {
          await updateModelsVisibility(visibilityUpdates).catch(() => null);
        }
      }

      const resolvedModelId = resolveConnectedModelId();
      const persistedModelId = resolvedModelId || selectedCli;
      await apiWorkbenchSettings.upsertAgentSetting({
        providerId: selectedCli,
        modelId: persistedModelId,
        endpointUrl: "",
        credentialRef: resolvedCredentialRef,
        status: permissionLevel,
        permissionMode: permissionLevel,
        vaultMode: storageMode,
        onboardingDone: true,
        isDefault: true,
      });
      if (resolvedModelId) {
        savePersistedSettings({
          defaultModel: resolvedModelId,
          optionalRepoPacks: selectedOptionalPacks,
        });
      } else {
        savePersistedSettings({ optionalRepoPacks: selectedOptionalPacks });
      }
      onComplete({
        preferredCli: selectedCli,
        storageMode,
        permissionLevel,
        workspaceMode,
      });
      onClose();
    } catch (err) {
      const detail = err instanceof Error ? `: ${err.message}` : "";
      const msg = `${t("settings.saveDaemonWarning", "Không thể lưu cấu hình lên daemon SQLite V7")}${detail}`;
      setDoctorError(msg);
      onDaemonSyncWarning?.(msg);
    } finally {
      setIsFinishing(false);
    }
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        backgroundColor: "var(--bg-overlay-strong)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 10000,
        backdropFilter: "blur(6px)",
      }}
    >
      <div
        style={{
          width: "660px",
          maxWidth: "94vw",
          maxHeight: "88vh",
          backgroundColor: "var(--bg-surface)",
          borderRadius: "var(--radius-lg)",
          border: "1px solid var(--border-default)",
          boxShadow: "var(--shadow-lg)",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          color: "var(--text-primary)",
          fontFamily: "var(--font-sans)",
        }}
      >
        {/* Centered Welcome Header Block */}
        <div
          style={{
            padding: "20px 24px",
            borderBottom: "1px solid var(--border-default)",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            textAlign: "center",
            position: "relative",
            backgroundColor: "var(--bg-subtle)",
            gap: "8px",
          }}
        >
          <div
            style={{
              position: "absolute",
              top: "16px",
              right: "20px",
              padding: "4px 10px",
              borderRadius: "var(--radius-pill)",
              backgroundColor: "var(--bg-selected)",
              color: "var(--action-primary)",
              fontSize: "11px",
              fontWeight: 600,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              lineHeight: 1,
            }}
          >
            {t("onboarding.stepLabel", "Bước")} {currentStep} / {STEP_COUNT}
          </div>

          <div
            style={{
              width: "36px",
              height: "36px",
              borderRadius: "var(--radius-xs)",
              backgroundColor: "var(--action-primary)",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              color: "var(--action-primary-fg)",
            }}
          >
            <BrandIcon name="terminal" size={18} color="currentColor" />
          </div>

          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center" }}>
            <h2 style={{ margin: 0, fontSize: "15px", fontWeight: 600, textAlign: "center", lineHeight: "1.3" }}>
              {t("workbench.onboardingTitle", "Chào mừng đến Cowok-Design (Day-0 Setup)")}
            </h2>
            <p style={{ margin: "4px 0 0 0", fontSize: "11.5px", color: "var(--text-secondary)", textAlign: "center" }}>
              {t("workbench.onboardingSubtitle", "Thiết lập môi trường siêu tốc trong <60 giây")}
            </p>
          </div>
        </div>

        {/* Body Step Content */}
        <div style={{ padding: "24px", overflowY: "auto", flex: 1, minHeight: "340px" }}>
          {doctorError && (
            <div
              role="alert"
              data-testid="onboarding-daemon-warning"
              style={{
                marginBottom: "12px",
                padding: "8px 12px",
                borderRadius: "var(--radius-xs)",
                backgroundColor: "var(--bg-subtle)",
                border: "1px solid var(--state-warning)",
                color: "var(--state-warning)",
                fontSize: "11.5px",
              }}
            >
              {doctorError}
            </div>
          )}
          <OnboardingStepsContent
            currentStep={currentStep}
            loadingDoctor={loadingDoctor}
            cliItems={cliItems}
            selectedCli={selectedCli}
            onSelectCli={setSelectedCli}
            onRefreshDoctor={() => {
              runDoctorScan().catch(() => undefined);
            }}
            workspaceMode={workspaceMode}
            onChangeWorkspaceMode={setWorkspaceMode}
            storageMode={storageMode}
            onChangeStorageMode={setStorageMode}
            permissionLevel={permissionLevel}
            onChangePermissionLevel={setPermissionLevel}
            autoConnectedCliIds={autoConnectedCliIds}
            probingCliId={probingCliId}
            onProbeCli={handleProbeCli}
            byokProvider={byokProvider}
            onChangeByokProvider={setByokProvider}
            byokApiKey={byokApiKey}
            onChangeByokApiKey={setByokApiKey}
            isVerifyingByok={isVerifyingByok}
            onVerifyByok={() => void handleVerifyByok()}
            byokVerifyStatus={byokVerifyStatus}
            verifiedByokProviders={verifiedByokProviders}
            onRemoveVerifiedByok={handleRemoveVerifiedByok}
            availableModels={step2AvailableModels}
            disabledModelIds={disabledModelIds}
            onToggleModelVisibility={handleToggleModelVisibility}
            onBatchToggleModels={handleBatchToggleModels}
            onBatchUpdateModels={handleBatchUpdateModels}
            selectedOptionalPacks={selectedOptionalPacks}
            onToggleOptionalPack={handleToggleOptionalPack}
            byosAccounts={byosAccounts}
            settingUpByosId={settingUpByosId}
            byosSetupNotice={byosSetupNotice}
            onOneClickByosSetup={(pid, action) => void handleOneClickByosSetup(pid, action)}
            onSwitchByosAccount={(pid, aid) => void handleSwitchByosAccount(pid, aid)}
            onRefreshByosAccounts={async () => {
              const acctRes = await apiDecision.listByosAccounts().catch(() => null);
              if (acctRes?.data?.accounts) setByosAccounts(acctRes.data.accounts);
            }}
            decisionConfig={decisionConfig}
            onToggleDecisionLocalOnly={handleToggleDecisionLocalOnly}
            onSelectDecisionModel={handleSelectDecisionModel}
            onDecisionConfigUpdated={setDecisionConfig}
          />
        </div>

        {/* Footer Navigation */}
        <div
          style={{
            padding: "14px 24px",
            borderTop: "1px solid var(--border-default)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            backgroundColor: "var(--bg-subtle)",
          }}
        >
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: "7px 14px",
              borderRadius: "var(--radius-xs)",
              border: "none",
              backgroundColor: "transparent",
              color: "var(--text-secondary)",
              fontSize: "12px",
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              lineHeight: 1,
            }}
          >
            {t("onboarding.skipBtn", "Bỏ qua (Dùng mặc định)")}
          </button>

          <div style={{ display: "flex", gap: "8px" }}>
            {currentStep > 1 && (
              <button
                type="button"
                onClick={() => setCurrentStep((s) => s - 1)}
                style={{
                  padding: "7px 16px",
                  borderRadius: "var(--radius-xs)",
                  border: "1px solid var(--border-default)",
                  backgroundColor: "transparent",
                  color: "var(--text-primary)",
                  fontSize: "12px",
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  lineHeight: 1,
                }}
              >
                {t("onboarding.backBtn", "Quay lại")}
              </button>
            )}

            {currentStep < STEP_COUNT ? (
              <button
                type="button"
                onClick={() => setCurrentStep((s) => s + 1)}
                style={{
                  padding: "7px 18px",
                  borderRadius: "var(--radius-xs)",
                  border: "none",
                  backgroundColor: "var(--action-primary)",
                  color: "var(--action-primary-fg)",
                  fontSize: "12px",
                  fontWeight: 600,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  lineHeight: 1,
                }}
              >
                {t("onboarding.nextBtn", "Tiếp tục")}
              </button>
            ) : (
              <button
                type="button"
                disabled={isFinishing}
                onClick={() => void handleFinish()}
                style={{
                  padding: "7px 20px",
                  borderRadius: "var(--radius-xs)",
                  border: "none",
                  backgroundColor: "var(--action-primary)",
                  color: "var(--action-primary-fg)",
                  fontSize: "12px",
                  fontWeight: 600,
                  cursor: isFinishing ? "wait" : "pointer",
                  opacity: isFinishing ? 0.7 : 1,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  lineHeight: 1,
                  gap: "6px",
                }}
              >
                <BrandIcon name="play" size={12} color="currentColor" />
                <span>{t("onboarding.finishBtn", "Hoàn tất & Mở Canvas (<60s)")}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
