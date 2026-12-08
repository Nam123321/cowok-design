// @story 04.1, 04.4
// @implements AC-03, AC-04, AC-06 (Single-flight Daemon Workbench Human-Session Resolver)
import { setBffSessionHumanToken } from "./api-guard-session.ts";
import { type DaemonLockRecord } from "./daemon-hmac";
import { getOrInitWorkbenchHumanSecret } from "./daemon-secret.ts";

const WORKBENCH_SESSION_CACHE_TTL_MS = 300_000;
const WORKBENCH_SESSION_CACHE_SYMBOL = Symbol.for("cowok.workbenchSessionCaches");

interface WorkbenchSessionCaches {
  inFlight: Map<string, Promise<string | undefined>>;
  resolved: Map<string, { token: string; expiresAtMs: number }>;
}

/**
 * Volatile single-flight + short-TTL token deduplication registry (@transient-algorithm).
 * Keyed strictly by `(daemonPort, tenantId, userId, role, bffSessionToken)`.
 */
function getWorkbenchSessionCaches(): WorkbenchSessionCaches {
  const g = globalThis as Record<PropertyKey, unknown>;
  if (!g[WORKBENCH_SESSION_CACHE_SYMBOL]) {
    g[WORKBENCH_SESSION_CACHE_SYMBOL] = {
      inFlight: new Map<string, Promise<string | undefined>>(),
      resolved: new Map<string, { token: string; expiresAtMs: number }>(),
    } satisfies WorkbenchSessionCaches;
  }
  return g[WORKBENCH_SESSION_CACHE_SYMBOL] as WorkbenchSessionCaches;
}

/** Clears volatile workbench human-session single-flight caches (test isolation only). */
export function clearCachedWorkbenchSessionsForTests(): void {
  const caches = getWorkbenchSessionCaches();
  caches.inFlight.clear();
  caches.resolved.clear();
}

function workbenchSessionCacheKey(
  lock: DaemonLockRecord,
  principal: { tenantId: string; userId: string; role: string },
  bffSessionToken?: string
): string {
  return `${lock.port}|${principal.tenantId}|${principal.userId}|${principal.role}|${bffSessionToken ?? "no-bff"}`;
}

export function hasCachedWorkbenchSession(
  lock: DaemonLockRecord,
  principal: { tenantId: string; userId: string; role: string },
  bffSessionToken?: string
): boolean {
  return getWorkbenchSessionCaches().resolved.has(
    workbenchSessionCacheKey(lock, principal, bffSessionToken)
  );
}

export function invalidateCachedWorkbenchSession(
  lock: DaemonLockRecord,
  principal: { tenantId: string; userId: string; role: string },
  bffSessionToken?: string
): void {
  getWorkbenchSessionCaches().resolved.delete(
    workbenchSessionCacheKey(lock, principal, bffSessionToken)
  );
}

async function requestWorkbenchSessionToken(
  lock: DaemonLockRecord,
  secret: string,
  opts: {
    method?: string;
    principal: { tenantId: string; userId: string; role: "viewer" | "editor" | "admin" };
  }
): Promise<string | undefined> {
  const res = await fetch(`http://127.0.0.1:${lock.port}/api/v1/auth/workbench-session`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Host: `127.0.0.1:${lock.port}`,
      "X-Cowok-Workbench-Secret": secret,
    },
    body: JSON.stringify(opts.principal),
  });
  if (!res.ok) {
    const isWrite = opts.method && opts.method !== "GET" && opts.method !== "HEAD";
    if (isWrite) {
      throw new Error(`HUMAN_AUTH_MISCONFIGURED: Daemon workbench-session rejected (${res.status})`);
    }
    return undefined;
  }
  const data = (await res.json()) as { sessionToken?: string };
  const tok = data.sessionToken?.trim();
  if (!tok) {
    throw new Error("HUMAN_AUTH_MISCONFIGURED: Daemon returned empty workbench session token");
  }
  return tok;
}

/**
 * Resolves the daemon human-session token for write-capable workbench requests using
 * a tenant/role/port-scoped single-flight deduplicator and short TTL cache so parallel
 * startup requests do not mint redundant `daemon_sessions` rows.
 */
export async function resolveHumanSessionHeader(
  lock: DaemonLockRecord,
  workspaceRoot: string,
  opts: {
    method?: string;
    bffSessionToken?: string;
    isHumanWorkbench?: boolean;
    humanSessionToken?: string;
    principal: { tenantId: string; userId: string; role: "viewer" | "editor" | "admin" };
  }
): Promise<string | undefined> {
  if (opts.humanSessionToken?.trim()) return opts.humanSessionToken.trim();
  if (!opts.isHumanWorkbench || opts.principal.role === "viewer") return undefined;

  const caches = getWorkbenchSessionCaches();
  const cacheKey = workbenchSessionCacheKey(lock, opts.principal, opts.bffSessionToken);
  const cached = caches.resolved.get(cacheKey);
  if (cached && cached.expiresAtMs > Date.now()) {
    return cached.token;
  }

  const existing = caches.inFlight.get(cacheKey);
  if (existing) return existing;

  const pending = (async (): Promise<string | undefined> => {
    const secret = getOrInitWorkbenchHumanSecret(workspaceRoot);
    if (!secret) throw new Error("HUMAN_AUTH_MISCONFIGURED: Missing shared workbench human secret");
    const tok = await requestWorkbenchSessionToken(lock, secret, opts);
    if (tok) {
      caches.resolved.set(cacheKey, {
        token: tok,
        expiresAtMs: Date.now() + WORKBENCH_SESSION_CACHE_TTL_MS,
      });
      if (opts.bffSessionToken) setBffSessionHumanToken(opts.bffSessionToken, tok);
    }
    return tok;
  })().finally(() => {
    caches.inFlight.delete(cacheKey);
  });

  caches.inFlight.set(cacheKey, pending);
  return pending;
}
