// @story 16.5
// @implements AC-02, AC-04 (SuperAdmin Executive Analytics & Activity Heartbeat Domain SDK)
import { buildAdminHeaders, CloudAdminApiClient } from "./cloud-admin";
import {
  type ActivityHeartbeatAckResponse,
  ActivityHeartbeatAckResponseSchema,
  type ActivityHeartbeatRequest,
  ActivityHeartbeatRequestSchema,
  type ExecutiveWindow,
  ExecutiveWindowSchema,
  type SuperAdminExecutiveAnalyticsResponse,
  SuperAdminExecutiveAnalyticsResponseSchema,
} from "../lib/validations/cloud-admin-analytics";

export class ExecutiveAnalyticsApiClient extends CloudAdminApiClient {
  getExecutiveAnalytics(
    window: ExecutiveWindow = "7d",
    sessionToken?: string | null,
    signal?: AbortSignal
  ): Promise<SuperAdminExecutiveAnalyticsResponse> {
    const validWindow = ExecutiveWindowSchema.parse(window);
    return this.requestParsed(
      `/api/superadmin/analytics/executive?window=${encodeURIComponent(validWindow)}`,
      {
        method: "GET",
        headers: buildAdminHeaders(sessionToken ?? this.getAdminSessionToken()),
        signal,
      },
      SuperAdminExecutiveAnalyticsResponseSchema
    );
  }

  async emitActivityHeartbeat(
    payload: ActivityHeartbeatRequest
  ): Promise<ActivityHeartbeatAckResponse> {
    const validated = ActivityHeartbeatRequestSchema.parse(payload);
    const response = await this.requestParsed(
      "/api/telemetry/activity-heartbeat",
      {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify(validated),
      },
      ActivityHeartbeatAckResponseSchema
    );
    return ActivityHeartbeatAckResponseSchema.parse(response);
  }

  sendActivityHeartbeat(
    payload: ActivityHeartbeatRequest
  ): Promise<ActivityHeartbeatAckResponse> {
    return this.emitActivityHeartbeat(payload);
  }
}

export const apiExecutiveAnalytics = new ExecutiveAnalyticsApiClient();

export function emitActivityHeartbeat(
  payload: ActivityHeartbeatRequest,
  client: Pick<ExecutiveAnalyticsApiClient, "emitActivityHeartbeat"> = apiExecutiveAnalytics
): Promise<ActivityHeartbeatAckResponse> {
  return client.emitActivityHeartbeat(payload);
}
