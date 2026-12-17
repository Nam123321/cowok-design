// @story 16.6
// @implements AC-01, AC-02, AC-06 (Full-Viewport Production Settings Workspace with STUDIO & APPLICATION Nav)
import React, { useCallback, useEffect, useRef, useState } from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useTranslation } from "../../hooks/useTranslation";
import {
  DEFAULT_PERFORMANCE_PREFS,
  normalizeSettingsTab,
  SETTINGS_APPLICATION_TABS,
  SETTINGS_STUDIO_TABS,
  type LegacySettingsTabId,
  type PerformancePrefs,
  type SettingsTabId,
  type UiDensity,
  type UpdateChannel,
  type VerifiedLicenseSummary,
} from "../../lib/validations/settings-workspace";
import {
  loadPersistedSettings,
  savePersistedSettings,
  type DefaultExportFormat,
} from "../../utils/workbench-settings-storage";
import { DEFAULT_FLOW_PROJECT_ID } from "../workbench/constants";
import type { ThemeMode } from "../workbench/components/WorkbenchTopNav";
import { useSettingsDialogState } from "../workbench/hooks/useSettingsModalState";
import { useWorkbenchSettings } from "../workbench/hooks/useWorkbenchSettingsStorage";
import { SettingsApplicationPanes } from "./SettingsApplicationPanes";
import { executeWorkspaceSettingsSave, SettingsFooterActions } from "./SettingsFooterActions";
import { SettingsStudioPanes } from "./SettingsStudioPanes";
import { isMacTauriOverlay } from "../../utils/desktop-window-chrome";

export interface SettingsWorkspacePageProps {
  projectId?: string;
  initialTab?: LegacySettingsTabId;
  activeTab?: LegacySettingsTabId;
  onSelectTab?: (tab: SettingsTabId) => void;
  onBack?: () => void;
  syncUrl?: boolean;
  isModalWrapper?: boolean;
  currentTheme?: ThemeMode;
  onThemeChange?: (theme: ThemeMode) => void;
  currentLocale?: string;
  onLocaleChange?: (locale: string) => void;
  currentFontSize?: string;
  onFontSizeChange?: (fontSize: string) => void;
  uiDensity?: UiDensity;
  onUiDensityChange?: (density: UiDensity) => void;
  performancePrefs?: PerformancePrefs;
  onPerformancePrefsChange?: (prefs: PerformancePrefs) => void;
  updateChannel?: UpdateChannel;
  onUpdateChannelChange?: (channel: UpdateChannel) => void;
  verifiedLicenseSummary?: VerifiedLicenseSummary | null;
  onVerifiedLicenseChange?: (summary: VerifiedLicenseSummary | null) => void;
}

interface NavItemMeta {
  id: SettingsTabId;
  group: "STUDIO" | "APPLICATION";
  labelKey: string;
  fallbackLabel: string;
  descKey: string;
  fallbackDesc: string;
  icon: string;
}

const NAV_ITEMS: NavItemMeta[] = [
  { id: "agents", group: "STUDIO", labelKey: "settings.navAgents", fallbackLabel: "Agents & Mô hình AI", descKey: "settings.descAgents", fallbackDesc: "Kết nối BYOS CLI, khóa API nhà cung cấp, Decision Engine và mô hình hiển thị trên Chat.", icon: "llm-config" },
  { id: "general", group: "STUDIO", labelKey: "settings.navGeneral", fallbackLabel: "Chung", descKey: "settings.descGeneral", fallbackDesc: "Thiết lập ngôn ngữ, suy luận mặc định và định dạng xuất bản vẽ Workspace.", icon: "settings" },
  { id: "appearance", group: "STUDIO", labelKey: "settings.navAppearance", fallbackLabel: "Giao diện", descKey: "settings.descAppearance", fallbackDesc: "Tùy biến bảng màu Warm/Dim/Night/Monochrome, cỡ chữ và mật độ hiển thị.", icon: "eye" },
  { id: "performance", group: "STUDIO", labelKey: "settings.navPerformance", fallbackLabel: "Hiệu năng & Bộ nhớ", descKey: "settings.descPerformance", fallbackDesc: "Kiểm soát ngân sách ngữ cảnh, số worker Visual QC và dọn bộ nhớ đệm.", icon: "activity" },
  { id: "automations", group: "STUDIO", labelKey: "settings.navAutomations", fallbackLabel: "Tự động hóa", descKey: "settings.descAutomations", fallbackDesc: "Theo dõi daemon loopback, lịch đồng bộ Cron và tác vụ nền.", icon: "automation" },
  { id: "account", group: "APPLICATION", labelKey: "settings.navAccount", fallbackLabel: "Hồ sơ & Tài khoản", descKey: "settings.descAccount", fallbackDesc: "Thiết lập tên, cách xưng hô cục bộ trong Cowok Design và quản lý hồ sơ trên máy.", icon: "user" },
  { id: "mcp", group: "APPLICATION", labelKey: "settings.navMcp", fallbackLabel: "MCP Access", descKey: "settings.descMcp", fallbackDesc: "Cài đặt MCP Host, quản lý máy chủ tùy chỉnh và phân quyền công cụ.", icon: "plugin" },
  { id: "privacy", group: "APPLICATION", labelKey: "settings.navPrivacy", fallbackLabel: "Quyền riêng tư & Bảo mật", descKey: "settings.descPrivacy", fallbackDesc: "Cơ chế Vault lưu khóa, phê duyệt Sandbox, Telemetry Opt-In và cô lập mạng.", icon: "shield" },
  { id: "usage", group: "APPLICATION", labelKey: "settings.navUsage", fallbackLabel: "Hạn mức & Sử dụng", descKey: "settings.descUsage", fallbackDesc: "Theo dõi hạn mức 5h/Tuần, Cooldown 429 và chỉ số Harness Telemetry cục bộ.", icon: "analytics" },
  { id: "license", group: "APPLICATION", labelKey: "settings.navLicense", fallbackLabel: "Giấy phép", descKey: "settings.descLicense", fallbackDesc: "Quản lý gói sử dụng và xác thực Offline License Ed25519.", icon: "key" },
  { id: "support", group: "APPLICATION", labelKey: "settings.navSupport", fallbackLabel: "Hỗ trợ & Phản hồi", descKey: "settings.descSupport", fallbackDesc: "Gửi yêu cầu hỗ trợ, báo lỗi và theo dõi phản hồi từ đội ngũ.", icon: "help" },
  { id: "updates", group: "APPLICATION", labelKey: "settings.navUpdates", fallbackLabel: "Cập nhật & Chẩn đoán", descKey: "settings.descUpdates", fallbackDesc: "Chọn kênh phát hành, kiểm tra bản cập nhật, chạy Doctor và xuất Support Bundle.", icon: "refresh-cw" },
];

const MOBILE_BREAKPOINT_PX = 768;
const WEIGHT_BOLD = 700;
const WEIGHT_SEMIBOLD = 600;
const WEIGHT_MEDIUM = 500;
const ICON_SIZE_SM = 12;
const ICON_SIZE_MD = 13;
const ICON_SIZE_LG = 14;
const LINE_HEIGHT_RELAXED = 1.45;
const SAVEABLE_TABS = new Set<SettingsTabId>(["agents", "general", "appearance", "performance", "privacy"]);

function resolveInitialTabFromLocation(fallback?: LegacySettingsTabId): SettingsTabId {
  if (typeof window === "undefined") return normalizeSettingsTab(fallback || "agents");
  const raw = new URLSearchParams(window.location.search).get("tab");
  return raw ? normalizeSettingsTab(raw) : normalizeSettingsTab(fallback || "agents");
}

function navigateBackToWorkbench(projectId: string) {
  if (typeof window === "undefined") return;
  const qs = projectId && projectId !== DEFAULT_FLOW_PROJECT_ID ? `?projectId=${encodeURIComponent(projectId)}` : "";
  window.location.assign(`/${qs}`);
}

function useIsCompactViewport(): boolean {
  const [compact, setCompact] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth <= MOBILE_BREAKPOINT_PX : false
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onResize = () => setCompact(window.innerWidth <= MOBILE_BREAKPOINT_PX);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return compact;
}

const SettingsMobileNavStrip: React.FC<{
  selectedTab: SettingsTabId;
  onSelect: (tab: SettingsTabId) => void;
  onBack: () => void;
}> = ({ selectedTab, onSelect, onBack }) => {
  const { t } = useTranslation();
  return (
    <div data-testid="settings-mobile-nav-strip" style={{ padding: "10px 12px", borderBottom: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-workspace)", display: "flex", flexDirection: "column", gap: "8px", flexShrink: 0 }}>
      <button type="button" data-testid="settings-back-to-workbench-btn" onClick={onBack} className="cowok-btn cowok-btn-ghost" style={{ alignSelf: "flex-start", display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "12px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)", border: "none", background: "transparent", padding: "4px 2px", cursor: "pointer" }}>
        <BrandIcon name="arrow-left" size={ICON_SIZE_LG} color="currentColor" />
        <span>{t("settings.backToWorkbench", "Quay lại")}</span>
      </button>
      <div style={{ display: "flex", gap: "6px", overflowX: "auto", paddingBottom: "4px" }}>
        {NAV_ITEMS.map((item) => {
          const active = selectedTab === item.id;
          return (
            <button key={item.id} type="button" data-testid={`settings-nav-${item.id}`} onClick={() => onSelect(item.id)} style={{ flexShrink: 0, display: "inline-flex", alignItems: "center", gap: "5px", padding: "6px 10px", fontSize: "11.5px", fontWeight: active ? WEIGHT_SEMIBOLD : WEIGHT_MEDIUM, borderRadius: "var(--radius-pill)", border: "1px solid var(--border-subtle)", backgroundColor: active ? "var(--bg-selected)" : "var(--bg-surface)", color: active ? "var(--text-primary)" : "var(--text-secondary)", cursor: "pointer" }}>
              <BrandIcon name={item.icon} size={ICON_SIZE_SM} color="currentColor" />
              <span>{t(item.labelKey, item.fallbackLabel)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

const SettingsNavGroup: React.FC<{
  title: string;
  items: NavItemMeta[];
  selectedTab: SettingsTabId;
  onSelect: (tab: SettingsTabId) => void;
}> = ({ title, items, selectedTab, onSelect }) => {
  const { t } = useTranslation();
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "2px", marginBottom: "14px" }}>
      <div style={{ fontSize: "10.5px", fontWeight: WEIGHT_BOLD, letterSpacing: "0.06em", color: "var(--text-muted)", padding: "4px 10px" }}>{title}</div>
      {items.map((item) => {
        const active = selectedTab === item.id;
        return (
          <button key={item.id} type="button" data-testid={`settings-nav-${item.id}`} onClick={() => onSelect(item.id)} style={{ display: "flex", alignItems: "center", gap: "8px", padding: "7px 10px", fontSize: "12px", fontWeight: active ? WEIGHT_SEMIBOLD : WEIGHT_MEDIUM, color: active ? "var(--text-primary)" : "var(--text-secondary)", backgroundColor: active ? "var(--bg-selected)" : "transparent", borderRadius: "var(--radius-xs)", border: "none", cursor: "pointer", textAlign: "left" }}>
            <BrandIcon name={item.icon} size={ICON_SIZE_MD} color={active ? "var(--action-primary)" : "var(--text-muted)"} />
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t(item.labelKey, item.fallbackLabel)}</span>
          </button>
        );
      })}
    </div>
  );
};

const SettingsDesktopSidebar: React.FC<{
  selectedTab: SettingsTabId;
  onSelect: (tab: SettingsTabId) => void;
  onBack: () => void;
  isMacOverlay: boolean;
}> = ({ selectedTab, onSelect, onBack, isMacOverlay }) => {
  const { t } = useTranslation();
  return (
    <aside aria-label={t("settings.title", "Cài đặt hệ thống")} style={{ width: "228px", flexShrink: 0, borderRight: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-workspace)", display: "flex", flexDirection: "column", padding: isMacOverlay ? "42px 10px 14px" : "14px 10px", overflowY: "auto", boxSizing: "border-box" }}>
      <button type="button" data-testid="settings-back-to-workbench-btn" onClick={onBack} className="cowok-btn cowok-btn-ghost" style={{ display: "flex", alignItems: "center", gap: "7px", padding: "7px 10px", marginBottom: "14px", fontSize: "12px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-surface)", cursor: "pointer" }}>
        <BrandIcon name="arrow-left" size={ICON_SIZE_MD} color="currentColor" />
        <span>{t("settings.backToWorkbench", "Quay lại")}</span>
      </button>
      <SettingsNavGroup title={t("settings.groupStudio", "STUDIO")} items={NAV_ITEMS.filter((i) => i.group === "STUDIO")} selectedTab={selectedTab} onSelect={onSelect} />
      <SettingsNavGroup title={t("settings.groupApplication", "APPLICATION")} items={NAV_ITEMS.filter((i) => i.group === "APPLICATION")} selectedTab={selectedTab} onSelect={onSelect} />
    </aside>
  );
};

function resolveWorkspaceProjectId(propProjectId?: string): string {
  if (propProjectId) return propProjectId;
  if (typeof window === "undefined") return DEFAULT_FLOW_PROJECT_ID;
  return new URLSearchParams(window.location.search).get("projectId") || DEFAULT_FLOW_PROJECT_ID;
}

function pickControlled<T>(controlled: T | undefined, fallback: T): T {
  return controlled !== undefined ? controlled : fallback;
}

function resolveAppearanceContext(
  p: SettingsWorkspacePageProps,
  local: ReturnType<typeof useWorkbenchSettings>
) {
  return {
    currentTheme: pickControlled(p.currentTheme, local.themeMode),
    onThemeChange: pickControlled(p.onThemeChange, local.setThemeMode),
    currentLocale: pickControlled(p.currentLocale, local.currentLocale),
    onLocaleChange: pickControlled(p.onLocaleChange, local.setCurrentLocale),
    currentFontSize: pickControlled(p.currentFontSize, local.currentFontSize),
    onFontSizeChange: pickControlled(p.onFontSizeChange, local.setCurrentFontSize),
    uiDensity: pickControlled(p.uiDensity, local.uiDensity),
    onUiDensityChange: pickControlled(p.onUiDensityChange, local.setUiDensity),
  };
}

function resolveRuntimeContext(
  p: SettingsWorkspacePageProps,
  local: ReturnType<typeof useWorkbenchSettings>
) {
  return {
    performancePrefs: pickControlled(p.performancePrefs, local.performancePrefs),
    onPerformancePrefsChange: pickControlled(p.onPerformancePrefsChange, local.setPerformancePrefs),
    updateChannel: pickControlled(p.updateChannel, local.updateChannel),
    onUpdateChannelChange: pickControlled(p.onUpdateChannelChange, local.setUpdateChannel),
    verifiedLicenseSummary: pickControlled(p.verifiedLicenseSummary, local.verifiedLicenseSummary),
    onVerifiedLicenseChange: pickControlled(p.onVerifiedLicenseChange, local.setVerifiedLicenseSummary),
  };
}

function useResolvedSettingsContext(p: SettingsWorkspacePageProps) {
  const local = useWorkbenchSettings();
  const projectId = resolveWorkspaceProjectId(p.projectId);
  const appearance = resolveAppearanceContext(p, local);
  const runtime = resolveRuntimeContext(p, local);
  const [reasoningEffort, setReasoningEffortState] = useState<string>(
    () => loadPersistedSettings().reasoningEffort || "auto"
  );
  const [defaultExportFormat, setDefaultExportFormatState] = useState<DefaultExportFormat>(
    () => loadPersistedSettings().defaultExportFormat || "html"
  );
  const onReasoningEffortChange = useCallback((effort: string) => {
    setReasoningEffortState(effort);
    savePersistedSettings({ reasoningEffort: effort });
  }, []);
  const onDefaultExportFormatChange = useCallback((fmt: DefaultExportFormat) => {
    setDefaultExportFormatState(fmt);
    savePersistedSettings({ defaultExportFormat: fmt });
  }, []);
  const resetAll = () => {
    appearance.onThemeChange("warm");
    appearance.onLocaleChange("vi-VN");
    appearance.onFontSizeChange("13px");
    appearance.onUiDensityChange("comfortable");
    runtime.onPerformancePrefsChange(DEFAULT_PERFORMANCE_PREFS);
    runtime.onUpdateChannelChange("stable");
    runtime.onVerifiedLicenseChange(null);
    onReasoningEffortChange("auto");
    onDefaultExportFormatChange("html");
  };
  return {
    projectId,
    ...appearance,
    ...runtime,
    reasoningEffort,
    onReasoningEffortChange,
    defaultExportFormat,
    onDefaultExportFormatChange,
    resetAll,
  };
}

const SettingsPaneHeader: React.FC<{ meta: NavItemMeta }> = ({ meta }) => {
  const { t } = useTranslation();
  return (
    <header style={{ display: "flex", flexDirection: "column", gap: "4px", borderBottom: "1px solid var(--border-subtle)", paddingBottom: "12px" }}>
      <div style={{ fontSize: "10.5px", fontWeight: WEIGHT_BOLD, letterSpacing: "0.06em", color: "var(--text-muted)" }}>{meta.group}</div>
      <h1 style={{ margin: 0, fontSize: "18px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{t(meta.labelKey, meta.fallbackLabel)}</h1>
      <p style={{ margin: 0, fontSize: "12px", color: "var(--text-muted)", lineHeight: LINE_HEIGHT_RELAXED }}>{t(meta.descKey, meta.fallbackDesc)}</p>
    </header>
  );
};

function syncSettingsTabQueryParam(nextTab: SettingsTabId, syncUrl?: boolean): void {
  if (syncUrl === false || typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (url.pathname.startsWith("/settings")) {
    url.searchParams.set("tab", nextTab);
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  }
}

function useDocumentThemeSync(theme: ThemeMode): void {
  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.setAttribute("data-theme", theme);
    document.documentElement.dataset.theme = theme;
  }, [theme]);
}

export const SettingsWorkspacePage: React.FC<SettingsWorkspacePageProps> = (p) => {
  const { t } = useTranslation();
  const ctx = useResolvedSettingsContext(p);
  const compact = useIsCompactViewport();
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resolvedInitialTab = p.activeTab ? normalizeSettingsTab(p.activeTab) : resolveInitialTabFromLocation(p.initialTab);
  const handleBack = useCallback(() => { if (p.onBack) p.onBack(); else navigateBackToWorkbench(ctx.projectId); }, [p.onBack, ctx.projectId]);
  const s = useSettingsDialogState(true, handleBack, resolvedInitialTab);
  const effectiveTab: SettingsTabId = p.activeTab ? normalizeSettingsTab(p.activeTab) : s.selectedTab;

  const handleSelectTab = useCallback((nextTab: SettingsTabId) => {
    s.setSelectedTab(nextTab);
    p.onSelectTab?.(nextTab);
    syncSettingsTabQueryParam(nextTab, p.syncUrl);
  }, [p.onSelectTab, p.syncUrl, s]);

  useDocumentThemeSync(ctx.currentTheme);

  useEffect(() => () => { if (closeTimerRef.current) clearTimeout(closeTimerRef.current); }, []);
  const activeMeta = NAV_ITEMS.find((it) => it.id === effectiveTab) || NAV_ITEMS[0];
  const isStudioTab = (SETTINGS_STUDIO_TABS as readonly string[]).includes(effectiveTab);
  const isApplicationTab = (SETTINGS_APPLICATION_TABS as readonly string[]).includes(effectiveTab);
  const isMacOverlay = isMacTauriOverlay();

  return (
    <div data-testid="settings-workspace-page" data-theme={ctx.currentTheme} className={`theme-${ctx.currentTheme}`} style={{ display: "flex", flexDirection: compact ? "column" : "row", width: "100%", height: "100%", minHeight: 0, backgroundColor: "var(--bg-canvas)", color: "var(--text-primary)", fontFamily: "var(--font-sans)", fontSize: ctx.currentFontSize, overflow: "hidden", position: "relative" }}>
      {isMacOverlay && (
        <div
          data-tauri-drag-region=""
          style={{ position: "fixed", top: 0, left: 0, right: 0, height: "32px", zIndex: 55, WebkitAppRegion: "drag" } as React.CSSProperties}
        />
      )}
      {compact ? <SettingsMobileNavStrip selectedTab={effectiveTab} onSelect={handleSelectTab} onBack={handleBack} /> : <SettingsDesktopSidebar selectedTab={effectiveTab} onSelect={handleSelectTab} onBack={handleBack} isMacOverlay={isMacOverlay} />}
      <main style={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
        <div style={{ flex: 1, minHeight: 0, overflowY: "auto", overflowX: "hidden" }}>
          <div style={{ maxWidth: "860px", margin: "0 auto", padding: compact ? "16px" : "28px 36px", display: "flex", flexDirection: "column", gap: "18px", boxSizing: "border-box" }}>
            <SettingsPaneHeader meta={activeMeta} />
            {isStudioTab && <SettingsStudioPanes activeTab={effectiveTab as "agents" | "general" | "appearance" | "performance" | "automations"} projectId={ctx.projectId} currentTheme={ctx.currentTheme} onThemeChange={ctx.onThemeChange} currentLocale={ctx.currentLocale} onLocaleChange={ctx.onLocaleChange} currentFontSize={ctx.currentFontSize} onFontSizeChange={ctx.onFontSizeChange} uiDensity={ctx.uiDensity} onUiDensityChange={ctx.onUiDensityChange} performancePrefs={ctx.performancePrefs} onPerformancePrefsChange={ctx.onPerformancePrefsChange} reasoningEffort={ctx.reasoningEffort} onReasoningEffortChange={ctx.onReasoningEffortChange} defaultExportFormat={ctx.defaultExportFormat} onDefaultExportFormatChange={ctx.onDefaultExportFormatChange} dialogState={s} onSelectTab={handleSelectTab} />}
            {isApplicationTab && <SettingsApplicationPanes activeTab={effectiveTab as "account" | "mcp" | "privacy" | "usage" | "license" | "support" | "updates"} projectId={ctx.projectId} currentLocale={ctx.currentLocale} updateChannel={ctx.updateChannel} onUpdateChannelChange={ctx.onUpdateChannelChange} verifiedLicenseSummary={ctx.verifiedLicenseSummary} onVerifiedLicenseChange={ctx.onVerifiedLicenseChange} dialogState={s} onResetLocalPrefs={ctx.resetAll} />}
          </div>
        </div>
        <SettingsFooterActions savedFeedback={s.savedFeedback} isSaving={s.isSaving} syncWarning={s.syncWarning} showSaveButton={SAVEABLE_TABS.has(effectiveTab)} backLabel={t("settings.backToWorkbench", "Quay lại")} onBack={handleBack} onSave={() => void executeWorkspaceSettingsSave({ currentTheme: ctx.currentTheme, currentLocale: ctx.currentLocale, currentFontSize: ctx.currentFontSize, state: s, onSavedDone: p.isModalWrapper ? handleBack : undefined, closeTimerRef })} />
      </main>
    </div>
  );
};
