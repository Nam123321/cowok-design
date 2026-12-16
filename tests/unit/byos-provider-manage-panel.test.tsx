// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiBotFleet } from "../../src/api/bot-fleet";
import { apiDecision } from "../../src/api/decision";
import { SettingsDetectedProvidersPanel } from "../../src/pages/workbench/components/SettingsDetectedProvidersPanel";

const EMPTY_BOT_FLEET = {
  sandboxProtocol: "posix_0600_fd_pgid",
  sessionDirIsolated: true,
  adapterCount: 26,
  readyAdapterCount: 5,
  adapters: [],
  byokProviders: [],
  checkedAt: "2026-12-09T07:00:00Z",
};

describe("BYOS provider switching & connected state (pilot bug regressions)", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("resets install progress & action state cleanly when switching from AGY to OpenAI Codex", async () => {
    vi.spyOn(apiBotFleet, "getProvidersStatus").mockResolvedValue({
      ok: true,
      requestId: "req-fleet-1",
      data: EMPTY_BOT_FLEET,
    });
    vi.spyOn(apiDecision, "startByosInstall").mockResolvedValue({
      ok: true,
      requestId: "req-install-agy",
      data: {
        jobId: "job-agy-1",
        providerId: "agy",
        phase: "completed",
        progressPct: 100,
        installed: true,
        manualCommand: "curl -fsSL https://antigravity.google/cli/install.sh | bash",
        officialDocsUrl: "https://antigravity.google",
        message: "Google Antigravity (agy) đã có sẵn trên máy.",
        updatedAt: 1733731200000,
      },
    });
    const onRecheckAll = vi.fn();

    render(
      <SettingsDetectedProvidersPanel
        readyTools={[]}
        setupTools={[]}
        moreTools={[]}
        connectedIds={[]}
        loading={false}
        probingId={null}
        onToggleConnect={vi.fn()}
        onRecheckAll={onRecheckAll}
        onProbeTool={vi.fn()}
      />
    );

    fireEvent.click(screen.getByTestId("byos-1click-setup-agy"));
    fireEvent.click(await screen.findByTestId("byos-start-install-btn-agy"));
    fireEvent.click(await screen.findByTestId("byos-confirm-install-btn-agy"));

    await waitFor(() => {
      expect(screen.getByTestId("byos-install-progress-agy")).toBeDefined();
      expect(onRecheckAll).toHaveBeenCalled();
    });
    expect(screen.getByText(/Google Antigravity \(agy\) đã có sẵn trên máy\./)).toBeDefined();

    // Switch to OpenAI Codex: AGY progress bar MUST disappear and Codex install button MUST be interactive.
    fireEvent.click(screen.getByTestId("byos-1click-setup-codex"));

    await waitFor(() => {
      expect(screen.getByTestId("byos-start-install-btn-codex")).toBeDefined();
    });
    expect(screen.queryByTestId("byos-install-progress-agy")).toBeNull();
    expect(screen.queryByText(/Google Antigravity \(agy\) đã có sẵn trên máy\./)).toBeNull();
  });

  it("renders connected summary and Đang hoạt động status when doctor reports AGY & Codex ready", async () => {
    vi.spyOn(apiBotFleet, "getProvidersStatus").mockResolvedValue({
      ok: true,
      requestId: "req-fleet-2",
      data: EMPTY_BOT_FLEET,
    });

    render(
      <SettingsDetectedProvidersPanel
        readyTools={[
          {
            id: "agy",
            name: "Google Antigravity",
            command: "agy",
            category: "cli",
            scanMode: "passive",
            installed: true,
            authenticated: true,
            status: "ready",
            latencyMs: 4,
            version: "agy 1.1.0",
            accountLabel: "antigravity@gmail.com",
          },
          {
            id: "codex",
            name: "OpenAI Codex CLI",
            command: "codex",
            category: "cli",
            scanMode: "passive",
            installed: true,
            authenticated: true,
            status: "ready",
            latencyMs: 4,
            version: "codex-cli 0.42.0",
            accountLabel: "Signed in",
          },
        ]}
        setupTools={[]}
        moreTools={[]}
        connectedIds={["agy", "codex"]}
        loading={false}
        probingId={null}
        onToggleConnect={vi.fn()}
        onRecheckAll={vi.fn()}
        onProbeTool={vi.fn()}
      />
    );

    const agyCard = await screen.findByTestId("byos-1click-setup-agy");
    expect(agyCard.textContent).toContain("Đang hoạt động");

    fireEvent.click(agyCard);
    const agyRow = await screen.findByTestId("byos-primary-account-row-agy");
    expect(agyRow.textContent).toContain("antigravity@gmail.com");

    fireEvent.click(screen.getByTestId("byos-1click-setup-codex"));
    const codexRow = await screen.findByTestId("byos-primary-account-row-codex");
    expect(codexRow.textContent).toContain("Signed in");
    expect(screen.queryByTestId("byos-primary-account-row-agy")).toBeNull();
  });
});
