// @story 18.4
// @implements MG-05 (Runtime-Validated Domain SDK for Tenant Advanced KV-Cache HUD, Cache-Miss Inspector & Counterfactual USD FinOps)
import {
  CacheMissInspectorResponseSchema,
  FinopsCounterfactualResponseSchema,
  SessionMetricsResponseSchema,
  type CacheMissInspectorResponse,
  type FinopsCounterfactualResponse,
  type SessionMetricsResponse,
} from "../lib/validations/harness-telemetry";
import { HarnessDaemonTransport } from "./harness-daemon-transport";

function requireSessionId(sessionId: string): string {
  const trimmed = sessionId.trim();
  if (!trimmed) {
    throw new Error("sessionId is required for harness session telemetry");
  }
  return encodeURIComponent(trimmed);
}

export class HarnessTelemetryClient extends HarnessDaemonTransport {
  async fetchSessionMetrics(sessionId: string): Promise<SessionMetricsResponse> {
    const sid = requireSessionId(sessionId);
    const res = await this.request(
      `/api/v1/harness/session-metrics/${sid}`,
      SessionMetricsResponseSchema,
      { method: "GET" }
    );
    return SessionMetricsResponseSchema.parse(res);
  }

  async fetchCacheMissInspector(sessionId: string): Promise<CacheMissInspectorResponse> {
    const sid = requireSessionId(sessionId);
    const res = await this.request(
      `/api/v1/harness/cache-miss-inspector/${sid}`,
      CacheMissInspectorResponseSchema,
      { method: "GET" }
    );
    return CacheMissInspectorResponseSchema.parse(res);
  }

  async fetchFinopsCounterfactual(sessionId?: string): Promise<FinopsCounterfactualResponse> {
    const trimmed = sessionId?.trim();
    const qs = trimmed ? `?sessionId=${encodeURIComponent(trimmed)}` : "";
    const res = await this.request(
      `/api/v1/harness/finops-counterfactual${qs}`,
      FinopsCounterfactualResponseSchema,
      { method: "GET" }
    );
    return FinopsCounterfactualResponseSchema.parse(res);
  }
}

export const apiHarnessTelemetry = new HarnessTelemetryClient();

export const fetchSessionMetrics = (sessionId: string): Promise<SessionMetricsResponse> =>
  apiHarnessTelemetry.fetchSessionMetrics(sessionId);

export const fetchCacheMissInspector = (sessionId: string): Promise<CacheMissInspectorResponse> =>
  apiHarnessTelemetry.fetchCacheMissInspector(sessionId);

export const fetchFinopsCounterfactual = (sessionId?: string): Promise<FinopsCounterfactualResponse> =>
  apiHarnessTelemetry.fetchFinopsCounterfactual(sessionId);
