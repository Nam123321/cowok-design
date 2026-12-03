// @story 16.2
// @implements AC-04 (BFF Proxy for GET /api/v1/byos/install/:jobId)
import { guardedRoute } from "@/lib/api-guard";
import {
  proxyAndValidateSsotDaemon,
  resolveRequestCorrelationId,
} from "@/lib/ssot-bff-proxy";
import { ByosInstallJobResponseSchema } from "@/lib/validations/decision";

const SAFE_JOB_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;

export const GET = guardedRoute<{ jobId: string }>(
  async (req, ctx) => {
    const requestId = resolveRequestCorrelationId(ctx);
    const jobId = ctx.params?.jobId?.trim() ?? "";
    if (!SAFE_JOB_ID_RE.test(jobId)) {
      return new Response(
        JSON.stringify({
          error: {
            code: "INVALID_JOB_ID",
            message: "Invalid BYOS install jobId",
            requestId,
          },
        }),
        { status: 400, headers: { "Content-Type": "application/json; charset=utf-8" } }
      );
    }
    return proxyAndValidateSsotDaemon({
      method: "GET",
      daemonPath: `/api/v1/byos/install/${encodeURIComponent(jobId)}`,
      req,
      ctx,
      requestId,
      successSchema: ByosInstallJobResponseSchema,
    });
  },
  { authMode: "strict-loopback", roles: ["viewer", "editor", "admin"] }
);
