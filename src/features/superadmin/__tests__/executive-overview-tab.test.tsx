// @vitest-environment jsdom
// @story 16.5
import React from "react";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  emitActivityHeartbeat,
  ExecutiveAnalyticsApiClient,
} from "../../../api/cloud-admin-analytics";
import {
  ActivityHeartbeatRequestSchema,
  SuperAdminExecutiveAnalyticsSchema,
  type ExecutiveWindow,
  type SuperAdminExecutiveAnalytics,
} from "../../../lib/validations/cloud-admin-analytics";
import { ExecutiveOverviewTab } from "../ExecutiveOverviewTab";
import { useExecutiveAnalytics } from "../useExecutiveAnalytics";

const SAMPLE_ANALYTICS: SuperAdminExecutiveAnalytics = {
  window: "7d",
  granularity: "day",
  kAnonymityMin: 5,
  suppressedBelowKCount: 1,
  userLifecycle: {
    totalInstalledDevices: 342,
    newInstallsWindow: 28,
    loggedInUsers: 195,
    licensedUsers: 64,
    dau: 72,
    wau: 184,
    mau: 290,
    stickinessPct: 24.8,
    retentionD1Pct: 46.2,
    retentionD7Pct: 28.5,
    retentionD30Pct: 16.0,
    planBreakdown: [
      { planTier: "free", usersCount: 278, sharePct: 81.3 },
      { planTier: "pro", usersCount: 44, sharePct: 12.9 },
      { planTier: "team", usersCount: 16, sharePct: 4.7 },
      { planTier: "enterprise", usersCount: 4, sharePct: 1.2 },
    ],
  },
  activitySummary: {
    totalTransactions: 1840,
    totalAiTurns: 4920,
    transactionsPerActiveUser: 10.0,
    activeSessions: 410,
    medianActiveMinutes: 18.5,
    totalActiveHours: 142.3,
    exportsCount: 95,
    crashFreeSessionPct: 99.5,
    errorRatePct: 0.4,
    p95LatencyMs: 380,
  },
  timeSeries: [
    {
      bucketStartMs: 1_732_262_400_000,
      bucketLabel: "11-22",
      activeUsers: 52,
      newInstalls: 4,
      loggedInUsers: 31,
      transactions: 240,
      aiTurns: 640,
      activeMinutes: 980,
      errorRatePct: 0.5,
    },
    {
      bucketStartMs: 1_732_348_800_000,
      bucketLabel: "11-23",
      activeUsers: 72,
      newInstalls: 6,
      loggedInUsers: 45,
      transactions: 310,
      aiTurns: 820,
      activeMinutes: 1240,
      errorRatePct: 0.3,
    },
  ],
  transactionBreakdown: [
    { label: "ui_generate", installsCount: 120, transactionsCount: 980, sharePct: 53.3 },
    { label: "chat_turn", installsCount: 95, transactionsCount: 610, sharePct: 33.2 },
    { label: "other", installsCount: 4, transactionsCount: 250, sharePct: 13.5 },
  ],
  versionDistribution: [
    { label: "2.0.0 (desktop)", installsCount: 180, transactionsCount: 1400, sharePct: 76.1 },
    { label: "other", installsCount: 3, transactionsCount: 440, sharePct: 23.9 },
  ],
};

describe("Story 16.5 SuperAdmin ExecutiveOverviewTab", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("validates Zod contracts, renders KPI bands, switches window & SVG series, and shows hover tooltip", () => {
    expect(() => SuperAdminExecutiveAnalyticsSchema.parse(SAMPLE_ANALYTICS)).not.toThrow();
    expect(() =>
      ActivityHeartbeatRequestSchema.parse({
        installId: "inst_12345678",
        authState: "byos_connected",
        planTier: "pro",
        transactionType: "ui_generate",
        transactionsCount: 3,
        turnsCount: 9,
        activeDurationMs: 120_000,
        sessionsCount: 1,
        errorCount: 0,
        p95LatencyMs: 250,
        appVersion: "2.0.0",
        hostClient: "desktop",
      })
    ).not.toThrow();

    const onWindowChange = vi.fn();
    const onRefresh = vi.fn();
    render(
      <ExecutiveOverviewTab
        analytics={SAMPLE_ANALYTICS}
        windowRange="7d"
        loading={false}
        error={null}
        onWindowChange={onWindowChange}
        onRefresh={onRefresh}
      />
    );

    expect(screen.getByTestId("superadmin-panel-executive-overview")).toBeTruthy();
    expect(screen.getByTestId("executive-window-filter")).toBeTruthy();
    expect(screen.getByTestId("executive-series-selector")).toBeTruthy();
    expect(screen.getByTestId("executive-activity-chart")).toBeTruthy();
    expect(screen.getByTestId("executive-retention-strip").textContent).toMatch(/46[.,]2%/);
    expect(screen.getByTestId("executive-tx-breakdown-table").textContent).toContain("ui_generate");
    expect(screen.getByTestId("executive-version-breakdown-table").textContent).toContain("2.0.0 (desktop)");

    fireEvent.click(screen.getByTestId("executive-window-btn-30d"));
    expect(onWindowChange).toHaveBeenCalledWith("30d");

    fireEvent.click(screen.getByTestId("executive-series-btn-users"));
    expect(screen.getByTestId("executive-series-btn-users").getAttribute("aria-selected")).toBe("true");

    fireEvent.mouseEnter(screen.getByTestId("executive-chart-bucket-0"));
    const tooltip = screen.getByTestId("executive-chart-tooltip");
    expect(tooltip.textContent).toContain("11-22");
    expect(tooltip.textContent).toContain("52");

    fireEvent.click(screen.getByTestId("executive-refresh-btn"));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("renders safe empty state when timeSeries is empty without NaN coordinates", () => {
    const emptyAnalytics: SuperAdminExecutiveAnalytics = {
      ...SAMPLE_ANALYTICS,
      suppressedBelowKCount: 0,
      userLifecycle: {
        ...SAMPLE_ANALYTICS.userLifecycle,
        totalInstalledDevices: 0,
        newInstallsWindow: 0,
        loggedInUsers: 0,
        licensedUsers: 0,
        dau: 0,
        wau: 0,
        mau: 0,
        stickinessPct: 0,
        retentionD1Pct: 0,
        retentionD7Pct: 0,
        retentionD30Pct: 0,
      },
      activitySummary: {
        ...SAMPLE_ANALYTICS.activitySummary,
        totalTransactions: 0,
        totalAiTurns: 0,
        transactionsPerActiveUser: 0,
        activeSessions: 0,
        medianActiveMinutes: 0,
        totalActiveHours: 0,
        exportsCount: 0,
        crashFreeSessionPct: 100,
        errorRatePct: 0,
        p95LatencyMs: 0,
      },
      timeSeries: [],
      transactionBreakdown: [],
      versionDistribution: [],
    };

    render(
      <ExecutiveOverviewTab
        analytics={emptyAnalytics}
        windowRange="24h"
        loading={false}
        error={null}
        onWindowChange={vi.fn()}
        onRefresh={vi.fn()}
      />
    );

    expect(screen.getByTestId("executive-chart-empty")).toBeTruthy();
    expect(screen.getByTestId("superadmin-panel-executive-overview")).toBeTruthy();
    expect(screen.getByTestId("exec-kpi-crash-free").textContent).toContain("100");
  });

  it("validates responses via Zod .parse() in ExecutiveAnalyticsApiClient", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/auth/local-session")) {
        return new Response(JSON.stringify({ sessionToken: "local-tok" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({ ok: true, requestId: "req-165", data: SAMPLE_ANALYTICS }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const sdk = new ExecutiveAnalyticsApiClient({
      baseUrl: "http://127.0.0.1:4173",
      fetchImpl: fetchMock as typeof fetch,
    });
    const res = await sdk.getExecutiveAnalytics("7d", "test-admin-session");
    expect(res.data.window).toBe("7d");
    expect(res.data.kAnonymityMin).toBe(5);

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ ok: true, requestId: "req-hb-1", data: { accepted: true, reason: "recorded" } }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );
    const hbRes = await emitActivityHeartbeat(
      {
        installId: "inst_12345678",
        authState: "byos_connected",
        planTier: "pro",
        transactionType: "ui_generate",
        transactionsCount: 2,
        turnsCount: 4,
        activeDurationMs: 60_000,
        sessionsCount: 1,
        errorCount: 0,
        p95LatencyMs: 210,
        appVersion: "2.0.0",
        hostClient: "desktop",
      },
      sdk
    );
    expect(hbRes.data.accepted).toBe(true);
  });

  it("handles NaN/Infinity points in ActivityTimeSeriesChart without NaN SVG coords", () => {
    const nanAnalytics: SuperAdminExecutiveAnalytics = {
      ...SAMPLE_ANALYTICS,
      timeSeries: [
        {
          ...SAMPLE_ANALYTICS.timeSeries[0],
          transactions: Number.NaN,
          aiTurns: Number.POSITIVE_INFINITY,
        },
        SAMPLE_ANALYTICS.timeSeries[1],
      ],
    };
    const { container } = render(
      <ExecutiveOverviewTab
        analytics={nanAnalytics}
        windowRange="7d"
        loading={false}
        error={null}
        onWindowChange={vi.fn()}
        onRefresh={vi.fn()}
      />
    );
    const svg = container.querySelector("svg");
    expect(svg).toBeTruthy();
    expect(svg?.innerHTML).not.toContain("NaN");
  });

  it("discards stale responses on rapid window switches and clears state on sign-out", async () => {
    const resolvers: Array<{ win: ExecutiveWindow; resolve: (v: { ok: true; requestId: string; data: SuperAdminExecutiveAnalytics }) => void }> = [];
    const getExecutiveAnalytics = vi.fn(
      (win: ExecutiveWindow = "7d") =>
        new Promise<{ ok: true; requestId: string; data: SuperAdminExecutiveAnalytics }>((resolve) => {
          resolvers.push({ win, resolve });
        })
    );
    const client = { getExecutiveAnalytics };
    const { result, rerender } = renderHook(
      ({ token, enabled }: { token: string | null; enabled: boolean }) =>
        useExecutiveAnalytics({ sessionToken: token, enabled, client }),
      { initialProps: { token: "test-admin-session" as string | null, enabled: true } }
    );

    await waitFor(() => expect(getExecutiveAnalytics).toHaveBeenCalledTimes(1));
    act(() => {
      result.current.setWindowRange("30d");
    });
    await waitFor(() => expect(getExecutiveAnalytics).toHaveBeenCalledTimes(2));

    // Resolve newer 30d first, then stale 7d late -> 30d MUST win
    act(() => {
      resolvers[1].resolve({
        ok: true,
        requestId: "r2",
        data: { ...SAMPLE_ANALYTICS, window: "30d" },
      });
    });
    await waitFor(() => expect(result.current.data?.window).toBe("30d"));

    act(() => {
      resolvers[0].resolve({
        ok: true,
        requestId: "r1",
        data: { ...SAMPLE_ANALYTICS, window: "7d" },
      });
    });
    expect(result.current.data?.window).toBe("30d");

    // Sign-out immediately clears data and error
    rerender({ token: null, enabled: false });
    expect(result.current.data).toBeNull();
    expect(result.current.error).toBeNull();
  });

  it("renders TTFT p50/p95/p99 KPI card, k-Violations = 0 badge, and H24 Privacy Shield badge", () => {
    const ttftShieldAnalytics: SuperAdminExecutiveAnalytics = {
      ...SAMPLE_ANALYTICS,
      window: "24h",
      granularity: "hour",
      kAnonymityViolationCount: 0,
      userLifecycle: {
        ...SAMPLE_ANALYTICS.userLifecycle,
        suppressed: true,
        kAnonymityViolationCount: 0,
      },
      activitySummary: {
        ...SAMPLE_ANALYTICS.activitySummary,
        ttftPercentiles: {
          sampleCount: 42,
          p50Ms: 250,
          p95Ms: 1000,
          p99Ms: 2500,
          buckets: [{ leMs: 250, label: "<=250ms", count: 21 }],
        },
      },
    };
    expect(() => SuperAdminExecutiveAnalyticsSchema.parse(ttftShieldAnalytics)).not.toThrow();

    render(
      <ExecutiveOverviewTab
        analytics={ttftShieldAnalytics}
        windowRange="24h"
        loading={false}
        error={null}
        onWindowChange={vi.fn()}
        onRefresh={vi.fn()}
      />
    );

    expect(screen.getByTestId("exec-kpi-ttft-percentiles").textContent).toMatch(/250\s*\/\s*1[.,]000\s*\/\s*2[.,]500 ms/);
    expect(screen.getByTestId("executive-k-violations-badge").textContent).toContain("0");
    expect(screen.getByTestId("executive-h24-suppressed-badge")).toBeTruthy();
  });
});
