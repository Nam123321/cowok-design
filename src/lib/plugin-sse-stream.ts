// @story 08.4
// SSE stream reader and query builder helpers for PluginEcosystemClient
const SSE_DATA_PREFIX_LEN = 5;

export function buildPluginListTarget(
  basePath: string,
  opts?: { enabled?: boolean; projectId?: string }
): string {
  const params = new URLSearchParams();
  if (opts?.enabled !== undefined) params.set("enabled", opts.enabled ? "true" : "false");
  if (opts?.projectId) params.set("projectId", opts.projectId);
  const qs = params.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

function parsePluginSseFrame(
  frame: string,
  onRefresh: () => void,
  onConnected?: () => void
): void {
  const lines: string[] = [];
  for (const line of frame.split("\n")) {
    if (line.startsWith("data:")) lines.push(line.slice(SSE_DATA_PREFIX_LEN).trim());
  }
  const dataLines = lines.join("\n");
  if (!dataLines) return;
  try {
    const parsed = JSON.parse(dataLines) as { kind?: string };
    if (parsed.kind === "connected") onConnected?.();
    else if (parsed.kind === "refresh") onRefresh();
  } catch {
    // Ignore malformed heartbeat frames
  }
}

export async function consumePluginSseStream(
  body: ReadableStream<Uint8Array>,
  onRefresh: () => void,
  onConnected?: () => void,
  signal?: AbortSignal
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const onAbort = () => {
    reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    while (!signal?.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";
      for (const frame of frames) parsePluginSseFrame(frame, onRefresh, onConnected);
    }
  } finally {
    signal?.removeEventListener("abort", onAbort);
    reader.releaseLock();
  }
}
