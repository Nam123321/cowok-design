// @story 19.2
// @implements JIT ask_user / permission decision BFF Proxy (POST /api/v1/bot-fleet/permission-decision)
import { guardedRoute } from "@/lib/api-guard";
import { forwardFromGuardedContext } from "@/lib/daemon-client";
import { BotFleetPermissionDecisionRequestSchema } from "@/lib/validations/bot-fleet";

export const POST = guardedRoute(
  (req, ctx, { body }) =>
    forwardFromGuardedContext(req, ctx, "/api/v1/bot-fleet/permission-decision", body),
  {
    authMode: "strict-loopback",
    roles: ["editor", "admin"],
    body: BotFleetPermissionDecisionRequestSchema,
  }
);
