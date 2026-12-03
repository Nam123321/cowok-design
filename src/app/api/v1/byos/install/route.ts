// @story 16.2
// @implements AC-04 (BFF Proxy for POST /api/v1/byos/install)
import { guardedRoute } from "@/lib/api-guard";
import {
  parseJsonBodyStrict,
  proxyAndValidateSsotDaemon,
  resolveRequestCorrelationId,
} from "@/lib/ssot-bff-proxy";
import {
  ByosInstallJobResponseSchema,
  ByosInstallStartRequestSchema,
} from "@/lib/validations/decision";

const MAX_BYOS_INSTALL_BODY_BYTES = 8_192;

export const POST = guardedRoute(
  async (req, ctx) => {
    const requestId = resolveRequestCorrelationId(ctx);
    const parsed = await parseJsonBodyStrict(
      req,
      ByosInstallStartRequestSchema,
      requestId,
      MAX_BYOS_INSTALL_BODY_BYTES
    );
    if (!parsed.ok) return parsed.response;
    return proxyAndValidateSsotDaemon({
      method: "POST",
      daemonPath: "/api/v1/byos/install",
      body: parsed.data,
      req,
      ctx,
      requestId,
      successSchema: ByosInstallJobResponseSchema,
    });
  },
  {
    authMode: "strict-loopback",
    roles: ["editor", "admin"],
    requireHumanAction: true,
    rawBinary: true,
    body: ByosInstallStartRequestSchema,
  }
);
