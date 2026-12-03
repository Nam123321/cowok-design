// @story 16.2
// @implements AC-03 (BFF Proxy for GET/PUT /api/v1/decision/config)
import { guardedRoute, type GuardedContext } from "@/lib/api-guard";
import { forwardToDaemonFlow } from "@/lib/daemon-client";
import { parseJsonBodyStrict, resolveRequestCorrelationId } from "@/lib/ssot-bff-proxy";
import {
  DecisionConfigResponseSchema,
  DecisionErrorResponseSchema,
  UpdateDecisionConfigRequestSchema,
} from "@/lib/validations/decision";

const MAX_CONFIG_BODY_BYTES = 16_384;
const HTTP_BAD_REQUEST = 400;
const HTTP_INTERNAL_ERROR = 500;
const HTTP_BAD_GATEWAY = 502;
const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8" };

interface RawErrorPayload {
  error?: { code?: string; message?: string };
  code?: string;
  message?: string;
}

function jsonResponse(payload: unknown, status: number): Response {
  return new Response(JSON.stringify(payload), { status, headers: JSON_HEADERS });
}

function buildClientErrorResponse(
  parsed: unknown,
  status: number,
  requestId: string
): Response | null {
  const errCheck = DecisionErrorResponseSchema.safeParse(parsed);
  if (errCheck.success) {
    return jsonResponse(errCheck.data, status);
  }
  if (status < HTTP_BAD_REQUEST || status >= HTTP_INTERNAL_ERROR) {
    return null;
  }
  const obj: RawErrorPayload =
    typeof parsed === "object" && parsed !== null ? (parsed as RawErrorPayload) : {};
  const fallbackCode = obj.error?.code ?? obj.code ?? "INVALID_REQUEST";
  const fallbackMsg =
    obj.error?.message ?? obj.message ?? `Decision config request failed (${status})`;
  return jsonResponse(
    { error: { code: fallbackCode, message: fallbackMsg, requestId } },
    status
  );
}

async function parseDaemonDecisionResponse(
  daemonResp: Response,
  requestId: string
): Promise<Response> {
  try {
    const parsed: unknown = JSON.parse(await daemonResp.text());
    if (daemonResp.ok) {
      const okCheck = DecisionConfigResponseSchema.safeParse(parsed);
      if (okCheck.success) {
        return jsonResponse(okCheck.data, daemonResp.status);
      }
    } else {
      const errResp = buildClientErrorResponse(parsed, daemonResp.status, requestId);
      if (errResp) return errResp;
    }
  } catch {
    // Fall through to fail-closed contract error
  }
  return jsonResponse(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "Daemon decision config contract violation",
        requestId,
      },
    },
    HTTP_BAD_GATEWAY
  );
}

async function forwardDecisionConfig(opts: {
  method: "GET" | "PUT";
  rawQuery?: string;
  body?: unknown;
  req: Request;
  ctx: GuardedContext;
  requestId: string;
}): Promise<Response> {
  const { method, rawQuery, body, req, ctx, requestId } = opts;
  const daemonResp = await forwardToDaemonFlow({
    method,
    daemonPath: "/api/v1/decision/config",
    rawQuery,
    body,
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
  return parseDaemonDecisionResponse(daemonResp, requestId);
}

export const GET = guardedRoute(
  async (req, ctx) => {
    const requestId = resolveRequestCorrelationId(ctx);
    const url = new URL(req.url, "http://127.0.0.1");
    const projectId = url.searchParams.get("projectId")?.trim();
    const rawQuery = projectId ? `projectId=${encodeURIComponent(projectId)}` : undefined;
    return forwardDecisionConfig({ method: "GET", rawQuery, req, ctx, requestId });
  },
  {
    authMode: "strict-loopback",
    roles: ["viewer", "editor", "admin"],
  }
);

export const PUT = guardedRoute(
  async (req, ctx) => {
    const requestId = resolveRequestCorrelationId(ctx);
    const parsed = await parseJsonBodyStrict(
      req,
      UpdateDecisionConfigRequestSchema,
      requestId,
      MAX_CONFIG_BODY_BYTES
    );
    if (!parsed.ok) return parsed.response;
    return forwardDecisionConfig({
      method: "PUT",
      body: parsed.data,
      req,
      ctx,
      requestId,
    });
  },
  {
    authMode: "strict-loopback",
    roles: ["editor", "admin"],
    requireHumanAction: true,
    rawBinary: true,
    body: UpdateDecisionConfigRequestSchema,
  }
);
