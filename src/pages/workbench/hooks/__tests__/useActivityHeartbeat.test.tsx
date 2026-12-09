// @vitest-environment jsdom
// @story 16.5
// @implements AC-01, AC-02 (Workbench Foreground Active-Time Heartbeat Opt-In, Idle Cap & Opt-Out Dormancy)
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { apiExecutiveAnalytics } from "../../../../api/cloud-admin-analytics";
import { apiDecision } from "../../../../api/decision";
import { apiSupport } from "../../../../api/support";
import {
  savePersistedSettings,
  WORKBENCH_SETTINGS_STORAGE_KEY,
} from "../../../../utils/workbench-settings-storage";
import {
  HEARTBEAT_FLUSH_INTERVAL_MS,
  TELEMETRY_INSTALL_ID_STORAGE_KEY,
  useActivityHeartbeat,
} from "../useActivityHeartbeat";

const MOCK_NOW_MS = 1_760_000_000_000;
const LICENSE_FUTURE_MS = MOCK_NOW_MS + 86_400_000;
const SHORT_ACTIVE_WINDOW_MS = 12_000;
const WAIT_DEADLINE_MS = 3_000;
const NS_PER_MS = 1_000_000n;

function HeartbeatHarness(): React.ReactElement {
  useActivityHeartbeat();
  return <div data-testid="heartbeat-harness">active</div>;
}

function setDocumentVisibility(state: "visible" | "hidden"): void {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: state,
  });
}

async function flushAsyncWork(): Promise<void> {
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

async function waitForImmediate(
  condition: () => boolean,
  timeoutMs = WAIT_DEADLINE_MS
): Promise<void> {
  const deadlineNs = process.hrtime.bigint() + BigInt(timeoutMs) * NS_PER_MS;
  while (!condition() && process.hrtime.bigint() < deadlineNs) {
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }
  if (!condition()) {
    throw new Error(`waitForImmediate timed out after ${timeoutMs}ms`);
  }
}

function createHeartbeatFetchMock() {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/api/auth/local-session")) {
      return new Response(JSON.stringify({ sessionToken: "local-sess-165" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(
      JSON.stringify({
        ok: true,
        data: { accepted: true, reason: "recorded" },
        requestId: "req-hb-1",
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  });
}

describe("useActivityHeartbeat (Story 16.5 real foreground collector)", () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"],
    });
    vi.setSystemTime(MOCK_NOW_MS);
    apiExecutiveAnalytics.resetSessionCache();
    window.localStorage.clear();
    setDocumentVisibility("visible");
  });

  afterEach(() => {
    cleanup();
    apiExecutiveAnalytics.resetSessionCache();
    vi.restoreAllMocks();
    vi.useRealTimers();
    window.localStorage.clear();
  });

  it("emits real POST /api/telemetry/activity-heartbeat on opt-in foreground active time and caps idle windows", async () => {
    savePersistedSettings({
      verifiedLicenseSummary: {
        licenseId: "lic-pro-165",
        orgName: "Acme Studio",
        planTier: "PRO",
        expiresAtMs: LICENSE_FUTURE_MS,
        verifiedAtMs: MOCK_NOW_MS,
      },
    });

    vi.spyOn(apiSupport, "getTelemetryPreferences").mockResolvedValue({
      ok: true,
      data: {
        telemetryEnabled: true,
        effectiveEnabled: true,
        envLocked: false,
        lockedReason: null,
        airgapped: false,
        installId: "daemon-install-165",
        pendingOutboxCount: 0,
        updatedAt: MOCK_NOW_MS,
      },
      requestId: "req-prefs-on",
    });
    vi.spyOn(apiDecision, "listByosAccounts").mockResolvedValue({
      ok: true,
      data: { accounts: [], switchPolicy: "manual_only" },
      requestId: "req-byos-empty",
    });

    const fetchSpy = createHeartbeatFetchMock();
    const docAddSpy = vi.spyOn(document, "addEventListener");

    render(<HeartbeatHarness />);
    await waitForImmediate(() => docAddSpy.mock.calls.some(([ev]) => ev === "visibilitychange"));

    // User interacts and remains active for 60s flush window
    window.dispatchEvent(new Event("pointerdown"));
    await vi.advanceTimersByTimeAsync(HEARTBEAT_FLUSH_INTERVAL_MS);
    await waitForImmediate(() =>
      fetchSpy.mock.calls.some(([url]) => String(url).includes("/api/telemetry/activity-heartbeat"))
    );

    const heartbeatCalls = fetchSpy.mock.calls.filter(([url]) =>
      String(url).includes("/api/telemetry/activity-heartbeat")
    );
    expect(heartbeatCalls).toHaveLength(1);

    const [, init] = heartbeatCalls[0];
    expect(init?.method).toBe("POST");
    const sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
    const rawStoredUuid = window.localStorage.getItem(TELEMETRY_INSTALL_ID_STORAGE_KEY);
    expect(rawStoredUuid).toBeTruthy();
    expect(String(sent.installId)).toMatch(/^sha256:[0-9a-f]{32}$/);
    expect(sent.installId).not.toBe(rawStoredUuid);
    expect(sent.authState).toBe("licensed");
    expect(sent.planTier).toBe("pro");
    expect(sent.activeDurationMs).toBe(HEARTBEAT_FLUSH_INTERVAL_MS);
    expect(sent.sessionsCount).toBe(1);
    expect(sent.hostClient).toBe("workbench");

    // Idle cap 60s: another 60s without any pointerdown/keydown emits 0 extra heartbeats
    await vi.advanceTimersByTimeAsync(HEARTBEAT_FLUSH_INTERVAL_MS);
    await flushAsyncWork();
    const afterIdleCalls = fetchSpy.mock.calls.filter(([url]) =>
      String(url).includes("/api/telemetry/activity-heartbeat")
    );
    expect(afterIdleCalls).toHaveLength(1);
  });

  it("flushes immediately on visibilitychange -> hidden and derives byos_connected authState", async () => {
    window.localStorage.removeItem(WORKBENCH_SETTINGS_STORAGE_KEY);
    vi.spyOn(apiSupport, "getTelemetryPreferences").mockResolvedValue({
      ok: true,
      data: {
        telemetryEnabled: true,
        effectiveEnabled: true,
        envLocked: false,
        lockedReason: null,
        airgapped: false,
        installId: "daemon-install-byos",
        pendingOutboxCount: 0,
        updatedAt: MOCK_NOW_MS,
      },
      requestId: "req-prefs-byos",
    });
    vi.spyOn(apiDecision, "listByosAccounts").mockResolvedValue({
      ok: true,
      data: {
        accounts: [
          {
            id: "acc-1",
            providerId: "claude",
            accountLabel: "work",
            profileKey: "default",
            profileIsolationMode: "ISOLATED_HOME",
            authMethod: "oauth",
            isActive: true,
            switchPolicy: "manual_only",
            cooldownUntil: null,
            lastErrorCode: null,
          },
        ],
        switchPolicy: "manual_only",
      },
      requestId: "req-byos-active",
    });

    const fetchSpy = createHeartbeatFetchMock();
    const docAddSpy = vi.spyOn(document, "addEventListener");

    render(<HeartbeatHarness />);
    await waitForImmediate(() => docAddSpy.mock.calls.some(([ev]) => ev === "visibilitychange"));

    window.dispatchEvent(new Event("keydown"));
    await vi.advanceTimersByTimeAsync(SHORT_ACTIVE_WINDOW_MS);
    setDocumentVisibility("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await waitForImmediate(() =>
      fetchSpy.mock.calls.some(([url]) => String(url).includes("/api/telemetry/activity-heartbeat"))
    );

    const heartbeatCalls = fetchSpy.mock.calls.filter(([url]) =>
      String(url).includes("/api/telemetry/activity-heartbeat")
    );
    expect(heartbeatCalls).toHaveLength(1);
    const sent = JSON.parse(String(heartbeatCalls[0][1]?.body)) as Record<string, unknown>;
    expect(sent.authState).toBe("byos_connected");
    expect(sent.planTier).toBe("free");
    expect(sent.activeDurationMs).toBe(SHORT_ACTIVE_WINDOW_MS);
    expect(sent.sessionsCount).toBe(1);
  });

  it("stays completely dormant and emits 0 calls when telemetry effectiveEnabled is false", async () => {
    vi.spyOn(apiSupport, "getTelemetryPreferences").mockResolvedValue({
      ok: true,
      data: {
        telemetryEnabled: false,
        effectiveEnabled: false,
        envLocked: false,
        lockedReason: null,
        airgapped: false,
        installId: "daemon-install-off",
        pendingOutboxCount: 0,
        updatedAt: MOCK_NOW_MS,
      },
      requestId: "req-prefs-off",
    });
    const byosSpy = vi.spyOn(apiDecision, "listByosAccounts");
    const fetchSpy = createHeartbeatFetchMock();

    render(<HeartbeatHarness />);
    await flushAsyncWork();

    window.dispatchEvent(new Event("pointerdown"));
    await vi.advanceTimersByTimeAsync(HEARTBEAT_FLUSH_INTERVAL_MS * 2);
    setDocumentVisibility("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("pagehide"));
    await flushAsyncWork();

    expect(byosSpy).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
