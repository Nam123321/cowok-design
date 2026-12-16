// @story 04.1, 04.2
// @implements AC-01, AC-02, AC-06
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { ViteDevServer } from "vite";
import {
  HTTP_PAYLOAD_TOO_LARGE,
  MAX_BODY_BYTES,
  MAX_CAS_UPLOAD_BODY_BYTES,
  readRawBody,
  writeJson,
} from "./vite-bff-bootstrap.ts";

const MAX_EXPORT_UPLOAD_BODY_BYTES = 28_311_552; // 27 MiB
const MAX_DECK_DATA_UPLOAD_BODY_BYTES = 7_500_000;
const MAX_SUPPORT_TICKET_UPLOAD_BODY_BYTES = 8_388_608;
const MAX_MATERIAL_UPLOAD_BODY_BYTES = 15_728_640; // 15 MiB for .docx / .xlsx / brand binary ingest
const EXPORT_UPLOAD_PATH_RE =
  /^\/api\/(?:v1\/)?export\/(?:figma-scene|canva-ready|html-bundle|vector-pdf|pptx|developer-handoff)$/;
const MATERIAL_UPLOAD_PATH_RE =
  /^\/api\/(?:v1\/)?(?:materials\/(?:tabular-intake|docx-intake)|projects\/[^/]+\/(?:assets\/ingest|inputs\/upload|prep-lab\/assets))$/;
const DECK_DATA_UPLOAD_PATHS = new Set([
  "/api/v1/decks/generate",
  "/api/decks/generate",
  "/api/v1/decks/normalize-chart-source",
  "/api/decks/normalize-chart-source",
]);
const SUPPORT_TICKET_UPLOAD_PATHS = new Set([
  "/api/v1/support/tickets",
  "/api/support/tickets",
  "/api/v1/cloud-admin/ingest/tickets",
  "/api/cloud-admin/ingest/tickets",
]);

export type RouteFn = (req: Request, ctx: { params?: Record<string, string> }) => Promise<Response>;
export type RouteMatcher = (
  method: string,
  pathname: string
) => { handler: RouteFn; params: Record<string, string> } | null;

let cachedMatcher: RouteMatcher | null = null;
let previewViteServerPromise: Promise<ViteDevServer> | null = null;

function resolveMaxAllowedBodyBytes(method: string, pathname: string): { isCasUpload: boolean; maxBytes: number } {
  if (method !== "POST") return { isCasUpload: false, maxBytes: MAX_BODY_BYTES };
  if (pathname === "/api/v1/cas/upload") return { isCasUpload: true, maxBytes: MAX_CAS_UPLOAD_BODY_BYTES };
  if (EXPORT_UPLOAD_PATH_RE.test(pathname)) return { isCasUpload: false, maxBytes: MAX_EXPORT_UPLOAD_BODY_BYTES };
  if (MATERIAL_UPLOAD_PATH_RE.test(pathname)) return { isCasUpload: false, maxBytes: MAX_MATERIAL_UPLOAD_BODY_BYTES };
  if (DECK_DATA_UPLOAD_PATHS.has(pathname)) return { isCasUpload: false, maxBytes: MAX_DECK_DATA_UPLOAD_BODY_BYTES };
  if (SUPPORT_TICKET_UPLOAD_PATHS.has(pathname)) {
    return { isCasUpload: false, maxBytes: MAX_SUPPORT_TICKET_UPLOAD_BODY_BYTES };
  }
  return { isCasUpload: false, maxBytes: MAX_BODY_BYTES };
}

/** Closes any headless ViteDevServer created for `vite preview` SSR route loading. */
export async function closePreviewBffServer(): Promise<void> {
  cachedMatcher = null;
  const pending = previewViteServerPromise;
  previewViteServerPromise = null;
  if (!pending) return;
  try {
    const ssrServer = await pending;
    await ssrServer.close();
  } catch {
    // ignore teardown failures during preview shutdown
  }
}

async function tryImportPrecompiledRouteMatcher(): Promise<RouteMatcher | null> {
  const candidates = [
    path.resolve(process.cwd(), "dist-bff/vite-bff-routes.mjs"),
    path.resolve(process.cwd(), "dist-bff/vite-bff-routes.js"),
  ];
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    try {
      const mod = (await import(/* @vite-ignore */ pathToFileURL(candidate).href)) as { matchBffRoute?: RouteMatcher };
      if (typeof mod.matchBffRoute === "function") return mod.matchBffRoute;
    } catch {
      // fall through to next candidate or SSR loader
    }
  }
  try {
    const mod = (await import(/* @vite-ignore */ ["./vite-bff", "routes"].join("-"))) as { matchBffRoute?: RouteMatcher };
    if (typeof mod.matchBffRoute === "function") return mod.matchBffRoute;
  } catch {
    // not precompiled / Node ESM cannot directly execute raw TS
  }
  return null;
}

async function resolveRouteMatcher(server?: ViteDevServer): Promise<RouteMatcher> {
  if (cachedMatcher) return cachedMatcher;
  if (server) {
    const mod = await server.ssrLoadModule("/src/lib/vite-bff-routes.ts");
    cachedMatcher = mod.matchBffRoute as RouteMatcher;
    return cachedMatcher;
  }
  const precompiled = await tryImportPrecompiledRouteMatcher();
  if (precompiled) {
    cachedMatcher = precompiled;
    return cachedMatcher;
  }
  if (!previewViteServerPromise) {
    previewViteServerPromise = import("vite").then((v) =>
      v.createServer({ server: { middlewareMode: true }, appType: "custom", optimizeDeps: { noDiscovery: true } })
    );
  }
  const ssrServer = await previewViteServerPromise;
  const mod = await ssrServer.ssrLoadModule("/src/lib/vite-bff-routes.ts");
  cachedMatcher = mod.matchBffRoute as RouteMatcher;
  return cachedMatcher;
}

async function readApiRequestBody(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string
): Promise<Buffer | null> {
  const { isCasUpload, maxBytes: maxAllowedBodyBytes } = resolveMaxAllowedBodyBytes(method, pathname);
  const rawBuf = await readRawBody(req, maxAllowedBodyBytes);
  if (rawBuf !== "TOO_LARGE") return rawBuf;
  if (isCasUpload) {
    writeJson(res, HTTP_PAYLOAD_TOO_LARGE, {
      code: "CAS_QUOTA_EXCEEDED",
      message: "Request upload size limit exceeded",
      retryable: false,
      limit: "REQUEST_BYTES",
    });
    return null;
  }
  writeJson(res, HTTP_PAYLOAD_TOO_LARGE, { code: "PAYLOAD_TOO_LARGE", error: "PAYLOAD_TOO_LARGE" });
  return null;
}

/** Matches an incoming `/api/*` request and reads its bounded body buffer. */
export async function resolveApiRouteInvocation(params: {
  req: IncomingMessage;
  res: ServerResponse;
  parsedUrl: URL;
  server?: ViteDevServer;
}): Promise<{ handler: RouteFn; params: Record<string, string>; rawBuf: Buffer } | "handled" | "unmatched"> {
  const method = (params.req.method || "GET").toUpperCase();
  const matchFn = await resolveRouteMatcher(params.server);
  const matched = matchFn(method, params.parsedUrl.pathname);
  if (!matched) return "unmatched";
  const rawBuf = await readApiRequestBody(params.req, params.res, method, params.parsedUrl.pathname);
  if (!rawBuf) return "handled";
  return { handler: matched.handler, params: matched.params, rawBuf };
}
