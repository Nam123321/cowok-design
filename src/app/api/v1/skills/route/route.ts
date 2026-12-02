// @story 02.4
// @implements AC-03, AC-05
import { NextResponse } from "next/server";
import { guardedRoute } from "@/lib/api-guard";
import {
  parseJsonBodyStrict,
  proxyAndValidateSsotDaemon,
  resolveRequestCorrelationId,
} from "@/lib/ssot-bff-proxy";
import {
  SkillRouteRequestSchema,
  SkillRouteResponseSchema,
  type SsotPortalId,
} from "@/lib/validations/ssot-registry";

const SURFACE_PORTAL_MAP: Record<"app" | "landing" | "presentation", SsotPortalId> = {
  app: "DeveloperPortal",
  landing: "MarketingWeb",
  presentation: "Presentation",
};

export const POST = guardedRoute(
  async (req, ctx) => {
    const requestId = resolveRequestCorrelationId(ctx);
    const parsed = await parseJsonBodyStrict(req, SkillRouteRequestSchema, requestId);
    if (!parsed.ok) return parsed.response;

    const intentSummary = parsed.data.intentSummary?.trim() || parsed.data.query?.trim();
    if (!intentSummary) {
      return NextResponse.json(
        {
          error: {
            code: "INVALID_REQUEST",
            message: "intentSummary or query is required",
            field: "intentSummary",
            requestId,
          },
        },
        { status: 422 }
      );
    }

    const portalId: SsotPortalId =
      parsed.data.portalId ??
      (parsed.data.surface ? SURFACE_PORTAL_MAP[parsed.data.surface] : "DeveloperPortal");

    return proxyAndValidateSsotDaemon({
      method: "POST",
      daemonPath: "/api/v1/skills/route",
      body: {
        ...(parsed.data.projectId ? { projectId: parsed.data.projectId } : {}),
        intentSummary,
        portalId,
        ...(parsed.data.requestedSlugs ? { requestedSlugs: parsed.data.requestedSlugs } : {}),
        maxSpineTokens: parsed.data.maxSpineTokens,
      },
      req,
      ctx,
      requestId,
      successSchema: SkillRouteResponseSchema,
    });
  },
  {
    authMode: "strict-loopback",
    rawBinary: true,
    body: SkillRouteRequestSchema,
    readOnlyPost: true,
  }
);
