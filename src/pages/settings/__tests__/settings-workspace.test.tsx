// @vitest-environment jsdom
// @story 16.6
// @implements AC-01, AC-02, AC-03, AC-04, AC-05, AC-06
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { apiBotFleet } from "../../../api/bot-fleet";
import { apiDecision } from "../../../api/decision";
import { apiDistributionClient } from "../../../api/distribution-client";
import { apiMcpGateway } from "../../../api/mcp-gateway";
import { apiPluginCenter } from "../../../api/plugin-center";
import { apiSupport } from "../../../api/support";
import { apiWorkbenchSettings } from "../../../api/workbench-settings";
import { setGlobalLocale } from "../../../hooks/useTranslation";
import {
  normalizeSettingsTab,
  SETTINGS_APPLICATION_TABS,
  SETTINGS_STUDIO_TABS,
} from "../../../lib/validations/settings-workspace";
import {
  loadPersistedSettings,
  savePersistedSettings,
  WORKBENCH_SETTINGS_STORAGE_KEY,
} from "../../../utils/workbench-settings-storage";
import { MainSidebar } from "../../workbench/components/MainSidebar";
import { SettingsModal } from "../../workbench/components/SettingsModal";
import { WorkbenchTopNav } from "../../workbench/components/WorkbenchTopNav";
import { SettingsWorkspacePage } from "../SettingsWorkspacePage";

function mockDaemonEndpoints() {
  vi.spyOn(apiWorkbenchSettings, "listAgentSettings").mockResolvedValue([]);
  vi.spyOn(apiWorkbenchSettings, "listMcpServers").mockResolvedValue([]);
  vi.spyOn(apiWorkbenchSettings, "scanDoctor").mockResolvedValue({
    clis: [{ id: "agy", name: "Antigravity", command: "agy", category: "ide", installed: true, authenticated: true, status: "ready", latencyMs: 4, models: [] }],
    tools: [],
    scanMode: "passive",
    scannedAt: new Date().toISOString(),
  });
  vi.spyOn(apiWorkbenchSettings, "getDoctorCliMatrix").mockResolvedValue({
    clis: [],
    tools: [],
    scanMode: "passive",
    scannedAt: new Date().toISOString(),
  });
  vi.spyOn(apiWorkbenchSettings, "getDoctorUsage").mockResolvedValue({
    providers: [],
    checkedAt: new Date().toISOString(),
    checkedAtEpochMs: Date.now(),
  });
  vi.spyOn(apiDecision, "getDecisionConfig").mockResolvedValue({
    ok: true,
    data: {
      decisionMode: "local_only",
      selectedDecisionModel: "typesafe_jev",
      activeStatus: "local_only_offline",
      hasConfiguredKey: false,
      maskedKeyHint: null,
      endpointOverride: null,
      allowCrossProviderFailover: false,
    },
    requestId: "req-dec",
  });
  vi.spyOn(apiDecision, "listByosAccounts").mockResolvedValue({
    ok: true,
    data: { accounts: [], switchPolicy: "manual_only" },
    requestId: "req-byos",
  });
  vi.spyOn(apiSupport, "getTelemetryPreferences").mockResolvedValue({
    ok: true,
    data: {
      telemetryEnabled: false,
      effectiveEnabled: false,
      envLocked: false,
      lockedReason: null,
      airgapped: true,
      installId: "inst-16-6",
      pendingOutboxCount: 0,
      updatedAt: Date.now(),
    },
    requestId: "req-tel",
  });
  vi.spyOn(apiBotFleet, "getProvidersStatus").mockResolvedValue({
    ok: true,
    data: {
      sandboxProtocol: "posix_0600_fd_pgid",
      sessionDirIsolated: true,
      adapterCount: 0,
      readyAdapterCount: 0,
      adapters: [],
      byokProviders: [],
      checkedAt: new Date().toISOString(),
    },
    requestId: "req-fleet",
  });
  vi.spyOn(apiPluginCenter, "getHarnessMetrics").mockResolvedValue({
    ok: true,
    data: {
      scope: "global",
      projectId: null,
      summary: {
        totalEvents: 12,
        firstTryHitRate: 0.75,
        reRequestRate: 0.1,
        gropingCount: 0,
        primaryGoalDriftRate: 0,
        cacheHitRatio: 0.5,
        statelessProbeCount: 2,
        tokensIn: 1000,
        tokensOut: 500,
        cachedTokens: 200,
        p50LatencyMs: 85,
        p95LatencyMs: 210,
      },
      breakdown: [],
    },
  });
  vi.spyOn(apiPluginCenter, "getPluginRegistry").mockResolvedValue([]);
  vi.spyOn(apiPluginCenter, "listLearnCards").mockResolvedValue([]);
  vi.spyOn(apiMcpGateway, "getExternalActivity").mockResolvedValue({
    serverUrl: "http://127.0.0.1:4173/mcp",
    hosts: [],
    policies: [],
    activities: [],
    backups: [],
    generatedAt: new Date().toISOString(),
  });
}

describe("Story 16.6: Full-Viewport Settings Workspace, Interactive Footer & IA Cleanup", () => {
  beforeEach(() => {
    window.localStorage.clear();
    setGlobalLocale("vi-VN");
    mockDaemonEndpoints();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    setGlobalLocale("vi-VN");
  });

  it("UT-16.6-01: normalizes legacy and unknown tabs safely and persists zero-secret preferences", () => {
    expect(SETTINGS_STUDIO_TABS).toEqual(["agents", "general", "appearance", "performance", "automations"]);
    expect(SETTINGS_APPLICATION_TABS).toEqual(["mcp", "privacy", "usage", "license", "updates"]);
    expect(normalizeSettingsTab("models")).toBe("agents");
    expect(normalizeSettingsTab("unknown-tab")).toBe("agents");
    expect(normalizeSettingsTab(null)).toBe("agents");
    expect(normalizeSettingsTab("privacy")).toBe("privacy");

    savePersistedSettings({
      theme: "night",
      locale: "en-US",
      uiDensity: "compact",
      updateChannel: "beta",
      performancePrefs: {
        autoContextSlice: false,
        qcConcurrencyLimit: 4,
        reduceMotion: true,
        hardwareAcceleration: true,
      },
      ...({ apiKey: "sk-secret-must-not-persist", oauthToken: "tok-secret" } as Record<string, unknown>),
    });

    const raw = window.localStorage.getItem(WORKBENCH_SETTINGS_STORAGE_KEY) || "";
    expect(raw).not.toContain("sk-secret-must-not-persist");
    expect(raw).not.toContain("tok-secret");
    const loaded = loadPersistedSettings();
    expect(loaded.uiDensity).toBe("compact");
    expect(loaded.updateChannel).toBe("beta");
    expect(loaded.performancePrefs?.qcConcurrencyLimit).toBe(4);
    expect(loaded.performancePrefs?.reduceMotion).toBe(true);
  });

  it("UT-16.6-02: renders all 10 STUDIO + APPLICATION tabs, supports Escape back, and preserves SettingsModal wrapper", async () => {
    const onBack = vi.fn();
    render(<SettingsWorkspacePage initialTab="models" onBack={onBack} syncUrl={false} />);

    expect(screen.getByTestId("settings-workspace-page")).toBeTruthy();
    expect(screen.getByTestId("settings-pane-agents")).toBeTruthy();

    const allTabs = [...SETTINGS_STUDIO_TABS, ...SETTINGS_APPLICATION_TABS];
    for (const tabId of allTabs) {
      const navBtn = screen.getByTestId(`settings-nav-${tabId}`);
      expect(navBtn).toBeTruthy();
      fireEvent.click(navBtn);
      await waitFor(() => {
        expect(screen.getByTestId(`settings-pane-${tabId}`)).toBeTruthy();
      });
    }

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onBack).toHaveBeenCalledTimes(1);
    cleanup();

    const onClose = vi.fn();
    render(
      <SettingsModal
        isOpen
        onClose={onClose}
        currentTheme="warm"
        onThemeChange={vi.fn()}
        currentLocale="vi-VN"
        onLocaleChange={vi.fn()}
        currentFontSize="13px"
        onFontSizeChange={vi.fn()}
        activeTab="models"
      />
    );
    expect(document.querySelector('[data-ff-id="settings-modal"]')).toBeTruthy();
    expect(screen.getByTestId("settings-pane-agents")).toBeTruthy();
  });

  it("UT-16.6-03: rejects invalid Ed25519 offline license fail-closed without user-supplied pubkey and handles offline update manifest gracefully", async () => {
    const manifestSpy = vi
      .spyOn(apiDistributionClient, "getLatestReleaseManifest")
      .mockRejectedValueOnce(new Error("offline"));
    vi.spyOn(apiDistributionClient, "getSignedCatalogManifest").mockRejectedValueOnce(new Error("offline"));

    render(<SettingsWorkspacePage initialTab="license" syncUrl={false} />);
    expect(screen.queryByTestId("license-pubkey-input")).toBeNull();
    fireEvent.change(screen.getByTestId("license-token-input"), { target: { value: "not-a-valid-token" } });
    fireEvent.click(screen.getByTestId("license-verify-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("license-error-alert").textContent).toContain("MISSING_TOKEN_PREFIX");
    });
    expect(screen.queryByTestId("license-verified-badge")).toBeNull();

    fireEvent.click(screen.getByTestId("settings-nav-updates"));
    fireEvent.click(screen.getByTestId("updates-channel-beta"));
    fireEvent.click(screen.getByTestId("updates-check-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("updates-offline-notice")).toBeTruthy();
    });
    expect(manifestSpy).toHaveBeenCalledWith("beta");
  });

  it("UT-16.6-04: upgrades MainSidebar footer theme/locale popovers, routes Customizations to /plugins, and cleans TopNav", () => {
    const onOpenSettings = vi.fn();
    const onThemeChange = vi.fn();
    const onLocaleChange = vi.fn();

    render(
      <div>
        <WorkbenchTopNav projectId="proj-166" projectName="Story 16.6" />
        <MainSidebar
          projectId="proj-166"
          projectName="Story 16.6"
          projects={[{ id: "proj-166", name: "Story 16.6" }]}
          sessions={[]}
          activeSessionId=""
          onSelectSession={vi.fn()}
          onOpenNewConversationModal={vi.fn()}
          onOpenSettings={onOpenSettings}
          currentLocale="vi-VN"
          onLocaleChange={onLocaleChange}
          themeMode="warm"
          onThemeChange={onThemeChange}
        />
      </div>
    );

    expect(screen.queryByTestId("nav-plugin-center")).toBeNull();
    expect(screen.getByTestId("nav-support-drawer-btn")).toBeTruthy();

    const customLink = screen.getByTestId("sidebar-customizations-btn") as HTMLAnchorElement;
    expect(customLink.getAttribute("href")).toBe("/plugins?projectId=proj-166");

    fireEvent.click(screen.getByTestId("sidebar-automations-btn"));
    expect(onOpenSettings).toHaveBeenCalledWith("automations");

    fireEvent.click(screen.getByTestId("sidebar-footer-theme-btn"));
    expect(screen.getByTestId("sidebar-footer-theme-popover")).toBeTruthy();
    fireEvent.click(screen.getByTestId("sidebar-theme-option-night"));
    expect(onThemeChange).toHaveBeenCalledWith("night");
    expect(screen.queryByTestId("sidebar-footer-theme-popover")).toBeNull();

    fireEvent.click(screen.getByTestId("sidebar-footer-locale-btn"));
    const localePopover = screen.getByTestId("sidebar-footer-locale-popover");
    expect(localePopover.querySelectorAll('[role="menuitemradio"]')).toHaveLength(9);
    fireEvent.click(screen.getByTestId("sidebar-locale-option-en-US"));
    expect(onLocaleChange).toHaveBeenCalledWith("en-US");
    expect(screen.queryByTestId("sidebar-footer-locale-popover")).toBeNull();

    fireEvent.click(screen.getByTestId("sidebar-footer-theme-btn"));
    expect(screen.getByTestId("sidebar-footer-theme-popover")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("sidebar-footer-theme-popover")).toBeNull();

    fireEvent.click(screen.getByTestId("sidebar-footer-settings-btn"));
    expect(onOpenSettings).toHaveBeenCalledWith("agents");
  });

  it("UT-16.6-05: strips injected localStorage secret keys on load and hydrates GeneralStudioTab reasoningEffort & defaultExportFormat", () => {
    window.localStorage.setItem(
      WORKBENCH_SETTINGS_STORAGE_KEY,
      JSON.stringify({
        theme: "monochrome",
        defaultModel: "cowok-swarm",
        reasoningEffort: "high",
        defaultExportFormat: "pdf",
        apiKey: "sk-injected-secret",
        oauthToken: "oauth-injected-secret",
        byosToken: "byos-injected-secret",
      })
    );

    const loaded = loadPersistedSettings() as Record<string, unknown>;
    expect(loaded.apiKey).toBeUndefined();
    expect(loaded.oauthToken).toBeUndefined();
    expect(loaded.byosToken).toBeUndefined();
    expect(loaded.defaultModel).toBe("");
    expect(loaded.reasoningEffort).toBe("high");
    expect(loaded.defaultExportFormat).toBe("pdf");

    savePersistedSettings({ reasoningEffort: "medium", defaultExportFormat: "svg" });
    render(<SettingsWorkspacePage initialTab="general" syncUrl={false} />);

    expect(screen.getByTestId("settings-reasoning-select").textContent).toContain("Medium");
    const svgBtn = screen.getByTestId("settings-export-fmt-svg");
    expect(svgBtn.style.borderBottom).toContain("var(--action-primary)");

    fireEvent.click(screen.getByTestId("settings-export-fmt-json"));
    expect(loadPersistedSettings().defaultExportFormat).toBe("json");

    fireEvent.click(screen.getByTestId("settings-reasoning-select"));
    fireEvent.click(screen.getByTestId("settings-reasoning-select-option-low"));
    expect(loadPersistedSettings().reasoningEffort).toBe("low");
  });

  it("UT-16.6-06: syncs html[data-theme] in controlled mode and renders Sun for dim vs Moon for monochrome", () => {
    const { rerender } = render(
      <SettingsWorkspacePage initialTab="appearance" syncUrl={false} currentTheme="night" onThemeChange={vi.fn()} />
    );
    expect(document.documentElement.getAttribute("data-theme")).toBe("night");

    rerender(
      <SettingsWorkspacePage initialTab="appearance" syncUrl={false} currentTheme="dim" onThemeChange={vi.fn()} />
    );
    expect(document.documentElement.getAttribute("data-theme")).toBe("dim");
    cleanup();

    const sidebarProps = {
      projectId: "proj-166",
      projectName: "Story 16.6",
      projects: [{ id: "proj-166", name: "Story 16.6" }],
      sessions: [],
      activeSessionId: "",
      onSelectSession: vi.fn(),
      onOpenNewConversationModal: vi.fn(),
      onOpenSettings: vi.fn(),
      currentLocale: "vi-VN",
      onLocaleChange: vi.fn(),
      onThemeChange: vi.fn(),
    };
    const rendered = render(<MainSidebar {...sidebarProps} themeMode="dim" />);
    const themeBtn = screen.getByTestId("sidebar-footer-theme-btn");
    expect(themeBtn.querySelector(".icon-sun")).toBeTruthy();

    rendered.rerender(<MainSidebar {...sidebarProps} themeMode="monochrome" />);
    expect(screen.getByTestId("sidebar-footer-theme-btn").querySelector(".icon-moon")).toBeTruthy();
  });
});
