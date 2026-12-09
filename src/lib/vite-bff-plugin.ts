// @story 04.1, 04.2
// @implements AC-01, AC-02, AC-03, AC-04, AC-05, AC-06
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import type { Connect, Plugin, PreviewServer, ViteDevServer } from "vite";
import { setBoundBffPort } from "./api-guard.ts";
import {
  HTTP_FORBIDDEN,
  HTTP_OK,
  buildWorkbenchProofCookieHeader,
  handleBootstrapSession,
  injectBootCapMeta,
  issueBootCapToken,
  revokeBootCapToken,
  writeJson,
} from "./vite-bff-bootstrap.ts";
import { LIVE_PREVIEW_PROXY_PATH_RE, handleLivePreviewProxyRequest } from "./vite-bff-live-preview-proxy.ts";
import { closePreviewBffServer, resolveApiRouteInvocation, type RouteFn } from "./vite-bff-middleware.ts";

export { handleBootstrapSession, issueBootCapToken, revokeBootCapToken } from "./vite-bff-bootstrap.ts";
export { closePreviewBffServer } from "./vite-bff-middleware.ts";

const PREVIEW_REQUEST_TIMEOUT_MS = 660_000;
const PREVIEW_KEEP_ALIVE_TIMEOUT_MS = 65_000;
const PREVIEW_HEADERS_TIMEOUT_MS = 66_000;

function pipeWebStreamToNodeResponse(
  res: ServerResponse,
  webBody: NonNullable<Response["body"]>
): Promise<void> {
  if (typeof res.flushHeaders === "function") res.flushHeaders();
  const nodeStream = Readable.fromWeb(webBody as unknown as WebReadableStream<Uint8Array>);
  return new Promise((resolve, reject) => {
    const teardown = () => {
      nodeStream.destroy();
      void webBody.cancel().catch(() => undefined);
    };
    nodeStream.on("error", (err) => {
      teardown();
      reject(err);
    });
    res.on("error", (err) => {
      teardown();
      reject(err);
    });
    res.on("close", () => {
      teardown();
      resolve();
    });
    res.on("finish", resolve);
    nodeStream.pipe(res);
  });
}

function sendWebResponse(res: ServerResponse, webRes: Response): Promise<void> {
  res.statusCode = webRes.status;
  webRes.headers.forEach((value, key) => res.setHeader(key, value));

  const contentType = webRes.headers.get("content-type") || "";
  const isStream =
    Boolean(webRes.body) &&
    (contentType.includes("text/event-stream") || webRes.headers.get("transfer-encoding") === "chunked");

  if (isStream && webRes.body) {
    return pipeWebStreamToNodeResponse(res, webRes.body);
  }
  return webRes.arrayBuffer().then((buf) => {
    res.end(Buffer.from(buf));
  });
}

function buildWebRequestHeaders(rawHeaders: IncomingMessage["headers"]): Headers {
  const headers = new Headers();
  for (const [k, v] of Object.entries(rawHeaders)) {
    if (Array.isArray(v)) headers.set(k, v.join(", "));
    else if (typeof v === "string") headers.set(k, v);
  }
  return headers;
}

async function executeMatchedApiRoute(params: {
  req: IncomingMessage;
  res: ServerResponse;
  parsedUrl: URL;
  method: string;
  matched: { handler: RouteFn; params: Record<string, string>; rawBuf: Buffer };
}): Promise<void> {
  const { req, res, parsedUrl, method, matched } = params;
  const reqAbort = new AbortController();
  const onReqClose = () => reqAbort.abort();
  req.on("close", onReqClose);
  res.on("close", onReqClose);
  try {
    const hasBody = method !== "GET" && method !== "HEAD" && matched.rawBuf.length > 0;
    const webReq = new Request(parsedUrl.toString(), {
      method,
      headers: buildWebRequestHeaders(req.headers),
      body: hasBody ? new Uint8Array(matched.rawBuf) : undefined,
      signal: reqAbort.signal,
    });
    await sendWebResponse(res, await matched.handler(webReq, { params: matched.params }));
  } finally {
    req.off("close", onReqClose);
    res.off("close", onReqClose);
  }
}

function isSpaHtmlNavigation(req: IncomingMessage, pathname: string): boolean {
  const method = (req.method || "GET").toUpperCase();
  if (method !== "GET" || pathname.startsWith("/api/") || pathname.startsWith("/@") || pathname.startsWith("/src/")) {
    return false;
  }
  const isPresenterRoute = /^\/presenter\/[A-Za-z0-9_.:%-]+\/?$/.test(pathname);
  const hasAssetExt = /\.[a-z0-9]{1,8}$/i.test(pathname) && pathname !== "/index.html";
  if (hasAssetExt && !isPresenterRoute) return false;
  const accept = String(req.headers.accept || "");
  if (accept && !accept.includes("text/html") && !accept.includes("*/*")) return false;
  const fetchMode = String(req.headers["sec-fetch-mode"] || "").trim().toLowerCase();
  return !fetchMode || fetchMode === "navigate";
}

/** Dispatches incoming Node HTTP requests into Vite BFF route handlers or passes through to Vite. */
export async function dispatchMiddlewareRequest(
  req: IncomingMessage,
  res: ServerResponse,
  next: Connect.NextFunction,
  server?: ViteDevServer
): Promise<void> {
  const host = String(req.headers.host || "127.0.0.1");
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(req.url || "/", `http://${host}`);
  } catch {
    return writeJson(res, HTTP_FORBIDDEN, { code: "ORIGIN_REJECTED", error: "ORIGIN_REJECTED" });
  }
  const method = (req.method || "GET").toUpperCase();
  if (parsedUrl.pathname === "/api/auth/local-session" && method === "POST") {
    return handleBootstrapSession(req, res);
  }
  if (LIVE_PREVIEW_PROXY_PATH_RE.test(parsedUrl.pathname)) {
    return handleLivePreviewProxyRequest(req, res, parsedUrl, method);
  }
  if (!parsedUrl.pathname.startsWith("/api/")) {
    next();
    return;
  }
  const matched = await resolveApiRouteInvocation({ req, res, parsedUrl, server });
  if (matched === "handled") return;
  if (matched === "unmatched") {
    next();
    return;
  }
  await executeMatchedApiRoute({ req, res, parsedUrl, method, matched });
}

function bindServerPortLifecycle(
  httpServer: ViteDevServer["httpServer"] | PreviewServer["httpServer"],
  bootCapToken: string,
  onClose?: () => void
): void {
  if (httpServer && "requestTimeout" in httpServer) {
    (httpServer as { requestTimeout: number }).requestTimeout = PREVIEW_REQUEST_TIMEOUT_MS;
  }
  if (httpServer && "keepAliveTimeout" in httpServer) {
    (httpServer as { keepAliveTimeout: number }).keepAliveTimeout = PREVIEW_KEEP_ALIVE_TIMEOUT_MS;
  }
  if (httpServer && "headersTimeout" in httpServer) {
    (httpServer as { headersTimeout: number }).headersTimeout = PREVIEW_HEADERS_TIMEOUT_MS;
  }
  httpServer?.once("listening", () => {
    const addr = httpServer?.address();
    if (addr && typeof addr === "object") setBoundBffPort(addr.port);
  });
  httpServer?.once("close", () => {
    setBoundBffPort(null);
    revokeBootCapToken(bootCapToken);
    onClose?.();
  });
}

function tryServePreviewIndexHtml(
  req: IncomingMessage,
  res: ServerResponse,
  server: PreviewServer,
  bootCapToken: string
): boolean {
  const pathname = (req.url || "/").split("?")[0];
  if (!isSpaHtmlNavigation(req, pathname)) return false;
  const distHtmlPath = path.resolve(server.config.root, server.config.build?.outDir || "dist", "index.html");
  if (!fs.existsSync(distHtmlPath)) return false;
  res.statusCode = HTTP_OK;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Set-Cookie", buildWorkbenchProofCookieHeader(bootCapToken));
  res.end(injectBootCapMeta(fs.readFileSync(distHtmlPath, "utf8"), bootCapToken));
  return true;
}

/** Vite plugin providing the strict-loopback BFF API routes and local session bootstrapper. */
export function cowokLoopbackBffPlugin(): Plugin {
  const bootCapToken = issueBootCapToken();
  return {
    name: "cowok-loopback-bff",
    transformIndexHtml(html) {
      return injectBootCapMeta(html, bootCapToken);
    },
    configureServer(server) {
      bindServerPortLifecycle(server.httpServer, bootCapToken);
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url || "/").split("?")[0];
        if (isSpaHtmlNavigation(req, pathname)) {
          res.setHeader("Set-Cookie", buildWorkbenchProofCookieHeader(bootCapToken));
        }
        dispatchMiddlewareRequest(req, res, next, server).catch(next);
      });
    },
    configurePreviewServer(server) {
      bindServerPortLifecycle(server.httpServer, bootCapToken, () => {
        void closePreviewBffServer();
      });
      server.middlewares.use((req, res, next) => {
        if (tryServePreviewIndexHtml(req, res, server, bootCapToken)) return;
        dispatchMiddlewareRequest(req, res, next).catch(next);
      });
    },
  };
}
