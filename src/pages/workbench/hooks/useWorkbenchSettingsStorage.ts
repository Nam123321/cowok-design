// @story 04.1, 04.2, 16.6
// @implements AC-01, AC-02, AC-03, AC-05
import { useCallback, useEffect, useState } from "react";
import {
  DEFAULT_PERFORMANCE_PREFS,
  normalizeSettingsTab,
  type LegacySettingsTabId,
  type PerformancePrefs,
  type SettingsTabId,
  type UiDensity,
  type UpdateChannel,
  type VerifiedLicenseSummary,
} from "../../../lib/validations/settings-workspace";
import {
  getGlobalLocale,
  loadPersistedSettings,
  savePersistedSettings,
  setGlobalLocale,
  WORKBENCH_SETTINGS_STORAGE_KEY,
} from "../../../utils/workbench-settings-storage";
import type { ThemeMode } from "../components/WorkbenchTopNav";

export { WORKBENCH_SETTINGS_STORAGE_KEY, loadPersistedSettings, savePersistedSettings };

function useDocumentThemeAndDensityEffect(
  themeMode: ThemeMode,
  uiDensity: UiDensity,
  reduceMotion: boolean,
  currentFontSize: string
) {
  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.setAttribute("data-theme", themeMode);
      document.documentElement.dataset.theme = themeMode;
      document.documentElement.dataset.density = uiDensity;
      document.documentElement.dataset.reduceMotion = String(reduceMotion);
      document.documentElement.dataset.fontSize = currentFontSize;
      document.documentElement.style.setProperty("--app-font-size", currentFontSize);
    }
  }, [themeMode, uiDensity, reduceMotion, currentFontSize]);
}

function useSettingsModalState() {
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsActiveTab, setSettingsActiveTabState] = useState<SettingsTabId>("general");

  const setSettingsActiveTab = useCallback((tab: LegacySettingsTabId) => {
    setSettingsActiveTabState(normalizeSettingsTab(tab));
  }, []);
  const openSettings = useCallback((tab: LegacySettingsTabId = "general") => {
    setSettingsActiveTabState(normalizeSettingsTab(tab));
    setIsSettingsOpen(true);
  }, []);

  return {
    isSettingsOpen,
    setIsSettingsOpen,
    settingsActiveTab,
    setSettingsActiveTab,
    openSettings,
  };
}

export function useWorkbenchSettings() {
  const initial = loadPersistedSettings();
  const [themeMode, setThemeModeState] = useState<ThemeMode>(initial.theme || "warm");
  const [currentLocale, setCurrentLocaleState] = useState<string>(initial.locale || getGlobalLocale());
  const [currentFontSize, setCurrentFontSizeState] = useState(initial.fontSize || "13px");
  const [uiDensity, setUiDensityState] = useState<UiDensity>(initial.uiDensity || "comfortable");
  const [performancePrefs, setPerformancePrefsState] = useState<PerformancePrefs>(
    initial.performancePrefs || DEFAULT_PERFORMANCE_PREFS
  );
  const [updateChannel, setUpdateChannelState] = useState<UpdateChannel>(initial.updateChannel || "stable");
  const [verifiedLicenseSummary, setVerifiedLicenseSummaryState] = useState<VerifiedLicenseSummary | null>(
    initial.verifiedLicenseSummary ?? null
  );
  const modalState = useSettingsModalState();

  const setThemeMode = useCallback((t: ThemeMode) => { setThemeModeState(t); savePersistedSettings({ theme: t }); }, []);
  const setCurrentLocale = useCallback((l: string) => { setCurrentLocaleState(l); setGlobalLocale(l); savePersistedSettings({ locale: l }); }, []);

  useEffect(() => {
    if (currentLocale && getGlobalLocale() !== currentLocale) {
      setGlobalLocale(currentLocale);
    }
  }, [currentLocale]);
  const setCurrentFontSize = useCallback((s: string) => { setCurrentFontSizeState(s); savePersistedSettings({ fontSize: s }); }, []);
  const setUiDensity = useCallback((d: UiDensity) => { setUiDensityState(d); savePersistedSettings({ uiDensity: d }); }, []);
  const setPerformancePrefs = useCallback((prefs: PerformancePrefs) => {
    setPerformancePrefsState(prefs);
    savePersistedSettings({ performancePrefs: prefs, autoContextSlice: prefs.autoContextSlice });
  }, []);
  const setUpdateChannel = useCallback((c: UpdateChannel) => { setUpdateChannelState(c); savePersistedSettings({ updateChannel: c }); }, []);
  const setVerifiedLicenseSummary = useCallback((lic: VerifiedLicenseSummary | null) => {
    setVerifiedLicenseSummaryState(lic);
    savePersistedSettings({ verifiedLicenseSummary: lic });
  }, []);

  useDocumentThemeAndDensityEffect(themeMode, uiDensity, performancePrefs.reduceMotion, currentFontSize);

  return {
    themeMode, setThemeMode, currentLocale, setCurrentLocale, currentFontSize, setCurrentFontSize,
    uiDensity, setUiDensity, performancePrefs, setPerformancePrefs, updateChannel, setUpdateChannel,
    verifiedLicenseSummary, setVerifiedLicenseSummary, ...modalState,
  };
}
