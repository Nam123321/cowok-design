// @story 04.4, 11.1
// @implements Live Bot-Fleet SSE Stream BFF Proxy (GET /api/v1/bot-fleet/stream)
import { guardedRoute } from "@/lib/api-guard";
import { forwardFromGuardedContext } from "@/lib/daemon-client";

export const GET = guardedRoute(
  (req, ctx) => forwardFromGuardedContext(req, ctx, "/api/v1/bot-fleet/stream"),
  { authMode: "strict-loopback" }
);
