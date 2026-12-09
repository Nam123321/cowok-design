// @story 04.1, 04.2
// @implements AC-01, AC-03, AC-06
import type { IncomingMessage, ServerResponse } from "node:http";
import { getBoundBffPort, isAllowedLoopbackHost } from "./api-guard.ts";
import { ensureRunningDaemon } from "./daemon-client.ts";
import { HTTP_FORBIDDEN, writeJson } from "./vite-bff-bootstrap.ts";

export const LIVE_PREVIEW_PROXY_PATH_RE = /^\/api\/v1\/live-preview\/([^/]+)(?:\/(.*))?$/;

const HTTP_BAD_REQUEST = 400;
const HTTP_METHOD_NOT_ALLOWED = 405;
const FORWARDED_REQUEST_HEADERS = [
  "accept",
  "accept-language",
  "cache-control",
  "if-none-match",
  "if-modified-since",
  "range",
] as const;

const LIVE_PREVIEW_HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "content-encoding",
  "content-length",
  "x-frame-options",
]);

function hasRawLivePreviewTraversal(rawUrl: string): boolean {
  const pathPart = rawUrl.split("?")[0].split("#")[0];
  const lower = pathPart.toLowerCase();
  return lower.includes("/../") || lower.endsWith("/..") || lower.includes("%2e%2e") || lower.includes("\\");
}

function validateLivePreviewRequest(req: IncomingMessage, res: ServerResponse, method: string): boolean {
  if (method !== "GET" && method !== "HEAD") {
    res.statusCode = HTTP_METHOD_NOT_ALLOWED;
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.end("Method Not Allowed");
    return false;
  }
  const hostHeader = String(req.headers.host || "127.0.0.1");
  const sfs = String(req.headers["sec-fetch-site"] || "").trim().toLowerCase();
  if (!isAllowedLoopbackHost(hostHeader, getBoundBffPort()) || (sfs && sfs !== "same-origin" && sfs !== "none")) {
    writeJson(res, HTTP_FORBIDDEN, { code: "ORIGIN_REJECTED", error: "ORIGIN_REJECTED" });
    return false;
  }
  if (hasRawLivePreviewTraversal(req.url || "/")) {
    res.statusCode = HTTP_BAD_REQUEST;
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.end("Invalid live preview path");
    return false;
  }
  return true;
}

function buildLivePreviewForwardHeaders(req: IncomingMessage): Record<string, string> {
  const fwdHeaders: Record<string, string> = { "accept-encoding": "identity" };
  for (const key of FORWARDED_REQUEST_HEADERS) {
    const val = req.headers[key];
    if (typeof val === "string" && val) fwdHeaders[key] = val;
    else if (Array.isArray(val) && val.length > 0) fwdHeaders[key] = val.join(", ");
  }
  return fwdHeaders;
}

async function relayLivePreviewUpstream(
  res: ServerResponse,
  upstream: Response,
  method: string
): Promise<void> {
  res.statusCode = upstream.status;
  upstream.headers.forEach((value, key) => {
    if (!LIVE_PREVIEW_HOP_BY_HOP_HEADERS.has(key.toLowerCase())) {
      res.setHeader(key, value);
    }
  });
  if (method === "HEAD") {
    res.end();
    return;
  }
  const bodyBuf = Buffer.from(await upstream.arrayBuffer());
  res.setHeader("Content-Length", String(bodyBuf.byteLength));
  res.end(bodyBuf);
}

/** Proxies live preview GET/HEAD requests to the local harness daemon. */
export async function handleLivePreviewProxyRequest(
  req: IncomingMessage,
  res: ServerResponse,
  parsedUrl: URL,
  method: string
): Promise<void> {
  if (!validateLivePreviewRequest(req, res, method)) return;
  const lock = await ensureRunningDaemon();
  const targetUrl = `http://127.0.0.1:${lock.port}${parsedUrl.pathname}${parsedUrl.search}`;
  const fwdHeaders = buildLivePreviewForwardHeaders(req);
  const reqAbort = new AbortController();
  const onClose = () => reqAbort.abort();
  req.on("close", onClose);
  res.on("close", onClose);
  try {
    const upstream = await fetch(targetUrl, {
      method,
      headers: fwdHeaders,
      redirect: "manual",
      signal: reqAbort.signal,
    });
    await relayLivePreviewUpstream(res, upstream, method);
  } finally {
    req.off("close", onClose);
    res.off("close", onClose);
  }
}
