// @story 04.1, 04.2
// @implements AC-04 (Settings General & Models Pane Facade)
import React, { useEffect, useState } from "react";
import { apiSupport } from "../../../api/support";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { CowokSelect } from "../../../components/ui/CowokSelect";
import { useTenantAdvancedHudEnabled } from "../../../features/plugins/hooks/useHarnessTelemetry";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type { TelemetryPreferences } from "../../../lib/validations/support";
import { ModelsByosSection, type ModelsByosSectionProps } from "./SettingsModelsByosSection";
import type { ThemeMode } from "./WorkbenchTopNav";

export { ModelsByosSection, type ModelsByosSectionProps };

const WEIGHT_SEMIBOLD = 600;
const WEIGHT_NORMAL = 400;
const LINE_HEIGHT_COMPACT = 1.4;
const DISABLED_OPACITY = 0.6;
const WARN_ICON_SIZE = 12;

export const SUPPORTED_LOCALES = [
  { code: "vi-VN", label: "Tiếng Việt (vi-VN)" },
  { code: "en-US", label: "English (en-US)" },
  { code: "zh-CN", label: "简体中文 (zh-CN)" },
  { code: "ja-JP", label: "日本語 (ja-JP)" },
  { code: "ko-KR", label: "한국어 (ko-KR)" },
  { code: "fr-FR", label: "Français (fr-FR)" },
  { code: "es-ES", label: "Español (es-ES)" },
  { code: "pt-PT", label: "Português (pt-PT)" },
  { code: "it-IT", label: "Italiano (it-IT)" },
];

export const FONT_SIZES = [
  { value: "12px", labelKey: "settings.sizeCompact", fallback: "Thu gọn" },
  { value: "13px", labelKey: "settings.sizeDefault", fallback: "Mặc định" },
  { value: "14px", labelKey: "settings.sizeComfort", fallback: "Vừa vặn" },
  { value: "15px", labelKey: "settings.sizeLarge", fallback: "Lớn" },
];

export const THEME_OPTIONS: { id: ThemeMode; labelKey: string; defaultLabel: string }[] = [
  { id: "warm", labelKey: "settings.themeWarm", defaultLabel: "Warm Paper (Mặc định)" },
  { id: "dim", labelKey: "settings.themeDim", defaultLabel: "Focus Dim (Chống lóa)" },
  { id: "night", labelKey: "settings.themeNight", defaultLabel: "Night Workspace" },
  { id: "monochrome", labelKey: "settings.themeMonochrome", defaultLabel: "Monochrome Tối giản" },
];

export interface SettingsGeneralModelsPaneProps {
  selectedTab: "general" | "models";
  currentTheme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
  currentLocale: string;
  onLocaleChange: (locale: string) => void;
  currentFontSize: string;
  onFontSizeChange: (size: string) => void;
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
}

const choiceBtnStyle = (active: boolean): React.CSSProperties => ({
  padding: "8px 10px",
  fontSize: "11px",
  fontWeight: active ? WEIGHT_SEMIBOLD : WEIGHT_NORMAL,
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--border-subtle)",
  borderBottom: active ? "2px solid var(--action-primary)" : "1px solid var(--border-subtle)",
  backgroundColor: active ? "var(--bg-selected)" : "var(--bg-workspace)",
  color: "var(--text-primary)",
  cursor: "pointer",
});

function useTelemetryPrivacyState(locale: string) {
  const { t } = useTranslation(locale);
  const [prefs, setPrefs] = useState<TelemetryPreferences | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "offline">("loading");
  const [saving, setSaving] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoadState("loading");
    apiSupport
      .getTelemetryPreferences()
      .then((res) => { if (active) { setPrefs(res.data); setLoadState("ready"); } })
      .catch(() => { if (active) setLoadState("offline"); });
    return () => { active = false; };
  }, []);

  const isReady = loadState === "ready" && prefs !== null;
  const isEnabled = isReady && prefs.effectiveEnabled;
  const isLocked = Boolean(prefs?.envLocked);
  const isDisabled = !isReady || isLocked || saving;

  const handleToggle = async () => {
    if (isDisabled || !prefs) return;
    setSaving(true);
    setStatusNotice(null);
    try {
      const res = await apiSupport.updateTelemetryPreferences({ telemetryEnabled: !prefs.telemetryEnabled });
      setPrefs(res.data);
      setStatusNotice(
        res.data.effectiveEnabled
          ? t("support.telemetrySavedEnabled", "Đã bật gửi thống kê ẩn danh cải thiện sản phẩm.")
          : t("support.telemetrySavedDisabled", "Đã tắt hoàn toàn telemetry ra ngoài (0 kết nối).")
      );
    } catch (err) {
      setStatusNotice(
        err instanceof Error
          ? err.message
          : t("support.telemetrySaveFailed", "Không thể cập nhật thiết lập quyền riêng tư.")
      );
    } finally {
      setSaving(false);
    }
  };

  return { prefs, loadState, statusNotice, isEnabled, isLocked, isDisabled, handleToggle };
}

const TelemetryStatusDetails: React.FC<{
  locale: string;
  loadState: "loading" | "ready" | "offline";
  prefs: TelemetryPreferences | null;
  isLocked: boolean;
  statusNotice: string | null;
}> = ({ locale, loadState, prefs, isLocked, statusNotice }) => {
  const { t } = useTranslation(locale);
  const fmt = useFormatter({ locale });
  return (
    <>
      {loadState === "loading" && (
        <div data-testid="settings-telemetry-loading" style={{ fontSize: "10.5px", color: "var(--text-muted)" }}>
          {t("support.telemetryLoading", "Đang tải trạng thái quyền riêng tư từ daemon...")}
        </div>
      )}
      {loadState === "offline" && (
        <div data-testid="settings-telemetry-offline" style={{ fontSize: "10.5px", color: "var(--state-warning)" }}>
          {t("support.telemetryOffline", "Daemon đang ngoại tuyến — không thể đọc hoặc thay đổi thiết lập telemetry.")}
        </div>
      )}
      {isLocked && (
        <div
          data-testid="settings-telemetry-env-locked-badge"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "6px",
            padding: "4px 8px",
            borderRadius: "var(--radius-xs)",
            backgroundColor: "var(--state-warning-soft)",
            color: "var(--state-warning)",
            fontSize: "10.5px",
            fontWeight: WEIGHT_SEMIBOLD,
          }}
        >
          <BrandIcon name="warning" size={WARN_ICON_SIZE} color="currentColor" />
          <span>{`${t("support.telemetryEnvLocked", "Bị khóa tắt bởi biến môi trường")}: ${prefs?.lockedReason ?? "COWOK_TELEMETRY=0"}`}</span>
        </div>
      )}
      {prefs && (
        <div style={{ display: "flex", alignItems: "center", gap: "10px", fontSize: "10px", color: "var(--text-muted)", fontFamily: "var(--font-mono)" }}>
          <span>{`${t("support.installIdLabel", "Install ID")}: ${prefs.installId}`}</span>
          <span>•</span>
          <span>{`${t("support.outboxPendingLabel", "Hàng đợi chờ gửi")}: ${fmt.formatNumber(prefs.pendingOutboxCount)}`}</span>
        </div>
      )}
      {statusNotice && (
        <div role="status" data-testid="settings-telemetry-status" style={{ fontSize: "10.5px", color: "var(--text-secondary)" }}>
          {statusNotice}
        </div>
      )}
    </>
  );
};

const TenantAdvancedDiagnosticsRow: React.FC<{ locale: string }> = ({ locale }) => {
  const { t } = useTranslation(locale);
  const [enabled, setEnabled] = useTenantAdvancedHudEnabled();
  return (
    <div
      data-testid="settings-tenant-advanced-hud-card"
      style={{
        paddingTop: "8px",
        borderTop: "1px solid var(--border-subtle)",
        display: "flex",
        flexDirection: "column",
        gap: "6px",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
          <span style={{ fontSize: "11.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>
            {t("harnessTelemetry.settingsAdvancedTitle", "Chẩn đoán KV-Cache & FinOps nâng cao")}
          </span>
          <span style={{ fontSize: "10.5px", color: "var(--text-muted)", lineHeight: LINE_HEIGHT_COMPACT }}>
            {t("harnessTelemetry.settingsAdvancedDesc", "Bật bảng phân tích KV-Cache, nguyên nhân mất Cache và ước tính chi phí FinOps trong mục Hiệu suất & Chi phí của Cài đặt.")}
          </span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label={t("harnessTelemetry.settingsAdvancedToggleAria", "Bật hoặc tắt chẩn đoán KV-Cache nâng cao")}
          data-testid="settings-tenant-advanced-hud-toggle"
          onClick={() => setEnabled(!enabled)}
          style={{
            flexShrink: 0,
            minWidth: "42px",
            height: "24px",
            padding: "2px",
            borderRadius: "var(--radius-pill)",
            border: "1px solid var(--border-default)",
            backgroundColor: enabled ? "var(--action-primary)" : "var(--bg-subtle)",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: enabled ? "flex-end" : "flex-start",
            cursor: "pointer",
          }}
        >
          <span style={{ width: "18px", height: "18px", borderRadius: "50%", backgroundColor: enabled ? "var(--action-primary-fg)" : "var(--text-muted)", display: "inline-block" }} />
        </button>
      </div>
      <a
        href="/settings?tab=observability&sub=session"
        data-testid="settings-open-observability-link"
        style={{ fontSize: "10.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--action-primary)", textDecoration: "none", alignSelf: "flex-start" }}
      >
        {t("harnessTelemetry.settingsOpenObservability", "Mở Hiệu suất & Chi phí →")}
      </a>
    </div>
  );
};

export const TelemetryPrivacyCard: React.FC<{ locale: string }> = ({ locale }) => {
  const { t } = useTranslation(locale);
  const st = useTelemetryPrivacyState(locale);
  return (
    <div
      data-testid="settings-telemetry-privacy-card"
      style={{
        padding: "10px 12px",
        borderRadius: "var(--radius-sm)",
        border: "1px solid var(--border-subtle)",
        backgroundColor: "var(--bg-workspace)",
        display: "flex",
        flexDirection: "column",
        gap: "8px",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
          <span style={{ fontSize: "11.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>
            {t("support.privacySectionTitle", "Quyền riêng tư & Telemetry")}
          </span>
          <span style={{ fontSize: "10.5px", color: "var(--text-muted)", lineHeight: LINE_HEIGHT_COMPACT }}>
            {t("support.privacySectionDesc", "Chia sẻ sự kiện kích hoạt ẩn danh giúp cải thiện cowok-design. Tự động xóa API key, mật khẩu và đường dẫn cá nhân.")}
          </span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={st.isEnabled}
          aria-busy={st.loadState === "loading"}
          aria-label={t("support.privacyToggleAria", "Bật hoặc tắt gửi telemetry ẩn danh")}
          data-testid="settings-telemetry-optin-toggle"
          disabled={st.isDisabled}
          onClick={() => { st.handleToggle().catch(() => undefined); }}
          style={{
            flexShrink: 0,
            minWidth: "42px",
            height: "24px",
            padding: "2px",
            borderRadius: "var(--radius-pill)",
            border: "1px solid var(--border-default)",
            backgroundColor: st.isEnabled ? "var(--action-primary)" : "var(--bg-subtle)",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: st.isEnabled ? "flex-end" : "flex-start",
            cursor: st.isDisabled ? "not-allowed" : "pointer",
            opacity: st.isDisabled ? DISABLED_OPACITY : 1,
          }}
        >
          <span style={{ width: "18px", height: "18px", borderRadius: "50%", backgroundColor: st.isEnabled ? "var(--action-primary-fg)" : "var(--text-muted)", display: "inline-block" }} />
        </button>
      </div>
      <TelemetryStatusDetails locale={locale} loadState={st.loadState} prefs={st.prefs} isLocked={st.isLocked} statusNotice={st.statusNotice} />
      <TenantAdvancedDiagnosticsRow locale={locale} />
    </div>
  );
};

const GeneralAppearanceSection: React.FC<
  Pick<
    SettingsGeneralModelsPaneProps,
    "currentTheme" | "onThemeChange" | "currentLocale" | "onLocaleChange" | "currentFontSize" | "onFontSizeChange"
  >
> = (p) => {
  const { t } = useTranslation();
  return (
    <>
      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <label style={{ fontSize: "11.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>
          {t("settings.themeLabel", "Giao diện")}
        </label>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: "8px" }}>
          {THEME_OPTIONS.map((th) => (
            <button key={th.id} type="button" onClick={() => p.onThemeChange(th.id)} style={{ ...choiceBtnStyle(p.currentTheme === th.id), textAlign: "left" }}>
              {t(th.labelKey, th.defaultLabel)}
            </button>
          ))}
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <label htmlFor="settings-locale-select" style={{ fontSize: "11.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>
          {t("settings.localeLabel", "Ngôn ngữ")}
        </label>
        <CowokSelect id="settings-locale-select" testId="settings-locale-select" ariaLabel={t("settings.localeLabel", "Ngôn ngữ")} value={p.currentLocale} onChange={p.onLocaleChange} options={SUPPORTED_LOCALES.map((loc) => ({ value: loc.code, label: loc.label }))} />
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <label style={{ fontSize: "11.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>
          {t("settings.fontSizeLabel", "Cỡ chữ toàn cục")}
        </label>
        <div style={{ display: "flex", gap: "6px" }}>
          {FONT_SIZES.map((sz) => (
            <button key={sz.value} type="button" aria-label={`${sz.value} — ${t(sz.labelKey, sz.fallback)}`} onClick={() => p.onFontSizeChange(sz.value)} style={{ ...choiceBtnStyle(p.currentFontSize === sz.value), flex: 1, padding: "6px 8px" }}>
              {sz.value}
            </button>
          ))}
        </div>
      </div>
      <TelemetryPrivacyCard locale={p.currentLocale} />
    </>
  );
};

export const SettingsGeneralModelsPane: React.FC<SettingsGeneralModelsPaneProps> = (props) =>
  props.selectedTab === "general" ? <GeneralAppearanceSection {...props} /> : <ModelsByosSection {...props} />;
