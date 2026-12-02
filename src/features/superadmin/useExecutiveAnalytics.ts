// @story 16.5
// @implements AC-03 (SuperAdmin Executive Analytics State Hook)
import { useCallback, useEffect, useRef, useState } from "react";
import { CloudAdminApiError } from "../../api/cloud-admin";
import {
  apiExecutiveAnalytics,
  type ExecutiveAnalyticsApiClient,
} from "../../api/cloud-admin-analytics";
import type {
  ExecutiveWindow,
  SuperAdminExecutiveAnalytics,
} from "../../lib/validations/cloud-admin-analytics";

export type ExecutiveAnalyticsPort = Pick<ExecutiveAnalyticsApiClient, "getExecutiveAnalytics">;

function extractErrMsg(err: unknown, fallback: string): string {
  if (err instanceof CloudAdminApiError) return `${err.code}: ${err.message}`;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

function cancelPendingRequest(
  abortRef: React.MutableRefObject<AbortController | null>,
  seqRef: React.MutableRefObject<number>
) {
  abortRef.current?.abort();
  abortRef.current = null;
  seqRef.current += 1;
}

interface FetchAnalyticsArgs {
  client: ExecutiveAnalyticsPort;
  targetWindow: ExecutiveWindow;
  sessionToken: string;
  abortRef: React.MutableRefObject<AbortController | null>;
  seqRef: React.MutableRefObject<number>;
  setData: React.Dispatch<React.SetStateAction<SuperAdminExecutiveAnalytics | null>>;
  setLoading: React.Dispatch<React.SetStateAction<boolean>>;
  setError: React.Dispatch<React.SetStateAction<string | null>>;
}

async function runAnalyticsFetch(args: FetchAnalyticsArgs) {
  const controller = new AbortController();
  args.abortRef.current = controller;
  const seq = args.seqRef.current;
  args.setLoading(true);
  args.setError(null);
  try {
    const res = await args.client.getExecutiveAnalytics(args.targetWindow, args.sessionToken, controller.signal);
    if (args.seqRef.current === seq && !controller.signal.aborted) args.setData(res.data);
  } catch (err) {
    if (args.seqRef.current === seq && !controller.signal.aborted && !isAbortError(err)) {
      args.setError(extractErrMsg(err, "Failed to load executive analytics"));
    }
  } finally {
    if (args.seqRef.current === seq) args.setLoading(false);
  }
}

export interface UseExecutiveAnalyticsOptions {
  sessionToken: string | null;
  enabled: boolean;
  client?: ExecutiveAnalyticsPort;
}

export function useExecutiveAnalytics({ sessionToken, enabled, client = apiExecutiveAnalytics }: UseExecutiveAnalyticsOptions) {
  const [windowRange, setWindowRange] = useState<ExecutiveWindow>("7d");
  const [data, setData] = useState<SuperAdminExecutiveAnalytics | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  const resetAndCancel = useCallback(() => {
    cancelPendingRequest(abortControllerRef, requestSeqRef);
    setData(null);
    setError(null);
    setLoading(false);
  }, []);

  const refresh = useCallback(
    async (overrideWindow?: ExecutiveWindow) => {
      cancelPendingRequest(abortControllerRef, requestSeqRef);
      if (!enabled || !sessionToken) return resetAndCancel();
      await runAnalyticsFetch({
        client,
        targetWindow: overrideWindow ?? windowRange,
        sessionToken,
        abortRef: abortControllerRef,
        seqRef: requestSeqRef,
        setData,
        setLoading,
        setError,
      });
    },
    [client, enabled, resetAndCancel, sessionToken, windowRange]
  );

  useEffect(() => {
    if (!enabled || !sessionToken) return resetAndCancel();
    void refresh();
    return () => cancelPendingRequest(abortControllerRef, requestSeqRef);
  }, [enabled, refresh, resetAndCancel, sessionToken]);

  return { windowRange, setWindowRange, data, loading, error, refresh };
}
