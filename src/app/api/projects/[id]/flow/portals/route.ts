// @story 05.5
// @implements Multi-Portal Opt 1 creation route
import { guardedRoute } from "@/lib/api-guard";
import { forwardFromGuardedContext } from "@/lib/daemon-client";
import { CreateFlowPortalPayloadSchema } from "@/lib/validations/flow-portal";

export const POST = guardedRoute(
  (req, ctx, { body }) => {
    const projectId = ctx.projectId || ctx.params?.id || "";
    return forwardFromGuardedContext(
      req,
      ctx,
      `/api/v1/projects/${encodeURIComponent(projectId)}/flow/portals`,
      body
    );
  },
  { authMode: "strict-loopback", body: CreateFlowPortalPayloadSchema }
);
