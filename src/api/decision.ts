// @story 09.2
// @implements AC-01, AC-02, AC-03, AC-04 (Typed Decision Cascade Domain SDK enforcing runtime .parse())
import { z } from "zod";
import {
  type ByosAccountsListResponse,
  ByosAccountsListResponseSchema,
  type ByosInstallJobResponse,
  ByosInstallJobResponseSchema,
  type ByosInstallStartRequest,
  ByosInstallStartRequestSchema,
  type ByosSetupRequest,
  ByosSetupRequestSchema,
  type ByosSetupResponse,
  ByosSetupResponseSchema,
  type CascadeStage,
  type DecisionAuditResponse,
  DecisionAuditResponseSchema,
  type DecisionConfigResponse,
  DecisionConfigResponseSchema,
  type DecisionRouteRequest,
  DecisionRouteRequestSchema,
  type DecisionRouteResponse,
  DecisionRouteResponseSchema,
  type DeleteByosAccountResponse,
  DeleteByosAccountResponseSchema,
  type SwitchByosAccountRequest,
  SwitchByosAccountRequestSchema,
  type SwitchByosAccountResponse,
  SwitchByosAccountResponseSchema,
  type UpdateByosAccountRequest,
  UpdateByosAccountRequestSchema,
  type UpdateByosAccountResponse,
  UpdateByosAccountResponseSchema,
  type UpdateDecisionConfigRequest,
  UpdateDecisionConfigRequestSchema,
} from "@/lib/validations/decision";
import {
  type HarnessDaemonClientConfig,
  HarnessDaemonTransport,
} from "./harness-daemon-transport";

export class DecisionApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "DecisionApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function parseDecisionError(res: Response): Promise<DecisionApiError> {
  try {
    const body = (await res.json()) as {
      error?: { code?: string; message?: string; details?: Record<string, unknown> };
    };
    const code = body?.error?.code ?? "REQUEST_FAILED";
    const message = body?.error?.message ?? `Request failed (${res.status})`;
    return new DecisionApiError(res.status, code, message, body?.error?.details);
  } catch {
    return new DecisionApiError(res.status, "REQUEST_FAILED", `Request failed (${res.status})`);
  }
}

export class DecisionApiClient extends HarnessDaemonTransport {
  constructor(config: HarnessDaemonClientConfig = {}) {
    super(config);
  }

  private async requestValidated<T>(
    path: string,
    init: RequestInit,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>
  ): Promise<T> {
    const res = await this.fetchAuthedResponse(path, init);
    if (!res.ok) throw await parseDecisionError(res);
    return schema.parse(await res.json());
  }

  routeDecision(
    payload: z.input<typeof DecisionRouteRequestSchema>
  ): Promise<DecisionRouteResponse> {
    const validated: DecisionRouteRequest = DecisionRouteRequestSchema.parse(payload);
    return this.requestValidated(
      "/api/v1/decision/route",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(validated),
      },
      DecisionRouteResponseSchema
    );
  }

  listAuditLog(params: {
    projectId: string;
    limit?: number;
    stage?: CascadeStage;
  }): Promise<DecisionAuditResponse> {
    const search = new URLSearchParams({ projectId: params.projectId });
    if (params.limit !== undefined) {
      search.set("limit", String(params.limit));
    }
    if (params.stage !== undefined) {
      search.set("stage", params.stage);
    }
    return this.requestValidated(
      `/api/v1/decision/audit?${search.toString()}`,
      { method: "GET", headers: { Accept: "application/json" } },
      DecisionAuditResponseSchema
    );
  }

  getDecisionConfig(projectId?: string): Promise<DecisionConfigResponse> {
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    return this.requestValidated(
      `/api/v1/decision/config${qs}`,
      { method: "GET", headers: { Accept: "application/json" } },
      DecisionConfigResponseSchema
    );
  }

  updateDecisionConfig(
    payload: z.input<typeof UpdateDecisionConfigRequestSchema>
  ): Promise<DecisionConfigResponse> {
    const validated: UpdateDecisionConfigRequest =
      UpdateDecisionConfigRequestSchema.parse(payload);
    return this.requestValidated(
      "/api/v1/decision/config",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(validated),
      },
      DecisionConfigResponseSchema
    );
  }

  setupByosCli(payload: z.input<typeof ByosSetupRequestSchema>): Promise<ByosSetupResponse> {
    const validated: ByosSetupRequest = ByosSetupRequestSchema.parse(payload);
    return this.requestValidated(
      "/api/v1/byos/setup",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(validated),
      },
      ByosSetupResponseSchema
    );
  }

  startByosInstall(
    payload: z.input<typeof ByosInstallStartRequestSchema>
  ): Promise<ByosInstallJobResponse> {
    const validated: ByosInstallStartRequest = ByosInstallStartRequestSchema.parse(payload);
    return this.requestValidated(
      "/api/v1/byos/install",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(validated),
      },
      ByosInstallJobResponseSchema
    );
  }

  getByosInstallJob(jobId: string): Promise<ByosInstallJobResponse> {
    return this.requestValidated(
      `/api/v1/byos/install/${encodeURIComponent(jobId)}`,
      { method: "GET", headers: { Accept: "application/json" } },
      ByosInstallJobResponseSchema
    );
  }

  listByosAccounts(providerId?: string): Promise<ByosAccountsListResponse> {
    const qs = providerId ? `?providerId=${encodeURIComponent(providerId)}` : "";
    return this.requestValidated(
      `/api/v1/byos/accounts${qs}`,
      { method: "GET", headers: { Accept: "application/json" } },
      ByosAccountsListResponseSchema
    );
  }

  async switchByosAccount(
    payload: z.input<typeof SwitchByosAccountRequestSchema>
  ): Promise<SwitchByosAccountResponse> {
    const validated: SwitchByosAccountRequest = SwitchByosAccountRequestSchema.parse(payload);
    const res = await this.requestValidated(
      "/api/v1/byos/accounts/switch",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(validated),
      },
      SwitchByosAccountResponseSchema
    );
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("cowok:byos-account-switched"));
    }
    return res;
  }

  updateByosAccount(
    accountId: string,
    payload: z.input<typeof UpdateByosAccountRequestSchema>
  ): Promise<UpdateByosAccountResponse> {
    const validated: UpdateByosAccountRequest = UpdateByosAccountRequestSchema.parse(payload);
    return this.requestValidated(
      `/api/v1/byos/accounts/${encodeURIComponent(accountId)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(validated),
      },
      UpdateByosAccountResponseSchema
    );
  }

  disconnectByosAccount(accountId: string): Promise<DeleteByosAccountResponse> {
    return this.requestValidated(
      `/api/v1/byos/accounts/${encodeURIComponent(accountId)}`,
      { method: "DELETE", headers: { Accept: "application/json" } },
      DeleteByosAccountResponseSchema
    );
  }
}

export const apiDecision = new DecisionApiClient();

export function routeDecisionCascade(
  payload: z.input<typeof DecisionRouteRequestSchema>
): Promise<DecisionRouteResponse> {
  return apiDecision.routeDecision(payload);
}

export function getDecisionAuditLog(params: {
  projectId: string;
  limit?: number;
  stage?: CascadeStage;
}): Promise<DecisionAuditResponse> {
  return apiDecision.listAuditLog(params);
}
