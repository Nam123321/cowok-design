// @story 04.1, 04.4
// @implements AC-03, AC-04, AC-06
import http from "node:http";

const HTTP_BAD_GATEWAY = 502;
const LONG_RUNNING_DAEMON_TIMEOUT_MS = 660_000;
const LONG_RUNNING_DAEMON_PREFIXES = [
  "/api/v1/bot-fleet/",
  "/api/v1/qc/",
  "/api/v1/decks/",
  "/api/v1/tournament/",
  "/api/v1/export/",
];

export interface NodeHttpFetchParams {
  targetUrl: string;
  method: string;
  headers: Record<string, string>;
  body?: string | Uint8Array;
  signal?: AbortSignal;
  timeoutMs: number;
}

export function isLongRunningDaemonPath(daemonPath: string): boolean {
  return LONG_RUNNING_DAEMON_PREFIXES.some((prefix) => daemonPath.startsWith(prefix));
}

function toBodyBuffer(body?: string | Uint8Array): Buffer | undefined {
  if (body === undefined) return undefined;
  if (typeof body === "string") return Buffer.from(body, "utf8");
  return Buffer.from(body);
}

function buildRequestHeaders(headers: Record<string, string>, bodyBuf?: Buffer): Record<string, string> {
  const reqHeaders: Record<string, string> = { ...headers };
  const hasContentLength = Object.keys(reqHeaders).some((k) => k.toLowerCase() === "content-length");
  if (bodyBuf && !hasContentLength) {
    reqHeaders["Content-Length"] = String(bodyBuf.byteLength);
  }
  return reqHeaders;
}

function toFetchHeaders(rawHeaders: http.IncomingHttpHeaders): Headers {
  const outHeaders = new Headers();
  for (const [k, v] of Object.entries(rawHeaders)) {
    if (Array.isArray(v)) {
      for (const item of v) outHeaders.append(k, item);
    } else if (typeof v === "string") {
      outHeaders.set(k, v);
    }
  }
  return outHeaders;
}

function buildResponseFromIncoming(res: http.IncomingMessage, chunks: Buffer[]): Response {
  return new Response(Buffer.concat(chunks), {
    status: res.statusCode || HTTP_BAD_GATEWAY,
    statusText: res.statusMessage || "",
    headers: toFetchHeaders(res.headers),
  });
}

function attachIncomingResponseHandlers(
  cleanup: () => void,
  resolve: (res: Response) => void,
  reject: (err: unknown) => void
): (res: http.IncomingMessage) => void {
  return (res) => {
    const chunks: Buffer[] = [];
    res.on("data", (chunk: Buffer) => chunks.push(chunk));
    res.on("end", () => {
      cleanup();
      resolve(buildResponseFromIncoming(res, chunks));
    });
    res.on("error", (err) => {
      cleanup();
      reject(err);
    });
  };
}

export function fetchDaemonViaNodeHttp(params: NodeHttpFetchParams): Promise<Response> {
  return new Promise((resolve, reject) => {
    if (params.signal?.aborted) {
      reject(params.signal.reason ?? new DOMException("Aborted", "AbortError"));
      return;
    }
    const url = new URL(params.targetUrl);
    const bodyBuf = toBodyBuffer(params.body);
    const reqHeaders = buildRequestHeaders(params.headers, bodyBuf);

    let cleanup = () => {};
    const onResponse = attachIncomingResponseHandlers(() => cleanup(), resolve, reject);
    const req = http.request(url, { method: params.method, headers: reqHeaders, timeout: params.timeoutMs }, onResponse);

    const onAbort = () => {
      cleanup();
      const err = params.signal?.reason ?? new DOMException("Aborted", "AbortError");
      req.destroy(err instanceof Error ? err : new Error(String(err)));
      reject(err);
    };
    cleanup = () => {
      params.signal?.removeEventListener("abort", onAbort);
    };

    params.signal?.addEventListener("abort", onAbort, { once: true });
    req.setTimeout(params.timeoutMs, () => {
      req.destroy(new Error(`Daemon HTTP timeout after ${params.timeoutMs}ms`));
    });
    req.on("error", (err) => {
      cleanup();
      reject(err);
    });
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

/** Dispatches a daemon HTTP request using Node HTTP for long-running routes or Fetch otherwise. */
export function sendDaemonTransportRequest(params: {
  targetUrl: string;
  method: string;
  daemonPath: string;
  headers: Record<string, string>;
  rawBody: string | Uint8Array;
  signal?: AbortSignal;
}): Promise<Response> {
  // Only propagate AbortSignal in Node server runtimes (jsdom swaps global AbortSignal across realms).
  const serverSignal = typeof window === "undefined" ? params.signal : undefined;
  const emptyBody = typeof params.rawBody === "string" ? params.rawBody === "" : params.rawBody.byteLength === 0;
  const hasBody = !["GET", "HEAD"].includes(params.method) && !emptyBody;
  if (typeof window === "undefined" && isLongRunningDaemonPath(params.daemonPath)) {
    return fetchDaemonViaNodeHttp({
      targetUrl: params.targetUrl,
      method: params.method,
      headers: params.headers,
      body: hasBody ? params.rawBody : undefined,
      signal: serverSignal,
      timeoutMs: LONG_RUNNING_DAEMON_TIMEOUT_MS,
    });
  }
  return fetch(params.targetUrl, {
    method: params.method,
    headers: params.headers,
    body: hasBody ? (params.rawBody as BodyInit) : undefined,
    ...(serverSignal ? { signal: serverSignal } : {}),
  });
}
