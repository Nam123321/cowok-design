// @story 16.6
// @implements AC-01, AC-02, AC-05 (Shared Settings Save Execution & Footer Action Bar)
import React from "react";
import { apiWorkbenchSettings } from "../../api/workbench-settings";
import { useTranslation } from "../../hooks/useTranslation";
import type { AgentSettingDto } from "../../lib/validations/workbench-settings";
import { savePersistedSettings } from "../../utils/workbench-settings-storage";
import type { ThemeMode } from "../workbench/components/WorkbenchTopNav";
import type { useSettingsDialogState } from "../workbench/hooks/useSettingsModalState";

const DISABLED_BTN_OPACITY = 0.7;
const SAVE_CLOSE_DELAY_MS = 260;
const WEIGHT_SEMIBOLD = 600;
const WEIGHT_MEDIUM = 500;

const VAULT_MODE_OPTIONS = new Set<"keychain" | "vault_0600" | "ram_only" | "ephemeral">([
  "keychain",
  "vault_0600",
  "ram_only",
  "ephemeral",
]);

export function normalizeVaultMode(raw: string): "keychain" | "vault_0600" | "ram_only" | "ephemeral" {
  return VAULT_MODE_OPTIONS.has(raw as "keychain")
    ? (raw as "keychain" | "vault_0600" | "ram_only" | "ephemeral")
    : "vault_0600";
}

function buildSavePayload(
  s: ReturnType<typeof useSettingsDialogState>,
  resolvedCredentialRef?: string,
  existingRow?: AgentSettingDto
) {
  const cleanModel = s.defaultModel && s.defaultModel !== "cowok-swarm" ? s.defaultModel : "auto";
  const providerPrefix = cleanModel.includes(":") ? cleanModel.split(":")[0] : cleanModel;
  return {
    providerId: providerPrefix || existingRow?.providerId || "auto",
    modelId: cleanModel,
    endpointUrl: s.byosEndpoint || "",
    credentialRef: resolvedCredentialRef || existingRow?.credentialRef || "",
    status: existingRow?.status || "configured",
    permissionMode: s.permissionMode || "auto_sandbox",
    vaultMode: normalizeVaultMode(s.vaultMode || "vault_0600"),
    onboardingDone: s.onboardingDone,
    isDefault: true,
  };
}

async function persistEphemeralKeysToVault(
  ephemeralKeys: ReturnType<typeof useSettingsDialogState>["ephemeralKeys"],
  vaultMode: "keychain" | "vault_0600" | "ram_only" | "ephemeral"
): Promise<string | undefined> {
  let primaryVaultRef: string | undefined;
  const entries = [
    { providerId: "gemini", secret: ephemeralKeys.gemini.trim() },
    { providerId: "anthropic", secret: ephemeralKeys.claude.trim() },
    { providerId: "openai", secret: ephemeralKeys.openai.trim() },
    { providerId: "openrouter", secret: (ephemeralKeys.openrouter ?? "").trim() },
    { providerId: "deepseek", secret: (ephemeralKeys.deepseek ?? "").trim() },
    { providerId: "byos", secret: ephemeralKeys.byosToken.trim() },
  ];
  for (const entry of entries) {
    if (!entry.secret) continue;
    const stored = await apiWorkbenchSettings.upsertVaultKey({
      providerId: entry.providerId,
      apiKey: entry.secret,
      vaultMode,
    });
    if (!primaryVaultRef && stored.vaultRef) primaryVaultRef = stored.vaultRef;
  }
  return primaryVaultRef;
}

export interface ExecuteSettingsSaveArgs {
  currentTheme: ThemeMode;
  currentLocale: string;
  currentFontSize: string;
  state: ReturnType<typeof useSettingsDialogState>;
  onSavedDone?: () => void;
  closeTimerRef?: React.MutableRefObject<ReturnType<typeof setTimeout> | null>;
}

export async function executeWorkspaceSettingsSave(args: ExecuteSettingsSaveArgs): Promise<void> {
  const { currentTheme, currentLocale, currentFontSize, state: s, onSavedDone, closeTimerRef } = args;
  if (s.isSaving) return;
  s.setIsSaving(true);
  savePersistedSettings({
    theme: currentTheme,
    locale: currentLocale,
    fontSize: currentFontSize,
    defaultModel: s.defaultModel,
    byosEndpoint: s.byosEndpoint,
  });
  const existingRows = await apiWorkbenchSettings.listAgentSettings().catch((): AgentSettingDto[] => []);
  const existingRow = existingRows.find((r) => r.isDefault) || existingRows[0];
  try {
    const resolvedVaultMode = normalizeVaultMode(s.vaultMode || "vault_0600");
    await apiWorkbenchSettings.updateVaultConfig({ vaultMode: resolvedVaultMode });
    const primaryVaultRef = await persistEphemeralKeysToVault(s.ephemeralKeys, resolvedVaultMode);
    await apiWorkbenchSettings.upsertAgentSetting(buildSavePayload(s, primaryVaultRef, existingRow));
    s.setSyncWarning(null);
    s.setSavedFeedback(true);
    if (onSavedDone) {
      if (closeTimerRef?.current) clearTimeout(closeTimerRef.current);
      const timer = setTimeout(() => {
        s.setSavedFeedback(false);
        onSavedDone();
      }, SAVE_CLOSE_DELAY_MS);
      if (closeTimerRef) closeTimerRef.current = timer;
    }
  } catch (err: unknown) {
    if (existingRow?.vaultMode) s.setVaultMode(existingRow.vaultMode);
    s.setSavedFeedback(false);
    s.setSyncWarning(err instanceof Error ? err.message : "save_daemon_failed");
  } finally {
    s.setIsSaving(false);
  }
}

export interface SettingsFooterActionsProps {
  savedFeedback: boolean;
  isSaving: boolean;
  syncWarning: string | null;
  showSaveButton: boolean;
  backLabel?: string;
  onBack?: () => void;
  onSave: () => void;
}

const FOOTER_BAR_STYLE: React.CSSProperties = {
  padding: "12px 24px",
  borderTop: "1px solid var(--border-subtle)",
  backgroundColor: "var(--bg-surface)",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "10px",
  flexWrap: "wrap",
};

const FooterStatusText: React.FC<{ savedFeedback: boolean; syncWarning: string | null }> = ({
  savedFeedback,
  syncWarning,
}) => {
  const { t } = useTranslation();
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "8px", minHeight: "20px" }}>
      <span data-testid="settings-saved-toast" style={{ fontSize: "12px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--state-success)" }}>
        {savedFeedback ? t("settings.savedConfirm", "Đã lưu cấu hình thành công") : ""}
      </span>
      {syncWarning && !savedFeedback && (
        <span data-testid="settings-sync-warning" style={{ fontSize: "11.5px", color: "var(--state-warning)" }}>
          {syncWarning === "save_daemon_failed" || syncWarning === "daemon_sync_failed"
            ? t("settings.daemonSyncWarning", "Không thể đồng bộ cấu hình với Rust daemon; đang dùng dữ liệu cục bộ.")
            : syncWarning}
        </span>
      )}
    </div>
  );
};

export const SettingsFooterActions: React.FC<SettingsFooterActionsProps> = (p) => {
  const { t } = useTranslation();
  const closeText = p.backLabel || t("settings.closeBtn", "Đóng");
  return (
    <div data-testid="settings-footer-actions" style={FOOTER_BAR_STYLE}>
      <FooterStatusText savedFeedback={p.savedFeedback} syncWarning={p.syncWarning} />
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        {p.onBack && (
          <button type="button" onClick={p.onBack} className="cowok-btn cowok-btn-secondary" style={{ padding: "7px 14px", fontSize: "12px", fontWeight: WEIGHT_MEDIUM, borderRadius: "var(--radius-xs)", cursor: "pointer" }}>
            {closeText}
          </button>
        )}
        {p.showSaveButton && (
          <button type="button" data-testid="settings-save-btn" disabled={p.isSaving} onClick={p.onSave} className="cowok-btn cowok-btn-primary" style={{ padding: "7px 16px", fontSize: "12px", fontWeight: WEIGHT_SEMIBOLD, borderRadius: "var(--radius-xs)", cursor: p.isSaving ? "wait" : "pointer", opacity: p.isSaving ? DISABLED_BTN_OPACITY : 1 }}>
            {t("settings.saveBtn", "Lưu thay đổi")}
          </button>
        )}
      </div>
    </div>
  );
};
