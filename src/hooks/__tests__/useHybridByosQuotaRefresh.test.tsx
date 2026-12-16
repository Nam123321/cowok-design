// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { apiWorkbenchSettings } from "../../api/workbench-settings";
import type { ProviderUsageDto } from "../../lib/validations/workbench-settings";
import { useHybridByosQuotaRefresh } from "../useHybridByosQuotaRefresh";

const LOADING_AGY: ProviderUsageDto = {
  id: "agy",
  status: "ready",
  ok: true,
  name: "Google Antigravity CLI",
  providerGroup: "ide",
  checkedAt: "2026-12-10T00:00:00Z",
  checkedAtEpochMs: 1000,
  accountLabel: "user@gmail.com",
  complianceLane: "byos_cli",
  quotaStatus: "LOADING",
  quotaSource: "agy_cli_usage",
  note: "Syncing quota...",
  quotaGroups: [],
  models: [],
};

const LIVE_AGY: ProviderUsageDto = {
  id: "agy",
  status: "ready",
  ok: true,
  name: "Google Antigravity CLI",
  providerGroup: "ide",
  checkedAt: "2026-12-10T00:00:05Z",
  checkedAtEpochMs: 5000,
  accountLabel: "user@gmail.com",
  complianceLane: "byos_cli",
  quotaStatus: "LIVE",
  quotaSource: "agy_cli_usage",
  note: "Synced",
  quotaGroups: [
    {
      id: "gemini-5h",
      groupName: "Gemini Models",
      windowType: "FIVE_HOUR",
      remainingPercent: 97,
      usedPercent: 3,
      resetPassed: false,
    },
  ],
  models: [],
};

describe("useHybridByosQuotaRefresh", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("keeps polling every 2s while LOADING until provider transitions to LIVE", async () => {
    const spy = vi
      .spyOn(apiWorkbenchSettings, "getDoctorUsage")
      .mockResolvedValueOnce({
        providers: [LOADING_AGY],
        checkedAt: new Date().toISOString(),
        checkedAtEpochMs: 1000,
      })
      .mockResolvedValueOnce({
        providers: [LOADING_AGY],
        checkedAt: new Date().toISOString(),
        checkedAtEpochMs: 3000,
      })
      .mockResolvedValueOnce({
        providers: [LIVE_AGY],
        checkedAt: new Date().toISOString(),
        checkedAtEpochMs: 5000,
      });

    const { result } = renderHook(() => {
      const [usageProviders, setUsageProviders] = useState<ProviderUsageDto[]>([LOADING_AGY]);
      const [checkedAtEpochMs, setCheckedAtEpochMs] = useState<number | null>(null);
      useHybridByosQuotaRefresh({
        autoLoad: true,
        usageProviders,
        setUsageProviders,
        setCheckedAtEpochMs,
      });
      return { usageProviders, checkedAtEpochMs };
    });

    // Tick 1 (2s) -> still LOADING
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(result.current.usageProviders[0]?.quotaStatus).toBe("LOADING");

    // Tick 2 (4s) -> still LOADING (previously hung here!)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(spy).toHaveBeenCalledTimes(2);
    expect(result.current.usageProviders[0]?.quotaStatus).toBe("LOADING");

    // Tick 3 (6s) -> resolves LIVE and stops polling
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(spy).toHaveBeenCalledTimes(3);
    expect(result.current.usageProviders[0]?.quotaStatus).toBe("LIVE");
    expect(result.current.usageProviders[0]?.quotaGroups).toHaveLength(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(spy).toHaveBeenCalledTimes(3);
  });
});
