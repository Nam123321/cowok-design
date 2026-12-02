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
import {
  DecisionLocalOnlyPanel,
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
  params: Omit<KeyMutationParams, "vaultMode">
): Promise<{ ok: boolean; text: string }> {
  const { providerVaultId, effectiveModel, projectId, onConfigUpdated, t } = params;
  await apiWorkbenchSettings.deleteVaultKey(providerVaultId).catch(() => null);
  const cfgRes = await apiDecision.updateDecisionConfig({
    decisionMode: "local_only",
    selectedDecisionModel: effectiveModel,
    projectId,
  });
  onConfigUpdated?.(cfgRes.data);
  return { ok: true, text: t("decision.keyRevoked", "Đã thu hồi khóa và chuyển về chế độ Chỉ cục bộ (Offline).") };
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

  const handleRevokeKey = async () => {
    if (isRevoking) return;
    setIsRevoking(true);
    setProbeMessage(null);
    try {
      setProbeMessage(await revokeDecisionKey(params));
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
  const mut = useDecisionKeyMutations({
    providerVaultId: sel.providerVaultId, effectiveModel: sel.effectiveModel,
    vaultMode, projectId, onConfigUpdated, t,
  });
  const badge = resolveDecisionStatusBadge(activeStatus, enterpriseLocalOnlyLock, hasConfiguredKey, t);

  return (
    <section data-ff-id="decision-engine-onboarding-card" data-testid="decision-engine-onboarding-card" style={CARD_STYLE}>
      <DecisionStatusHeader badge={badge} />
      <DecisionRoleExplainer />
      <DecisionModeSelector
        compact={compact}
        selectedOption={sel.selectedOption}
        onChooseLocalOnly={() => { sel.chooseLocalOnly(); mut.setProbeMessage(null); }}
        onChooseModel={(m) => { sel.chooseModel(m); mut.setProbeMessage(null); }}
      />
      <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "11px", color: "var(--text-secondary)", cursor: "pointer" }}>
        <input type="checkbox" data-testid="enterprise-local-only-toggle" checked={enterpriseLocalOnlyLock} onChange={(e) => onToggleLocalOnlyLock(e.target.checked)} />
        <span>{t("vault.localOnlyLabel", "Khóa chỉ cục bộ (không gửi dữ liệu ra ngoài)")}</span>
      </label>
      {sel.selectedOption === "local_only" ? (
        <DecisionLocalOnlyPanel />
      ) : (
        <DecisionTwoTabSetupPanel
          activeTab={sel.activeTab} onChangeTab={sel.setActiveTab}
          enterpriseLocalOnlyLock={enterpriseLocalOnlyLock} selectedOption={sel.selectedOption}
          officialUrl={sel.officialUrl} onSelectProviderHint={onSelectProviderHint}
          hasConfiguredKey={hasConfiguredKey} maskedKeyHint={maskedKeyHint}
          apiKeyInput={mut.apiKeyInput} onApiKeyInputChange={mut.setApiKeyInput}
          isSaving={mut.isSaving} isRevoking={mut.isRevoking}
          onSaveAndVerifyKey={() => { mut.handleSaveAndVerifyKey().catch(() => undefined); }}
          onRevokeKey={() => { mut.handleRevokeKey().catch(() => undefined); }}
          probeMessage={mut.probeMessage}
        />
      )}
      <DecisionCardFooterLink onOpenSettings={onOpenSettings} />
    </section>
  );
};
