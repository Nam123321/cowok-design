// @story 08.7
// @implements AC-03 (BFF Proxy for GET /api/v1/models/registry)
import { guardedRoute } from "@/lib/api-guard";
import { forwardToDaemonFlow } from "@/lib/daemon-client";
import { resolveRequestCorrelationId } from "@/lib/ssot-bff-proxy";
import {
  AiHarnessErrorEnvelopeSchema,
  ModelsRegistryEnvelopeSchema,
  UpdateModelsVisibilityRequestSchema,
} from "@/lib/validations/ai-harness";

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8" };
const HTTP_SERVICE_UNAVAILABLE = 503;

function relayModelsRegistryResponse(daemonResp: Response, rawText: string, requestId: string): Response {
  try {
    const parsed: unknown = JSON.parse(rawText);
    const ok = ModelsRegistryEnvelopeSchema.safeParse(parsed);
    if (daemonResp.ok && ok.success) {
      return new Response(JSON.stringify(ok.data), {
        status: daemonResp.status,
        headers: JSON_HEADERS,
      });
    }
    const err = AiHarnessErrorEnvelopeSchema.safeParse(parsed);
    if (!daemonResp.ok && err.success) {
      return new Response(JSON.stringify(err.data), {
        status: daemonResp.status,
        headers: JSON_HEADERS,
      });
    }
  } catch {
    // Fail closed below
  }
  return new Response(
    JSON.stringify({
      error: {
        code: "INTERNAL_ERROR",
        message: "Daemon /models/registry contract violation",
        requestId,
      },
    }),
    { status: HTTP_SERVICE_UNAVAILABLE, headers: JSON_HEADERS }
  );
}

export const GET = guardedRoute(
  async (req, ctx) => {
    const requestId = resolveRequestCorrelationId(ctx);
    const url = new URL(req.url, "http://127.0.0.1");
    const params = new URLSearchParams();
    const providerId = url.searchParams.get("providerId")?.trim();
    if (providerId) params.set("providerId", providerId);
    const includeDisabled = url.searchParams.get("includeDisabled")?.trim();
    if (includeDisabled === "true" || includeDisabled === "1") {
      params.set("includeDisabled", "true");
    }
    const rawQuery = params.toString() || undefined;

    const daemonResp = await forwardToDaemonFlow({
      method: "GET",
      daemonPath: "/api/v1/models/registry",
      rawQuery,
      inboundHeaders: req.headers,
      principal: {
        tenantId: ctx.tenantId || "local-default",
        userId: ctx.userId || "local-operator",
        role: ctx.role || "viewer",
      },
      correlationId: requestId,
      bffSessionToken: ctx.bffSessionToken,
      isHumanWorkbench: ctx.isHumanWorkbench,
      humanSessionToken: ctx.humanSessionToken,
      signal: req.signal,
    });

    return relayModelsRegistryResponse(daemonResp, await daemonResp.text(), requestId);
  },
  { authMode: "strict-loopback", roles: ["viewer", "editor", "admin"] }
);

export const PUT = guardedRoute(
  async (req, ctx, { body }) => {
    const requestId = resolveRequestCorrelationId(ctx);
    const validated = UpdateModelsVisibilityRequestSchema.parse(body);

    const daemonResp = await forwardToDaemonFlow({
      method: "PUT",
      daemonPath: "/api/v1/models/registry",
      body: validated,
      inboundHeaders: req.headers,
      principal: {
        tenantId: ctx.tenantId || "local-default",
        userId: ctx.userId || "local-operator",
        role: ctx.role || "editor",
      },
      correlationId: requestId,
      bffSessionToken: ctx.bffSessionToken,
      isHumanWorkbench: ctx.isHumanWorkbench,
      humanSessionToken: ctx.humanSessionToken,
      signal: req.signal,
    });

    return relayModelsRegistryResponse(daemonResp, await daemonResp.text(), requestId);
  },
  { authMode: "strict-loopback", roles: ["editor", "admin"], body: UpdateModelsVisibilityRequestSchema }
);
