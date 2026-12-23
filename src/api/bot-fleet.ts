// @story 11.1
// @implements AC-01, AC-02, AC-04 (Typed Bot Fleet Domain SDK extending HarnessDaemonTransport)
import { z } from "zod";
import {
  type BotFleetCancelResponse,
  BotFleetCancelRequestSchema,
  BotFleetCancelResponseSchema,
  type BotFleetExecuteRequest,
  type BotFleetExecuteResponse,
  BotFleetExecuteRequestSchema,
  BotFleetExecuteResponseSchema,
  type BotFleetPermissionDecisionRequest,
  type BotFleetPermissionDecisionResponse,
  BotFleetPermissionDecisionRequestSchema,
  BotFleetPermissionDecisionResponseSchema,
  JitPermissionCardSchema,
  type BotFleetProvidersStatusResponse,
  BotFleetProvidersStatusResponseSchema,
  type HarnessSessionMetricsResponse,
  HarnessSessionMetricsResponseSchema,
} from "@/lib/validations/bot-fleet";
import type { ReactTraceStep, SkillTraceSummary } from "@/lib/validations/chat-vault";
import {
  type HarnessDaemonClientConfig,
  HarnessDaemonTransport,
} from "./harness-daemon-transport";
import {
  loadPersistedSettings,
  resolveWebResearchRuntimeFlags,
} from "@/utils/workbench-settings-storage";

export class BotFleetApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "BotFleetApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function parseBotFleetError(res: Response): Promise<BotFleetApiError> {
  try {
    const body = (await res.json()) as {
      error?: { code?: string; message?: string; details?: Record<string, unknown> };
    };
    const code = body?.error?.code ?? "REQUEST_FAILED";
    const message = body?.error?.message ?? `Request failed (${res.status})`;
    return new BotFleetApiError(res.status, code, message, body?.error?.details);
  } catch {
    return new BotFleetApiError(res.status, "REQUEST_FAILED", `Request failed (${res.status})`);
  }
}

export type BotFleetExecutePayload = Omit<
  BotFleetExecuteRequest,
  "projectId" | "mode" | "timeoutMs"
> & {
  projectId?: string | null;
} & Partial<Pick<BotFleetExecuteRequest, "mode" | "timeoutMs">>;

export interface BotFleetExecuteRequestOptions {
  signal?: AbortSignal;
}

const HTTP_RATE_LIMITED = 429;
const RATE_LIMIT_MSG_RE = /429|rate.?limit|quota.?exhausted/i;

function emitByosQuotaEvent(name: "cowok:byos-infer-completed" | "cowok:byos-quota-429") {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(name));
  }
}

function isRateLimitError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  if ("status" in err && Number((err as { status?: unknown }).status) === HTTP_RATE_LIMITED) return true;
  return err instanceof Error && RATE_LIMIT_MSG_RE.test(err.message);
}

const BotFleetExecutePayloadSchema = BotFleetExecuteRequestSchema.extend({
  projectId: z.string().uuid().nullable().optional(),
});

export const BotFleetLiveEventSchema = z.object({
  eventType: z.string(),
  executionId: z.string(),
  sessionId: z.string(),
  projectId: z.string(),
  focus: z.string().optional(),
  toolName: z.string().optional(),
  summary: z.string().optional(),
  delta: z.string().optional(),
  durationMs: z.number().optional(),
  activatedSkills: z.array(z.string()).optional(),
  steerIds: z.array(z.string()).optional(),
  permissionCard: JitPermissionCardSchema.optional(),
  timestampMs: z.number(),
});
export type BotFleetLiveEvent = z.infer<typeof BotFleetLiveEventSchema>;

const MAX_STEER_PROMPT_CHARS = 8000;

const SteerEnqueueRequestSchema = z.object({
  sessionId: z.string().min(1),
  projectId: z.string().min(1).nullable().optional(),
  id: z.string().min(1),
  text: z.string().min(1).max(MAX_STEER_PROMPT_CHARS),
});

const SteerRemoveRequestSchema = z.object({
  sessionId: z.string().min(1),
  projectId: z.string().min(1).nullable().optional(),
  id: z.string().min(1),
});

const SteerMutationResultSchema = z.object({
  queuedCount: z.number().optional(),
  removed: z.boolean().optional(),
});

const SSE_DATA_PREFIX_LEN = 5;

function parseSseBlockLines(block: string, onEvent: (ev: BotFleetLiveEvent) => void): void {
  const dataLines = block
    .split(/\r?\n/)
    .filter((l) => l.startsWith("data:"))
    .map((l) => l.slice(SSE_DATA_PREFIX_LEN).trimStart());
  if (dataLines.length === 0) return;
  const payload = dataLines.join("\n").trim();
  if (payload.length === 0) return;
  try {
    const parsed = BotFleetLiveEventSchema.parse(JSON.parse(payload));
    onEvent(parsed);
  } catch (err) {
    console.warn("[bot-fleet] ignored invalid SSE frame:", err);
  }
}

export type { ReactTraceStep, SkillTraceSummary };

export class BotFleetApiClient extends HarnessDaemonTransport {
  constructor(config: HarnessDaemonClientConfig = {}) {
    super(config);
  }

  private async requestValidated<T>(
    path: string,
    init: RequestInit,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>
  ): Promise<T> {
    const res = await this.fetchAuthedResponse(path, init);
    if (!res.ok) throw await parseBotFleetError(res);
    return schema.parse(await res.json());
  }

  async executePrompt(
    payload: BotFleetExecutePayload,
    opts?: BotFleetExecuteRequestOptions
  ): Promise<BotFleetExecuteResponse> {
    const runtimeWebFlags = resolveWebResearchRuntimeFlags(loadPersistedSettings().performancePrefs);
    const normalizedInput = {
      ...payload,
      projectId: payload.projectId === null || payload.projectId === undefined ? undefined : payload.projectId,
      webResearchEnabled: payload.webResearchEnabled ?? runtimeWebFlags.webResearchEnabled,
      agyAllowWebSearch: payload.agyAllowWebSearch ?? runtimeWebFlags.agyAllowWebSearch,
    };
    const validated = BotFleetExecutePayloadSchema.parse(normalizedInput);
    const wireBody: Record<string, unknown> = { ...validated };
    if (wireBody.projectId === undefined || wireBody.projectId === null) {
      delete wireBody.projectId;
    }
    try {
      const response = await this.requestValidated(
        "/api/v1/bot-fleet/execute",
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(wireBody),
          signal: opts?.signal,
        },
        BotFleetExecuteResponseSchema
      );
      emitByosQuotaEvent("cowok:byos-infer-completed");
      return response;
    } catch (err) {
      if (isRateLimitError(err)) emitByosQuotaEvent("cowok:byos-quota-429");
      throw err;
    }
  }

  execute(
    payload: BotFleetExecutePayload,
    opts?: BotFleetExecuteRequestOptions
  ): Promise<BotFleetExecuteResponse> {
    return this.executePrompt(payload, opts);
  }

  getProvidersStatus(): Promise<BotFleetProvidersStatusResponse> {
    return this.requestValidated(
      "/api/v1/bot-fleet/providers/status",
      { method: "GET", headers: { Accept: "application/json" } },
      BotFleetProvidersStatusResponseSchema
    );
  }

  async streamSessionEvents(params: {
    sessionId: string;
    projectId?: string | null;
    signal: AbortSignal;
    onEvent: (ev: BotFleetLiveEvent) => void;
  }): Promise<void> {
    const qs = new URLSearchParams({ sessionId: params.sessionId });
    if (params.projectId) qs.set("projectId", params.projectId);
    const res = await this.openEventStream(`/api/v1/bot-fleet/stream?${qs.toString()}`, params.signal);
    const reader = res.body?.getReader();
    if (!reader) return;
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let sepIdx = buffer.indexOf("\n\n");
        while (sepIdx >= 0) {
          const block = buffer.slice(0, sepIdx);
          buffer = buffer.slice(sepIdx + 2);
          parseSseBlockLines(block, params.onEvent);
          sepIdx = buffer.indexOf("\n\n");
        }
      }
    } finally {
      reader.releaseLock();
    }
  }

  async enqueueSteer(payload: {
    sessionId: string;
    projectId?: string | null;
    id: string;
    text: string;
  }): Promise<{ queuedCount: number }> {
    const validated = SteerEnqueueRequestSchema.parse(payload);
    const res = await this.requestValidated(
      "/api/v1/bot-fleet/steer",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(validated),
      },
      SteerMutationResultSchema
    );
    return { queuedCount: res.queuedCount ?? 1 };
  }

  async removeSteer(payload: {
    sessionId: string;
    projectId?: string | null;
    id: string;
  }): Promise<{ removed: boolean }> {
    const validated = SteerRemoveRequestSchema.parse(payload);
    const res = await this.requestValidated(
      "/api/v1/bot-fleet/steer",
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(validated),
      },
      SteerMutationResultSchema
    );
    return { removed: Boolean(res.removed) };
  }

  cancelExecution(payload: {
    sessionId: string;
    projectId?: string | null;
  }): Promise<BotFleetCancelResponse> {
    const validated = BotFleetCancelRequestSchema.parse(payload);
    return this.requestValidated(
      "/api/v1/bot-fleet/cancel",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(validated),
      },
      BotFleetCancelResponseSchema
    );
  }

  submitPermissionDecision(
    payload: BotFleetPermissionDecisionRequest
  ): Promise<BotFleetPermissionDecisionResponse> {
    const validated = BotFleetPermissionDecisionRequestSchema.parse(payload);
    return this.requestValidated(
      "/api/v1/bot-fleet/permission-decision",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(validated),
      },
      BotFleetPermissionDecisionResponseSchema
    );
  }

  getSessionMetrics(sessionId: string): Promise<HarnessSessionMetricsResponse> {
    const sid = encodeURIComponent(sessionId.trim());
    return this.requestValidated(
      `/api/v1/harness/session-metrics/${sid}`,
      { method: "GET", headers: { Accept: "application/json" } },
      HarnessSessionMetricsResponseSchema
    );
  }
}

export const apiBotFleet = new BotFleetApiClient();

export function executeBotFleetPrompt(
  payload: BotFleetExecutePayload,
  opts?: BotFleetExecuteRequestOptions
): Promise<BotFleetExecuteResponse> {
  return apiBotFleet.executePrompt(payload, opts);
}

export function getBotFleetProvidersStatus(): Promise<BotFleetProvidersStatusResponse> {
  return apiBotFleet.getProvidersStatus();
}

export function submitPermissionDecision(
  payload: BotFleetPermissionDecisionRequest
): Promise<BotFleetPermissionDecisionResponse> {
  return apiBotFleet.submitPermissionDecision(payload);
}
