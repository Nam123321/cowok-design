// @story 16.6
// @implements AC-01, AC-05, AC-06 (APPLICATION Group Sub-Panes: MCP, Privacy, Usage, License, Updates)
import React, { useEffect, useState } from "react";
import { apiDecision } from "../../api/decision";
import { apiDistributionClient } from "../../api/distribution-client";
import { apiPluginCenter } from "../../api/plugin-center";
import { apiSupport } from "../../api/support";
import { apiWorkbenchSettings } from "../../api/workbench-settings";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { ContextMeterWidget } from "../../features/context-meter/ContextMeterWidget";
import { useTranslation } from "../../hooks/useTranslation";
import type { SignedLatestReleaseManifest } from "../../lib/validations/distribution-ops";
import type {
  LicenseSubTabId,
  ObservabilitySubTabId,
  SettingsSubTabId,
  SupportSubTabId,
  UpdateChannel,
  VerifiedLicenseSummary,
} from "../../lib/validations/settings-workspace";
import { loadPersistedSettings, WORKBENCH_SETTINGS_STORAGE_KEY } from "../../utils/workbench-settings-storage";
import { TelemetryPrivacyCard } from "../workbench/components/SettingsGeneralModelsPane";
import { SettingsRuntimeSummaryBento } from "../workbench/components/SettingsRuntimeSummaryBento";
import type { useSettingsDialogState } from "../workbench/hooks/useSettingsModalState";
import { normalizeVaultMode } from "./SettingsFooterActions";
import { SettingsObservabilityPane } from "./SettingsObservabilityPane";
import { LicenseApplicationTab } from "./SettingsUsageLicensePanes";
import { SupportSubmitForm, type SupportTicketDraft } from "../../features/support/SupportRequestDrawer";
import { SupportTicketListPane, formatSupportErrorMessage } from "../../features/support/SupportTicketListPane";
import { DEFAULT_SUPPORT_TICKETS_LIMIT, type LocalSupportTicket } from "../../lib/validations/support";

export interface SettingsApplicationPanesProps {
  activeTab: "observability" | "privacy" | "license" | "support";
  activeSubTab: SettingsSubTabId | null;
  projectId: string;
  activeSessionId?: string;
  currentLocale: string;
  updateChannel: UpdateChannel;
  onUpdateChannelChange: (channel: UpdateChannel) => void;
  verifiedLicenseSummary: VerifiedLicenseSummary | null;
  onVerifiedLicenseChange: (summary: VerifiedLicenseSummary | null) => void;
  dialogState: ReturnType<typeof useSettingsDialogState>;
  onResetLocalPrefs: () => void;
}

const APP_VERSION =
  (typeof import.meta !== "undefined" && import.meta.env?.VITE_APP_VERSION?.trim()) || "dev";
const WEIGHT_SEMIBOLD = 600;
const WEIGHT_NORMAL = 400;
const ICON_SIZE_SM = 12;

const CARD_STYLE: React.CSSProperties = {
  padding: "16px",
  borderRadius: "var(--radius-sm)",
  border: "1px solid var(--border-subtle)",
  backgroundColor: "var(--bg-surface)",
  display: "flex",
  flexDirection: "column",
  gap: "12px",
};

function triggerJsonFileDownload(filename: string, data: unknown) {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function resolveErrorNotice(err: unknown, fallback: string): string {
  return err instanceof Error && err.message.trim() ? err.message : fallback;
}

const PrivacyAirgapCard: React.FC = () => {
  const { t } = useTranslation();
  const [airgapStatus, setAirgapStatus] = useState({ airgapped: false, localOnly: true });

  useEffect(() => {
    let active = true;
    Promise.allSettled([apiSupport.getTelemetryPreferences(), apiDecision.getDecisionConfig()]).then(
      ([telRes, decRes]) => {
        if (!active) return;
        const airgapped = telRes.status === "fulfilled" ? Boolean(telRes.value.data.airgapped) : false;
        const localOnly = decRes.status === "fulfilled" ? decRes.value.data.decisionMode === "local_only" : true;
        setAirgapStatus({ airgapped, localOnly });
      }
    );
    return () => { active = false; };
  }, []);

  return (
    <div data-testid="settings-airgap-status-card" style={CARD_STYLE}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: "12.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{t("settings.airgapCardTitle", "Chế độ Cô lập Mạng & Local-Only")}</div>
          <div style={{ fontSize: "11px", color: "var(--text-muted)" }}>{t("settings.airgapCardDesc", "Kiểm soát việc giữ 100% quyết định & suy luận trên máy cục bộ (COWOK_AIRGAPPED / local_only).")}</div>
        </div>
        <div style={{ display: "flex", gap: "6px" }}>
          <span data-testid="settings-airgap-badge" style={{ fontSize: "10.5px", fontWeight: WEIGHT_SEMIBOLD, padding: "3px 8px", borderRadius: "var(--radius-pill)", backgroundColor: airgapStatus.airgapped ? "var(--state-warning-soft)" : "var(--bg-subtle)", color: airgapStatus.airgapped ? "var(--state-warning)" : "var(--text-secondary)" }}>
            {airgapStatus.airgapped ? "COWOK_AIRGAPPED" : t("settings.networkStandardBadge", "Standard Loopback")}
          </span>
          <span data-testid="settings-localonly-badge" style={{ fontSize: "10.5px", fontWeight: WEIGHT_SEMIBOLD, padding: "3px 8px", borderRadius: "var(--radius-pill)", backgroundColor: airgapStatus.localOnly ? "var(--state-success-soft)" : "var(--bg-subtle)", color: airgapStatus.localOnly ? "var(--state-success)" : "var(--text-secondary)" }}>
            {airgapStatus.localOnly ? "local_only" : "third_party_allowed"}
          </span>
        </div>
      </div>
    </div>
  );
};

const PrivacyLocalDataCard: React.FC<{ notice: string | null; onReset: () => void }> = ({ notice, onReset }) => {
  const { t } = useTranslation();
  return (
    <div style={CARD_STYLE}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px", flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: "12.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{t("settings.localDataTitle", "Quản lý Dữ liệu Cục bộ")}</div>
          <div style={{ fontSize: "11px", color: "var(--text-muted)" }}>{t("settings.localDataDesc", "Xuất tùy chọn không chứa khóa bí mật hoặc đặt lại thiết lập giao diện trên trình duyệt.")}</div>
        </div>
        <div style={{ display: "flex", gap: "8px" }}>
          <button type="button" data-testid="settings-export-prefs-btn" onClick={() => triggerJsonFileDownload("cowok-settings-prefs.json", loadPersistedSettings())} className="cowok-btn cowok-btn-secondary" style={{ padding: "6px 10px", fontSize: "11px", borderRadius: "var(--radius-xs)", cursor: "pointer" }}>{t("settings.exportLocalPrefsBtn", "Xuất cấu hình JSON")}</button>
          <button type="button" data-testid="settings-reset-local-btn" onClick={onReset} className="cowok-btn cowok-btn-secondary" style={{ padding: "6px 10px", fontSize: "11px", borderRadius: "var(--radius-xs)", cursor: "pointer", color: "var(--state-danger)" }}>{t("settings.resetLocalPrefsBtn", "Đặt lại mặc định")}</button>
        </div>
      </div>
      {notice && <div role="status" data-testid="settings-privacy-notice" style={{ fontSize: "11px", color: "var(--text-secondary)" }}>{notice}</div>}
    </div>
  );
};

async function persistPermissionPreservingProvider(
  s: ReturnType<typeof useSettingsDialogState>,
  nextPerm: string
): Promise<void> {
  const existingRows = await apiWorkbenchSettings
    .listAgentSettings()
    .catch((): Awaited<ReturnType<typeof apiWorkbenchSettings.listAgentSettings>> => []);
  const existing = existingRows.find((r) => r.isDefault) || existingRows[0];
  const cleanModel = s.defaultModel && s.defaultModel !== "cowok-swarm" ? s.defaultModel : "auto";
  const prefix = cleanModel.includes(":") ? cleanModel.split(":")[0] : cleanModel;
  await apiWorkbenchSettings.upsertAgentSetting({
    providerId: existing?.providerId || prefix || "auto",
    modelId: existing?.modelId || cleanModel,
    endpointUrl: existing?.endpointUrl ?? (s.byosEndpoint || ""),
    credentialRef: existing?.credentialRef || "",
    status: existing?.status || "configured",
    permissionMode: nextPerm,
    vaultMode: normalizeVaultMode(s.vaultMode),
    isDefault: true,
  });
}

const PrivacyApplicationTab: React.FC<{
  locale: string;
  dialogState: ReturnType<typeof useSettingsDialogState>;
  onResetLocalPrefs: () => void;
}> = ({ locale, dialogState: s, onResetLocalPrefs }) => {
  const { t } = useTranslation();
  const [privacyNotice, setPrivacyNotice] = useState<string | null>(null);
  const offlineFallback = t("settings.daemonSyncWarning", "Daemon đang ngoại tuyến — giữ cấu hình trong phiên.");

  const handleVaultModeChange = async (nextVault: string) => {
    const prevVault = s.vaultMode;
    s.setVaultMode(nextVault);
    try {
      await apiWorkbenchSettings.updateVaultConfig({ vaultMode: normalizeVaultMode(nextVault) });
      setPrivacyNotice(t("settings.runtimeSavedNotice", "Đã đồng bộ Vault & quyền Runtime lên daemon."));
    } catch (err) {
      s.setVaultMode(prevVault);
      setPrivacyNotice(resolveErrorNotice(err, offlineFallback));
    }
  };

  const handlePermissionChange = async (nextPerm: string) => {
    const prevPerm = s.permissionMode;
    s.setPermissionMode(nextPerm);
    try {
      await persistPermissionPreservingProvider(s, nextPerm);
      setPrivacyNotice(t("settings.runtimeSavedNotice", "Đã đồng bộ Vault & quyền Runtime lên daemon."));
    } catch (err) {
      s.setPermissionMode(prevPerm);
      setPrivacyNotice(resolveErrorNotice(err, offlineFallback));
    }
  };

  const handleResetLocal = () => {
    try { window.localStorage.removeItem(WORKBENCH_SETTINGS_STORAGE_KEY); } catch { /* ignore */ }
    onResetLocalPrefs();
    setPrivacyNotice(t("settings.localResetSuccess", "Đã đặt lại cấu hình giao diện cục bộ về mặc định."));
  };

  return (
    <div data-testid="settings-pane-privacy" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <SettingsRuntimeSummaryBento
        storageMode={s.vaultMode}
        permissionLevel={s.permissionMode}
        onChangeStorageMode={(mode) => { handleVaultModeChange(mode).catch(() => undefined); }}
        onChangePermissionLevel={(lvl) => { handlePermissionChange(lvl).catch(() => undefined); }}
      />
      <TelemetryPrivacyCard locale={locale} />
      <PrivacyAirgapCard />
      <PrivacyLocalDataCard notice={privacyNotice} onReset={handleResetLocal} />
    </div>
  );
};

function buildSanitizedOfflinePrefs(updateChannel: UpdateChannel) {
  const loaded = loadPersistedSettings();
  return {
    theme: loaded.theme ?? "warm",
    locale: loaded.locale ?? "vi-VN",
    fontSize: loaded.fontSize ?? "13px",
    uiDensity: loaded.uiDensity ?? "comfortable",
    updateChannel: loaded.updateChannel ?? updateChannel,
  };
}

async function fetchManifestForChannel(updateChannel: UpdateChannel): Promise<SignedLatestReleaseManifest> {
  try {
    return await apiDistributionClient.getLatestReleaseManifest(updateChannel);
  } catch (err) {
    const isChannelMismatch = err instanceof Error && err.message.toLowerCase().includes("channel");
    if (!isChannelMismatch) throw err;
    return apiDistributionClient.getLatestReleaseManifest("desktop", `track:${updateChannel}`);
  }
}

const UpdatesChannelCard: React.FC<{
  updateChannel: UpdateChannel;
  onUpdateChannelChange: (c: UpdateChannel) => void;
}> = ({ updateChannel, onUpdateChannelChange }) => {
  const { t } = useTranslation();
  const [manifest, setManifest] = useState<SignedLatestReleaseManifest | null>(null);
  const [updateNotice, setUpdateNotice] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const channels: UpdateChannel[] = ["stable", "beta", "canary"];

  useEffect(() => { setManifest(null); setUpdateNotice(null); }, [updateChannel]);

  const handleCheckUpdates = async () => {
    setCheckingUpdate(true);
    setUpdateNotice(null);
    try { setManifest(await fetchManifestForChannel(updateChannel)); }
    catch { setManifest(null); setUpdateNotice(t("settings.updatesOfflineFallback", "Không thể kết nối máy chủ phát hành (Offline / Airgap) — đang dùng bản cài đặt hiện tại.")); }
    finally { setCheckingUpdate(false); }
  };

  return (
    <div style={CARD_STYLE}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
        <div>
          <div style={{ fontSize: "13px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{`cowok-design v${APP_VERSION}`}</div>
          <div style={{ fontSize: "11px", color: "var(--text-muted)" }}>{t("settings.updateChannelLabel", "Kênh cập nhật phát hành")}</div>
        </div>
        <div style={{ display: "flex", gap: "6px" }}>
          {channels.map((ch) => (
            <button key={ch} type="button" data-testid={`updates-channel-${ch}`} onClick={() => onUpdateChannelChange(ch)} style={{ padding: "5px 10px", fontSize: "11px", fontWeight: updateChannel === ch ? WEIGHT_SEMIBOLD : WEIGHT_NORMAL, borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: updateChannel === ch ? "var(--bg-selected)" : "var(--bg-workspace)", color: "var(--text-primary)", cursor: "pointer" }}>{ch.toUpperCase()}</button>
          ))}
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
        <button type="button" data-testid="updates-check-btn" disabled={checkingUpdate} onClick={() => { handleCheckUpdates().catch(() => undefined); }} className="cowok-btn cowok-btn-primary" style={{ padding: "6px 12px", fontSize: "11.5px", fontWeight: WEIGHT_SEMIBOLD, borderRadius: "var(--radius-xs)", cursor: checkingUpdate ? "wait" : "pointer" }}>
          <BrandIcon name="refresh-cw" size={ICON_SIZE_SM} color="currentColor" style={{ marginRight: "6px" }} />
          <span>{checkingUpdate ? t("superadmin.common.loading", "Đang kiểm tra...") : t("settings.checkUpdatesBtn", "Kiểm tra cập nhật")}</span>
        </button>
        {manifest && <span data-testid="updates-manifest-badge" style={{ fontSize: "11.5px", color: "var(--state-success)", fontWeight: WEIGHT_SEMIBOLD }}>{`Latest: ${manifest.payload.version} (${manifest.payload.channel})`}</span>}
      </div>
      {updateNotice && <div role="status" data-testid="updates-offline-notice" style={{ fontSize: "11.5px", color: "var(--state-warning)" }}>{updateNotice}</div>}
    </div>
  );
};

const DiagnosticsBundleCard: React.FC<{ projectId: string; updateChannel: UpdateChannel }> = ({
  projectId,
  updateChannel,
}) => {
  const { t } = useTranslation();
  const [doctorSummary, setDoctorSummary] = useState<string | null>(null);
  const [bundleNotice, setBundleNotice] = useState<string | null>(null);

  const handleRunDoctor = async () => {
    try {
      const scan = await apiWorkbenchSettings.scanDoctor();
      const readyCount = scan.clis.filter((c) => c.status === "ready").length;
      setDoctorSummary(t("settings.doctorSummaryText", "Doctor CLI: {{ready}}/{{total}} công cụ sẵn sàng.", { ready: readyCount, total: scan.clis.length }));
    } catch {
      setDoctorSummary(t("settings.doctorOfflineText", "Doctor Daemon đang ngoại tuyến."));
    }
  };

  const handleExportSupportBundle = async () => {
    try {
      const preview = await apiPluginCenter.previewSanitizedDiagnosticTicket({ projectId });
      triggerJsonFileDownload("cowok-support-diagnostics.json", preview.data);
      setBundleNotice(t("settings.bundleExportedSuccess", "Đã xuất Support Telemetry JSON sạch PII."));
    } catch {
      triggerJsonFileDownload("cowok-support-diagnostics.json", { appVersion: APP_VERSION, channel: updateChannel, prefs: buildSanitizedOfflinePrefs(updateChannel), exportedAt: new Date().toISOString(), sanitized: true });
      setBundleNotice(t("settings.bundleExportedLocalFallback", "Đã xuất gói chẩn đoán cục bộ sạch PII."));
    }
  };

  return (
    <div style={CARD_STYLE}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
        <div style={{ fontSize: "12.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{t("settings.diagnosticsTitle", "Chẩn đoán Hệ thống & Support Bundle")}</div>
        <ContextMeterWidget projectId={projectId} />
      </div>
      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
        <button type="button" data-testid="diagnostics-doctor-btn" onClick={() => { handleRunDoctor().catch(() => undefined); }} className="cowok-btn cowok-btn-secondary" style={{ padding: "6px 12px", fontSize: "11.5px", borderRadius: "var(--radius-xs)", cursor: "pointer" }}>{t("settings.runDoctorBtn", "Chạy Doctor Healthcheck")}</button>
        <button type="button" data-testid="diagnostics-export-bundle-btn" onClick={() => { handleExportSupportBundle().catch(() => undefined); }} className="cowok-btn cowok-btn-secondary" style={{ padding: "6px 12px", fontSize: "11.5px", borderRadius: "var(--radius-xs)", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: "6px" }}>
          <BrandIcon name="download" size={ICON_SIZE_SM} color="currentColor" />
          <span>{t("settings.exportSupportBundleBtn", "Xuất Support Bundle sạch PII")}</span>
        </button>
      </div>
      {doctorSummary && <div data-testid="diagnostics-doctor-summary" style={{ fontSize: "11.5px", color: "var(--text-secondary)" }}>{doctorSummary}</div>}
      {bundleNotice && <div data-testid="diagnostics-bundle-notice" style={{ fontSize: "11.5px", color: "var(--state-success)" }}>{bundleNotice}</div>}
    </div>
  );
};

const UpdatesApplicationTab: React.FC<{ projectId: string; updateChannel: UpdateChannel; onUpdateChannelChange: (c: UpdateChannel) => void }> = ({
  projectId,
  updateChannel,
  onUpdateChannelChange,
}) => (
  <div data-testid="settings-pane-updates" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
    <UpdatesChannelCard updateChannel={updateChannel} onUpdateChannelChange={onUpdateChannelChange} />
    <DiagnosticsBundleCard projectId={projectId} updateChannel={updateChannel} />
  </div>
);

function useSupportTicketController(locale: string) {
  const { t } = useTranslation(locale);
  const [tickets, setTickets] = useState<LocalSupportTicket[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitNotice, setSubmitNotice] = useState<string | null>(null);

  const loadTickets = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const resp = await apiSupport.listSupportTickets(DEFAULT_SUPPORT_TICKETS_LIMIT);
      setTickets(resp.data.tickets);
    } catch (err) {
      setLoadError(formatSupportErrorMessage(err, t));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTickets();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSubmit = async (draft: SupportTicketDraft): Promise<boolean> => {
    setIsSubmitting(true);
    setSubmitNotice(null);
    try {
      const resp = await apiSupport.createSupportTicket({
        ...draft, channel: "desktop", locale, recentErrorCodes: [], activeSkills: ["design-craft"],
      });
      setTickets((prev) => [resp.data, ...prev.filter((item) => item.id !== resp.data.id)]);
      setSubmitNotice(`${t("support.submitSuccessPrefix", "Đã gửi yêu cầu thành công")} (${resp.data.ticketCode})`);
      return true;
    } catch (err) {
      setSubmitNotice(formatSupportErrorMessage(err, t));
      return false;
    } finally {
      setIsSubmitting(false);
    }
  };

  return { t, tickets, loading, loadError, isSubmitting, submitNotice, loadTickets, handleSubmit };
}

const SupportApplicationTab: React.FC<{ locale: string; activeSubTab: SupportSubTabId }> = ({
  locale,
  activeSubTab,
}) => {
  const { t, tickets, loading, loadError, isSubmitting, submitNotice, loadTickets, handleSubmit } =
    useSupportTicketController(locale);

  return (
    <div data-testid="settings-pane-support" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      {activeSubTab === "history" ? (
        <div style={CARD_STYLE}>
          <SupportTicketListPane locale={locale} tickets={tickets} loading={loading} loadError={loadError} onRefresh={() => void loadTickets()} />
        </div>
      ) : (
        <div style={CARD_STYLE}>
          <div style={{ fontSize: "13px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>
            {t("support.tabSubmit", "Gửi phản hồi")}
          </div>
          {submitNotice && (
            <div role="status" data-testid="settings-support-submit-notice" style={{ padding: "8px 10px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-subtle)", fontSize: "11.5px", color: "var(--text-primary)" }}>
              {submitNotice}
            </div>
          )}
          <SupportSubmitForm locale={locale} activeSkills={["design-craft"]} recentErrorCodes={[]} isSubmitting={isSubmitting} onSubmit={handleSubmit} />
        </div>
      )}
    </div>
  );
};

export const SettingsApplicationPanes: React.FC<SettingsApplicationPanesProps> = (p) => {
  switch (p.activeTab) {
    case "observability":
      return (
        <SettingsObservabilityPane
          projectId={p.projectId}
          activeSessionId={p.activeSessionId}
          activeSubTab={(p.activeSubTab || "overview") as ObservabilitySubTabId}
        />
      );
    case "privacy":
      return <PrivacyApplicationTab locale={p.currentLocale} dialogState={p.dialogState} onResetLocalPrefs={p.onResetLocalPrefs} />;
    case "license": {
      const sub = (p.activeSubTab || "license") as LicenseSubTabId;
      if (sub === "updates") {
        return <UpdatesApplicationTab projectId={p.projectId} updateChannel={p.updateChannel} onUpdateChannelChange={p.onUpdateChannelChange} />;
      }
      return <LicenseApplicationTab locale={p.currentLocale} summary={p.verifiedLicenseSummary} onChange={p.onVerifiedLicenseChange} />;
    }
    case "support":
      return <SupportApplicationTab locale={p.currentLocale} activeSubTab={(p.activeSubTab || "submit") as SupportSubTabId} />;
  }
};
