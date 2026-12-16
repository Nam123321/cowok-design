// @story 16.2
// @implements AC-06 (Hybrid 5-Minute Background TTL + Event-Driven BYOS Quota Refresh Hook)
import { useEffect, useRef } from "react";
import { apiWorkbenchSettings } from "../api/workbench-settings";
import type { ProviderUsageDto } from "../lib/validations/workbench-settings";

const BACKGROUND_QUOTA_TTL_MS = 300_000;
const POST_INFER_DEBOUNCE_MS = 15_000;
const LOADING_RECHECK_MS = 2_000;
const MAX_LOADING_RECHECKS = 10;

export interface HybridByosQuotaRefreshParams {
  autoLoad: boolean;
  usageProviders: ProviderUsageDto[];
  setUsageProviders: React.Dispatch<React.SetStateAction<ProviderUsageDto[]>>;
  setCheckedAtEpochMs: React.Dispatch<React.SetStateAction<number | null>>;
}

async function fetchAndApplyUsage(
  force: boolean,
  setUsageProviders: HybridByosQuotaRefreshParams["setUsageProviders"],
  setCheckedAtEpochMs: HybridByosQuotaRefreshParams["setCheckedAtEpochMs"]
): Promise<void> {
  const res = await apiWorkbenchSettings.getDoctorUsage(force).catch(() => null);
  if (!res) return;
  setUsageProviders(res.providers || []);
  setCheckedAtEpochMs(res.checkedAtEpochMs);
}

function subscribeHybridEvents(
  autoLoad: boolean,
  onSync: (force: boolean) => void
): (() => void) | undefined {
  if (!autoLoad || typeof window === "undefined") return undefined;
  let postInferTimer: ReturnType<typeof setTimeout> | null = null;
  const ttlTimer = setInterval(() => onSync(false), BACKGROUND_QUOTA_TTL_MS);
  const onInferDone = () => {
    if (postInferTimer) clearTimeout(postInferTimer);
    postInferTimer = setTimeout(() => onSync(true), POST_INFER_DEBOUNCE_MS);
  };
  const onImmediate = () => onSync(true);
  window.addEventListener("cowok:byos-infer-completed", onInferDone);
  window.addEventListener("cowok:byos-quota-429", onImmediate);
  window.addEventListener("cowok:byos-account-switched", onImmediate);
  return () => {
    clearInterval(ttlTimer);
    if (postInferTimer) clearTimeout(postInferTimer);
    window.removeEventListener("cowok:byos-infer-completed", onInferDone);
    window.removeEventListener("cowok:byos-quota-429", onImmediate);
    window.removeEventListener("cowok:byos-account-switched", onImmediate);
  };
}

export function useHybridByosQuotaRefresh(params: HybridByosQuotaRefreshParams): void {
  const { autoLoad, usageProviders, setUsageProviders, setCheckedAtEpochMs } = params;
  const loadingAttemptRef = useRef(0);

  useEffect(
    () =>
      subscribeHybridEvents(autoLoad, (force) => {
        void fetchAndApplyUsage(force, setUsageProviders, setCheckedAtEpochMs);
      }),
    [autoLoad, setUsageProviders, setCheckedAtEpochMs]
  );

  const isAnyLoading = usageProviders.some((pr) => pr.quotaStatus === "LOADING");
  useEffect(() => {
    if (!autoLoad || !isAnyLoading) {
      loadingAttemptRef.current = 0;
      return undefined;
    }
    const timer = setInterval(() => {
      loadingAttemptRef.current += 1;
      const attempt = loadingAttemptRef.current;
      const forceFinal = attempt >= MAX_LOADING_RECHECKS;
      void fetchAndApplyUsage(forceFinal, setUsageProviders, setCheckedAtEpochMs);
      if (forceFinal) {
        clearInterval(timer);
      }
    }, LOADING_RECHECK_MS);
    return () => clearInterval(timer);
  }, [autoLoad, isAnyLoading, setUsageProviders, setCheckedAtEpochMs]);
}
