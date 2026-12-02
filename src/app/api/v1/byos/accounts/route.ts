// @story 16.2
// @implements AC-05 (BFF Proxy for GET /api/v1/byos/accounts)
import { guardedRoute } from "@/lib/api-guard";
import { proxyAndValidateSsotDaemon, resolveRequestCorrelationId } from "@/lib/ssot-bff-proxy";
import { ByosAccountsListResponseSchema } from "@/lib/validations/decision";

export const GET = guardedRoute(
  async (req, ctx) => {
    const requestId = resolveRequestCorrelationId(ctx);
    const url = new URL(req.url, "http://127.0.0.1");
    const providerId = url.searchParams.get("providerId")?.trim();
    const rawQuery = providerId ? `providerId=${encodeURIComponent(providerId)}` : undefined;
    return proxyAndValidateSsotDaemon({
      method: "GET",
      daemonPath: "/api/v1/byos/accounts",
      rawQuery,
      req,
      ctx,
      requestId,
      successSchema: ByosAccountsListResponseSchema,
    });
  },
  {
    authMode: "strict-loopback",
    roles: ["viewer", "editor", "admin"],
  }
);
