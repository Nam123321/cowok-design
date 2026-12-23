// @story 16.6, 19.1
// @implements AC-01, AC-02, AC-05 (STUDIO Group Sub-Panes: Agents, General, Appearance, Performance, Automations)
import React, { useState } from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { CowokSelect } from "../../components/ui/CowokSelect";
import { useTranslation } from "../../hooks/useTranslation";
import type {
  AiSubTabId,
  ExtensionsSubTabId,
  GeneralSubTabId,
  PerformancePrefs,
  SettingsSubTabId,
  SettingsTabId,
  UiDensity,
  VerifiedLicenseSummary,
} from "../../lib/validations/settings-workspace";
import {
  EXECUTION_TIMEOUT_DEFAULT_MINUTES,
  QC_CONCURRENCY_MAX,
  QC_CONCURRENCY_MIN,
} from "../../lib/validations/settings-workspace";
import {
  loadPersistedSettings,
  savePersistedSettings,
  type DefaultExportFormat,
} from "../../utils/workbench-settings-storage";
import {
  FONT_SIZES,
  ModelsByosSection,
  SUPPORTED_LOCALES,
  THEME_OPTIONS,
} from "../workbench/components/SettingsGeneralModelsPane";
import type { ThemeMode } from "../workbench/components/WorkbenchTopNav";
import type { useSettingsDialogState } from "../workbench/hooks/useSettingsModalState";
import { AccountSettingsPane } from "./AccountSettingsPane";
import { SettingsExtensionsPane } from "./SettingsExtensionsPane";
import { UsageApplicationTab } from "./SettingsUsageLicensePanes";

export interface SettingsStudioPanesProps {
  activeTab: "general" | "ai" | "extensions";
  activeSubTab: SettingsSubTabId | null;
  projectId: string;
  currentTheme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
  currentLocale: string;
  onLocaleChange: (locale: string) => void;
  currentFontSize: string;
  onFontSizeChange: (size: string) => void;
  uiDensity: UiDensity;
  onUiDensityChange: (density: UiDensity) => void;
  performancePrefs: PerformancePrefs;
  onPerformancePrefsChange: (prefs: PerformancePrefs) => void;
  reasoningEffort?: string;
  onReasoningEffortChange?: (effort: string) => void;
  defaultExportFormat?: DefaultExportFormat;
  onDefaultExportFormatChange?: (format: DefaultExportFormat) => void;
  dialogState: ReturnType<typeof useSettingsDialogState>;
  onSelectTab: (tab: SettingsTabId, subTab?: SettingsSubTabId | null) => void;
  onVerifiedLicenseChange: (summary: VerifiedLicenseSummary | null) => void;
  initialLearnFilter?: "ALL" | "PROPOSED" | "ACCEPTED" | "REJECTED";
}

const WEIGHT_SEMIBOLD = 600;
const WEIGHT_NORMAL = 400;
const LINE_HEIGHT_COMPACT = 1.4;
const ICON_SIZE_SM = 12;
const QC_WORKER_COUNTS = Array.from(
  { length: QC_CONCURRENCY_MAX - QC_CONCURRENCY_MIN + 1 },
  (_, index) => QC_CONCURRENCY_MIN + index
);
const EXECUTION_TIMEOUT_OPTIONS_MIN = [5, 10, 15, 20, 30, 45, 60] as const;

const CARD_STYLE: React.CSSProperties = {
  padding: "16px",
  borderRadius: "var(--radius-sm)",
  border: "1px solid var(--border-subtle)",
  backgroundColor: "var(--bg-surface)",
  display: "flex",
  flexDirection: "column",
  gap: "12px",
};

const choiceBtnStyle = (active: boolean): React.CSSProperties => ({
  padding: "9px 12px",
  fontSize: "12px",
  fontWeight: active ? WEIGHT_SEMIBOLD : WEIGHT_NORMAL,
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--border-subtle)",
  borderBottom: active ? "2px solid var(--action-primary)" : "1px solid var(--border-subtle)",
  backgroundColor: active ? "var(--bg-selected)" : "var(--bg-workspace)",
  color: "var(--text-primary)",
  cursor: "pointer",
  textAlign: "left",
});

const SwitchRow: React.FC<{
  testId: string;
  title: string;
  description: string;
  checked: boolean;
  onToggle: (next: boolean) => void;
  disabled?: boolean;
  badge?: string;
  helperText?: string;
}> = ({ testId, title, description, checked, onToggle, disabled = false, badge, helperText }) => (
  <div
    style={{
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: "12px",
      padding: "10px 12px",
      borderRadius: "var(--radius-xs)",
      border: "1px solid var(--border-subtle)",
      backgroundColor: "var(--bg-workspace)",
      opacity: disabled ? 0.65 : 1,
    }}
  >
    <div style={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: 0, flex: 1 }}>
      <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
        <span style={{ fontSize: "12px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{title}</span>
        {badge && (
          <span
            data-testid={`${testId}-badge`}
            style={{
              fontSize: "10px",
              fontWeight: WEIGHT_SEMIBOLD,
              padding: "1px 6px",
              borderRadius: "var(--radius-pill)",
              border: "1px solid var(--border-default)",
              backgroundColor: "var(--bg-subtle)",
              color: "var(--text-secondary)",
            }}
          >
            {badge}
          </span>
        )}
      </div>
      <span style={{ fontSize: "11px", color: "var(--text-muted)", lineHeight: LINE_HEIGHT_COMPACT }}>{description}</span>
      {helperText && (
        <span data-testid={`${testId}-helper`} style={{ fontSize: "10.5px", color: "var(--text-secondary)", lineHeight: LINE_HEIGHT_COMPACT }}>
          {helperText}
        </span>
      )}
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-disabled={disabled ? "true" : undefined}
      aria-label={title}
      disabled={disabled}
      data-testid={testId}
      onClick={() => {
        if (disabled) return;
        onToggle(!checked);
      }}
      style={{
        flexShrink: 0,
        minWidth: "44px",
        minHeight: "44px",
        padding: 0,
        border: "none",
        background: "transparent",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        cursor: disabled ? "not-allowed" : "pointer",
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: "42px",
          height: "24px",
          padding: "2px",
          borderRadius: "var(--radius-pill)",
          border: "1px solid var(--border-default)",
          backgroundColor: checked ? "var(--action-primary)" : "var(--bg-subtle)",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: checked ? "flex-end" : "flex-start",
        }}
      >
        <span style={{ width: "18px", height: "18px", borderRadius: "50%", backgroundColor: checked ? "var(--action-primary-fg)" : "var(--text-muted)", display: "inline-block" }} />
      </span>
    </button>
  </div>
);

const WebResearchSettingsCard: React.FC<{
  prefs: PerformancePrefs;
  onChange: (next: PerformancePrefs) => void;
}> = ({ prefs, onChange }) => {
  const { t } = useTranslation();
  const webResearchEnabled = prefs.webResearchEnabled ?? true;
  const agyAllowWebSearch = webResearchEnabled && Boolean(prefs.agyAllowWebSearch);

  return (
    <div style={CARD_STYLE} data-testid="settings-card-web-research">
      <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
        <div style={{ fontSize: "13px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>
          {t("settings.webResearch.cardTitle", "Web Research & Search")}
        </div>
        <div style={{ fontSize: "11px", color: "var(--text-muted)", lineHeight: LINE_HEIGHT_COMPACT }}>
          {t(
            "settings.webResearch.cardSubtitle",
            "Control how Cowok fetches public docs and GitHub repos. Private networks and restricted ports are always blocked."
          )}
        </div>
      </div>

      <SwitchRow
        testId="toggle-web-research-enabled"
        title={t("settings.webResearch.enabledTitle", "Enable Web Research")}
        description={t(
          "settings.webResearch.enabledDesc",
          "Allow fetching public HTTPS pages and GitHub repositories with SSRF, DNS-pinning, and license guards."
        )}
        checked={webResearchEnabled}
        onToggle={(next) => onChange({ ...prefs, webResearchEnabled: next })}
      />

      <SwitchRow
        testId="toggle-agy-allow-web-search"
        title={t("settings.webResearch.agySearchTitle", "Allow Agy Web Search")}
        badge={t("settings.webResearch.sessionOnlyBadge", "Session-only")}
        description={t(
          "settings.webResearch.agySearchDesc",
          "Grant scoped search_web access for the current session only. Never bypasses other tool permissions."
        )}
        checked={agyAllowWebSearch}
        disabled={!webResearchEnabled}
        helperText={
          !webResearchEnabled
            ? t(
                "settings.webResearch.agyRequiresParent",
                "Turn on Web Research above to enable session-only web search."
              )
            : undefined
        }
        onToggle={(next) => onChange({ ...prefs, agyAllowWebSearch: next })}
      />

      <div style={{ fontSize: "10.5px", color: "var(--text-muted)", lineHeight: LINE_HEIGHT_COMPACT }}>
        {t(
          "settings.webResearch.guardSummary",
          "Always-on guards: HTTPS only, DNS pinning, Private/Local Network Blocked, Prohibited Port, and License/ToS Restricted."
        )}
      </div>
    </div>
  );
};

const AgentsStudioTab: React.FC<
  Pick<
    SettingsStudioPanesProps,
    "dialogState" | "onSelectTab" | "performancePrefs" | "onPerformancePrefsChange"
  >
> = ({ dialogState: s, performancePrefs, onPerformancePrefsChange }) => {
  return (
    <div data-testid="settings-pane-agents" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <ModelsByosSection
        includeQuota={false}
        includeRuntime={false}
        defaultModel={s.defaultModel}
        onDefaultModelChange={s.setDefaultModel}
        byosEndpoint={s.byosEndpoint}
        onByosEndpointChange={s.setByosEndpoint}
        ephemeralApiKeys={s.ephemeralKeys}
        onEphemeralKeyChange={(k, v) => s.setEphemeralKeys((prev) => ({ ...prev, [k]: v }))}
        showKeys={s.showKeys}
        onToggleShowKeys={() => s.setShowKeys((v) => !v)}
        onAgentPrefsChange={(v, pm) => { s.setVaultMode(v); s.setPermissionMode(pm); }}
      />
      <WebResearchSettingsCard prefs={performancePrefs} onChange={onPerformancePrefsChange} />
    </div>
  );
};

const GeneralStudioTab: React.FC<
  Pick<
    SettingsStudioPanesProps,
    | "currentLocale"
    | "onLocaleChange"
    | "projectId"
    | "reasoningEffort"
    | "onReasoningEffortChange"
  >
> = ({
  currentLocale,
  onLocaleChange,
  projectId,
  reasoningEffort: controlledReasoning,
  onReasoningEffortChange,
}) => {
  const { t } = useTranslation();
  const [localReasoning, setLocalReasoning] = useState<string>(
    () => loadPersistedSettings().reasoningEffort || "auto"
  );
  const reasoningEffort = controlledReasoning ?? localReasoning;
  const handleReasoningChange = (val: string) => {
    if (onReasoningEffortChange) onDefaultReasoningChange(val);
    else { setLocalReasoning(val); savePersistedSettings({ reasoningEffort: val }); }
  };
  function onDefaultReasoningChange(val: string) {
    onReasoningEffortChange?.(val);
  }
  return (
    <div data-testid="settings-pane-general" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <div style={CARD_STYLE}>
        <div style={{ fontSize: "13px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{t("settings.workspaceDefaultsTitle", "Mặc định Workspace & Dự án")}</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "12px" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <label htmlFor="settings-general-locale" style={{ fontSize: "11.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>{t("settings.localeLabel", "Ngôn ngữ")}</label>
            <CowokSelect id="settings-general-locale" testId="settings-locale-select" ariaLabel={t("settings.localeLabel", "Ngôn ngữ")} value={currentLocale} onChange={onLocaleChange} options={SUPPORTED_LOCALES.map((loc) => ({ value: loc.code, label: loc.label }))} />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <label htmlFor="settings-reasoning-select" style={{ fontSize: "11.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>{t("settings.reasoningEffortLabel", "Mức suy luận mặc định (Reasoning)")}</label>
            <CowokSelect id="settings-reasoning-select" testId="settings-reasoning-select" ariaLabel={t("settings.reasoningEffortLabel", "Mức suy luận mặc định (Reasoning)")} value={reasoningEffort} onChange={handleReasoningChange} options={[{ value: "auto", label: t("settings.reasoningAuto", "Tự động theo tác vụ (Auto)") }, { value: "low", label: t("settings.reasoningLow", "Nhanh (Low)") }, { value: "medium", label: t("settings.reasoningMedium", "Cân bằng (Medium)") }, { value: "high", label: t("settings.reasoningHigh", "Chuyên sâu (High)") }]} />
          </div>
        </div>
        <div style={{ fontSize: "11px", color: "var(--text-muted)", fontFamily: "var(--font-mono)" }}>
          {`${t("settings.activeProjectLabel", "Project ID đang mở")}: ${projectId}`}
        </div>
      </div>
    </div>
  );
};

const THEME_SWATCHES: Record<ThemeMode, { bg: string; accent: string }> = {
  warm: { bg: "#F7F5F0", accent: "#0057FF" },
  dim: { bg: "#ECEAE4", accent: "#315FB6" },
  night: { bg: "#0B1220", accent: "#FF9A2F" },
  "night-low": { bg: "#111827", accent: "#8F765E" },
  monochrome: { bg: "#0C0D0F", accent: "#A1A1AA" },
};

const AppearanceThemeCard: React.FC<{ currentTheme: ThemeMode; onThemeChange: (t: ThemeMode) => void }> = ({
  currentTheme,
  onThemeChange,
}) => {
  const { t } = useTranslation();
  return (
    <div style={CARD_STYLE}>
      <label style={{ fontSize: "12px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{t("settings.themeLabel", "Giao diện")}</label>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: "8px" }}>
        {THEME_OPTIONS.map((th) => {
          const swatch = THEME_SWATCHES[th.id];
          return (
            <button key={th.id} type="button" data-testid={`settings-theme-btn-${th.id}`} onClick={() => onThemeChange(th.id)} style={{ ...choiceBtnStyle(currentTheme === th.id), display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
              <span>{t(th.labelKey, th.defaultLabel)}</span>
              <span aria-hidden="true" style={{ display: "inline-flex", alignItems: "center", gap: "3px", flexShrink: 0 }}>
                <span style={{ width: "10px", height: "10px", borderRadius: "50%", backgroundColor: swatch.bg, border: `1.5px solid ${swatch.accent}` }} />
                <span style={{ width: "8px", height: "8px", borderRadius: "50%", backgroundColor: swatch.accent }} />
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

const AppearanceTypographyCard: React.FC<Pick<SettingsStudioPanesProps, "currentLocale" | "onLocaleChange" | "currentFontSize" | "onFontSizeChange" | "uiDensity" | "onUiDensityChange">> = (p) => {
  const { t } = useTranslation();
  const densities: UiDensity[] = ["comfortable", "compact"];
  return (
    <div style={CARD_STYLE}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "12px" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
          <label style={{ fontSize: "11.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>{t("settings.fontSizeLabel", "Cỡ chữ toàn cục")}</label>
          <div style={{ display: "flex", gap: "6px" }}>
            {FONT_SIZES.map((sz) => (
              <button key={sz.value} type="button" data-testid={`settings-fontsize-${sz.value}`} aria-label={`${sz.value} — ${t(sz.labelKey, sz.fallback)}`} onClick={() => p.onFontSizeChange(sz.value)} style={{ ...choiceBtnStyle(p.currentFontSize === sz.value), flex: 1, textAlign: "center", padding: "7px 8px" }}>{sz.value}</button>
            ))}
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
          <label style={{ fontSize: "11.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>{t("settings.uiDensityLabel", "Mật độ giao diện (UI Density)")}</label>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px" }}>
            {densities.map((d) => (
              <button key={d} type="button" data-testid={`settings-density-${d}`} onClick={() => p.onUiDensityChange(d)} style={{ ...choiceBtnStyle(p.uiDensity === d), textAlign: "center", padding: "7px 8px" }}>
                {d === "comfortable" ? t("settings.densityComfortable", "Thoáng (Comfortable)") : t("settings.densityCompact", "Gọn (Compact)")}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <label htmlFor="settings-appearance-locale" style={{ fontSize: "11.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>{t("settings.localeLabel", "Ngôn ngữ")}</label>
        <CowokSelect id="settings-appearance-locale" testId="settings-appearance-locale-select" ariaLabel={t("settings.localeLabel", "Ngôn ngữ")} value={p.currentLocale} onChange={p.onLocaleChange} options={SUPPORTED_LOCALES.map((loc) => ({ value: loc.code, label: loc.label }))} />
      </div>
    </div>
  );
};

const AppearanceStudioTab: React.FC<Pick<SettingsStudioPanesProps, "currentTheme" | "onThemeChange" | "currentLocale" | "onLocaleChange" | "currentFontSize" | "onFontSizeChange" | "uiDensity" | "onUiDensityChange">> = (p) => (
  <div data-testid="settings-pane-appearance" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
    <AppearanceThemeCard currentTheme={p.currentTheme} onThemeChange={p.onThemeChange} />
    <AppearanceTypographyCard currentLocale={p.currentLocale} onLocaleChange={p.onLocaleChange} currentFontSize={p.currentFontSize} onFontSizeChange={p.onFontSizeChange} uiDensity={p.uiDensity} onUiDensityChange={p.onUiDensityChange} />
  </div>
);

function clearTemporaryDraftCache(): number {
  if (typeof window === "undefined") return 0;
  let removed = 0;
  try {
    const keysToDelete: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && (k.startsWith("cowok:cache:") || k.startsWith("cowok:draft:"))) keysToDelete.push(k);
    }
    for (const k of keysToDelete) { window.localStorage.removeItem(k); removed += 1; }
  } catch { return 0; }
  return removed;
}

const PerformanceSwitchesCard: React.FC<{ prefs: PerformancePrefs; onChange: (n: PerformancePrefs) => void }> = ({
  prefs,
  onChange,
}) => {
  const { t } = useTranslation();
  return (
    <div style={CARD_STYLE}>
      <div style={{ fontSize: "13px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{t("settings.performanceTitle", "Hiệu năng Ngữ cảnh & Chromium QC")}</div>
      <SwitchRow testId="settings-perf-auto-slice" title={t("settings.autoContextSliceTitle", "Tự động cắt lát Ngữ cảnh (Auto Context Slice)")} description={t("settings.autoContextSliceDesc", "Giới hạn token ngữ cảnh tự động theo ngân sách 24K/48K để giữ phản hồi nhanh và tránh tràn RAM.")} checked={prefs.autoContextSlice} onToggle={(v) => onChange({ ...prefs, autoContextSlice: v })} />
      <SwitchRow testId="settings-perf-reduce-motion" title={t("settings.reduceMotionTitle", "Giảm chuyển động (Reduced Motion)")} description={t("settings.reduceMotionDesc", "Giảm hiệu ứng chuyển cảnh trên đồ thị 2D DAG và trình diễn Slide.")} checked={prefs.reduceMotion} onToggle={(v) => onChange({ ...prefs, reduceMotion: v })} />
      <SwitchRow testId="settings-perf-hw-accel" title={t("settings.hwAccelTitle", "Tăng tốc phần cứng Canvas (Hardware Acceleration)")} description={t("settings.hwAccelDesc", "Ưu tiên GPU compositing cho khung Preview HTML và kéo thả node lớn.")} checked={prefs.hardwareAcceleration} onToggle={(v) => onChange({ ...prefs, hardwareAcceleration: v })} />
      <SwitchRow testId="settings-perf-spellcheck" title={t("settings.spellCheckTitle", "Tự động kiểm tra & sửa lỗi chính tả (Spellcheck)")} description={t("settings.spellCheckDesc", "Tắt mặc định để không tự đổi từ khi gõ tiếng Việt hoặc tên kỹ thuật/code trong khung chat.")} checked={Boolean(prefs.spellCheckEnabled)} onToggle={(v) => onChange({ ...prefs, spellCheckEnabled: v })} />
      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <label style={{ fontSize: "11.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>{t("settings.qcConcurrencyLabel", "Số worker Chromium Visual QC song song (1–4)")}</label>
        <div style={{ display: "flex", gap: "8px" }}>
          {QC_WORKER_COUNTS.map((n) => (
            <button key={n} type="button" data-testid={`settings-qc-workers-${n}`} onClick={() => onChange({ ...prefs, qcConcurrencyLimit: n })} style={{ ...choiceBtnStyle(prefs.qcConcurrencyLimit === n), minWidth: "52px", textAlign: "center" }}>{`${n}×`}</button>
          ))}
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <label htmlFor="settings-perf-timeout-select" style={{ fontSize: "11.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>
          {t("settings.executionTimeoutLabel", "Thời gian chờ tối đa mỗi lượt Agent (phút)")}
        </label>
        <span style={{ fontSize: "11px", color: "var(--text-muted)", lineHeight: LINE_HEIGHT_COMPACT }}>
          {t("settings.executionTimeoutDesc", "Mặc định 15 phút cho tác vụ nhiều portal/màn hình; có thể tăng lên tới 60 phút.")}
        </span>
        <CowokSelect
          id="settings-perf-timeout-select"
          testId="settings-perf-timeout-select"
          ariaLabel={t("settings.executionTimeoutLabel", "Thời gian chờ tối đa mỗi lượt Agent (phút)")}
          value={String(prefs.executionTimeoutMinutes ?? EXECUTION_TIMEOUT_DEFAULT_MINUTES)}
          onChange={(val) => onChange({ ...prefs, executionTimeoutMinutes: Number(val) || EXECUTION_TIMEOUT_DEFAULT_MINUTES })}
          options={EXECUTION_TIMEOUT_OPTIONS_MIN.map((m) => ({
            value: String(m),
            label:
              m === EXECUTION_TIMEOUT_DEFAULT_MINUTES
                ? `${m} ${t("settings.minutesDefaultSuffix", "phút (Mặc định)")}`
                : `${m} ${t("settings.minutesUnit", "phút")}`,
          }))}
        />
      </div>
    </div>
  );
};

const PerformanceCacheCard: React.FC = () => {
  const { t } = useTranslation();
  const [cacheNotice, setCacheNotice] = useState<string | null>(null);
  const handleClear = () => {
    const count = clearTemporaryDraftCache();
    setCacheNotice(t("settings.cacheClearedNotice", "Đã dọn sạch bộ nhớ đệm tạm và bản nháp cục bộ ({{count}} mục).", { count }));
  };
  return (
    <div style={CARD_STYLE}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: "12px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{t("settings.clearCacheTitle", "Dọn bộ nhớ đệm & Bản nháp tạm")}</div>
          <div style={{ fontSize: "11px", color: "var(--text-muted)" }}>{t("settings.clearCacheDesc", "Chỉ xóa cache tạm trên trình duyệt; không ảnh hưởng tới dự án SQLite hay API key.")}</div>
        </div>
        <button type="button" data-testid="settings-clear-cache-btn" onClick={handleClear} className="cowok-btn cowok-btn-secondary" style={{ padding: "6px 12px", fontSize: "11.5px", borderRadius: "var(--radius-xs)", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: "6px" }}>
          <BrandIcon name="trash" size={ICON_SIZE_SM} color="currentColor" />
          <span>{t("settings.clearCacheBtn", "Dọn cache tạm")}</span>
        </button>
      </div>
      {cacheNotice && <div role="status" data-testid="settings-cache-cleared-notice" style={{ fontSize: "11.5px", color: "var(--state-success)" }}>{cacheNotice}</div>}
    </div>
  );
};

const PerformanceStudioTab: React.FC<{ prefs: PerformancePrefs; onChange: (n: PerformancePrefs) => void }> = ({ prefs, onChange }) => (
  <div data-testid="settings-pane-performance" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
    <PerformanceSwitchesCard prefs={prefs} onChange={onChange} />
    <PerformanceCacheCard />
  </div>
);

export const SettingsStudioPanes: React.FC<SettingsStudioPanesProps> = (p) => {
  if (p.activeTab === "general") {
    const sub = (p.activeSubTab || "general") as GeneralSubTabId;
    if (sub === "appearance") return <AppearanceStudioTab {...p} />;
    if (sub === "account") {
      return <AccountSettingsPane onClearLicense={() => p.onVerifiedLicenseChange(null)} />;
    }
    return (
      <GeneralStudioTab
        currentLocale={p.currentLocale}
        onLocaleChange={p.onLocaleChange}
        projectId={p.projectId}
        reasoningEffort={p.reasoningEffort}
        onReasoningEffortChange={p.onReasoningEffortChange}
      />
    );
  }
  if (p.activeTab === "ai") {
    const sub = (p.activeSubTab || "agents") as AiSubTabId;
    if (sub === "quota") {
      return (
        <UsageApplicationTab
          projectId={p.projectId}
          locale={p.currentLocale}
          onOpenObservability={() => p.onSelectTab("observability", "overview")}
        />
      );
    }
    if (sub === "performance") {
      return <PerformanceStudioTab prefs={p.performancePrefs} onChange={p.onPerformancePrefsChange} />;
    }
    return (
      <AgentsStudioTab
        dialogState={p.dialogState}
        onSelectTab={p.onSelectTab}
        performancePrefs={p.performancePrefs}
        onPerformancePrefsChange={p.onPerformancePrefsChange}
      />
    );
  }
  const extSub = (p.activeSubTab || "plugins") as ExtensionsSubTabId;
  return (
    <SettingsExtensionsPane
      projectId={p.projectId}
      activeSubTab={extSub}
      initialLearnFilter={p.initialLearnFilter}
    />
  );
};
