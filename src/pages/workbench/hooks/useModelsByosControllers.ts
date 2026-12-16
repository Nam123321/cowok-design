// @story 04.1, 04.2, 16.2
// @implements AC-04 (Controllers for Models, BYOS Accounts, Decision Engine Rollback & Runtime Vault Prefs)
import { useCallback, useEffect, useRef, useState } from "react";
import { apiDecision } from "../../../api/decision";
import { apiWorkbenchSettings } from "../../../api/workbench-settings";
import { useTranslation } from "../../../hooks/useTranslation";
import type {
  ByosAccountDto,
  DecisionActiveStatus,
  DecisionConfigDto,
  DecisionModelId,
  UpdateDecisionConfigRequest,
} from "../../../lib/validations/decision";
import type { AgentSettingDto, VaultKeyDto } from "../../../lib/validations/workbench-settings";
import type { ApiBentoProviderId, ApiVerifyStatus } from "../components/SettingsApiBentoPanel";

const VALID_VAULT_MODES = new Set<string>(["ram_only", "keychain", "vault_0600"]);
const VALID_PERM_MODES = new Set<string>([
  "auto_sandbox",
  "ask_risky",
  "ask_all",
  "accept_edits",
  "ask-every-time",
]);

const DEFAULT_DECISION_CONFIG: DecisionConfigDto = {
  decisionMode: "local_only",
  selectedDecisionModel: "typesafe_jev",
  activeStatus: "local_only_offline",
  hasConfiguredKey: false,
  allowCrossProviderFailover: false,
};

function resolveNextDecisionStatus(nextLocalOnly: boolean, hasConfiguredKey: boolean): DecisionActiveStatus {
  if (nextLocalOnly) return "local_only_offline";
  return hasConfiguredKey ? "active" : "not_configured";
}

function resolveErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message.trim() ? err.message : fallback;
}

export function normalizeVaultStorage(raw: string): "ram_only" | "keychain" | "vault_0600" {
  return VALID_VAULT_MODES.has(raw) ? (raw as "ram_only" | "keychain" | "vault_0600") : "vault_0600";
}

function normalizePermission(raw: string): string {
  return VALID_PERM_MODES.has(raw) ? raw : "auto_sandbox";
}

function useDecisionConfigSync(setDecisionConfig: (cfg: DecisionConfigDto) => void) {
  useEffect(() => {
    let active = true;
    apiDecision
      .getDecisionConfig()
      .then((res) => { if (active) setDecisionConfig(res.data); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [setDecisionConfig]);
}

export function useDecisionConfigController(setDaemonNotice: (msg: string | null) => void) {
  const { t } = useTranslation();
  const [decisionConfig, setDecisionConfig] = useState<DecisionConfigDto>(DEFAULT_DECISION_CONFIG);
  const decisionConfigRef = useRef(decisionConfig);
  decisionConfigRef.current = decisionConfig;

  useDecisionConfigSync(setDecisionConfig);

  const commitUpdate = useCallback(
    (optimistic: DecisionConfigDto, payload: UpdateDecisionConfigRequest) => {
      const prev = decisionConfigRef.current;
      decisionConfigRef.current = optimistic;
      setDecisionConfig(optimistic);
      apiDecision
        .updateDecisionConfig(payload)
        .then((res) => { decisionConfigRef.current = res.data; setDecisionConfig(res.data); setDaemonNotice(null); })
        .catch((err) => {
          decisionConfigRef.current = prev;
          setDecisionConfig(prev);
          setDaemonNotice(resolveErrorMessage(err, t("settings.decisionUpdateFailed", "Không thể cập nhật cấu hình Decision Engine — đã hoàn tác về trạng thái trước.")));
        });
    },
    [setDaemonNotice, t]
  );

  const handleToggleDecisionLocalOnly = (nextLocalOnly: boolean) => {
    const cur = decisionConfigRef.current;
    const nextMode = nextLocalOnly ? "local_only" : "third_party_allowed";
    commitUpdate(
      { ...cur, decisionMode: nextMode, activeStatus: resolveNextDecisionStatus(nextLocalOnly, cur.hasConfiguredKey) },
      { decisionMode: nextMode, selectedDecisionModel: cur.selectedDecisionModel }
    );
  };

  const handleSelectDecisionModel = (model: DecisionModelId) => {
    const cur = decisionConfigRef.current;
    commitUpdate({ ...cur, selectedDecisionModel: model }, { decisionMode: cur.decisionMode, selectedDecisionModel: model });
  };

  const handleToggleCrossProviderFailover = (allow: boolean) => {
    const cur = decisionConfigRef.current;
    commitUpdate(
      { ...cur, allowCrossProviderFailover: allow },
      { decisionMode: cur.decisionMode, selectedDecisionModel: cur.selectedDecisionModel, allowCrossProviderFailover: allow }
    );
  };

  return { decisionConfig, setDecisionConfig, handleToggleDecisionLocalOnly, handleSelectDecisionModel, handleToggleCrossProviderFailover };
}

export function useByosAccountsController(refreshUsage: () => Promise<void>) {
  const [byosAccounts, setByosAccounts] = useState<ByosAccountDto[]>([]);
  const [byosSetupNotice, setByosSetupNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const loadAccounts = async () => {
      try {
        const res = await apiDecision.listByosAccounts();
        if (active) setByosAccounts(res.data.accounts);
      } catch (err) {
        if (active && err instanceof Error && err.message.trim()) setByosSetupNotice(err.message);
      }
    };
    void loadAccounts();
    return () => { active = false; };
  }, []);

  const refreshByosListAndDoctor = useCallback(async () => {
    const acctRes = await apiDecision.listByosAccounts().catch(() => null);
    if (acctRes?.data?.accounts) setByosAccounts(acctRes.data.accounts);
    await refreshUsage();
  }, [refreshUsage]);

  const runByosMutation = async (mutation: () => Promise<{ data: { message: string } }>, fallbackErr: string) => {
    try {
      const res = await mutation();
      setByosSetupNotice(res.data.message);
      await refreshByosListAndDoctor();
    } catch (err) {
      setByosSetupNotice(resolveErrorMessage(err, fallbackErr));
    }
  };

  return {
    byosAccounts,
    byosSetupNotice,
    refreshByosListAndDoctor,
    handleSwitchByosAccount: (providerId: string, accountId: string) =>
      runByosMutation(() => apiDecision.switchByosAccount({ providerId: providerId as ByosAccountDto["providerId"], accountId }), "Manual account switch failed"),
    handleRenameByosAccount: (accountId: string, accountLabel: string) =>
      runByosMutation(() => apiDecision.updateByosAccount(accountId, { accountLabel }), "Rename account failed"),
    handleDisconnectByosAccount: (accountId: string) =>
      runByosMutation(() => apiDecision.disconnectByosAccount(accountId), "Disconnect account failed"),
  };
}

function buildPreservedPermissionPayload(opts: {
  existing: AgentSettingDto | null;
  defaultModel: string;
  byosEndpoint: string;
  resolvedPerm: string;
  resolvedVault: "ram_only" | "keychain" | "vault_0600";
}) {
  const cleanModel = opts.defaultModel && opts.defaultModel !== "cowok-swarm" ? opts.defaultModel : "auto";
  const prefix = cleanModel.includes(":") ? cleanModel.split(":")[0] : cleanModel;
  return {
    providerId: opts.existing?.providerId || prefix || "auto",
    modelId: opts.existing?.modelId || cleanModel,
    endpointUrl: opts.existing?.endpointUrl ?? (opts.byosEndpoint || ""),
    credentialRef: opts.existing?.credentialRef || "",
    status: opts.existing?.status || "configured",
    permissionMode: opts.resolvedPerm,
    vaultMode: opts.resolvedVault,
    isDefault: true,
  };
}

function useInitialAgentRuntimeLoad(
  existingRowRef: React.MutableRefObject<AgentSettingDto | null>,
  setStorageMode: (v: string) => void,
  setPermissionLevel: (v: string) => void,
  setDaemonNotice: (msg: string | null) => void
) {
  const { t } = useTranslation();
  useEffect(() => {
    let active = true;
    apiWorkbenchSettings
      .listAgentSettings()
      .then((rows) => {
        if (!active || rows.length === 0) return;
        setDaemonNotice(null);
        const def = rows.find((r) => r.isDefault) || rows[0];
        existingRowRef.current = def;
        if (VALID_VAULT_MODES.has(def.vaultMode)) setStorageMode(def.vaultMode);
        if (VALID_PERM_MODES.has(def.permissionMode)) setPermissionLevel(def.permissionMode);
      })
      .catch((err) => {
        if (!active) return;
        const detail = err instanceof Error ? `: ${err.message}` : "";
        setDaemonNotice(`${t("settings.daemonSyncWarning", "Daemon offline — chỉ dùng trạng thái trong phiên")}${detail}`);
      });
    return () => { active = false; };
  }, [existingRowRef, setDaemonNotice, setPermissionLevel, setStorageMode, t]);
}

export function useAgentRuntimePrefsController(
  props: { defaultModel: string; byosEndpoint: string; onAgentPrefsChange?: (vaultMode: string, permissionMode: string) => void },
  setDaemonNotice: (msg: string | null) => void
) {
  const { t } = useTranslation();
  const [storageMode, setStorageMode] = useState<string>("vault_0600");
  const [permissionLevel, setPermissionLevel] = useState<string>("auto_sandbox");
  const existingRowRef = useRef<AgentSettingDto | null>(null);
  const saveFallback = t("settings.saveDaemonWarning", "Không thể lưu cấu hình lên daemon SQLite V7");

  useInitialAgentRuntimeLoad(existingRowRef, setStorageMode, setPermissionLevel, setDaemonNotice);

  const handleStorageModeChange = async (mode: string) => {
    const prevStorage = storageMode;
    const resolvedVault = normalizeVaultStorage(mode);
    setStorageMode(mode);
    try {
      await apiWorkbenchSettings.updateVaultConfig({ vaultMode: resolvedVault });
      setDaemonNotice(null);
      props.onAgentPrefsChange?.(resolvedVault, permissionLevel);
    } catch (err) {
      setStorageMode(prevStorage);
      setDaemonNotice(resolveErrorMessage(err, saveFallback));
    }
  };

  const handlePermissionLevelChange = async (level: string) => {
    const prevPerm = permissionLevel;
    const resolvedPerm = normalizePermission(level);
    const resolvedVault = normalizeVaultStorage(storageMode);
    setPermissionLevel(level);
    try {
      const updated = await apiWorkbenchSettings.upsertAgentSetting(
        buildPreservedPermissionPayload({ existing: existingRowRef.current, defaultModel: props.defaultModel, byosEndpoint: props.byosEndpoint, resolvedPerm, resolvedVault })
      );
      existingRowRef.current = updated;
      setDaemonNotice(null);
      props.onAgentPrefsChange?.(resolvedVault, resolvedPerm);
    } catch (err) {
      setPermissionLevel(prevPerm);
      setDaemonNotice(resolveErrorMessage(err, saveFallback));
    }
  };

  return { storageMode, permissionLevel, handleStorageModeChange, handlePermissionLevelChange };
}

const BYOK_LLM_PROVIDERS = new Set([
  "gemini",
  "google",
  "claude",
  "anthropic",
  "openai",
  "openrouter",
  "deepseek",
  "byos",
  "ollama",
]);

function normalizeKeyProviderId(raw: string): string {
  const base = raw.trim().toLowerCase().split("::")[0] || "";
  if (base === "anthropic") return "claude";
  if (base === "google") return "gemini";
  if (base === "ollama") return "byos";
  return base;
}

export function useVaultKeysController(
  refreshUsage: () => Promise<void>,
  setDaemonNotice: (msg: string | null) => void
) {
  const { t } = useTranslation();
  const [vaultKeys, setVaultKeys] = useState<VaultKeyDto[]>([]);
  const [busyKeyId, setBusyKeyId] = useState<string | null>(null);

  const refreshVaultKeys = useCallback(async () => {
    try {
      const all = await apiWorkbenchSettings.listVaultKeys();
      setVaultKeys(
        all.filter((k) => {
          const base = k.providerId.trim().toLowerCase().split("::")[0] || "";
          if (
            base === "gemini_decision_1" ||
            base === "gemini-decision-1" ||
            base === "google_ai_studio" ||
            base === "typesafe" ||
            base === "typesafe_jev"
          ) {
            return false;
          }
          return BYOK_LLM_PROVIDERS.has(normalizeKeyProviderId(k.providerId));
        })
      );
    } catch {
      // keep previous list if daemon temporarily unavailable
    }
  }, []);

  useEffect(() => {
    void refreshVaultKeys();
  }, [refreshVaultKeys]);

  const toggleVaultKey = useCallback(
    async (key: VaultKeyDto, enabled: boolean) => {
      setBusyKeyId(key.id);
      setDaemonNotice(null);
      try {
        const updated = await apiWorkbenchSettings.setVaultKeyEnabled(key.id, enabled);
        setVaultKeys((prev) => prev.map((it) => (it.id === key.id || it.id === updated.id ? updated : it)));
        await refreshUsage();
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("cowok:settings-changed"));
      } catch (err) {
        setDaemonNotice(resolveErrorMessage(err, t("settings.keyToggleFailed", "Không thể cập nhật trạng thái khóa API.")));
      } finally {
        setBusyKeyId(null);
      }
    },
    [refreshUsage, setDaemonNotice, t]
  );

  const switchVaultKey = useCallback(
    async (key: VaultKeyDto) => {
      setBusyKeyId(key.id);
      setDaemonNotice(null);
      try {
        await apiWorkbenchSettings.setVaultKeyEnabled(key.id, true, { exclusive: true });
        await refreshVaultKeys();
        await refreshUsage();
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("cowok:settings-changed"));
      } catch (err) {
        setDaemonNotice(resolveErrorMessage(err, t("settings.keySwitchFailed", "Không thể chuyển khóa API đang dùng.")));
      } finally {
        setBusyKeyId(null);
      }
    },
    [refreshUsage, refreshVaultKeys, setDaemonNotice, t]
  );

  const deleteVaultKey = useCallback(
    async (key: VaultKeyDto) => {
      setBusyKeyId(key.id);
      setDaemonNotice(null);
      try {
        await apiWorkbenchSettings.deleteVaultKey(key.id);
        setVaultKeys((prev) => prev.filter((it) => it.id !== key.id));
        await refreshUsage();
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("cowok:settings-changed"));
      } catch (err) {
        setDaemonNotice(resolveErrorMessage(err, t("settings.keyDeleteFailed", "Không thể xóa khóa API.")));
      } finally {
        setBusyKeyId(null);
      }
    },
    [refreshUsage, setDaemonNotice, t]
  );

  return { vaultKeys, busyKeyId, refreshVaultKeys, toggleVaultKey, switchVaultKey, deleteVaultKey };
}

export function useApiKeyVerifier(
  refreshUsage: () => Promise<void>,
  vaultMode: "keychain" | "vault_0600" | "ram_only" = "vault_0600",
  onKeysChanged?: () => Promise<void>
) {
  const { t } = useTranslation();
  const [verifyStates, setVerifyStates] = useState<Record<string, ApiVerifyStatus>>({});

  const verifyEndpoint = async (
    provider: ApiBentoProviderId,
    endpointOrKey: string,
    optionalToken?: string,
    keyLabel?: string
  ): Promise<boolean> => {
    if (!endpointOrKey.trim()) {
      setVerifyStates((prev) => ({ ...prev, [provider]: { status: "error", message: t("settings.enterKeyOrEndpoint", "Vui lòng nhập Key hoặc Endpoint") } }));
      return false;
    }
    const apiKey = provider === "byos" ? (optionalToken ?? "").trim() : endpointOrKey.trim();
    const endpointUrl = provider === "byos" ? endpointOrKey.trim() : "";
    setVerifyStates((prev) => ({ ...prev, [provider]: { status: "verifying" } }));
    try {
      const result = await apiWorkbenchSettings.verifyProviderKey({ providerId: provider, apiKey, endpointUrl });
      if (result.valid && apiKey) {
        const trimmedLabel = keyLabel?.trim() || undefined;
        await apiWorkbenchSettings.upsertVaultKey({ providerId: provider, apiKey, vaultMode, ...(trimmedLabel ? { keyLabel: trimmedLabel } : {}) }).catch(() => null);
        await onKeysChanged?.();
      }
      setVerifyStates((prev) => ({
        ...prev,
        [provider]: { status: result.valid ? "success" : "error", message: result.message || (result.valid ? `OK (${result.status})` : "Verification failed") },
      }));
      if (result.valid) {
        await refreshUsage();
        return true;
      }
      return false;
    } catch (err) {
      setVerifyStates((prev) => ({
        ...prev,
        [provider]: { status: "error", message: resolveErrorMessage(err, t("settings.verifyTimeout", "Không thể kết nối tới Gateway")) },
      }));
      return false;
    }
  };

  return { verifyStates, verifyEndpoint };
}
