// @vitest-environment jsdom
// @story 16.2
// @implements AC-01, AC-02, AC-04, AC-05 (Unified 3-Group Provider Frame, 2-Tab Decision Setup, ManualOnly Switcher & Persisted Lock)
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { apiDecision } from "@/api/decision";
import { apiWorkbenchSettings } from "@/api/workbench-settings";
import { DecisionEngineOnboardingCard } from "@/features/chat-vault/DecisionEngineOnboardingCard";
import { ModelVisibilitySelector } from "@/components/workbench/ModelVisibilitySelector";
import { useAgentChatConversation } from "@/pages/workbench/hooks/useAgentChatConversation";
import { OnboardingWizardModal } from "../OnboardingWizardModal";
import { SettingsGeneralModelsPane } from "../SettingsGeneralModelsPane";
import { SettingsProviderQuotaPanel } from "../SettingsProviderQuotaPanel";

describe("Story 16.2: Unified 3-Group Provider Frame, 2-Tab Decision Engine Setup & ManualOnly BYOS", () => {
  beforeEach(() => {
    vi.spyOn(apiWorkbenchSettings, "scanDoctor").mockResolvedValue({
      clis: [
        {
          id: "agy",
          name: "Google Antigravity CLI",
          command: "agy",
          category: "ide",
          installed: true,
          authenticated: true,
          status: "ready",
          latencyMs: 5,
          accountLabel: "work@cowok.ai",
          models: [],
        },
        {
          id: "claude",
          name: "Claude Code",
          command: "claude",
          category: "cli",
          installed: true,
          authenticated: true,
          status: "ready",
          latencyMs: 5,
          models: [],
        },
        {
          id: "codex",
          name: "OpenAI Codex CLI",
          command: "codex",
          category: "cli",
          installed: false,
          authenticated: false,
          status: "not_installed",
          latencyMs: 5,
          models: [],
        },
      ],
      tools: [],
      scanMode: "passive",
      scannedAt: new Date().toISOString(),
    });
    vi.spyOn(apiWorkbenchSettings, "getDoctorUsage").mockResolvedValue({
      providers: [],
      checkedAt: new Date().toISOString(),
      checkedAtEpochMs: Date.now(),
    });
    vi.spyOn(apiWorkbenchSettings, "listAgentSettings").mockResolvedValue([]);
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
      requestId: "req-get-cfg",
    });
    vi.spyOn(apiDecision, "updateDecisionConfig").mockImplementation(async (input) => ({
      ok: true,
      data: {
        decisionMode: input.decisionMode,
        selectedDecisionModel: input.selectedDecisionModel,
        activeStatus:
          input.decisionMode === "local_only" ? "local_only_offline" : "active",
        hasConfiguredKey: input.decisionMode === "third_party_allowed",
        maskedKeyHint: input.decisionMode === "third_party_allowed" ? "jev_...3456" : null,
        endpointOverride: null,
        allowCrossProviderFailover: Boolean(input.allowCrossProviderFailover),
      },
      requestId: "req-put-cfg",
    }));
    vi.spyOn(apiDecision, "listByosAccounts").mockResolvedValue({
      ok: true,
      data: {
        accounts: [
          {
            id: "acc-1",
            providerId: "agy",
            accountLabel: "work@cowok.ai",
            profileKey: "default",
            profileIsolationMode: "SHARED_OS_KEYCHAIN",
            authMethod: "cli_oauth",
            isActive: true,
            switchPolicy: "manual_only",
          },
          {
            id: "acc-2",
            providerId: "agy",
            accountLabel: "personal@cowok.ai",
            profileKey: "personal",
            profileIsolationMode: "SHARED_OS_KEYCHAIN",
            authMethod: "cli_oauth",
            isActive: false,
            switchPolicy: "manual_only",
          },
        ],
        switchPolicy: "manual_only",
      },
      requestId: "req-list-accts",
    });
    vi.spyOn(apiDecision, "switchByosAccount").mockResolvedValue({
      ok: true,
      data: {
        activeAccount: {
          id: "acc-2",
          providerId: "agy",
          accountLabel: "personal@cowok.ai",
          profileKey: "personal",
          profileIsolationMode: "SHARED_OS_KEYCHAIN",
          authMethod: "cli_oauth",
          isActive: true,
          switchPolicy: "manual_only",
        },
        switchPolicy: "manual_only",
        message: "Switched manually to personal@cowok.ai (ManualOnly)",
      },
      requestId: "req-sw",
    });
    vi.spyOn(apiDecision, "setupByosCli").mockResolvedValue({
      ok: true,
      data: {
        providerId: "agy",
        displayName: "Google Antigravity (agy)",
        installed: true,
        authenticated: true,
        status: "ready",
        accountLabel: "work@cowok.ai",
        profileKey: "default",
        profileIsolationMode: "SHARED_OS_KEYCHAIN",
        switchPolicy: "manual_only",
        message: "agy ready",
        setupSteps: ["Step 1", "Step 2"],
        accounts: [],
        alreadyInProgress: false,
        requiresTerminalInteraction: false,
      },
      requestId: "req-setup",
    });
    vi.spyOn(apiDecision, "startByosInstall").mockResolvedValue({
      ok: true,
      data: {
        jobId: "job-codex-1",
        providerId: "codex",
        phase: "downloading",
        progressPct: 20,
        installed: false,
        message: "Đang tải bộ cài chính chủ...",
        manualCommand: "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
        officialDocsUrl: "https://github.com/openai/codex",
        updatedAt: Date.now(),
      },
      requestId: "req-inst",
    });
    vi.spyOn(apiDecision, "getByosInstallJob").mockResolvedValue({
      ok: true,
      data: {
        jobId: "job-codex-1",
        providerId: "codex",
        phase: "completed",
        progressPct: 100,
        installed: true,
        message: "Đã cài đặt thành công.",
        manualCommand: "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
        officialDocsUrl: "https://github.com/openai/codex",
        updatedAt: Date.now(),
      },
      requestId: "req-poll",
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders unified 3-group OnboardingWizardModal without legacy Gemini CLI or stale default packs", async () => {
    render(
      <OnboardingWizardModal
        isOpen
        onClose={vi.fn()}
        onComplete={vi.fn()}
      />
    );

    await waitFor(() => expect(screen.getByTestId("unified-provider-groups")).toBeTruthy());
    const rootText = screen.getByTestId("unified-provider-groups").textContent || "";
    expect(rootText).not.toContain("Gemini CLI");
    expect(rootText).toContain("TypeSafe JEV");
    expect(rootText).toContain("Google Decision Engine");
    expect(rootText).toContain("Chỉ cục bộ (Offline)");
    expect(rootText).not.toContain("1-Click");
    expect(rootText).not.toContain("AccountSwitchPolicy::ManualOnly");

    expect(screen.getByTestId("decision-engine-role-explainer")).toBeTruthy();
    expect(screen.getByTestId("decision-engine-status-pill").textContent).toContain("Chỉ cục bộ (Offline)");
    expect(screen.getAllByTestId("detected-byos-panel")).toHaveLength(1);
    expect(screen.getAllByTestId("byos-manual-account-switcher")).toHaveLength(1);
    expect(screen.getByTestId("byos-unified-bento-grid")).toBeTruthy();
    expect(screen.getByTestId("byos-1click-setup-agy").textContent).toContain("Antigravity");
    expect(screen.getByTestId("byos-1click-setup-github-copilot")).toBeTruthy();
    expect(screen.getByTestId("byos-1click-setup-ollama")).toBeTruthy();
    expect(screen.getAllByTestId("llm-provider-logo-antigravity").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByTestId("llm-provider-logo-typesafe").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByTestId("llm-provider-logo-google").length).toBeGreaterThanOrEqual(1);

    // Story 16.2 fix: While Local-Only Offline is selected, 2-Tab API Key panel MUST NOT be shown
    expect(screen.queryByTestId("decision-engine-2tab-panel")).toBeNull();
    expect(screen.getByTestId("decision-engine-local-only-panel")).toBeTruthy();

    // Selecting Google Decision Engine reveals the cleanly wrapped 2-Tab panel + localized tabs
    fireEvent.click(screen.getByTestId("decision-model-google-btn"));
    expect(screen.getByTestId("decision-engine-2tab-panel")).toBeTruthy();
    expect(screen.getByTestId("decision-engine-tab-input-key").textContent).toContain("Nhập khóa API");
    expect(screen.getByTestId("decision-engine-tab-setup-guide").textContent).toContain("Hướng dẫn thiết lập");
    fireEvent.click(screen.getByTestId("decision-engine-tab-setup-guide"));
    const googleCardHtml = screen.getByTestId("decision-engine-2tab-panel").innerHTML;
    expect(googleCardHtml).toContain("https://aistudio.google.com/app/apikey");

    // Selecting TypeSafe JEV switches the 2-Tab panel to TypeSafe console
    fireEvent.click(screen.getByTestId("decision-model-typesafe-btn"));
    const typesafeCardHtml = screen.getByTestId("decision-engine-2tab-panel").innerHTML;
    expect(typesafeCardHtml).toContain("https://console.typesafe.ai");

    // Clicking back to Local-Only Offline hides the 2-Tab panel cleanly
    fireEvent.click(screen.getByTestId("decision-mode-local-only-btn"));
    expect(screen.queryByTestId("decision-engine-2tab-panel")).toBeNull();

    // Manual account switch triggers POST /api/v1/byos/accounts/switch
    const switchBtn = await screen.findByTestId("byos-switch-account-btn-acc-2");
    fireEvent.click(switchBtn);
    await waitFor(() =>
      expect(apiDecision.switchByosAccount).toHaveBeenCalledWith({
        providerId: "agy",
        accountId: "acc-2",
      })
    );

    // Advance to Step 4 and verify canonical optional packs are NOT pre-checked
    fireEvent.click(screen.getByText(/Tiếp tục/i));
    fireEvent.click(screen.getByText(/Tiếp tục/i));
    fireEvent.click(screen.getByText(/Tiếp tục/i));
    const hyperframesBox = screen
      .getByTestId("onboarding-pack-motion-hyperframes")
      .querySelector("input") as HTMLInputElement;
    const infographicBox = screen
      .getByTestId("onboarding-pack-diagram-infographic")
      .querySelector("input") as HTMLInputElement;
    expect(hyperframesBox.checked).toBe(false);
    expect(infographicBox.checked).toBe(false);
  });

  it("verifies and vaults Decision Engine API key in Tab 1 and persists third_party_allowed", async () => {
    const verifySpy = vi
      .spyOn(apiWorkbenchSettings, "verifyProviderKey")
      .mockResolvedValue({
        valid: true,
        status: "live_verified",
        providerId: "typesafe_jev",
        message: "TypeSafe JEV authenticated",
        credentialRef: "jev_...3456",
        discoveredModels: [],
      });
    const upsertSpy = vi
      .spyOn(apiWorkbenchSettings, "upsertVaultKey")
      .mockResolvedValue({
        id: "k1",
        providerId: "typesafe_jev",
        keyHint: "jev_...3456",
        vaultRef: "vault://vault_0600/tenant-a/typesafe_jev",
        vaultMode: "vault_0600",
        status: "configured",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

    const onToggleLocalOnly = vi.fn();
    const onConfigUpdated = vi.fn();
    render(
      <DecisionEngineOnboardingCard
        enterpriseLocalOnlyLock
        onToggleLocalOnlyLock={onToggleLocalOnly}
        selectedModel="typesafe_jev"
        onConfigUpdated={onConfigUpdated}
      />
    );

    fireEvent.click(screen.getByTestId("decision-model-typesafe-btn"));
    expect(onToggleLocalOnly).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId("decision-engine-api-key-input"), {
      target: { value: "jev-test-fixture-token" },
    });
    fireEvent.click(screen.getByTestId("decision-engine-save-key-btn"));

    await waitFor(() => {
      expect(verifySpy).toHaveBeenCalledWith({
        providerId: "typesafe_jev",
        apiKey: "jev-test-fixture-token",
        endpointUrl: "",
      });
      expect(upsertSpy).toHaveBeenCalled();
      expect(apiDecision.updateDecisionConfig).toHaveBeenCalledTimes(1);
      expect(apiDecision.updateDecisionConfig).toHaveBeenCalledWith({
        decisionMode: "third_party_allowed",
        selectedDecisionModel: "typesafe_jev",
        projectId: undefined,
      });
      expect(onConfigUpdated).toHaveBeenCalled();
    });
  });

  it("renders Unified 3-Group Frame in SettingsGeneralModelsPane with ManualOnly & opt-in copy", async () => {
    render(
      <SettingsGeneralModelsPane
        selectedTab="models"
        currentTheme="warm"
        onThemeChange={vi.fn()}
        currentLocale="vi-VN"
        onLocaleChange={vi.fn()}
        currentFontSize="13px"
        onFontSizeChange={vi.fn()}
        defaultModel="agy:gemini-4-neon-high"
        onDefaultModelChange={vi.fn()}
        byosEndpoint=""
        onByosEndpointChange={vi.fn()}
        ephemeralApiKeys={{ gemini: "", claude: "", openai: "", byosToken: "" }}
        onEphemeralKeyChange={vi.fn()}
        showKeys={false}
        onToggleShowKeys={vi.fn()}
      />
    );

    await waitFor(() => expect(screen.getByTestId("unified-provider-groups")).toBeTruthy());
    expect(screen.getByTestId("decision-engine-onboarding-card")).toBeTruthy();
    expect(screen.getAllByTestId("detected-byos-panel")).toHaveLength(1);
    expect(screen.getAllByTestId("byos-manual-account-switcher")).toHaveLength(1);
    expect(screen.getAllByTestId("llm-provider-logo-antigravity").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByTestId("llm-provider-logo-typesafe").length).toBeGreaterThanOrEqual(1);

    // Clicking uninstalled Codex opens 1-time confirmation + triggers official installer job
    fireEvent.click(screen.getByTestId("byos-1click-setup-codex"));
    fireEvent.click(await screen.findByTestId("byos-start-install-btn-codex"));
    expect(screen.getByTestId("byos-install-confirm-box-codex").textContent).toContain(
      "https://chatgpt.com/codex/install.sh"
    );
    fireEvent.click(screen.getByTestId("byos-confirm-install-btn-codex"));
    await waitFor(() =>
      expect(apiDecision.startByosInstall).toHaveBeenCalledWith({
        providerId: "codex",
        confirmed: true,
      })
    );

    // Expand BYOK Bento and verify logos + ManualOnly / opt-in cross-provider toggle defaults OFF
    fireEvent.click(screen.getByTestId("toggle-api-bento-btn"));
    expect(screen.getByTestId("api-bento-panel").textContent).toContain("ManualOnly");
    expect(screen.getAllByTestId("llm-provider-logo-openrouter").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByTestId("llm-provider-logo-deepseek").length).toBeGreaterThanOrEqual(1);
    const failoverToggle = screen.getByTestId(
      "byok-cross-provider-failover-toggle"
    ) as HTMLInputElement;
    expect(failoverToggle.checked).toBe(false);
  });

  it("hydrates and persists enterpriseLocalOnlyLock via GET/PUT /api/v1/decision/config in useAgentChatConversation", async () => {
    const HookProbe: React.FC = () => {
      const conv = useAgentChatConversation({ attachmentChips: [] });
      return (
        <button
          type="button"
          data-testid="probe-lock-btn"
          onClick={() => conv.setEnterpriseLocalOnlyLock(!conv.enterpriseLocalOnlyLock)}
        >
          {String(conv.enterpriseLocalOnlyLock)}
        </button>
      );
    };

    render(<HookProbe />);
    const btn = screen.getByTestId("probe-lock-btn");
    expect(btn.textContent).toBe("true");
    fireEvent.click(btn);
    await waitFor(() => {
      expect(btn.textContent).toBe("false");
      expect(apiDecision.updateDecisionConfig).toHaveBeenCalledWith({
        decisionMode: "third_party_allowed",
        selectedDecisionModel: "typesafe_jev",
        projectId: undefined,
      });
    });
  });

  it("ensures exact 9-locale i18n parity for byos and decision keys with zero 1-Click or raw enum leaks", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const locales = ["en", "es", "fr", "it", "ja", "ko", "pt", "vi", "zh"] as const;
    const dicts = Object.fromEntries(
      locales.map((code) => {
        const raw = fs.readFileSync(
          path.resolve(process.cwd(), "src/i18n/locales", `${code}.json`),
          "utf8"
        );
        return [code, JSON.parse(raw) as Record<string, Record<string, string>>];
      })
    );
    const expectedByosKeys = Object.keys(dicts.vi.byos || {}).sort();
    const expectedDecisionKeys = Object.keys(dicts.vi.decision || {}).sort();
    const expectedQuotaKeys = Object.keys(dicts.vi.quota || {}).sort();
    expect(expectedByosKeys.length).toBeGreaterThanOrEqual(30);
    expect(expectedDecisionKeys.length).toBeGreaterThanOrEqual(34);
    expect(expectedQuotaKeys.length).toBeGreaterThanOrEqual(19);
    expect(expectedDecisionKeys).toContain("openInSettings");

    for (const code of locales) {
      const d = dicts[code];
      expect(Object.keys(d.byos || {}).sort()).toEqual(expectedByosKeys);
      expect(Object.keys(d.decision || {}).sort()).toEqual(expectedDecisionKeys);
      expect(Object.keys(d.quota || {}).sort()).toEqual(expectedQuotaKeys);
      expect(d.settings?.detectedByosTitle).toBeTruthy();
      expect(d.settings?.detectedByosTitle).not.toContain("1-Click");
      for (const section of [d.byos, d.decision]) {
        for (const val of Object.values(section)) {
          expect(typeof val).toBe("string");
          expect(val.trim().length).toBeGreaterThan(0);
          expect(val).not.toContain("1-Click");
          expect(val).not.toContain("AccountSwitchPolicy::ManualOnly");
        }
      }
    }
  });

  it("opens Right Drawer from Block 1 with CowokSelect and sequentially connects multiple BYOS accounts", async () => {
    render(
      <SettingsGeneralModelsPane
        selectedTab="models"
        currentTheme="warm"
        onThemeChange={vi.fn()}
        currentLocale="vi-VN"
        onLocaleChange={vi.fn()}
        currentFontSize="13px"
        onFontSizeChange={vi.fn()}
        defaultModel="agy:gemini-4-neon-high"
        onDefaultModelChange={vi.fn()}
        byosEndpoint=""
        onByosEndpointChange={vi.fn()}
        ephemeralApiKeys={{ gemini: "", claude: "", openai: "", byosToken: "" }}
        onEphemeralKeyChange={vi.fn()}
        showKeys={false}
        onToggleShowKeys={vi.fn()}
      />
    );

    await waitFor(() => expect(screen.getByTestId("byos-open-add-drawer-btn")).toBeTruthy());
    fireEvent.click(screen.getByTestId("byos-open-add-drawer-btn"));
    expect(screen.getByTestId("byos-accounts-right-drawer")).toBeTruthy();
    expect(screen.queryByTestId("byos-drawer-filter-claude")).toBeNull();

    // Select Claude Code via registered CowokSelect and connect two accounts sequentially
    fireEvent.click(screen.getByTestId("byos-drawer-provider-select"));
    fireEvent.click(screen.getByRole("option", { name: "Claude Code" }));

    fireEvent.change(screen.getByTestId("byos-drawer-alias-input"), {
      target: { value: "Work Claude Account" },
    });
    fireEvent.change(screen.getByTestId("byos-drawer-profile-input"), {
      target: { value: "work" },
    });
    fireEvent.click(screen.getByTestId("byos-drawer-connect-btn"));
    await waitFor(() => expect(apiDecision.setupByosCli).toHaveBeenCalledTimes(1));

    fireEvent.change(screen.getByTestId("byos-drawer-alias-input"), {
      target: { value: "Personal Claude Account" },
    });
    fireEvent.change(screen.getByTestId("byos-drawer-profile-input"), {
      target: { value: "personal" },
    });
    fireEvent.click(screen.getByTestId("byos-drawer-connect-btn"));
    await waitFor(() => expect(apiDecision.setupByosCli).toHaveBeenCalledTimes(2));

    expect(apiDecision.setupByosCli).toHaveBeenNthCalledWith(1, {
      providerId: "claude",
      action: "register_account",
      accountLabel: "Work Claude Account",
      profileKey: "work",
    });
    expect(apiDecision.setupByosCli).toHaveBeenNthCalledWith(2, {
      providerId: "claude",
      action: "register_account",
      accountLabel: "Personal Claude Account",
      profileKey: "personal",
    });

    // When a new isolated profile needs auth, connecting MUST auto-trigger browser OAuth without extra button clutter,
    // and the collapsed Advanced Terminal toggle must expose isolated CLI copy command
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    vi.mocked(apiDecision.setupByosCli)
      .mockResolvedValueOnce({
        ok: true,
        data: {
          providerId: "codex",
          displayName: "OpenAI Codex (codex)",
          installed: true,
          authenticated: false,
          status: "needs_auth",
          accountLabel: "Codex Pending",
          profileKey: "qa-isolated",
          profileIsolationMode: "ISOLATED_HOME",
          switchPolicy: "manual_only",
          message: "Needs auth",
          setupSteps: [],
          accounts: [],
          alreadyInProgress: false,
          requiresTerminalInteraction: false,
          fallbackCommand: "CODEX_HOME=~/.cowok-design/byos-profiles/codex/qa-isolated codex login",
        },
        requestId: "req-pending-reg",
      })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          providerId: "codex",
          displayName: "OpenAI Codex (codex)",
          installed: true,
          authenticated: false,
          status: "needs_auth",
          accountLabel: "Codex Pending",
          profileKey: "qa-isolated",
          profileIsolationMode: "ISOLATED_HOME",
          switchPolicy: "manual_only",
          message: "Browser launched",
          setupSteps: [],
          accounts: [],
          alreadyInProgress: false,
          requiresTerminalInteraction: false,
          authUrl: "https://auth.openai.com/oauth/authorize?test=1",
          fallbackCommand: "CODEX_HOME=~/.cowok-design/byos-profiles/codex/qa-isolated codex login",
        },
        requestId: "req-auto-login",
      });

    fireEvent.click(screen.getByTestId("byos-drawer-provider-select"));
    fireEvent.click(screen.getByRole("option", { name: "OpenAI Codex" }));
    fireEvent.change(screen.getByTestId("byos-drawer-alias-input"), {
      target: { value: "Codex Pending" },
    });
    fireEvent.change(screen.getByTestId("byos-drawer-profile-input"), {
      target: { value: "qa-isolated" },
    });
    fireEvent.click(screen.getByTestId("byos-drawer-connect-btn"));

    await waitFor(() =>
      expect(apiDecision.setupByosCli).toHaveBeenLastCalledWith({
        providerId: "codex",
        action: "login",
        profileKey: "qa-isolated",
      })
    );
    expect(openSpy).toHaveBeenCalledWith(
      "https://auth.openai.com/oauth/authorize?test=1",
      "_blank",
      "noopener,noreferrer"
    );
    expect(screen.queryByTestId("byos-drawer-oauth-btn")).toBeNull();
    expect(screen.queryByTestId("byos-drawer-outcome")).toBeNull();
    expect(screen.getByTestId("byos-drawer-connect-btn").textContent).toContain("Kết nối lại");
    expect(screen.getByTestId("byos-drawer-connect-btn").getAttribute("disabled")).toBeNull();

    // Clicking the same CTA button ("Kết nối lại") re-checks/re-launches OAuth without any blue box clutter
    vi.mocked(apiDecision.setupByosCli)
      .mockResolvedValueOnce({
        ok: true,
        data: {
          providerId: "codex",
          displayName: "OpenAI Codex (codex)",
          installed: true,
          authenticated: false,
          status: "needs_auth",
          profileKey: "qa-isolated",
          profileIsolationMode: "ISOLATED_HOME",
          switchPolicy: "manual_only",
          message: "Needs auth",
          setupSteps: [],
          accounts: [],
          alreadyInProgress: false,
          requiresTerminalInteraction: false,
        },
        requestId: "req-detect-retry",
      })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          providerId: "codex",
          displayName: "OpenAI Codex (codex)",
          installed: true,
          authenticated: false,
          status: "needs_auth",
          profileKey: "qa-isolated",
          profileIsolationMode: "ISOLATED_HOME",
          switchPolicy: "manual_only",
          message: "Browser re-launched",
          setupSteps: [],
          accounts: [],
          alreadyInProgress: false,
          requiresTerminalInteraction: false,
          authUrl: "https://auth.openai.com/oauth/authorize?retry=2",
        },
        requestId: "req-login-retry",
      });
    fireEvent.click(screen.getByTestId("byos-drawer-connect-btn"));
    await waitFor(() =>
      expect(openSpy).toHaveBeenCalledWith(
        "https://auth.openai.com/oauth/authorize?retry=2",
        "_blank",
        "noopener,noreferrer"
      )
    );

    // Terminal panel MUST remain shortened/collapsed by default until expanded
    const termToggle = screen.getByTestId("byos-drawer-advanced-terminal-toggle");
    expect(termToggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("byos-drawer-advanced-terminal-panel")).toBeNull();
    fireEvent.click(termToggle);
    expect(termToggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByTestId("byos-drawer-terminal-cmd").textContent).toContain(
      "CODEX_HOME=~/.cowok-design/byos-profiles/codex/qa-isolated codex login"
    );
    expect(screen.getByTestId("byos-drawer-copy-cmd-btn")).toBeTruthy();

    // Selecting Google Antigravity + isolated profileKey resets button back to "Thêm & Kết nối tài khoản" and shows HOME=.../agy/<key> agy
    fireEvent.click(screen.getByTestId("byos-drawer-provider-select"));
    fireEvent.click(screen.getByRole("option", { name: "Google Antigravity" }));
    expect(screen.getByTestId("byos-drawer-connect-btn").textContent).toContain("Thêm & Kết nối tài khoản");
    fireEvent.change(screen.getByTestId("byos-drawer-profile-input"), {
      target: { value: "agy-work" },
    });
    expect(screen.getByTestId("byos-drawer-terminal-cmd").textContent).toContain(
      "HOME=~/.cowok-design/byos-profiles/agy/agy-work agy"
    );
    fireEvent.click(termToggle);
    expect(screen.queryByTestId("byos-drawer-advanced-terminal-panel")).toBeNull();

    // Error path keeps CTA reusable as "Kết nối lại" with compact inline alert (no box) and resets on "+ Thêm tài khoản"
    vi.mocked(apiDecision.setupByosCli).mockRejectedValueOnce(new Error("OAuth launch timed out"));
    fireEvent.change(screen.getByTestId("byos-drawer-alias-input"), {
      target: { value: "Error Probe" },
    });
    fireEvent.click(screen.getByTestId("byos-drawer-connect-btn"));
    await waitFor(() => expect(screen.getByTestId("byos-drawer-error-text").textContent).toContain("OAuth launch timed out"));
    expect(screen.queryByTestId("byos-drawer-outcome")).toBeNull();
    fireEvent.change(screen.getByTestId("byos-drawer-alias-input"), { target: { value: "" } });
    fireEvent.click(screen.getByTestId("byos-drawer-add-another-btn"));
    expect(screen.queryByTestId("byos-drawer-error-text")).toBeNull();
    openSpy.mockRestore();
  });

  it("renders Full-Width Quota Panel BYOS rows with 2-group AGY quota buckets, dashboard links and Switch/Edit/Disconnect", () => {
    const onSwitch = vi.fn();
    const onRename = vi.fn();
    const onDisconnect = vi.fn();
    const onOpenAdd = vi.fn();

    render(
      <SettingsProviderQuotaPanel
        usageProviders={[
          {
            id: "codex",
            name: "OpenAI Codex CLI",
            providerGroup: "codex",
            ok: true,
            status: "ready",
            accountLabel: "work@cowok.ai",
            plan: "ChatGPT plus",
            complianceLane: "byos_local_cli",
            checkedAt: "2026-11-29T12:00:00Z",
            checkedAtEpochMs: Date.now(),
            models: [],
          },
          {
            id: "agy",
            name: "Google Antigravity CLI",
            providerGroup: "agy",
            ok: true,
            status: "ready",
            accountLabel: "agy@cowok.ai",
            complianceLane: "byos_local_cli",
            checkedAt: "2026-11-29T12:00:00Z",
            checkedAtEpochMs: Date.now(),
            quotaSource: "agy_cli_usage",
            quotaStatus: "LIVE",
            quotaGroups: [
              {
                id: "gemini-5h",
                groupName: "Gemini Models",
                windowType: "FIVE_HOUR",
                remainingPercent: 71,
                usedPercent: 29,
                resetsAt: "2026-11-29T14:00:00Z",
                resetsAtEpochMs: Date.now() + 3_600_000,
                resetPassed: false,
              },
              {
                id: "gemini-weekly",
                groupName: "Gemini Models",
                windowType: "WEEKLY",
                remainingPercent: 57,
                usedPercent: 43,
                resetsAt: "2026-12-03T07:40:14Z",
                resetsAtEpochMs: Date.now() + 86_400_000,
                resetPassed: false,
              },
              {
                id: "3p-5h",
                groupName: "Claude and GPT models",
                windowType: "FIVE_HOUR",
                remainingPercent: 22,
                usedPercent: 78,
                resetsAt: null,
                resetsAtEpochMs: null,
                resetPassed: false,
              },
            ],
            models: [],
          },
        ]}
        checkedAtMs={Date.now()}
        loading={false}
        onRefresh={vi.fn()}
        onOpenAddAccount={onOpenAdd}
        byosAccounts={[
          {
            id: "codex-1",
            providerId: "codex",
            accountLabel: "Work Codex",
            profileKey: "default",
            profileIsolationMode: "ISOLATED_HOME",
            authMethod: "cli_oauth",
            isActive: true,
            switchPolicy: "manual_only",
          },
          {
            id: "codex-2",
            providerId: "codex",
            accountLabel: "Personal Codex",
            profileKey: "personal",
            profileIsolationMode: "ISOLATED_HOME",
            authMethod: "cli_oauth",
            isActive: false,
            switchPolicy: "manual_only",
          },
        ]}
        onSwitchByosAccount={onSwitch}
        onRenameByosAccount={onRename}
        onDisconnectByosAccount={onDisconnect}
      />
    );

    const panel = screen.getByTestId("settings-provider-quota-panel");
    expect(screen.getByTestId("settings-provider-quota-list")).toBeTruthy();
    expect(screen.getByTestId("quota-groups-grid")).toBeTruthy();
    expect(panel.textContent).toContain("Gemini Models");
    expect(panel.textContent).toContain("Claude and GPT models");
    expect(panel.textContent).toContain("71%");
    expect(panel.textContent).toContain("22%");
    expect(panel.textContent).not.toContain("BYOS CLI");
    expect(panel.textContent).not.toContain("Chưa có tệp đo quota 5h/Tuần cục bộ");
    expect(panel.textContent).toContain("OpenAI Codex");
    expect(panel.textContent).toContain("Google Antigravity");
    expect(screen.queryByTestId("quota-dashboard-link-agy")).toBeNull();
    expect(panel.textContent).not.toContain("Xem hạn mức");
    expect(panel.textContent).toContain("Active");
    expect(panel.textContent).toContain("Standby");
    fireEvent.click(screen.getByTestId("quota-panel-add-account-btn"));
    expect(onOpenAdd).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("quota-account-switch-codex-1")).toBeNull();
    expect(screen.getByTestId("quota-account-switch-codex-2")).toBeTruthy();

    fireEvent.click(screen.getByTestId("quota-account-switch-codex-2"));
    expect(onSwitch).toHaveBeenCalledWith("codex", "codex-2");

    fireEvent.click(screen.getByTestId("quota-account-edit-codex-1"));
    fireEvent.change(screen.getByTestId("quota-account-rename-input-codex-1"), {
      target: { value: "Work Codex Pro" },
    });
    fireEvent.click(screen.getByTestId("quota-account-save-codex-1"));
    expect(onRename).toHaveBeenCalledWith("codex-1", "Work Codex Pro");

    fireEvent.click(screen.getByTestId("quota-account-disconnect-codex-2"));
    expect(onDisconnect).toHaveBeenCalledWith("codex-2");
  });

  it("triggers immediate force refresh on cowok:byos-quota-429 and cowok:byos-account-switched events", async () => {
    const usageSpy = vi.mocked(apiWorkbenchSettings.getDoctorUsage);
    render(
      <SettingsGeneralModelsPane
        selectedTab="models"
        currentTheme="warm"
        onThemeChange={vi.fn()}
        currentLocale="vi-VN"
        onLocaleChange={vi.fn()}
        currentFontSize="13px"
        onFontSizeChange={vi.fn()}
        defaultModel="agy:gemini-4-neon-high"
        onDefaultModelChange={vi.fn()}
        byosEndpoint=""
        onByosEndpointChange={vi.fn()}
        ephemeralApiKeys={{ gemini: "", claude: "", openai: "", byosToken: "" }}
        onEphemeralKeyChange={vi.fn()}
        showKeys={false}
        onToggleShowKeys={vi.fn()}
      />
    );
    await waitFor(() => expect(usageSpy).toHaveBeenCalled());
    usageSpy.mockClear();
    window.dispatchEvent(new CustomEvent("cowok:byos-quota-429"));
    await waitFor(() => expect(usageSpy).toHaveBeenCalledWith(true));
    usageSpy.mockClear();
    window.dispatchEvent(new CustomEvent("cowok:byos-account-switched"));
    await waitFor(() => expect(usageSpy).toHaveBeenCalledWith(true));
  });

  it("renders ModelVisibilitySelector provider groups without flex shrinking and with brand logos", () => {
    render(
      <ModelVisibilitySelector
        models={[
          {
            id: "claude:claude-sonnet-4-5",
            label: "Claude Sonnet 4.5",
            providerId: "claude",
            providerName: "claude",
            complianceLane: "byos_local_cli",
            ready: true,
            recommended: true,
            supportedEfforts: [],
          },
          {
            id: "github-copilot:gpt-5",
            label: "GPT-5",
            providerId: "github-copilot",
            providerName: "GitHub Copilot CLI",
            complianceLane: "byos_local_cli",
            ready: true,
            recommended: false,
            supportedEfforts: [],
          },
        ]}
        disabledIds={new Set()}
        onToggleModel={vi.fn()}
        compact
        testIdPrefix="unit-models"
      />
    );

    const claudeGroup = screen.getByTestId("unit-models-group-claude-code");
    expect(claudeGroup.textContent).toContain("Claude Code");
    expect(claudeGroup.style.flexShrink).toBe("0");
    expect(screen.getByTestId("llm-provider-logo-anthropic")).toBeTruthy();
    expect(screen.getByTestId("llm-provider-logo-github-copilot")).toBeTruthy();
  });
});
