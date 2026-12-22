/** @vitest-environment jsdom */
// @story 18.4
// @covers Tenant Advanced KV-Cache HUD, Zod SDK, Vite BFF Routes & 9-Locale Parity
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { apiHarnessTelemetry, HarnessTelemetryClient } from "../../../api/harness-telemetry";
import { setGlobalLocale } from "../../../hooks/useTranslation";
import {
  CacheMissInspectorResponseSchema,
  FinopsCounterfactualResponseSchema,
  SessionMetricsResponseSchema,
  type CacheMissInspectorData,
  type FinopsCounterfactualData,
  type SessionMetricsData,
} from "../../../lib/validations/harness-telemetry";
import { WAVE_D_ROUTES } from "../../../lib/vite-bff-wave-d-routes";
import { TENANT_HUD_STORAGE_KEY, type TenantAdvancedHudPort } from "../hooks/useHarnessTelemetry";
import { TenantHarnessHudPanel } from "../TenantHarnessHudPanel";
import { PluginCenterWorkspace } from "../PluginCenterWorkspace";
import { apiHarnessDaemon } from "../../../api/harness-daemon";
import { apiPluginCenter } from "../../../api/plugin-center";
import { apiSupport } from "../../../api/support";
import { TelemetryPrivacyCard } from "../../../pages/workbench/components/SettingsGeneralModelsPane";
import { AgentChatHeader } from "../../../pages/workbench/components/AgentChatPanelRail";
import { SettingsObservabilityPane } from "../../../pages/settings/SettingsObservabilityPane";

const SESSION_ID = "sess-184-hud";
const PROJECT_ID = "proj-184-1";

const SAMPLE_METRICS: SessionMetricsData = {
  sessionId: SESSION_ID,
  projectId: PROJECT_ID,
  telemetrySchemaVersion: 2,
  telemetrySource: "provider_actual",
  activeBranchEpoch: 3,
  activeTurns: 18,
  supersededTurns: 4,
  cacheHitRatio: 0.785,
  cachedInputTokens: 42_000,
  uncachedInputTokens: 11_500,
  outputTokens: 6_400,
  providerActualTurns: 16,
  unmeasuredCliTurns: 2,
  walWriteP95Ms: 12.4,
  retentionCount: 1_250,
  retentionLimit: 50_000,
};

const SAMPLE_UNMEASURED_METRICS: SessionMetricsData = {
  ...SAMPLE_METRICS,
  telemetrySource: "unmeasured_cli",
  cacheHitRatio: null,
  providerActualTurns: 0,
  unmeasuredCliTurns: 5,
  activeTurns: 5,
  supersededTurns: 0,
};

const SAMPLE_EMPTY_METRICS: SessionMetricsData = {
  ...SAMPLE_METRICS,
  activeTurns: 0, supersededTurns: 0, providerActualTurns: 0, unmeasuredCliTurns: 0,
  cachedInputTokens: 0, uncachedInputTokens: 0, outputTokens: 0,
};

const SAMPLE_MISSES: CacheMissInspectorData = {
  sessionId: SESSION_ID,
  totalMissEvents: 2,
  events: [
    {
      id: "miss-1", turnSeqNo: 7, cause: "model_switch_missing_opaque_blocks", severity: "high",
      detail: "Switched provider model without preserving opaque thinking blocks",
      lostCachedTokens: 14_200, occurredAtMs: 1_734_500_000_000,
    },
    {
      id: "miss-2", turnSeqNo: 14, cause: "recall_rewind_epoch", severity: "medium",
      detail: "Branch rewind incremented epoch from 2 to 3",
      lostCachedTokens: 5_800, occurredAtMs: 1_734_500_120_000,
    },
  ],
};

const SAMPLE_FINOPS: FinopsCounterfactualData = {
  sessionId: SESSION_ID,
  providerActualTurns: 16,
  unmeasuredCliTurnsExcluded: 2,
  actualBilledInputUsd: 1.42,
  uncachedBaselineInputUsd: 4.85,
  estimatedSavingsUsd: 3.43,
  costReductionPct: 70.7,
  cachedInputTokens: 42_000,
  uncachedInputTokens: 11_500,
  sourceNote: "Computed from provider_actual turns only",
};

function makePort(overrides: Partial<TenantAdvancedHudPort> = {}): TenantAdvancedHudPort {
  return {
    fetchSessionMetrics: vi.fn(async () => ({ ok: true as const, data: SAMPLE_METRICS, requestId: "req-m" })),
    fetchCacheMissInspector: vi.fn(async () => ({ ok: true as const, data: SAMPLE_MISSES, requestId: "req-c" })),
    fetchFinopsCounterfactual: vi.fn(async () => ({ ok: true as const, data: SAMPLE_FINOPS, requestId: "req-f" })),
    ...overrides,
  };
}

describe("Story 18.4 Tenant Advanced KV-Cache HUD, Zod SDK & BFF Routes", () => {
  beforeEach(() => {
    setGlobalLocale("en-US");
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    window.localStorage.clear();
    setGlobalLocale("vi-VN");
  });

  it("persists opt-in toggle in localStorage and collapses by default", async () => {
    const port = makePort();
    render(<TenantHarnessHudPanel activeSessionId={SESSION_ID} port={port} />);

    const toggle = screen.getByTestId("tenant-advanced-hud-toggle") as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    expect(screen.getByTestId("tenant-advanced-hud-collapsed")).toBeTruthy();
    expect(port.fetchSessionMetrics).not.toHaveBeenCalled();

    fireEvent.click(toggle);
    expect(toggle.checked).toBe(true);
    expect(window.localStorage.getItem(TENANT_HUD_STORAGE_KEY)).toBe("true");
    await waitFor(() => expect(screen.getByTestId("tenant-hud-metric-line")).toBeTruthy());

    fireEvent.click(toggle);
    expect(toggle.checked).toBe(false);
    expect(window.localStorage.getItem(TENANT_HUD_STORAGE_KEY)).toBe("false");
    expect(screen.getByTestId("tenant-advanced-hud-collapsed")).toBeTruthy();
  });

  it("handles LOADING, DEFAULT, EMPTY, and ERROR states cleanly", async () => {
    window.localStorage.setItem(TENANT_HUD_STORAGE_KEY, "true");
    let resolveDeferred: ((v: { ok: true; data: SessionMetricsData }) => void) | undefined;
    const deferredPort = makePort({
      fetchSessionMetrics: vi.fn(
        () => new Promise<{ ok: true; data: SessionMetricsData }>((r) => { resolveDeferred = r; })
      ),
    });

    const { rerender } = render(<TenantHarnessHudPanel activeSessionId={SESSION_ID} port={deferredPort} />);
    expect(screen.getByTestId("tenant-advanced-hud-loading")).toBeTruthy();

    resolveDeferred?.({ ok: true, data: SAMPLE_METRICS });
    await waitFor(() => expect(screen.getByTestId("tenant-hud-cache-hit-value").textContent).toContain("78.5%"));
    expect(screen.getByTestId("tenant-hud-schema-version").textContent).toContain("v2");
    expect(screen.getByTestId("tenant-hud-source-badge").textContent).toContain("Provider Actual");
    expect(screen.getByTestId("tenant-hud-branch-epoch").textContent).toContain("#3");
    expect(screen.getByTestId("tenant-hud-turns-summary").textContent).toContain("18 / 4");
    expect(screen.getByTestId("tenant-hud-wal-p95").textContent).toContain("12.4 ms");
    expect(screen.getByTestId("tenant-hud-retention").textContent).toContain("1,250 / 50,000");

    // EMPTY state
    const emptyPort = makePort({
      fetchSessionMetrics: vi.fn(async () => ({ ok: true as const, data: SAMPLE_EMPTY_METRICS })),
    });
    rerender(<TenantHarnessHudPanel activeSessionId="sess-empty" port={emptyPort} />);
    await waitFor(() => expect(screen.getByTestId("tenant-advanced-hud-empty")).toBeTruthy());

    // ERROR state
    const errorPort = makePort({
      fetchSessionMetrics: vi.fn(async () => { throw new Error("SQLite WAL busy"); }),
    });
    rerender(<TenantHarnessHudPanel activeSessionId="sess-err" port={errorPort} />);
    await waitFor(() => expect(screen.getByTestId("tenant-advanced-hud-error").textContent).toContain("SQLite WAL busy"));
  });

  it("renders N/A (Unmeasured CLI) instead of 0% when cacheHitRatio is null", async () => {
    window.localStorage.setItem(TENANT_HUD_STORAGE_KEY, "true");
    const port = makePort({
      fetchSessionMetrics: vi.fn(async () => ({ ok: true as const, data: SAMPLE_UNMEASURED_METRICS })),
    });
    render(<TenantHarnessHudPanel activeSessionId={SESSION_ID} port={port} />);

    await waitFor(() => expect(screen.getByTestId("tenant-hud-cache-hit-value").textContent).toContain("N/A (Unmeasured CLI)"));
    expect(screen.getByTestId("tenant-hud-source-badge").textContent).toContain("Unmeasured CLI");
    expect(screen.getByTestId("tenant-hud-cache-hit-value").textContent).not.toContain("0%");
  });

  it("switches cleanly between Session KV-Cache, Cache-Miss Inspector, and Counterfactual FinOps tabs", async () => {
    window.localStorage.setItem(TENANT_HUD_STORAGE_KEY, "true");
    const port = makePort();
    const { rerender } = render(<TenantHarnessHudPanel activeSessionId={SESSION_ID} port={port} />);

    await waitFor(() => expect(screen.getByTestId("tenant-hud-metric-line")).toBeTruthy());
    fireEvent.click(screen.getByTestId("tenant-hud-tab-misses"));
    expect(screen.getByTestId("tenant-hud-misses-table")).toBeTruthy();
    expect(screen.getByTestId("tenant-hud-miss-row-miss-1").textContent).toContain("Model Switch");
    expect(screen.getByTestId("tenant-hud-miss-row-miss-2").textContent).toContain("Recall Rewind Epoch");

    fireEvent.click(screen.getByTestId("tenant-hud-tab-finops"));
    expect(screen.getByTestId("tenant-hud-finops-source-badge").textContent).toContain("Provider actuals only");
    expect(screen.getByTestId("tenant-hud-finops-actual").textContent).toContain("$1.42");
    expect(screen.getByTestId("tenant-hud-finops-baseline").textContent).toContain("$4.85");
    expect(screen.getByTestId("tenant-hud-finops-savings").textContent).toContain("$3.43");
    expect(screen.getByTestId("tenant-hud-finops-reduction").textContent).toContain("70.7%");
    expect(screen.getByTestId("tenant-hud-finops-excluded").textContent).toContain("2");

    // Empty cache-miss inspector state
    const noMissPort = makePort({
      fetchCacheMissInspector: vi.fn(async () => ({
        ok: true as const,
        data: { sessionId: "sess-nomiss", totalMissEvents: 0, events: [] },
      })),
    });
    rerender(<TenantHarnessHudPanel activeSessionId="sess-nomiss" initialTab="misses" port={noMissPort} />);
    fireEvent.click(screen.getByTestId("tenant-hud-tab-misses"));
    await waitFor(() => expect(screen.getByTestId("tenant-hud-misses-empty")).toBeTruthy());
  });

  it("validates payloads via Zod .parse(), calls strictly /api/v1/harness/* routes, and wires BFF routes", async () => {
    expect(() => SessionMetricsResponseSchema.parse({ ok: true, data: { sessionId: "s" } })).toThrow();
    expect(() => CacheMissInspectorResponseSchema.parse({ ok: true, data: { sessionId: "s", totalMissEvents: 0, events: [{ id: "1" }] } })).toThrow();
    expect(() => FinopsCounterfactualResponseSchema.parse({ ok: false, data: SAMPLE_FINOPS })).toThrow();

    const calledUrls: string[] = [];
    const mockFetch: typeof fetch = vi.fn(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      calledUrls.push(url);
      if (url.includes("session-metrics")) {
        return new Response(JSON.stringify({ ok: true, data: SAMPLE_METRICS, requestId: "r1" }), { status: 200 });
      }
      if (url.includes("cache-miss-inspector")) {
        return new Response(JSON.stringify({ ok: true, data: SAMPLE_MISSES, requestId: "r2" }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, data: SAMPLE_FINOPS, requestId: "r3" }), { status: 200 });
    });

    const client = new HarnessTelemetryClient({
      baseUrl: "",
      getSessionToken: () => "cwk_test_tok",
      fetchImpl: mockFetch,
    });
    const m = await client.fetchSessionMetrics(SESSION_ID);
    const c = await client.fetchCacheMissInspector(SESSION_ID);
    const f = await client.fetchFinopsCounterfactual(SESSION_ID);

    expect(m.data.sessionId).toBe(SESSION_ID);
    expect(c.data.totalMissEvents).toBe(2);
    expect(f.data.estimatedSavingsUsd).toBe(3.43);
    expect(calledUrls).toEqual([
      `/api/v1/harness/session-metrics/${SESSION_ID}`,
      `/api/v1/harness/cache-miss-inspector/${SESSION_ID}`,
      `/api/v1/harness/finops-counterfactual?sessionId=${SESSION_ID}`,
    ]);
    for (const url of calledUrls) {
      expect(url.startsWith("/api/v1/harness/")).toBe(true);
      expect(url.toLowerCase()).not.toContain("admin");
    }

    // Verify Vite BFF route entries exist for all 3 paths
    expect(WAVE_D_ROUTES.some((r) => r.method === "GET" && r.pattern.test("/api/v1/harness/session-metrics/s-1"))).toBe(true);
    expect(WAVE_D_ROUTES.some((r) => r.method === "GET" && r.pattern.test("/api/v1/harness/cache-miss-inspector/s-1"))).toBe(true);
    expect(WAVE_D_ROUTES.some((r) => r.method === "GET" && r.pattern.test("/api/v1/harness/finops-counterfactual"))).toBe(true);
  });

  it("mounts TenantHarnessHudPanel inside PluginCenterWorkspace telemetry tab", () => {
    vi.spyOn(apiPluginCenter, "getPluginRegistry").mockResolvedValue([]);
    vi.spyOn(apiPluginCenter, "listLearnCards").mockResolvedValue([]);
    vi.spyOn(apiPluginCenter, "subscribePluginEvents").mockResolvedValue(undefined);
    vi.spyOn(apiPluginCenter, "getHarnessMetrics").mockResolvedValue({
      ok: true,
      data: {
        scope: "project",
        projectId: PROJECT_ID,
        summary: {
          totalEvents: 0, firstTryHitRate: 0, reRequestRate: 0, gropingCount: 0,
          primaryGoalDriftRate: 0, cacheHitRatio: 0, statelessProbeCount: 0,
          tokensIn: 0, tokensOut: 0, cachedTokens: 0, p50LatencyMs: 0, p95LatencyMs: 0,
        },
        breakdown: [],
      },
    });

    render(
      <PluginCenterWorkspace
        projectId={PROJECT_ID}
        activeSessionId={SESSION_ID}
        hostSlotId="plugin-center-registry-catalog"
        cardSchemaVersion={1}
        initialScope="telemetry"
      />
    );
    expect(screen.getByTestId("harness-telemetry-panel")).toBeTruthy();
    expect(screen.getByTestId("tenant-harness-hud-panel")).toBeTruthy();
  });

  it("defaults empty activeSessionId safely without calling session-1 and keeps FinOps usable", async () => {
    window.localStorage.setItem(TENANT_HUD_STORAGE_KEY, "true");
    vi.spyOn(apiPluginCenter, "getPluginRegistry").mockResolvedValue([]);
    vi.spyOn(apiPluginCenter, "listLearnCards").mockResolvedValue([]);
    vi.spyOn(apiPluginCenter, "subscribePluginEvents").mockResolvedValue(undefined);
    vi.spyOn(apiPluginCenter, "getHarnessMetrics").mockResolvedValue({
      ok: true,
      data: {
        scope: "project",
        projectId: PROJECT_ID,
        summary: {
          totalEvents: 0, firstTryHitRate: 0, reRequestRate: 0, gropingCount: 0,
          primaryGoalDriftRate: 0, cacheHitRatio: 0, statelessProbeCount: 0,
          tokensIn: 0, tokensOut: 0, cachedTokens: 0, p50LatencyMs: 0, p95LatencyMs: 0,
        },
        breakdown: [],
      },
    });
    const sessionMetricsSpy = vi.spyOn(apiHarnessTelemetry, "fetchSessionMetrics");
    const missesSpy = vi.spyOn(apiHarnessTelemetry, "fetchCacheMissInspector");
    const finopsSpy = vi.spyOn(apiHarnessTelemetry, "fetchFinopsCounterfactual").mockResolvedValue({
      ok: true,
      data: { ...SAMPLE_FINOPS, sessionId: null, sourceNote: "provider_actual_only" },
      requestId: "req-ws-finops",
    });

    render(
      <PluginCenterWorkspace
        projectId={PROJECT_ID}
        hostSlotId="plugin-center-registry-catalog"
        cardSchemaVersion={1}
        initialScope="telemetry"
      />
    );

    await waitFor(() => expect(finopsSpy).toHaveBeenCalledWith(undefined));
    expect(sessionMetricsSpy).not.toHaveBeenCalled();
    expect(missesSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId("tenant-advanced-hud-no-session")).toBeTruthy();

    fireEvent.click(screen.getByTestId("tenant-hud-tab-misses"));
    expect(screen.getByTestId("tenant-advanced-hud-no-session")).toBeTruthy();

    fireEvent.click(screen.getByTestId("tenant-hud-tab-finops"));
    await waitFor(() => expect(screen.getByTestId("tenant-hud-finops-metrics")).toBeTruthy());
    expect(screen.getByTestId("tenant-hud-finops-source-note").textContent).toContain("Computed from provider-actual turns only");
    expect(screen.getByTestId("tenant-hud-finops-source-note").textContent).not.toContain("provider_actual_only");
  });

  it("keeps working tabs visible on partial Promise.allSettled failure or 0-turn sessionMetrics", async () => {
    window.localStorage.setItem(TENANT_HUD_STORAGE_KEY, "true");
    const partialPort = makePort({
      fetchSessionMetrics: vi.fn(async () => { throw new Error("Metrics WAL offline"); }),
    });
    const { rerender } = render(<TenantHarnessHudPanel activeSessionId={SESSION_ID} port={partialPort} />);

    await waitFor(() => expect(screen.getByTestId("tenant-advanced-hud-error").textContent).toContain("Metrics WAL offline"));
    fireEvent.click(screen.getByTestId("tenant-hud-tab-misses"));
    expect(screen.getByTestId("tenant-hud-misses-table")).toBeTruthy();
    fireEvent.click(screen.getByTestId("tenant-hud-tab-finops"));
    expect(screen.getByTestId("tenant-hud-finops-metrics")).toBeTruthy();

    // 0-turn sessionMetrics must NOT block Cache-Miss Inspector or Counterfactual FinOps
    const zeroTurnsPort = makePort({
      fetchSessionMetrics: vi.fn(async () => ({ ok: true as const, data: SAMPLE_EMPTY_METRICS })),
    });
    rerender(<TenantHarnessHudPanel activeSessionId="sess-zero-turns" port={zeroTurnsPort} />);
    fireEvent.click(screen.getByTestId("tenant-hud-tab-hud"));
    await waitFor(() => expect(screen.getByTestId("tenant-advanced-hud-empty")).toBeTruthy());
    fireEvent.click(screen.getByTestId("tenant-hud-tab-misses"));
    expect(screen.getByTestId("tenant-hud-misses-table")).toBeTruthy();
    fireEvent.click(screen.getByTestId("tenant-hud-tab-finops"));
    expect(screen.getByTestId("tenant-hud-finops-metrics")).toBeTruthy();
  });

  it("clears prior session metrics immediately when switching activeSessionId to prevent stale flash", async () => {
    window.localStorage.setItem(TENANT_HUD_STORAGE_KEY, "true");
    const portA = makePort({
      fetchSessionMetrics: vi.fn(async () => ({
        ok: true as const,
        data: { ...SAMPLE_METRICS, sessionId: "sess-A", cacheHitRatio: 0.912 },
      })),
    });
    const { rerender } = render(<TenantHarnessHudPanel activeSessionId="sess-A" port={portA} />);
    await waitFor(() => expect(screen.getByTestId("tenant-hud-cache-hit-value").textContent).toContain("91.2%"));

    let resolveB: ((v: { ok: true; data: SessionMetricsData }) => void) | undefined;
    const portB = makePort({
      fetchSessionMetrics: vi.fn(
        () => new Promise<{ ok: true; data: SessionMetricsData }>((r) => { resolveB = r; })
      ),
    });
    rerender(<TenantHarnessHudPanel activeSessionId="sess-B" port={portB} />);
    expect(screen.queryByTestId("tenant-hud-metric-line")).toBeNull();
    expect(screen.getByTestId("tenant-advanced-hud-loading")).toBeTruthy();

    resolveB?.({ ok: true, data: { ...SAMPLE_METRICS, sessionId: "sess-B", cacheHitRatio: 0.425 } });
    await waitFor(() => expect(screen.getByTestId("tenant-hud-cache-hit-value").textContent).toContain("42.5%"));
  });

  it("localizes severity badges and provider_actual_only sourceNote across locales", async () => {
    window.localStorage.setItem(TENANT_HUD_STORAGE_KEY, "true");
    const port = makePort({
      fetchCacheMissInspector: vi.fn(async () => ({
        ok: true as const,
        data: {
          ...SAMPLE_MISSES,
          totalMissEvents: 3,
          events: [
            ...SAMPLE_MISSES.events,
            {
              id: "miss-3", turnSeqNo: 19, cause: "prefix_drift" as const, severity: "low" as const,
              detail: "Minor prefix drift on trailing tool list",
              lostCachedTokens: 640, occurredAtMs: 1_734_500_240_000,
            },
          ],
        },
      })),
      fetchFinopsCounterfactual: vi.fn(async () => ({
        ok: true as const,
        data: { ...SAMPLE_FINOPS, sourceNote: "provider_actual_only" },
      })),
    });
    render(<TenantHarnessHudPanel activeSessionId={SESSION_ID} initialTab="misses" port={port} />);
    await waitFor(() => expect(screen.getByTestId("tenant-hud-miss-severity-miss-1").textContent).toBe("High"));
    expect(screen.getByTestId("tenant-hud-miss-severity-miss-2").textContent).toBe("Medium");
    expect(screen.getByTestId("tenant-hud-miss-severity-miss-3").textContent).toBe("Low");

    setGlobalLocale("vi-VN");
    await waitFor(() => expect(screen.getByTestId("tenant-hud-miss-severity-miss-1").textContent).toBe("Cao"));
    expect(screen.getByTestId("tenant-hud-miss-severity-miss-2").textContent).toBe("Trung bình");
    expect(screen.getByTestId("tenant-hud-miss-severity-miss-3").textContent).toBe("Thấp");

    fireEvent.click(screen.getByTestId("tenant-hud-tab-finops"));
    const noteText = screen.getByTestId("tenant-hud-finops-source-note").textContent ?? "";
    expect(noteText).toContain("Chỉ tính từ các lượt thực tế của nhà cung cấp");
    expect(noteText).not.toContain("provider_actual_only");
  });

  it("syncs opt-in state between Settings TelemetryPrivacyCard and TenantHarnessHudPanel, removes Workbench HUD clutter, and opens plain-language non-tech metric guides", async () => {
    vi.spyOn(apiSupport, "getTelemetryPreferences").mockResolvedValue({
      ok: true,
      requestId: "req-pref-184",
      data: {
        installId: "inst-184-test",
        updatedAt: 1_700_000_000_000,
        telemetryEnabled: false,
        effectiveEnabled: false,
        envLocked: false,
        airgapped: false,
        pendingOutboxCount: 0,
      },
    });
    const onSelectSession = vi.fn();
    const port = makePort();

    render(
      <div>
        <TelemetryPrivacyCard locale="en-US" />
        <AgentChatHeader onToggleShorten={vi.fn()} />
        <TenantHarnessHudPanel
          activeSessionId={SESSION_ID}
          sessions={[
            { id: SESSION_ID, title: "Video Studio 1" },
            { id: "sess-184-2", title: "Checkout Flow" },
          ]}
          onSelectSession={onSelectSession}
          port={port}
        />
      </div>
    );

    expect(screen.queryByTestId("chat-header-open-hud-btn")).toBeNull();
    expect(screen.getByTestId("tenant-advanced-hud-collapsed")).toBeTruthy();
    fireEvent.click(screen.getByTestId("settings-tenant-advanced-hud-toggle"));

    await waitFor(() => expect(screen.getByTestId("tenant-hud-session-select")).toBeTruthy());
    fireEvent.change(screen.getByTestId("tenant-hud-session-select"), { target: { value: "sess-184-2" } });
    expect(onSelectSession).toHaveBeenCalledWith("sess-184-2");

    expect(screen.getByTestId("settings-open-observability-link").getAttribute("href")).toBe(
      "/settings?tab=observability&sub=session"
    );

    // Non-tech metric guide popover opens on click and closes on Escape
    const infoBtn = screen.getByTestId("metric-info-btn-cache-hit-value");
    fireEvent.click(infoBtn);
    expect(screen.getByTestId("metric-info-popover-cache-hit-value")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("metric-info-popover-cache-hit-value")).toBeNull();
  });

  it("renders unified SettingsObservabilityPane across overview and session horizontal sub-tabs", async () => {
    window.localStorage.setItem(TENANT_HUD_STORAGE_KEY, "true");
    window.localStorage.setItem(`cowok.activeSessionId.${PROJECT_ID}`, "sess-scoped-184");
    vi.spyOn(apiPluginCenter, "getHarnessMetrics").mockResolvedValue({
      ok: true,
      data: {
        scope: "project",
        projectId: PROJECT_ID,
        summary: {
          totalEvents: 5, firstTryHitRate: 0.8, reRequestRate: 0.1, gropingCount: 0,
          primaryGoalDriftRate: 0, cacheHitRatio: 0.72, statelessProbeCount: 1,
          tokensIn: 1200, tokensOut: 400, cachedTokens: 864, p50LatencyMs: 90, p95LatencyMs: 220,
        },
        breakdown: [],
      },
    });
    vi.spyOn(apiHarnessDaemon, "listSessions").mockResolvedValue([
      {
        id: "sess-scoped-184",
        project_id: PROJECT_ID,
        title: "Scoped Session",
        is_pinned: false,
        created_at: 1,
        updated_at: 2,
      },
    ]);
    vi.spyOn(apiHarnessTelemetry, "fetchSessionMetrics").mockResolvedValue({
      ok: true,
      data: { ...SAMPLE_METRICS, sessionId: "sess-scoped-184" },
      requestId: "req-s",
    });
    vi.spyOn(apiHarnessTelemetry, "fetchCacheMissInspector").mockResolvedValue({
      ok: true,
      data: { ...SAMPLE_MISSES, sessionId: "sess-scoped-184" },
      requestId: "req-m",
    });
    vi.spyOn(apiHarnessTelemetry, "fetchFinopsCounterfactual").mockResolvedValue({
      ok: true,
      data: { ...SAMPLE_FINOPS, sessionId: "sess-scoped-184" },
      requestId: "req-f",
    });

    const { rerender } = render(<SettingsObservabilityPane projectId={PROJECT_ID} activeSubTab="overview" />);
    await waitFor(() => expect(screen.getByTestId("settings-observability-overview")).toBeTruthy());
    await waitFor(() => expect(screen.getByTestId("metric-info-btn-first-try-hit")).toBeTruthy());
    fireEvent.click(screen.getByTestId("metric-info-btn-first-try-hit"));
    expect(screen.getByTestId("metric-info-popover-first-try-hit")).toBeTruthy();

    rerender(<SettingsObservabilityPane projectId={PROJECT_ID} activeSubTab="session" />);
    await waitFor(() => expect(screen.getByTestId("settings-observability-session")).toBeTruthy());
    await waitFor(() => expect(screen.getByTestId("tenant-hud-session-select")).toBeTruthy());
  });

  it("resolves project-scoped cowok.activeSessionId and loads session list in PluginCenterWorkspace", async () => {
    window.localStorage.setItem(TENANT_HUD_STORAGE_KEY, "true");
    window.localStorage.setItem(`cowok.activeSessionId.${PROJECT_ID}`, "sess-scoped-184");
    vi.spyOn(apiPluginCenter, "getPluginRegistry").mockResolvedValue([]);
    vi.spyOn(apiPluginCenter, "listLearnCards").mockResolvedValue([]);
    vi.spyOn(apiPluginCenter, "subscribePluginEvents").mockResolvedValue(undefined);
    vi.spyOn(apiPluginCenter, "getHarnessMetrics").mockResolvedValue({
      ok: true,
      data: {
        scope: "project",
        projectId: PROJECT_ID,
        summary: {
          totalEvents: 0, firstTryHitRate: 0, reRequestRate: 0, gropingCount: 0,
          primaryGoalDriftRate: 0, cacheHitRatio: 0, statelessProbeCount: 0,
          tokensIn: 0, tokensOut: 0, cachedTokens: 0, p50LatencyMs: 0, p95LatencyMs: 0,
        },
        breakdown: [],
      },
    });
    vi.spyOn(apiHarnessDaemon, "listSessions").mockResolvedValue([
      {
        id: "sess-scoped-184",
        project_id: PROJECT_ID,
        title: "Scoped Session",
        is_pinned: false,
        created_at: 1,
        updated_at: 2,
      },
    ]);
    const metricsSpy = vi.spyOn(apiHarnessTelemetry, "fetchSessionMetrics").mockResolvedValue({
      ok: true,
      data: { ...SAMPLE_METRICS, sessionId: "sess-scoped-184" },
      requestId: "req-s",
    });
    vi.spyOn(apiHarnessTelemetry, "fetchCacheMissInspector").mockResolvedValue({
      ok: true,
      data: { ...SAMPLE_MISSES, sessionId: "sess-scoped-184" },
      requestId: "req-m",
    });
    vi.spyOn(apiHarnessTelemetry, "fetchFinopsCounterfactual").mockResolvedValue({
      ok: true,
      data: { ...SAMPLE_FINOPS, sessionId: "sess-scoped-184" },
      requestId: "req-f",
    });

    render(
      <PluginCenterWorkspace
        projectId={PROJECT_ID}
        hostSlotId="plugin-center-registry-catalog"
        cardSchemaVersion={1}
        initialScope="telemetry"
      />
    );

    await waitFor(() => expect(metricsSpy).toHaveBeenCalledWith("sess-scoped-184"));
    await waitFor(() => expect(screen.getByTestId("tenant-hud-session-select")).toBeTruthy());
  });

  it("renders per-model breakdown, Decision-1 summary, total tokens, ex-cache tokens, and estimated CLI note", async () => {
    const richMetrics: SessionMetricsData = {
      ...SAMPLE_UNMEASURED_METRICS,
      totalTokens: 97_755,
      totalTokensExCache: 97_755,
      estimatedInputTokens: 92_681,
      estimatedOutputTokens: 5_074,
      estimatedCachedTokens: 0,
      modelBreakdown: [
        {
          providerKind: "agy",
          modelId: "gemini-pro-orchestrator-neon",
          telemetrySource: "unmeasured_cli",
          turns: 24,
          tokensIn: 92_681,
          tokensOut: 5_074,
          cachedTokens: 0,
          totalTokens: 97_755,
          totalTokensExCache: 97_755,
          cacheHitRatio: null,
          avgLatencyMs: 381_607,
        },
      ],
      decisionSummary: {
        scope: "project",
        totalCalls: 9,
        exactMatchCount: 8,
        fallbackCount: 1,
        breakerTrippedCount: 0,
        avgLatencyMs: 0.1,
        tiers: [{ tierUsed: "LOCAL_FTS5_BM25", calls: 9, avgLatencyMs: 0.1 }],
      },
    };
    expect(SessionMetricsResponseSchema.parse({ ok: true, data: richMetrics }).data.modelBreakdown).toHaveLength(1);
    expect(() =>
      SessionMetricsResponseSchema.parse({
        ok: true,
        data: {
          ...richMetrics,
          modelBreakdown: [{ ...richMetrics.modelBreakdown![0], cacheHitRatio: 0.5 }],
        },
      })
    ).toThrow();
    render(<TenantHarnessHudPanel activeSessionId={SESSION_ID} port={makePort({
      fetchSessionMetrics: vi.fn(async () => ({ ok: true as const, data: richMetrics, requestId: "req-rich" })),
    })} />);
    fireEvent.click(screen.getByTestId("tenant-advanced-hud-toggle"));

    await waitFor(() => expect(screen.getByTestId("tenant-hud-model-breakdown-table")).toBeTruthy());
    expect(screen.getByTestId("tenant-hud-model-breakdown-table").querySelectorAll('th[scope="col"]')).toHaveLength(9);
    expect(screen.getByTestId("tenant-hud-model-row-gemini-pro-orchestrator-neon").textContent).toContain("97,755");
    expect(screen.getByTestId("tenant-hud-decision-summary").textContent).toContain("LOCAL_FTS5_BM25");
    expect(screen.getByTestId("tenant-hud-decision-summary").textContent).toContain("Project");
    expect(screen.getByTestId("tenant-hud-total-tokens").textContent).toContain("97,755");
    expect(screen.getByTestId("tenant-hud-total-tokens-ex-cache").textContent).toContain("97,755");
    expect(screen.getByTestId("tenant-hud-estimated-token-note").textContent).toContain("92,681");
  });

  it("masks unmeasured cache ratio and labels mixed sessions honestly as Provider Actual", async () => {
    const mixedMetrics: SessionMetricsData = {
      ...SAMPLE_UNMEASURED_METRICS,
      telemetrySource: "mixed",
      providerActualTurns: 2,
      unmeasuredCliTurns: 1,
      cachedInputTokens: 600,
      uncachedInputTokens: 400,
      outputTokens: 200,
      cacheHitRatio: 0.6,
      totalTokens: 1_200,
      totalTokensExCache: 600,
      estimatedInputTokens: 5_000,
      estimatedOutputTokens: 300,
      estimatedCachedTokens: 0,
    };
    render(<TenantHarnessHudPanel activeSessionId={SESSION_ID} port={makePort({
      fetchSessionMetrics: vi.fn(async () => ({ ok: true as const, data: mixedMetrics, requestId: "req-mixed" })),
    })} />);
    fireEvent.click(screen.getByTestId("tenant-advanced-hud-toggle"));

    await waitFor(() => expect(screen.getByTestId("tenant-hud-total-tokens")).toBeTruthy());
    expect(screen.getByTestId("tenant-hud-total-tokens").textContent).toContain("Provider Actual");
    expect(screen.getByTestId("tenant-hud-estimated-token-note").textContent).toContain("5,000");
  });
});
