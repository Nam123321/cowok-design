// @story 16.6
// @implements AC-05, AC-06 (Extracted Usage & License Sub-Panes for Settings Application Group)
import React, { useEffect, useState } from "react";
import { apiDecision } from "../../api/decision";
import { inspectOfflineLicenseToken } from "../../api/offline-license-verifier";
import { apiPluginCenter } from "../../api/plugin-center";
import { useDoctorProvidersUsage } from "../../hooks/useDoctorProvidersUsage";
import { useFormatter } from "../../hooks/useFormatter";
import { useTranslation } from "../../hooks/useTranslation";
import type { ByosAccountDto, ByosFlagshipProviderId } from "../../lib/validations/decision";
import type { HarnessMetricsData } from "../../lib/validations/harness-telemetry";
import type { VerifiedLicenseSummary } from "../../lib/validations/settings-workspace";
import { ByosAccountsRightDrawer } from "../workbench/components/ByosAccountsRightDrawer";
import { SettingsProviderQuotaPanel } from "../workbench/components/SettingsProviderQuotaPanel";

const PINNED_VENDOR_LICENSE_PUBKEY =
  (typeof import.meta !== "undefined" && import.meta.env?.VITE_COWOK_LICENSE_PUBLIC_KEY?.trim()) || "";
const MS_PER_SEC = 1000;
const PCT_SCALE = 100;
const WEIGHT_SEMIBOLD = 600;
const LICENSE_TEXTAREA_ROWS = 3;

const CARD_STYLE: React.CSSProperties = {
  padding: "16px",
  borderRadius: "var(--radius-sm)",
  border: "1px solid var(--border-subtle)",
  backgroundColor: "var(--bg-surface)",
  display: "flex",
  flexDirection: "column",
  gap: "12px",
};

const INPUT_STYLE: React.CSSProperties = {
  width: "100%",
  padding: "8px 10px",
  fontSize: "11.5px",
  fontFamily: "var(--font-mono)",
  borderRadius: "var(--radius-xs)",
  backgroundColor: "var(--bg-workspace)",
  color: "var(--text-primary)",
  border: "1px solid var(--border-default)",
  boxSizing: "border-box",
};

function resolveErrorNotice(err: unknown, fallback: string): string {
  return err instanceof Error && err.message.trim() ? err.message : fallback;
}

const UsageHarnessCard: React.FC<{ metrics: HarnessMetricsData | null; offline: boolean; locale: string }> = ({
  metrics,
  offline,
  locale,
}) => {
  const { t } = useTranslation();
  const fmt = useFormatter({ locale });
  const tiles = [
    { label: t("settings.metricTotalEvents", "Tổng sự kiện"), val: fmt.formatNumber(metrics?.summary.totalEvents ?? 0) },
    { label: t("settings.metricFirstTryHit", "First-Try Hit Rate"), val: `${Math.round((metrics?.summary.firstTryHitRate ?? 0) * PCT_SCALE)}%` },
    { label: t("settings.metricCacheHit", "Cache Hit Ratio"), val: `${Math.round((metrics?.summary.cacheHitRatio ?? 0) * PCT_SCALE)}%` },
    { label: t("settings.metricLatencyP50", "P50 Latency"), val: `${fmt.formatNumber(metrics?.summary.p50LatencyMs ?? 0)} ms` },
  ];
  return (
    <div data-testid="settings-harness-observability-card" style={CARD_STYLE}>
      <div style={{ fontSize: "13px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{t("settings.harnessUsageTitle", "Tóm tắt Telemetry & Hiệu suất Harness Cục bộ")}</div>
      {offline && !metrics && <div style={{ fontSize: "11.5px", color: "var(--text-muted)" }}>{t("settings.harnessUsageOffline", "Chưa kết nối được dịch vụ telemetry cục bộ — hiển thị 0 lượt ghi nhận.")}</div>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "10px" }}>
        {tiles.map((tile) => (
          <div key={tile.label} style={{ padding: "10px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-workspace)", border: "1px solid var(--border-subtle)" }}>
            <div style={{ fontSize: "10.5px", color: "var(--text-muted)" }}>{tile.label}</div>
            <div style={{ fontSize: "15px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)", marginTop: "2px" }}>{tile.val}</div>
          </div>
        ))}
      </div>
    </div>
  );
};

function useInitialUsageMetrics(
  projectId: string,
  setByosAccounts: (accounts: ByosAccountDto[]) => void,
  setMetrics: (m: HarnessMetricsData) => void,
  setMetricsOffline: (offline: boolean) => void
) {
  useEffect(() => {
    let active = true;
    Promise.allSettled([
      apiDecision.listByosAccounts(),
      apiPluginCenter.getHarnessMetrics({ scope: "global", projectId }),
    ]).then(([byosRes, metricsRes]) => {
      if (!active) return;
      setByosAccounts(byosRes.status === "fulfilled" ? byosRes.value.data.accounts : []);
      if (metricsRes.status === "fulfilled") { setMetrics(metricsRes.value.data); setMetricsOffline(false); }
      else setMetricsOffline(true);
    });
    return () => { active = false; };
  }, [projectId, setByosAccounts, setMetrics, setMetricsOffline]);
}

function useUsageByosState(projectId: string) {
  const { t } = useTranslation();
  const doctor = useDoctorProvidersUsage(true);
  const [byosAccounts, setByosAccounts] = useState<ByosAccountDto[]>([]);
  const [metrics, setMetrics] = useState<HarnessMetricsData | null>(null);
  const [metricsOffline, setMetricsOffline] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerProviderId, setDrawerProviderId] = useState<ByosFlagshipProviderId>("claude");
  const [byosNotice, setByosNotice] = useState<string | null>(null);

  useInitialUsageMetrics(projectId, setByosAccounts, setMetrics, setMetricsOffline);

  const refreshUsageAndAccounts = async () => {
    const res = await apiDecision.listByosAccounts().catch(() => null);
    if (res?.data?.accounts) setByosAccounts(res.data.accounts);
    await doctor.refresh({ active: false, refreshUsage: true }).catch(() => undefined);
  };

  const runByosAction = async (action: () => Promise<{ data: { message: string } }>, fallbackErr: string) => {
    try { const res = await action(); setByosNotice(res.data.message); await refreshUsageAndAccounts(); }
    catch (err) { setByosNotice(resolveErrorNotice(err, fallbackErr)); }
  };

  return {
    doctor, byosAccounts, metrics, metricsOffline, drawerOpen, setDrawerOpen, drawerProviderId, byosNotice, refreshUsageAndAccounts,
    handleOpenAdd: (providerId?: ByosFlagshipProviderId) => { setDrawerProviderId(providerId ?? "claude"); setDrawerOpen(true); },
    handleSwitch: (providerId: ByosAccountDto["providerId"], accountId: string) =>
      runByosAction(() => apiDecision.switchByosAccount({ providerId, accountId }), t("byos.switchFailed", "Không thể chuyển tài khoản.")),
    handleRename: (accountId: string, accountLabel: string) =>
      runByosAction(() => apiDecision.updateByosAccount(accountId, { accountLabel }), t("byos.renameFailed", "Không thể đổi tên tài khoản.")),
    handleDisconnect: (accountId: string) =>
      runByosAction(() => apiDecision.disconnectByosAccount(accountId), t("byos.disconnectFailed", "Không thể ngắt kết nối tài khoản.")),
  };
}

export const UsageApplicationTab: React.FC<{ projectId: string; locale: string }> = ({ projectId, locale }) => {
  const u = useUsageByosState(projectId);
  return (
    <div data-testid="settings-pane-usage" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      {u.byosNotice && <div role="status" data-testid="usage-byos-notice" style={{ ...CARD_STYLE, padding: "8px 12px", fontSize: "11.5px", color: "var(--text-secondary)" }}>{u.byosNotice}</div>}
      <SettingsProviderQuotaPanel usageProviders={u.doctor.usageProviders} checkedAtMs={u.doctor.checkedAtEpochMs} loading={u.doctor.loading} onRefresh={() => { u.refreshUsageAndAccounts().catch(() => undefined); }} byosAccounts={u.byosAccounts} onOpenAddAccount={u.handleOpenAdd} onSwitchByosAccount={u.handleSwitch} onRenameByosAccount={u.handleRename} onDisconnectByosAccount={u.handleDisconnect} />
      <UsageHarnessCard metrics={u.metrics} offline={u.metricsOffline} locale={locale} />
      <ByosAccountsRightDrawer isOpen={u.drawerOpen} initialProviderId={u.drawerProviderId} accounts={u.byosAccounts} onClose={() => u.setDrawerOpen(false)} onRefreshAccounts={u.refreshUsageAndAccounts} onSwitchAccount={u.handleSwitch} onRenameAccount={u.handleRename} onDisconnectAccount={u.handleDisconnect} />
    </div>
  );
};

const LicensePlanCard: React.FC<{ locale: string; summary: VerifiedLicenseSummary | null; onClear: () => void }> = ({
  locale,
  summary,
  onClear,
}) => {
  const { t } = useTranslation();
  const fmt = useFormatter({ locale });
  return (
    <div style={CARD_STYLE}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px", flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: "13px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{t("settings.licensePlanTitle", "Gói Giấy phép & Tài khoản Tổ chức")}</div>
          <div style={{ fontSize: "11px", color: "var(--text-muted)" }}>{summary ? `${summary.orgName} • ${summary.licenseId}` : t("settings.licenseFreeDesc", "Phiên bản Community Local — Hỗ trợ kích hoạt Offline License Ed25519.")}</div>
        </div>
        <span data-testid="license-plan-badge" style={{ fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, padding: "4px 10px", borderRadius: "var(--radius-pill)", backgroundColor: summary ? "var(--state-success-soft)" : "var(--bg-subtle)", color: summary ? "var(--state-success)" : "var(--text-secondary)" }}>
          {summary ? `${summary.planTier} (VERIFIED)` : "FREE (LOCAL)"}
        </span>
      </div>
      {summary && (
        <div data-testid="license-verified-badge" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 10px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-workspace)", border: "1px solid var(--border-subtle)", fontSize: "11px", color: "var(--text-secondary)" }}>
          <span>{`${t("settings.licenseExpiresLabel", "Hiệu lực đến")}: ${summary.expiresAtMs ? fmt.formatDate(summary.expiresAtMs) : "—"}`}</span>
          <button type="button" data-testid="license-clear-btn" onClick={onClear} className="cowok-btn cowok-btn-ghost" style={{ fontSize: "11px", color: "var(--state-danger)", border: "none", background: "transparent", cursor: "pointer" }}>{t("settings.licenseDeactivateBtn", "Gỡ license")}</button>
        </div>
      )}
    </div>
  );
};

function resolveTrustedVendorLicenseKey(): string {
  return PINNED_VENDOR_LICENSE_PUBKEY;
}

async function verifyOfflineTokenFailClosed(
  tokenInput: string,
  t: (key: string, fallback: string) => string
): Promise<{ ok: true; summary: VerifiedLicenseSummary } | { ok: false; error: string }> {
  const trustedKey = resolveTrustedVendorLicenseKey();
  const result = await inspectOfflineLicenseToken(tokenInput, trustedKey);
  if (!result.validFormat || !result.signatureVerified || result.expired || !result.payload) {
    const reason = result.reason || "INVALID_LICENSE";
    const detail = reason === "MISSING_TRUSTED_PUBLIC_KEY"
      ? `${t("settings.licenseNoTrustedKeyNotice", "Chưa cấu hình khóa công khai chính thức của nhà phát hành (Fail-Closed)")} (${reason})`
      : reason;
    return { ok: false, error: `${t("settings.licenseRejectedPrefix", "Từ chối giấy phép (Fail-Closed)")}: ${detail}` };
  }
  return {
    ok: true,
    summary: {
      licenseId: result.payload.licenseId,
      orgName: result.payload.subjectOrg,
      planTier: result.payload.tier,
      expiresAtMs: result.payload.expiresAt * MS_PER_SEC,
      verifiedAtMs: Date.now(),
    },
  };
}

const LicenseVerifyCard: React.FC<{ onVerified: (s: VerifiedLicenseSummary) => void }> = ({ onVerified }) => {
  const { t } = useTranslation();
  const [tokenInput, setTokenInput] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleVerify = async () => {
    setVerifying(true);
    setErrorMsg(null);
    try {
      const outcome = await verifyOfflineTokenFailClosed(tokenInput, t);
      if (!outcome.ok) { setErrorMsg(outcome.error); return; }
      onVerified(outcome.summary);
      setTokenInput("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "LICENSE_VERIFICATION_ERROR");
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div style={CARD_STYLE}>
      <div style={{ fontSize: "12.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{t("settings.offlineLicenseTitle", "Kích hoạt Offline License (Ed25519 Fail-Closed)")}</div>
      <div data-testid="license-pinned-key-hint" style={{ fontSize: "11px", color: "var(--text-muted)" }}>
        {t("settings.licensePinnedKeyHint", "Xác thực bằng khóa công khai Ed25519 chính thức được ghim sẵn từ nhà phát hành.")}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <label htmlFor="license-token-input" style={{ fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>{t("settings.licenseTokenLabel", "Chuỗi Offline License (cwk_lic_v1...)")}</label>
        <textarea id="license-token-input" data-testid="license-token-input" rows={LICENSE_TEXTAREA_ROWS} value={tokenInput} onChange={(e) => setTokenInput(e.target.value)} placeholder="cwk_lic_v1...." style={{ ...INPUT_STYLE, resize: "vertical" }} />
      </div>
      {errorMsg && <div role="alert" data-testid="license-error-alert" style={{ padding: "8px 10px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--state-danger-soft)", border: "1px solid var(--state-danger)", color: "var(--state-danger)", fontSize: "11.5px" }}>{errorMsg}</div>}
      <div>
        <button type="button" data-testid="license-verify-btn" disabled={verifying} onClick={() => { handleVerify().catch(() => undefined); }} className="cowok-btn cowok-btn-primary" style={{ padding: "7px 14px", fontSize: "11.5px", fontWeight: WEIGHT_SEMIBOLD, borderRadius: "var(--radius-xs)", cursor: verifying ? "wait" : "pointer" }}>
          {verifying ? t("superadmin.common.loading", "Đang kiểm tra...") : t("settings.licenseVerifyBtn", "Xác thực & Kích hoạt License")}
        </button>
      </div>
    </div>
  );
};

export const LicenseApplicationTab: React.FC<{
  locale: string;
  summary: VerifiedLicenseSummary | null;
  onChange: (summary: VerifiedLicenseSummary | null) => void;
}> = ({ locale, summary, onChange }) => (
  <div data-testid="settings-pane-license" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
    <LicensePlanCard locale={locale} summary={summary} onClear={() => onChange(null)} />
    <LicenseVerifyCard onVerified={onChange} />
  </div>
);
