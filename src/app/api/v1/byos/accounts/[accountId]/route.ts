// @story 16.2
// @implements AC-05 (BFF Proxy for PATCH/DELETE /api/v1/byos/accounts/:accountId)
import { guardedRoute } from "@/lib/api-guard";
import {
  parseJsonBodyStrict,
  proxyAndValidateSsotDaemon,
  resolveRequestCorrelationId,
} from "@/lib/ssot-bff-proxy";
import {
  DeleteByosAccountResponseSchema,
  UpdateByosAccountRequestSchema,
  UpdateByosAccountResponseSchema,
} from "@/lib/validations/decision";

const MAX_BODY_BYTES = 8_192;
const SAFE_ACCOUNT_ID_RE = /^[A-Za-z0-9._-]{1,80}$/;

function validateAccountId(accountId: string | undefined, requestId: string): string | Response {
  const clean = accountId?.trim() ?? "";
  if (!SAFE_ACCOUNT_ID_RE.test(clean)) {
    return new Response(
      JSON.stringify({
        error: {
          code: "INVALID_ACCOUNT_ID",
          message: "Invalid BYOS accountId",
          field: "accountId",
          requestId,
        },
      }),
      { status: 400, headers: { "Content-Type": "application/json; charset=utf-8" } }
    );
  }
  return clean;
}

export const PATCH = guardedRoute(
  async (req, ctx) => {
    const requestId = resolveRequestCorrelationId(ctx);
    const idOrErr = validateAccountId(ctx.params?.accountId, requestId);
    if (idOrErr instanceof Response) return idOrErr;
    const parsed = await parseJsonBodyStrict(
      req,
      UpdateByosAccountRequestSchema,
      requestId,
      MAX_BODY_BYTES
    );
    if (!parsed.ok) return parsed.response;
    return proxyAndValidateSsotDaemon({
      method: "PATCH",
      daemonPath: `/api/v1/byos/accounts/${encodeURIComponent(idOrErr)}`,
      body: parsed.data,
      req,
      ctx,
      requestId,
      successSchema: UpdateByosAccountResponseSchema,
    });
  },
  {
    authMode: "strict-loopback",
    roles: ["editor", "admin"],
    requireHumanAction: true,
    rawBinary: true,
    body: UpdateByosAccountRequestSchema,
  }
);

export const DELETE = guardedRoute<{ accountId: string }>(
  async (req, ctx) => {
    const requestId = resolveRequestCorrelationId(ctx);
    const idOrErr = validateAccountId(ctx.params?.accountId, requestId);
    if (idOrErr instanceof Response) return idOrErr;
    return proxyAndValidateSsotDaemon({
      method: "DELETE",
      daemonPath: `/api/v1/byos/accounts/${encodeURIComponent(idOrErr)}`,
      req,
      ctx,
      requestId,
      successSchema: DeleteByosAccountResponseSchema,
    });
  },
  { authMode: "strict-loopback", roles: ["editor", "admin"], requireHumanAction: true }
);
