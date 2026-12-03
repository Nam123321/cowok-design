// @story cowok-cognitive-v3
// @implements Guarded BFF Proxy for GET/PUT /api/v1/cognitive/ux-patterns
import { guardedRoute } from "@/lib/api-guard";
import { forwardToDaemonFlow } from "@/lib/daemon-client";
import { resolveRequestCorrelationId } from "@/lib/ssot-bff-proxy";
import {
  CognitiveStudioErrorResponseSchema,
  PutUxPatternsRequestSchema,
  UxPatternsResponseSchema,
} from "@/lib/validations/cognitive-studio";

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8" };

async function validateUxPatternsResp(daemonResp: Response, requestId: string): Promise<Response> {
  let body: unknown;
  try {
    body = JSON.parse(await daemonResp.text());
  } catch {
    return new Response(
      JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "Non-JSON daemon response", requestId } }),
      { status: 502, headers: JSON_HEADERS }
    );
  }
  if (daemonResp.ok) {
    const parsed = UxPatternsResponseSchema.safeParse(body);
    if (!parsed.success) {
      return new Response(
        JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "UX patterns payload mismatch", requestId } }),
        { status: 502, headers: JSON_HEADERS }
      );
    }
    return new Response(JSON.stringify(parsed.data), { status: daemonResp.status, headers: JSON_HEADERS });
  }
  const errParsed = CognitiveStudioErrorResponseSchema.safeParse(body);
  return new Response(
    JSON.stringify(
      errParsed.success
        ? errParsed.data
        : { error: { code: "INTERNAL_ERROR", message: "UX patterns upstream error", requestId } }
    ),
    { status: daemonResp.status, headers: JSON_HEADERS }
  );
}

export const GET = guardedRoute(
  async (req, ctx) => {
    const requestId = resolveRequestCorrelationId(ctx);
    const url = new URL(req.url, "http://127.0.0.1");
    const projectId = (url.searchParams.get("projectId") || "").trim();
    if (!projectId) {
      return new Response(
        JSON.stringify({ error: { code: "INVALID_REQUEST", message: "projectId is required", field: "projectId", requestId } }),
        { status: 422, headers: JSON_HEADERS }
      );
    }
    const qs = new URLSearchParams({ projectId });
    const daemonResp = await forwardToDaemonFlow({
      method: "GET",
      daemonPath: "/api/v1/cognitive/ux-patterns",
      rawQuery: qs.toString(),
      inboundHeaders: req.headers,
      principal: { tenantId: ctx.tenantId || "local-default", userId: ctx.userId || "local-operator", role: ctx.role || "viewer" },
      correlationId: requestId,
      bffSessionToken: ctx.bffSessionToken,
      isHumanWorkbench: ctx.isHumanWorkbench,
      humanSessionToken: ctx.humanSessionToken,
      signal: req.signal,
    });
    return validateUxPatternsResp(daemonResp, requestId);
  },
  { authMode: "strict-loopback", roles: ["viewer", "editor", "admin"] }
);

export const PUT = guardedRoute(
  async (req, ctx) => {
    const requestId = resolveRequestCorrelationId(ctx);
    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return new Response(
        JSON.stringify({ error: { code: "INVALID_REQUEST", message: "Invalid JSON body", requestId } }),
        { status: 422, headers: JSON_HEADERS }
      );
    }
    const parsed = PutUxPatternsRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return new Response(
        JSON.stringify({ error: { code: "INVALID_REQUEST", message: parsed.error.issues[0]?.message ?? "Invalid payload", requestId } }),
        { status: 422, headers: JSON_HEADERS }
      );
    }
    const daemonResp = await forwardToDaemonFlow({
      method: "PUT",
      daemonPath: "/api/v1/cognitive/ux-patterns",
      inboundHeaders: req.headers,
      body: parsed.data,
      principal: { tenantId: ctx.tenantId || "local-default", userId: ctx.userId || "local-operator", role: ctx.role || "editor" },
      correlationId: requestId,
      bffSessionToken: ctx.bffSessionToken,
      isHumanWorkbench: ctx.isHumanWorkbench,
      humanSessionToken: ctx.humanSessionToken,
      signal: req.signal,
    });
    return validateUxPatternsResp(daemonResp, requestId);
  },
  {
    authMode: "strict-loopback",
    roles: ["editor", "admin"],
    rawBinary: true,
    body: PutUxPatternsRequestSchema,
  }
);
