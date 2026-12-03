// @story 16.3
// @implements AC-05 (SuperAdmin Harness Diagnostics & Canary Auto-Rollback Domain SDK)
import { buildAdminHeaders, CloudAdminApiClient } from "./cloud-admin";
import {
  type EvalCanaryActionResponse,
  EvalCanaryActionResponseSchema,
  type EvaluateEvalCanaryRequest,
  EvaluateEvalCanaryRequestSchema,
  type SuperadminHarnessDiagnosticsResponse,
  SuperadminHarnessDiagnosticsResponseSchema,
  type UpsertEvalCanaryRequest,
  UpsertEvalCanaryRequestSchema,
} from "../lib/validations/cloud-admin-harness";

export class HarnessDiagnosticsApiClient extends CloudAdminApiClient {
  getHarnessDiagnostics(sessionToken?: string | null): Promise<SuperadminHarnessDiagnosticsResponse> {
    return this.requestParsed(
      "/api/v1/superadmin/telemetry/harness-diagnostics",
      { method: "GET", headers: buildAdminHeaders(sessionToken ?? this.getAdminSessionToken()) },
      SuperadminHarnessDiagnosticsResponseSchema
    );
  }

  upsertEvalCanaryExperiment(
    payload: UpsertEvalCanaryRequest,
    sessionToken?: string | null
  ): Promise<EvalCanaryActionResponse> {
    const validated = UpsertEvalCanaryRequestSchema.parse(payload);
    return this.requestParsed(
      "/api/v1/superadmin/telemetry/canary-experiments",
      {
        method: "POST",
        headers: buildAdminHeaders(sessionToken ?? this.getAdminSessionToken(), true),
        body: JSON.stringify(validated),
      },
      EvalCanaryActionResponseSchema
    );
  }

  evaluateEvalCanaryExperiment(
    payload: EvaluateEvalCanaryRequest,
    sessionToken?: string | null
  ): Promise<EvalCanaryActionResponse> {
    const validated = EvaluateEvalCanaryRequestSchema.parse(payload);
    return this.requestParsed(
      "/api/v1/superadmin/telemetry/canary-experiments/evaluate",
      {
        method: "POST",
        headers: buildAdminHeaders(sessionToken ?? this.getAdminSessionToken(), true),
        body: JSON.stringify(validated),
      },
      EvalCanaryActionResponseSchema
    );
  }
}

export const apiHarnessDiagnostics = new HarnessDiagnosticsApiClient();
