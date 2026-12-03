// @story 04.1, 04.2, 08.4, 16.6
// @implements AC-01, AC-02 (Full-Viewport Settings Workspace Wrapper Preserving SettingsModalProps Compatibility)
import React from "react";
import { useTranslation } from "../../../hooks/useTranslation";
import type {
  LegacySettingsTabId,
  PerformancePrefs,
  SettingsTabId,
  UiDensity,
  UpdateChannel,
  VerifiedLicenseSummary,
} from "../../../lib/validations/settings-workspace";
import { SettingsWorkspacePage } from "../../settings/SettingsWorkspacePage";
import { DEFAULT_FLOW_PROJECT_ID } from "../constants";
import { FONT_SIZES, SUPPORTED_LOCALES } from "./SettingsGeneralModelsPane";
import type { ThemeMode } from "./WorkbenchTopNav";

export { FONT_SIZES, SUPPORTED_LOCALES };
export type SettingsTab = LegacySettingsTabId;

const Z_INDEX_MODAL = 9999;

export interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId?: string;
  currentTheme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
  currentLocale: string;
  onLocaleChange: (locale: string) => void;
  currentFontSize: string;
  onFontSizeChange: (fontSize: string) => void;
  activeTab?: LegacySettingsTabId;
  onTabChange?: (tab: SettingsTabId) => void;
  uiDensity?: UiDensity;
  onUiDensityChange?: (density: UiDensity) => void;
  performancePrefs?: PerformancePrefs;
  onPerformancePrefsChange?: (prefs: PerformancePrefs) => void;
  updateChannel?: UpdateChannel;
  onUpdateChannelChange?: (channel: UpdateChannel) => void;
  verifiedLicenseSummary?: VerifiedLicenseSummary | null;
  onVerifiedLicenseChange?: (summary: VerifiedLicenseSummary | null) => void;
}

const FULL_VIEWPORT_WRAPPER_STYLE: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: Z_INDEX_MODAL,
  backgroundColor: "var(--bg-canvas)",
  display: "flex",
  flexDirection: "column",
};

export const SettingsModal: React.FC<SettingsModalProps> = (p) => {
  const { t } = useTranslation();
  if (!p.isOpen) return null;

  const titleText = t("settings.title", "Cài đặt & Tùy biến Hệ thống");
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={titleText}
      data-ff-id="settings-modal"
      style={FULL_VIEWPORT_WRAPPER_STYLE}
    >
      <SettingsWorkspacePage
        projectId={p.projectId || DEFAULT_FLOW_PROJECT_ID}
        initialTab={p.activeTab || "general"}
        activeTab={p.onTabChange ? p.activeTab : undefined}
        onSelectTab={p.onTabChange}
        onBack={p.onClose}
        syncUrl={false}
        isModalWrapper
        currentTheme={p.currentTheme}
        onThemeChange={p.onThemeChange}
        currentLocale={p.currentLocale}
        onLocaleChange={p.onLocaleChange}
        currentFontSize={p.currentFontSize}
        onFontSizeChange={p.onFontSizeChange}
        uiDensity={p.uiDensity}
        onUiDensityChange={p.onUiDensityChange}
        performancePrefs={p.performancePrefs}
        onPerformancePrefsChange={p.onPerformancePrefsChange}
        updateChannel={p.updateChannel}
        onUpdateChannelChange={p.onUpdateChannelChange}
        verifiedLicenseSummary={p.verifiedLicenseSummary}
        onVerifiedLicenseChange={p.onVerifiedLicenseChange}
      />
    </div>
  );
};
