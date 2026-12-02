// @story 16.5
// @implements AC-02 (BFF Proxy for POST /api/telemetry/activity-heartbeat)
import { guardedRoute } from "@/lib/api-guard";
import {
  parseJsonBodyStrict,
  proxyAndValidateSsotDaemon,
  resolveRequestCorrelationId,
} from "@/lib/ssot-bff-proxy";
import {
  ActivityHeartbeatAckResponseSchema,
  ActivityHeartbeatRequestSchema,
} from "@/lib/validations/cloud-admin-analytics";

const MAX_HEARTBEAT_BODY_BYTES = 16_384;

export const POST = guardedRoute(
  async (req, ctx) => {
    const requestId = resolveRequestCorrelationId(ctx);
    const parsed = await parseJsonBodyStrict(
      req,
      ActivityHeartbeatRequestSchema,
      requestId,
      MAX_HEARTBEAT_BODY_BYTES
    );
    if (!parsed.ok) return parsed.response;
    return proxyAndValidateSsotDaemon({
      method: "POST",
      daemonPath: "/api/v1/telemetry/activity-heartbeat",
      body: parsed.data,
      req,
      ctx,
      requestId,
      successSchema: ActivityHeartbeatAckResponseSchema,
    });
  },
  {
    authMode: "strict-loopback",
    roles: ["editor", "admin"],
    rawBinary: true,
    body: ActivityHeartbeatRequestSchema,
  }
);
