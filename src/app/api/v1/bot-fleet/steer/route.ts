// @story 04.4, 11.1
// @implements Live Bot-Fleet Steer BFF Proxy (POST/DELETE /api/v1/bot-fleet/steer)
import { guardedRoute } from "@/lib/api-guard";
import { forwardFromGuardedContext } from "@/lib/daemon-client";
import {
  BotFleetSteerDeleteSchema,
  BotFleetSteerEnqueueSchema,
} from "@/lib/validations/bot-fleet";

export const POST = guardedRoute(
  (req, ctx, { body }) => forwardFromGuardedContext(req, ctx, "/api/v1/bot-fleet/steer", body),
  { authMode: "strict-loopback", roles: ["editor", "admin"], body: BotFleetSteerEnqueueSchema }
);

export const DELETE = guardedRoute(
  (req, ctx, { body }) => forwardFromGuardedContext(req, ctx, "/api/v1/bot-fleet/steer", body),
  { authMode: "strict-loopback", roles: ["editor", "admin"], body: BotFleetSteerDeleteSchema }
);
