// @story 16.6, 18.4
// @implements Unified 7-Tab Settings Workspace Shell with Horizontal Sub-Tabs (Law of Simplicity)
import React, { useCallback, useEffect, useRef, useState } from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useTranslation } from "../../hooks/useTranslation";
import {
  DEFAULT_PERFORMANCE_PREFS,
  getDefaultSubTab,
  isValidSubTabForTab,
  resolveSettingsRoute,
  SETTINGS_APPLICATION_TABS,
  SETTINGS_STUDIO_TABS,
  type LegacySettingsTabId,
  type PerformancePrefs,
  type ResolvedSettingsRoute,
  type SettingsSubTabId,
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
import {
  isSaveableSettingsPane,
  SETTINGS_NAV_ITEMS,
  SETTINGS_SUBTAB_META,
  type SettingsNavItemMeta,
} from "./settings-nav-config";
import { SettingsStudioPanes } from "./SettingsStudioPanes";
import { SettingsSubTabBar } from "./SettingsSubTabBar";
import { isMacTauriOverlay } from "../../utils/desktop-window-chrome";

export interface SettingsWorkspacePageProps {
  projectId?: string;
  activeSessionId?: string;
  initialTab?: LegacySettingsTabId;
  initialSubTab?: SettingsSubTabId | null;
  initialLearnFilter?: "ALL" | "PROPOSED" | "ACCEPTED" | "REJECTED";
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

const MOBILE_BREAKPOINT_PX = 768;
const WEIGHT_BOLD = 700;
const WEIGHT_SEMIBOLD = 600;
const WEIGHT_MEDIUM = 500;
const ICON_SIZE_SM = 12;
const ICON_SIZE_MD = 13;
const ICON_SIZE_LG = 14;
const LINE_HEIGHT_RELAXED = 1.45;

function resolveInitialRouteFromLocation(
  fallbackTab?: LegacySettingsTabId,
  fallbackSub?: SettingsSubTabId | null
): ResolvedSettingsRoute {
  if (typeof window === "undefined") {
    return resolveSettingsRoute(fallbackTab || "general", fallbackSub);
  }
  const params = new URLSearchParams(window.location.search);
  const rawTab = params.get("tab") || fallbackTab || "general";
  const rawSub = params.get("sub") || fallbackSub || undefined;
  return resolveSettingsRoute(rawTab, rawSub);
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
        {SETTINGS_NAV_ITEMS.map((item) => {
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
  items: readonly SettingsNavItemMeta[];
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
      <SettingsNavGroup title={t("settings.groupStudio", "STUDIO")} items={SETTINGS_NAV_ITEMS.filter((i) => i.group === "STUDIO")} selectedTab={selectedTab} onSelect={onSelect} />
      <SettingsNavGroup title={t("settings.groupApplication", "APPLICATION")} items={SETTINGS_NAV_ITEMS.filter((i) => i.group === "APPLICATION")} selectedTab={selectedTab} onSelect={onSelect} />
    </aside>
  );
};

function resolveWorkspaceProjectId(propProjectId?: string): string {
  if (propProjectId) return propProjectId;
  if (typeof window === "undefined") return DEFAULT_FLOW_PROJECT_ID;
  const fromQuery = new URLSearchParams(window.location.search).get("projectId")?.trim();
  if (fromQuery) return fromQuery;
  try {
    return window.localStorage.getItem("cowok.activeProjectId")?.trim() || DEFAULT_FLOW_PROJECT_ID;
  } catch {
    return DEFAULT_FLOW_PROJECT_ID;
  }
}

function pickControlled<T>(controlled: T | undefined, fallback: T): T {
  return controlled !== undefined ? controlled : fallback;
}

function useResolvedSettingsContext(p: SettingsWorkspacePageProps) {
  const local = useWorkbenchSettings();
  const projectId = resolveWorkspaceProjectId(p.projectId);
  const currentTheme = pickControlled(p.currentTheme, local.themeMode);
  const onThemeChange = pickControlled(p.onThemeChange, local.setThemeMode);
  const currentLocale = pickControlled(p.currentLocale, local.currentLocale);
  const onLocaleChange = pickControlled(p.onLocaleChange, local.setCurrentLocale);
  const currentFontSize = pickControlled(p.currentFontSize, local.currentFontSize);
  const onFontSizeChange = pickControlled(p.onFontSizeChange, local.setCurrentFontSize);
  const uiDensity = pickControlled(p.uiDensity, local.uiDensity);
  const onUiDensityChange = pickControlled(p.onUiDensityChange, local.setUiDensity);
  const performancePrefs = pickControlled(p.performancePrefs, local.performancePrefs);
  const onPerformancePrefsChange = pickControlled(p.onPerformancePrefsChange, local.setPerformancePrefs);
  const updateChannel = pickControlled(p.updateChannel, local.updateChannel);
  const onUpdateChannelChange = pickControlled(p.onUpdateChannelChange, local.setUpdateChannel);
  const verifiedLicenseSummary = pickControlled(p.verifiedLicenseSummary, local.verifiedLicenseSummary);
  const onVerifiedLicenseChange = pickControlled(p.onVerifiedLicenseChange, local.setVerifiedLicenseSummary);

  const [reasoningEffort, setReasoningEffortState] = useState<string>(() => loadPersistedSettings().reasoningEffort || "auto");
  const [defaultExportFormat, setDefaultExportFormatState] = useState<DefaultExportFormat>(() => loadPersistedSettings().defaultExportFormat || "html");

  const onReasoningEffortChange = useCallback((effort: string) => {
    setReasoningEffortState(effort);
    savePersistedSettings({ reasoningEffort: effort });
  }, []);
  const onDefaultExportFormatChange = useCallback((fmt: DefaultExportFormat) => {
    setDefaultExportFormatState(fmt);
    savePersistedSettings({ defaultExportFormat: fmt });
  }, []);

  const resetAll = () => {
    onThemeChange("warm");
    onLocaleChange("vi-VN");
    onFontSizeChange("13px");
    onUiDensityChange("comfortable");
    onPerformancePrefsChange(DEFAULT_PERFORMANCE_PREFS);
    onUpdateChannelChange("stable");
    onVerifiedLicenseChange(null);
    onReasoningEffortChange("auto");
    onDefaultExportFormatChange("html");
  };

  return {
    projectId, currentTheme, onThemeChange, currentLocale, onLocaleChange, currentFontSize, onFontSizeChange,
    uiDensity, onUiDensityChange, performancePrefs, onPerformancePrefsChange, updateChannel, onUpdateChannelChange,
    verifiedLicenseSummary, onVerifiedLicenseChange, reasoningEffort, onReasoningEffortChange,
    defaultExportFormat, onDefaultExportFormatChange, resetAll,
  };
}

const SettingsPaneHeader: React.FC<{ meta: SettingsNavItemMeta }> = ({ meta }) => {
  const { t } = useTranslation();
  return (
    <header style={{ display: "flex", flexDirection: "column", gap: "4px", paddingBottom: "8px" }}>
      <div style={{ fontSize: "10.5px", fontWeight: WEIGHT_BOLD, letterSpacing: "0.06em", color: "var(--text-muted)" }}>{meta.group}</div>
      <h1 style={{ margin: 0, fontSize: "18px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{t(meta.labelKey, meta.fallbackLabel)}</h1>
      <p style={{ margin: 0, fontSize: "12px", color: "var(--text-muted)", lineHeight: LINE_HEIGHT_RELAXED }}>{t(meta.descKey, meta.fallbackDesc)}</p>
    </header>
  );
};

function syncSettingsQueryParams(
  nextTab: SettingsTabId,
  nextSub: SettingsSubTabId | null,
  syncUrl?: boolean
): void {
  if (syncUrl === false || typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (!url.pathname.startsWith("/settings") && !url.pathname.startsWith("/plugins")) return;
  url.pathname = "/settings";
  url.searchParams.set("tab", nextTab);
  if (nextSub) url.searchParams.set("sub", nextSub);
  else url.searchParams.delete("sub");
  window.history.replaceState(null, "", `${url.pathname}${url.search}`);
}

function useDocumentThemeSync(theme: ThemeMode): void {
  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.setAttribute("data-theme", theme);
    document.documentElement.dataset.theme = theme;
  }, [theme]);
}

function useSettingsRouteState(p: SettingsWorkspacePageProps, handleBack: () => void) {
  const initialRoute = p.activeTab
    ? resolveSettingsRoute(p.activeTab, p.initialSubTab)
    : resolveInitialRouteFromLocation(p.initialTab, p.initialSubTab);
  const s = useSettingsDialogState(true, handleBack, initialRoute.tab);
  const [selectedSubTab, setSelectedSubTab] = useState<SettingsSubTabId | null>(initialRoute.subTab);
  const effectiveTab: SettingsTabId = p.activeTab ? resolveSettingsRoute(p.activeTab).tab : s.selectedTab;

  useEffect(() => {
    if (!p.activeTab) return;
    const resolved = resolveSettingsRoute(p.activeTab, p.initialSubTab);
    setSelectedSubTab(resolved.subTab);
  }, [p.activeTab, p.initialSubTab]);

  const effectiveSubTab: SettingsSubTabId | null = isValidSubTabForTab(effectiveTab, selectedSubTab)
    ? selectedSubTab
    : getDefaultSubTab(effectiveTab);

  const handleSelectTab = useCallback(
    (nextTab: SettingsTabId, explicitSub?: SettingsSubTabId | null) => {
      const nextSub = explicitSub && isValidSubTabForTab(nextTab, explicitSub)
        ? explicitSub
        : getDefaultSubTab(nextTab);
      s.setSelectedTab(nextTab);
      setSelectedSubTab(nextSub);
      p.onSelectTab?.(nextTab);
      syncSettingsQueryParams(nextTab, nextSub, p.syncUrl);
    },
    [p.onSelectTab, p.syncUrl, s]
  );

  const handleSelectSubTab = useCallback(
    (nextSub: SettingsSubTabId) => {
      setSelectedSubTab(nextSub);
      syncSettingsQueryParams(effectiveTab, nextSub, p.syncUrl);
    },
    [effectiveTab, p.syncUrl]
  );

  return { s, effectiveTab, effectiveSubTab, handleSelectTab, handleSelectSubTab };
}

const MAC_DRAG_REGION_Z_INDEX = 55;

const SettingsWorkspaceMainContent: React.FC<{
  p: SettingsWorkspacePageProps;
  ctx: ReturnType<typeof useResolvedSettingsContext>;
  s: ReturnType<typeof useSettingsDialogState>;
  effectiveTab: SettingsTabId;
  effectiveSubTab: SettingsSubTabId | null;
  handleSelectTab: (next: LegacySettingsTabId, explicitSub?: SettingsSubTabId | null) => void;
  handleSelectSubTab: (nextSub: SettingsSubTabId) => void;
  compact: boolean;
}> = ({ p, ctx, s, effectiveTab, effectiveSubTab, handleSelectTab, handleSelectSubTab, compact }) => {
  const { t } = useTranslation();
  const activeMeta = SETTINGS_NAV_ITEMS.find((it) => it.id === effectiveTab) || SETTINGS_NAV_ITEMS[0];
  const subTabItems = SETTINGS_SUBTAB_META[effectiveTab];
  const isStudioTab = (SETTINGS_STUDIO_TABS as readonly string[]).includes(effectiveTab);
  const isApplicationTab = (SETTINGS_APPLICATION_TABS as readonly string[]).includes(effectiveTab);

  return (
    <div style={{ flex: 1, minHeight: 0, overflowY: "auto", overflowX: "hidden" }}>
      <div style={{ maxWidth: "920px", margin: "0 auto", padding: compact ? "16px" : "28px 36px", display: "flex", flexDirection: "column", gap: "16px", boxSizing: "border-box" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
          <SettingsPaneHeader meta={activeMeta} />
          <SettingsSubTabBar items={subTabItems} activeSubTab={effectiveSubTab} onSelect={handleSelectSubTab} ariaLabel={t(activeMeta.labelKey, activeMeta.fallbackLabel)} />
        </div>
        {isStudioTab && (
          <SettingsStudioPanes activeTab={effectiveTab as "general" | "ai" | "extensions"} activeSubTab={effectiveSubTab} projectId={ctx.projectId} currentTheme={ctx.currentTheme} onThemeChange={ctx.onThemeChange} currentLocale={ctx.currentLocale} onLocaleChange={ctx.onLocaleChange} currentFontSize={ctx.currentFontSize} onFontSizeChange={ctx.onFontSizeChange} uiDensity={ctx.uiDensity} onUiDensityChange={ctx.onUiDensityChange} performancePrefs={ctx.performancePrefs} onPerformancePrefsChange={ctx.onPerformancePrefsChange} reasoningEffort={ctx.reasoningEffort} onReasoningEffortChange={ctx.onReasoningEffortChange} defaultExportFormat={ctx.defaultExportFormat} onDefaultExportFormatChange={ctx.onDefaultExportFormatChange} dialogState={s} onSelectTab={handleSelectTab} onVerifiedLicenseChange={ctx.onVerifiedLicenseChange} initialLearnFilter={p.initialLearnFilter} />
        )}
        {isApplicationTab && (
          <SettingsApplicationPanes activeTab={effectiveTab as "observability" | "privacy" | "license" | "support"} activeSubTab={effectiveSubTab} projectId={ctx.projectId} activeSessionId={p.activeSessionId} currentLocale={ctx.currentLocale} updateChannel={ctx.updateChannel} onUpdateChannelChange={ctx.onUpdateChannelChange} verifiedLicenseSummary={ctx.verifiedLicenseSummary} onVerifiedLicenseChange={ctx.onVerifiedLicenseChange} dialogState={s} onResetLocalPrefs={ctx.resetAll} />
        )}
      </div>
    </div>
  );
};

export const SettingsWorkspacePage: React.FC<SettingsWorkspacePageProps> = (p) => {
  const { t } = useTranslation();
  const ctx = useResolvedSettingsContext(p);
  const compact = useIsCompactViewport();
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleBack = useCallback(() => { if (p.onBack) p.onBack(); else navigateBackToWorkbench(ctx.projectId); }, [p.onBack, ctx.projectId]);
  const { s, effectiveTab, effectiveSubTab, handleSelectTab, handleSelectSubTab } = useSettingsRouteState(p, handleBack);

  useDocumentThemeSync(ctx.currentTheme);
  useEffect(() => () => { if (closeTimerRef.current) clearTimeout(closeTimerRef.current); }, []);
  const isMacOverlay = isMacTauriOverlay();

  return (
    <div data-testid="settings-workspace-page" data-theme={ctx.currentTheme} className={`theme-${ctx.currentTheme}`} style={{ display: "flex", flexDirection: compact ? "column" : "row", width: "100%", height: "100%", minHeight: 0, backgroundColor: "var(--bg-canvas)", color: "var(--text-primary)", fontFamily: "var(--font-sans)", fontSize: ctx.currentFontSize, overflow: "hidden", position: "relative" }}>
      {isMacOverlay && (
        <div data-tauri-drag-region="" style={{ position: "fixed", top: 0, left: 0, right: 0, height: "32px", zIndex: MAC_DRAG_REGION_Z_INDEX, WebkitAppRegion: "drag" } as React.CSSProperties} />
      )}
      {compact ? <SettingsMobileNavStrip selectedTab={effectiveTab} onSelect={(tab) => handleSelectTab(tab)} onBack={handleBack} /> : <SettingsDesktopSidebar selectedTab={effectiveTab} onSelect={(tab) => handleSelectTab(tab)} onBack={handleBack} isMacOverlay={isMacOverlay} />}
      <main data-project-id={ctx.projectId} style={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
        <SettingsWorkspaceMainContent p={p} ctx={ctx} s={s} effectiveTab={effectiveTab} effectiveSubTab={effectiveSubTab} handleSelectTab={handleSelectTab} handleSelectSubTab={handleSelectSubTab} compact={compact} />
        <SettingsFooterActions savedFeedback={s.savedFeedback} isSaving={s.isSaving} syncWarning={s.syncWarning} showSaveButton={isSaveableSettingsPane(effectiveTab, effectiveSubTab)} backLabel={t("settings.backToWorkbench", "Quay lại")} onBack={handleBack} onSave={() => void executeWorkspaceSettingsSave({ currentTheme: ctx.currentTheme, currentLocale: ctx.currentLocale, currentFontSize: ctx.currentFontSize, state: s, onSavedDone: p.isModalWrapper ? handleBack : undefined, closeTimerRef })} />
      </main>
    </div>
  );
};
