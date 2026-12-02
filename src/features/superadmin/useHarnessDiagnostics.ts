// @story 16.3
// @implements AC-05 (SuperAdmin Harness Diagnostics & Canary Auto-Rollback State Hook)
import { useCallback, useEffect, useState } from "react";
import { CloudAdminApiError } from "../../api/cloud-admin";
import { apiHarnessDiagnostics, type HarnessDiagnosticsApiClient } from "../../api/cloud-admin-harness";
import type { CloudAdminRole } from "../../lib/validations/cloud-admin";
import type {
  EvaluateEvalCanaryRequest,
  SuperadminHarnessDiagnosticsData,
  UpsertEvalCanaryRequest,
} from "../../lib/validations/cloud-admin-harness";
import type { SuperAdminToastState } from "./useSuperAdminController";

export type HarnessDiagnosticsPort = Pick<
  HarnessDiagnosticsApiClient,
  "getHarnessDiagnostics" | "upsertEvalCanaryExperiment" | "evaluateEvalCanaryExperiment"
>;

function extractErrMsg(err: unknown, fallback: string): string {
  if (err instanceof CloudAdminApiError) return `${err.code}: ${err.message}`;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

async function runCanaryOp<T>(opts: {
  setSubmitting: (val: boolean) => void;
  task: () => Promise<T>;
  refresh: () => Promise<void>;
  onSuccess: (result: T) => SuperAdminToastState;
  onNotify?: (toast: SuperAdminToastState) => void;
  errFallback: string;
}): Promise<boolean> {
  opts.setSubmitting(true);
  try {
    const result = await opts.task();
    await opts.refresh();
    opts.onNotify?.(opts.onSuccess(result));
    return true;
  } catch (err) {
    opts.onNotify?.({ tone: "danger", message: extractErrMsg(err, opts.errFallback) });
    return false;
  } finally {
    opts.setSubmitting(false);
  }
}

function useCanaryMutations({
  sessionToken,
  operatorRole,
  client,
  refresh,
  onNotify,
}: {
  sessionToken: string | null;
  operatorRole?: CloudAdminRole;
  client: HarnessDiagnosticsPort;
  refresh: () => Promise<void>;
  onNotify?: (toast: SuperAdminToastState) => void;
}) {
  const [submitting, setSubmitting] = useState(false);

  const upsertCanary = useCallback(
    async (input: UpsertEvalCanaryRequest): Promise<boolean> => {
      if (!sessionToken || operatorRole !== "SUPER_ADMIN") return false;
      return runCanaryOp({
        setSubmitting,
        task: () => client.upsertEvalCanaryExperiment(input, sessionToken),
        refresh,
        onSuccess: () => ({ tone: "success", message: `Canary ${input.experimentKey} (${input.canaryPercent}%) updated` }),
        onNotify,
        errFallback: "Canary update failed",
      });
    },
    [client, onNotify, operatorRole, refresh, sessionToken]
  );

  const evaluateCanary = useCallback(
    async (input: EvaluateEvalCanaryRequest): Promise<boolean> => {
      if (!sessionToken || operatorRole !== "SUPER_ADMIN") return false;
      return runCanaryOp({
        setSubmitting,
        task: () => client.evaluateEvalCanaryExperiment(input, sessionToken),
        refresh,
        onSuccess: (res) => {
          const label = res.data.outcomeStatus || res.data.experiment.status;
          return { tone: label === "rolled_back" ? "warning" : "success", message: `Canary ${input.experimentKey}: ${label}` };
        },
        onNotify,
        errFallback: "Canary evaluate failed",
      });
    },
    [client, onNotify, operatorRole, refresh, sessionToken]
  );

  return { submitting, upsertCanary, evaluateCanary };
}

export function useHarnessDiagnostics({
  sessionToken,
  operatorRole,
  enabled,
  client = apiHarnessDiagnostics,
  onNotify,
}: {
  sessionToken: string | null;
  operatorRole?: CloudAdminRole;
  enabled: boolean;
  client?: HarnessDiagnosticsPort;
  onNotify?: (toast: SuperAdminToastState) => void;
}) {
  const [data, setData] = useState<SuperadminHarnessDiagnosticsData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!sessionToken || operatorRole !== "SUPER_ADMIN") {
      setData(null);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await client.getHarnessDiagnostics(sessionToken);
      setData(res.data);
    } catch (err) {
      setError(extractErrMsg(err, "Failed to load harness diagnostics"));
    } finally {
      setLoading(false);
    }
  }, [client, operatorRole, sessionToken]);

  useEffect(() => {
    if (enabled) void refresh();
  }, [enabled, refresh]);

  const mutations = useCanaryMutations({ sessionToken, operatorRole, client, refresh, onNotify });
  return { data, loading, error, refresh, ...mutations };
}
