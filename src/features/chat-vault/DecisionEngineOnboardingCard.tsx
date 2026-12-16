// @story 04.6, 16.2
// @implements AC-01, AC-02 (Unified Decision Engine Role Explainer, Live Status & 2-Tab Input Key / Setup Guide)
import React, { useEffect, useRef, useState } from "react";
import { apiDecision } from "@/api/decision";
import { apiWorkbenchSettings } from "@/api/workbench-settings";
import { useTranslation } from "@/hooks/useTranslation";
import type {
  DecisionActiveStatus,
  DecisionConfigDto,
  DecisionModelId,
} from "@/lib/validations/decision";
import type { VaultKeyDto } from "@/lib/validations/workbench-settings";
import {
  DecisionModeSelector,
  DecisionRoleExplainer,
  DecisionStatusHeader,
  DecisionTwoTabSetupPanel,
  resolveDecisionStatusBadge,
  type SelectedDecisionOption,
  type SetupTab,
} from "./DecisionEngineSubPanels";

export interface DecisionEngineOnboardingCardProps {
  enterpriseLocalOnlyLock: boolean;
  onToggleLocalOnlyLock: (next: boolean) => void;
  onSelectProviderHint?: (provider: "google_ai_studio" | "typesafe_jev") => void;
  selectedModel?: DecisionModelId;
  onSelectModel?: (model: DecisionModelId) => void;
  activeStatus?: DecisionActiveStatus;
  hasConfiguredKey?: boolean;
  maskedKeyHint?: string | null;
  vaultMode?: "vault_0600" | "ram_only" | "keychain";
  projectId?: string;
  onConfigUpdated?: (cfg: DecisionConfigDto) => void;
  onOpenSettings?: () => void;
  compact?: boolean;
}

const WEIGHT_SEMIBOLD = 600;
const CARD_STYLE: React.CSSProperties = {
  padding: "12px",
  borderRadius: "var(--radius-md)",
  border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-surface)",
  display: "flex",
  flexDirection: "column",
  gap: "10px",
};

interface KeyMutationParams {
  providerVaultId: "gemini_decision_1" | "typesafe_jev";
  effectiveModel: DecisionModelId;
  vaultMode: "vault_0600" | "ram_only" | "keychain";
  projectId?: string;
  onConfigUpdated?: (cfg: DecisionConfigDto) => void;
  t: (k: string, f: string) => string;
}

async function saveAndVerifyDecisionKey(
  trimmedKey: string,
  params: KeyMutationParams
): Promise<{ ok: boolean; text: string; clearInput: boolean }> {
  const { providerVaultId, effectiveModel, vaultMode, projectId, onConfigUpdated, t } = params;
  const verifyRes = await apiWorkbenchSettings.verifyProviderKey({
    providerId: providerVaultId,
    apiKey: trimmedKey,
    endpointUrl: "",
  });
  if (!verifyRes.valid) {
    return {
      ok: false,
      text: verifyRes.message || t("decision.verifyFailed", "API Key không hợp lệ"),
      clearInput: false,
    };
  }
  await apiWorkbenchSettings.upsertVaultKey({ providerId: providerVaultId, apiKey: trimmedKey, vaultMode });
  const cfgRes = await apiDecision.updateDecisionConfig({
    decisionMode: "third_party_allowed",
    selectedDecisionModel: effectiveModel,
    projectId,
  });
  onConfigUpdated?.(cfgRes.data);
  return {
    ok: true,
    text: verifyRes.message || t("decision.savedSuccess", "Đã kiểm tra & lưu khóa an toàn vào Vault 0o600."),
    clearInput: true,
  };
}

async function revokeDecisionKey(
  params: Omit<KeyMutationParams, "vaultMode"> & { keyId?: string }
): Promise<{ ok: boolean; text: string }> {
  const { providerVaultId, keyId, effectiveModel, projectId, onConfigUpdated, t } = params;
  await apiWorkbenchSettings.deleteVaultKey(keyId || providerVaultId).catch(() => null);
  const cfgRes = await apiDecision.updateDecisionConfig({
    decisionMode: "local_only",
    selectedDecisionModel: effectiveModel,
    projectId,
  });
  onConfigUpdated?.(cfgRes.data);
  return { ok: true, text: t("decision.keyRevoked", "Đã thu hồi khóa và chuyển về chế độ Chỉ cục bộ (Offline).") };
}

function isDecisionProviderKey(rawProviderId: string): boolean {
  const base = rawProviderId.trim().toLowerCase().split("::")[0] || "";
  return (
    base === "gemini_decision_1" ||
    base === "gemini-decision-1" ||
    base === "google_ai_studio" ||
    base === "typesafe" ||
    base === "typesafe_jev"
  );
}

function matchesSelectedDecisionSlot(
  rawProviderId: string,
  slot: "gemini_decision_1" | "typesafe_jev"
): boolean {
  const base = rawProviderId.trim().toLowerCase().split("::")[0] || "";
  if (slot === "gemini_decision_1") {
    return base === "gemini_decision_1" || base === "gemini-decision-1" || base === "google_ai_studio";
  }
  return base === "typesafe_jev" || base === "typesafe";
}

function useDecisionSelection(props: DecisionEngineOnboardingCardProps) {
  const { enterpriseLocalOnlyLock, onToggleLocalOnlyLock, onSelectProviderHint, selectedModel = "typesafe_jev", onSelectModel } = props;
  const [activeTab, setActiveTab] = useState<SetupTab>("input_key");
  const [localModel, setLocalModel] = useState<DecisionModelId>(selectedModel);
  const [selectedOption, setSelectedOption] = useState<SelectedDecisionOption>(() =>
    enterpriseLocalOnlyLock ? "local_only" : selectedModel
  );
  const prevLockRef = useRef<boolean>(enterpriseLocalOnlyLock);

  useEffect(() => {
    if (prevLockRef.current !== enterpriseLocalOnlyLock) {
      prevLockRef.current = enterpriseLocalOnlyLock;
      const fallbackModel = onSelectModel ? selectedModel : localModel;
      setSelectedOption(enterpriseLocalOnlyLock ? "local_only" : fallbackModel);
    }
  }, [enterpriseLocalOnlyLock, onSelectModel, selectedModel, localModel]);

  const controlledModel = onSelectModel ? selectedModel : localModel;
  const effectiveModel: DecisionModelId = selectedOption === "local_only" ? controlledModel : selectedOption;
  const providerVaultId: "gemini_decision_1" | "typesafe_jev" =
    effectiveModel === "gemini_decision_1" ? "gemini_decision_1" : "typesafe_jev";
  const officialUrl =
    effectiveModel === "gemini_decision_1"
      ? "https://aistudio.google.com/app/apikey"
      : "https://console.typesafe.ai";

  const chooseLocalOnly = () => {
    setSelectedOption("local_only");
    if (!enterpriseLocalOnlyLock) onToggleLocalOnlyLock(true);
  };
  const chooseModel = (model: DecisionModelId) => {
    setSelectedOption(model);
    setLocalModel(model);
    onSelectModel?.(model);
    onSelectProviderHint?.(model === "gemini_decision_1" ? "google_ai_studio" : "typesafe_jev");
  };

  return { activeTab, setActiveTab, selectedOption, effectiveModel, providerVaultId, officialUrl, chooseLocalOnly, chooseModel };
}

function useDecisionKeyMutations(params: KeyMutationParams) {
  const [apiKeyInput, setApiKeyInput] = useState<string>("");
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isRevoking, setIsRevoking] = useState<boolean>(false);
  const [probeMessage, setProbeMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const handleSaveAndVerifyKey = async () => {
    const trimmed = apiKeyInput.trim();
    if (!trimmed || isSaving) return;
    setIsSaving(true);
    setProbeMessage(null);
    try {
      const outcome = await saveAndVerifyDecisionKey(trimmed, params);
      if (outcome.clearInput) setApiKeyInput("");
      setProbeMessage({ ok: outcome.ok, text: outcome.text });
    } catch (err) {
      const msg = err instanceof Error ? err.message : params.t("decision.saveFailed", "Không thể lưu cấu hình Decision Engine");
      setProbeMessage({ ok: false, text: msg });
    } finally {
      setIsSaving(false);
    }
  };

  const handleRevokeKey = async (keyId?: string) => {
    if (isRevoking) return;
    setIsRevoking(true);
    setProbeMessage(null);
    try {
      setProbeMessage(await revokeDecisionKey({ ...params, keyId }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : params.t("decision.revokeFailed", "Không thể thu hồi khóa");
      setProbeMessage({ ok: false, text: msg });
    } finally {
      setIsRevoking(false);
    }
  };

  return { apiKeyInput, setApiKeyInput, isSaving, isRevoking, probeMessage, setProbeMessage, handleSaveAndVerifyKey, handleRevokeKey };
}

const DecisionCardFooterLink: React.FC<{ onOpenSettings?: () => void }> = ({ onOpenSettings }) => {
  const { t } = useTranslation();
  if (!onOpenSettings) return null;
  return (
    <div style={{ display: "flex", justifyContent: "flex-end" }}>
      <button
        type="button"
        onClick={onOpenSettings}
        style={{
          border: "none", background: "transparent", color: "var(--action-primary)",
          fontSize: "10.5px", fontWeight: WEIGHT_SEMIBOLD, cursor: "pointer", padding: 0,
        }}
      >
        {t("decision.openInSettings", "Mở cài đặt AI Providers đầy đủ →")}
      </button>
    </div>
  );
};

export const DecisionEngineOnboardingCard: React.FC<DecisionEngineOnboardingCardProps> = (props) => {
  const {
    enterpriseLocalOnlyLock, onToggleLocalOnlyLock, onSelectProviderHint, activeStatus,
    hasConfiguredKey = false, maskedKeyHint = null, vaultMode = "vault_0600", projectId,
    onConfigUpdated, onOpenSettings, compact = false,
  } = props;
  const { t } = useTranslation();
  const sel = useDecisionSelection(props);
  const [decisionVaultKeys, setDecisionVaultKeys] = useState<VaultKeyDto[]>([]);
  const [busyKeyId, setBusyKeyId] = useState<string | null>(null);
  const [vaultAvailability, setVaultAvailability] = useState<{ typesafe: boolean; google: boolean }>({
    typesafe: false,
    google: false,
  });

  const refreshDecisionVaultKeys = React.useCallback(async () => {
    try {
      const keys = await apiWorkbenchSettings.listVaultKeys();
      const filtered = keys.filter((k) => isDecisionProviderKey(k.providerId));
      setDecisionVaultKeys(filtered);
      const pids = new Set(
        filtered
          .filter((k) => k.enabled !== false && k.status !== "inactive" && k.status !== "disabled")
          .map((k) => k.providerId.trim().toLowerCase())
      );
      setVaultAvailability({
        typesafe: pids.has("typesafe_jev") || pids.has("typesafe"),
        google: pids.has("gemini_decision_1") || pids.has("google_ai_studio"),
      });
    } catch {
      // keep previous list if daemon temporarily unavailable
    }
  }, []);

  useEffect(() => {
    void refreshDecisionVaultKeys();
  }, [refreshDecisionVaultKeys, hasConfiguredKey, maskedKeyHint, activeStatus]);

  const mut = useDecisionKeyMutations({
    providerVaultId: sel.providerVaultId, effectiveModel: sel.effectiveModel,
    vaultMode, projectId, onConfigUpdated, t,
  });
  const selectedSlotKeys = decisionVaultKeys.filter((k) => matchesSelectedDecisionSlot(k.providerId, sel.providerVaultId));
  const selectedSlotHasActiveKey = selectedSlotKeys.some(
    (k) => k.enabled !== false && k.status !== "inactive" && k.status !== "disabled"
  );
  const effectiveSlotConfigured =
    selectedSlotKeys.length > 0 ? selectedSlotHasActiveKey : hasConfiguredKey;
  const badge = resolveDecisionStatusBadge(activeStatus, enterpriseLocalOnlyLock, effectiveSlotConfigured, t);
  const typesafeReady = vaultAvailability.typesafe || (sel.effectiveModel === "typesafe_jev" && hasConfiguredKey);
  const googleReady = vaultAvailability.google || (sel.effectiveModel === "gemini_decision_1" && hasConfiguredKey);

  const handleToggleDecisionKey = async (key: VaultKeyDto, nextEnabled: boolean) => {
    setBusyKeyId(key.id);
    mut.setProbeMessage(null);
    try {
      await apiWorkbenchSettings.setVaultKeyEnabled(key.id, nextEnabled);
      await refreshDecisionVaultKeys();
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("settings.toggleKeyFailed", "Không thể cập nhật trạng thái khóa.");
      mut.setProbeMessage({ ok: false, text: msg });
    } finally {
      setBusyKeyId(null);
    }
  };

  return (
    <section data-ff-id="decision-engine-onboarding-card" data-testid="decision-engine-onboarding-card" style={CARD_STYLE}>
      <DecisionStatusHeader badge={badge} />
      <DecisionRoleExplainer />
      <DecisionModeSelector
        compact={compact}
        selectedOption={sel.selectedOption}
        typesafeAvailable={typesafeReady}
        googleAvailable={googleReady}
        onChooseLocalOnly={() => { sel.chooseLocalOnly(); mut.setApiKeyInput(""); mut.setProbeMessage(null); }}
        onChooseModel={(m) => { sel.chooseModel(m); mut.setApiKeyInput(""); mut.setProbeMessage(null); }}
      />
      {sel.selectedOption !== "local_only" && (
        <DecisionTwoTabSetupPanel
          activeTab={sel.activeTab} onChangeTab={sel.setActiveTab}
          enterpriseLocalOnlyLock={enterpriseLocalOnlyLock} selectedOption={sel.selectedOption}
          officialUrl={sel.officialUrl} onSelectProviderHint={onSelectProviderHint}
          savedKeys={selectedSlotKeys} busyKeyId={busyKeyId}
          hasConfiguredKey={selectedSlotKeys.length > 0 || hasConfiguredKey}
          maskedKeyHint={selectedSlotKeys[0]?.keyHint ?? maskedKeyHint}
          apiKeyInput={mut.apiKeyInput} onApiKeyInputChange={mut.setApiKeyInput}
          isSaving={mut.isSaving} isRevoking={mut.isRevoking}
          onToggleVaultKey={(key, nextEnabled) => { void handleToggleDecisionKey(key, nextEnabled); }}
          onSaveAndVerifyKey={() => { void mut.handleSaveAndVerifyKey().then(() => refreshDecisionVaultKeys()).catch(() => undefined); }}
          onRevokeKey={(keyId) => { void mut.handleRevokeKey(keyId).then(() => refreshDecisionVaultKeys()).catch(() => undefined); }}
          probeMessage={mut.probeMessage}
        />
      )}
      <DecisionCardFooterLink onOpenSettings={onOpenSettings} />
    </section>
  );
};
