// @story 19.1
// @implements SIM-19.1-01..04 (Web Research & Opt-In Agy Search Settings, Parent-Child Guard, Session-Only Badge & 44px SwitchRow Touch Target)
// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_PERFORMANCE_PREFS,
  PerformancePrefsSchema,
  type PerformancePrefs,
} from "@/lib/validations/settings-workspace";
import {
  WORKBENCH_SETTINGS_STORAGE_KEY,
  loadPersistedSettings,
  resolveWebResearchRuntimeFlags,
  savePersistedSettings,
} from "@/utils/workbench-settings-storage";
import { BotFleetExecuteRequestSchema } from "@/lib/validations/bot-fleet";
import { BotFleetApiClient } from "@/api/bot-fleet";

vi.mock("@/pages/workbench/components/SettingsGeneralModelsPane", () => ({
  FONT_SIZES: [],
  SUPPORTED_LOCALES: [{ code: "en-US", label: "English" }],
  THEME_OPTIONS: [],
  ModelsByosSection: () => <div data-testid="mock-models-byos" />,
}));

vi.mock("@/pages/settings/AccountSettingsPane", () => ({
  AccountSettingsPane: () => <div data-testid="mock-account" />,
}));

vi.mock("@/pages/settings/SettingsExtensionsPane", () => ({
  SettingsExtensionsPane: () => <div data-testid="mock-extensions" />,
}));

vi.mock("@/pages/settings/SettingsUsageLicensePanes", () => ({
  UsageApplicationTab: () => <div data-testid="mock-usage" />,
}));

import { SettingsStudioPanes } from "@/pages/settings/SettingsStudioPanes";

function createDialogStateMock() {
  return {
    defaultModel: "",
    setDefaultModel: vi.fn(),
    byosEndpoint: "",
    setByosEndpoint: vi.fn(),
    ephemeralKeys: {},
    setEphemeralKeys: vi.fn(),
    showKeys: false,
    setShowKeys: vi.fn(),
    vaultMode: "default",
    setVaultMode: vi.fn(),
    permissionMode: "ask",
    setPermissionMode: vi.fn(),
  } as unknown as Parameters<typeof SettingsStudioPanes>[0]["dialogState"];
}

function renderAgentsTab(
  prefs: PerformancePrefs,
  onChange: (next: PerformancePrefs) => void = vi.fn()
) {
  return render(
    <SettingsStudioPanes
      activeTab="ai"
      activeSubTab="agents"
      projectId="proj-19-1"
      currentTheme="warm"
      onThemeChange={vi.fn()}
      currentLocale="en-US"
      onLocaleChange={vi.fn()}
      currentFontSize="13px"
      onFontSizeChange={vi.fn()}
      uiDensity="comfortable"
      onUiDensityChange={vi.fn()}
      performancePrefs={prefs}
      onPerformancePrefsChange={onChange}
      dialogState={createDialogStateMock()}
      onSelectTab={vi.fn()}
      onVerifiedLicenseChange={vi.fn()}
    />
  );
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("STORY-19.1 Web Research & Search settings", () => {
  it("defaults webResearchEnabled=true and agyAllowWebSearch=false and migrates legacy storage safely", () => {
    expect(DEFAULT_PERFORMANCE_PREFS.webResearchEnabled).toBe(true);
    expect(DEFAULT_PERFORMANCE_PREFS.agyAllowWebSearch).toBe(false);

    const parsed = PerformancePrefsSchema.parse({ autoContextSlice: false });
    expect(parsed.webResearchEnabled).toBe(true);
    expect(parsed.agyAllowWebSearch).toBe(false);

    window.localStorage.setItem(
      WORKBENCH_SETTINGS_STORAGE_KEY,
      JSON.stringify({ performancePrefs: { autoContextSlice: true } })
    );
    const loaded = loadPersistedSettings();
    expect(loaded.performancePrefs?.webResearchEnabled).toBe(true);
    expect(loaded.performancePrefs?.agyAllowWebSearch).toBe(false);

    savePersistedSettings({
      performancePrefs: {
        ...DEFAULT_PERFORMANCE_PREFS,
        webResearchEnabled: false,
        agyAllowWebSearch: true,
      },
    });
    expect(resolveWebResearchRuntimeFlags(loadPersistedSettings().performancePrefs)).toEqual({
      webResearchEnabled: false,
      agyAllowWebSearch: false,
    });
  });

  it("forwards webResearchEnabled and agyAllowWebSearch defaults in BotFleetApiClient.executePrompt", async () => {
    expect(
      BotFleetExecuteRequestSchema.safeParse({
        sessionId: "s-19-1",
        prompt: "Inspect docs",
        webResearchEnabled: false,
        agyAllowWebSearch: true,
      }).success
    ).toBe(true);

    savePersistedSettings({
      performancePrefs: {
        ...DEFAULT_PERFORMANCE_PREFS,
        webResearchEnabled: false,
        agyAllowWebSearch: true,
      },
    });

    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (String(url).includes("/auth/")) {
        return new Response(
          JSON.stringify({ sessionToken: "test-session-token-19-1" }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            executionId: "exec-1",
            mode: "byos",
            providerId: "agy",
            adapterId: "agy",
            modelId: "default",
            normalizedContent: "ok",
            ansiSequencesStripped: 0,
            jsonBlocksExtracted: 0,
            svgViewboxesInjected: 0,
            cooldownApplied: false,
            failoverProviders: [],
            pgidReaped: false,
            timedOut: false,
            durationMs: 12,
            executedAt: Date.now(),
          },
          requestId: "req-1",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });
    const prevFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      const client = new BotFleetApiClient({ baseUrl: "http://127.0.0.1:43123" });
      await client.executePrompt({ sessionId: "s-19-1", prompt: "Inspect docs" });
      const execCall = fetchMock.mock.calls.find(([url]) =>
        String(url).includes("/api/v1/bot-fleet/execute")
      );
      const reqInit = execCall?.[1] as RequestInit;
      const body = JSON.parse(String(reqInit.body));
      expect(body.webResearchEnabled).toBe(false);
      expect(body.agyAllowWebSearch).toBe(false);
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it("renders both toggles co-located in one card with session-only badge and 44px touch targets", () => {
    renderAgentsTab({ ...DEFAULT_PERFORMANCE_PREFS });

    const card = screen.getByTestId("settings-card-web-research");
    const parentToggle = screen.getByTestId("toggle-web-research-enabled");
    const childToggle = screen.getByTestId("toggle-agy-allow-web-search");
    const badge = screen.getByTestId("toggle-agy-allow-web-search-badge");

    expect(card.contains(parentToggle)).toBe(true);
    expect(card.contains(childToggle)).toBe(true);
    expect(parentToggle.getAttribute("aria-checked")).toBe("true");
    expect(childToggle.getAttribute("aria-checked")).toBe("false");
    expect(childToggle.hasAttribute("disabled")).toBe(false);
    expect(badge.textContent?.trim().length).toBeGreaterThan(0);
    expect(badge.textContent?.toLowerCase()).toMatch(/session-only|chỉ áp dụng theo phiên/);

    expect(parentToggle.style.minWidth).toBe("44px");
    expect(parentToggle.style.minHeight).toBe("44px");
    expect(childToggle.style.minWidth).toBe("44px");
    expect(childToggle.style.minHeight).toBe("44px");
  });

  it("fires onPerformancePrefsChange when toggling web research and opt-in Agy web search", () => {
    const onChange = vi.fn();
    renderAgentsTab({ ...DEFAULT_PERFORMANCE_PREFS }, onChange);

    fireEvent.click(screen.getByTestId("toggle-agy-allow-web-search"));
    expect(onChange).toHaveBeenCalledWith({
      ...DEFAULT_PERFORMANCE_PREFS,
      agyAllowWebSearch: true,
    });

    fireEvent.click(screen.getByTestId("toggle-web-research-enabled"));
    expect(onChange).toHaveBeenCalledWith({
      ...DEFAULT_PERFORMANCE_PREFS,
      webResearchEnabled: false,
    });
  });

  it("disables agyAllowWebSearch with aria-disabled and inline helper text when webResearchEnabled is false", () => {
    const onChange = vi.fn();
    renderAgentsTab(
      {
        ...DEFAULT_PERFORMANCE_PREFS,
        webResearchEnabled: false,
        agyAllowWebSearch: true,
      },
      onChange
    );

    const childToggle = screen.getByTestId("toggle-agy-allow-web-search");
    expect(childToggle.hasAttribute("disabled")).toBe(true);
    expect(childToggle.getAttribute("aria-disabled")).toBe("true");
    expect(childToggle.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByTestId("toggle-agy-allow-web-search-helper").textContent).toBeTruthy();

    fireEvent.click(childToggle);
    expect(onChange).not.toHaveBeenCalled();
  });
});
