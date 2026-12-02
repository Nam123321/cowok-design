// @story 16.2
// @implements AC-05 (BFF Proxy for POST /api/v1/byos/accounts/switch)
import { guardedRoute } from "@/lib/api-guard";
import {
  parseJsonBodyStrict,
  proxyAndValidateSsotDaemon,
  resolveRequestCorrelationId,
} from "@/lib/ssot-bff-proxy";
import {
  SwitchByosAccountRequestSchema,
  SwitchByosAccountResponseSchema,
} from "@/lib/validations/decision";

const MAX_BYOS_BODY_BYTES = 16_384;

export const POST = guardedRoute(
  async (req, ctx) => {
    const requestId = resolveRequestCorrelationId(ctx);
    const parsed = await parseJsonBodyStrict(
      req,
      SwitchByosAccountRequestSchema,
      requestId,
      MAX_BYOS_BODY_BYTES
    );
    if (!parsed.ok) return parsed.response;
    return proxyAndValidateSsotDaemon({
      method: "POST",
      daemonPath: "/api/v1/byos/accounts/switch",
      body: parsed.data,
      req,
      ctx,
      requestId,
      successSchema: SwitchByosAccountResponseSchema,
    });
  },
  {
    authMode: "strict-loopback",
    roles: ["editor", "admin"],
    requireHumanAction: true,
    rawBinary: true,
    body: SwitchByosAccountRequestSchema,
  }
);
