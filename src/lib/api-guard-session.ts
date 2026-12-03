// @story 04.1
// @implements AC-06
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface LoopbackSessionRecord {
  tenantId: string;
  userId: string;
  role: "viewer" | "editor" | "admin";
  expiresAt: number;
  isHumanWorkbench?: boolean;
  humanSessionToken?: string;
}

interface SignedLoopbackPayload {
  v: 1;
  jti: string;
  t: string;
  u: string;
  r: "viewer" | "editor" | "admin";
  exp: number;
  hw?: boolean;
  sh?: string;
}

const globalBoundPortKey = Symbol.for("cowok.loopback.boundBffPort");
const globalFallbackKeySymbol = Symbol.for("cowok.loopback.hmacFallbackKey");
const globalSessionRingKey = Symbol.for("cowok.loopback.sessionJtiRing");
const globalEvictedRingKey = Symbol.for("cowok.loopback.evictedJtiRing");
const DEFAULT_MAX_SESSION_CAPACITY = 4096;

interface BoundedSessionRings {
  // @transient-algorithm bounded LRU JTI capacity & expiry tracker for SEC-SESSION-CAP
  active: Map<string, number>;
  // @transient-algorithm bounded revoked/evicted JTI tombstone set
  evicted: Map<string, number>;
}

function getSessionRings(): BoundedSessionRings {
  let active = Reflect.get(globalThis, globalSessionRingKey) as Map<string, number> | undefined;
  let evicted = Reflect.get(globalThis, globalEvictedRingKey) as Map<string, number> | undefined;
  if (!(active instanceof Map)) {
    // @transient-algorithm
    active = new Map<string, number>();
    Reflect.set(globalThis, globalSessionRingKey, active);
  }
  if (!(evicted instanceof Map)) {
    // @transient-algorithm
    evicted = new Map<string, number>();
    Reflect.set(globalThis, globalEvictedRingKey, evicted);
  }
  return { active, evicted };
}

const SESSION_TTL_HOURS = 8;
const MS_PER_HOUR = 3_600_000;
const SESSION_TTL_MS = SESSION_TTL_HOURS * MS_PER_HOUR;
const SESSION_JTI_BYTES = 12;
const KEY_BYTES = 32;
const GCM_IV_BYTES = 12;
const GCM_TAG_BYTES = 16;
const TOKEN_PREFIX = "cwk_bff_";
const MIN_PORT = 1;
const MAX_PORT = 65_535;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;

function readWorkspaceDaemonNonce(): string {
  try {
    const rawRoot = process.env.UXUI_OS_WORKSPACE_ROOT?.trim() || process.cwd();
    const wsRoot = fs.existsSync(rawRoot) ? fs.realpathSync(rawRoot) : rawRoot;
    const lockPath = path.join(wsRoot, ".cowok-design", "daemon.lock");
    if (!fs.existsSync(lockPath) || fs.lstatSync(lockPath).isSymbolicLink()) return "";
    const parsed = JSON.parse(fs.readFileSync(lockPath, "utf8")) as { daemon_nonce?: unknown };
    return typeof parsed.daemon_nonce === "string" ? parsed.daemon_nonce.trim() : "";
  } catch {
    return "";
  }
}

function getProcessFallbackKey(): Buffer {
  const existing = Reflect.get(globalThis, globalFallbackKeySymbol);
  if (Buffer.isBuffer(existing) && existing.length === KEY_BYTES) {
    return existing;
  }
  const generated = crypto.randomBytes(KEY_BYTES);
  Reflect.set(globalThis, globalFallbackKeySymbol, generated);
  return generated;
}

function resolveSessionSigningKey(): Buffer {
  const envSecret = process.env.COWOK_BFF_SESSION_SECRET?.trim() || "";
  if (envSecret) {
    return crypto.createHash("sha256").update(envSecret).digest();
  }
  const daemonNonce = readWorkspaceDaemonNonce();
  if (daemonNonce) {
    return crypto.createHmac("sha256", daemonNonce).update("cowok-bff-session-key-v1").digest();
  }
  const adminTok = process.env.COWOK_ADMIN_TOKEN?.trim() || "";
  if (adminTok) {
    return crypto.createHmac("sha256", adminTok).update("cowok-bff-session-key-v1").digest();
  }
  return getProcessFallbackKey();
}

function sealHumanToken(humanToken: string, key: Buffer): string {
  const iv = crypto.randomBytes(GCM_IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv, { authTagLength: GCM_TAG_BYTES });
  const enc = Buffer.concat([cipher.update(humanToken, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString("base64url");
}

function openSealedHumanToken(sealed: string, key: Buffer): string | undefined {
  try {
    const raw = Buffer.from(sealed, "base64url");
    if (raw.length <= GCM_IV_BYTES + GCM_TAG_BYTES) return undefined;
    const iv = raw.subarray(0, GCM_IV_BYTES);
    const tag = raw.subarray(GCM_IV_BYTES, GCM_IV_BYTES + GCM_TAG_BYTES);
    const body = raw.subarray(GCM_IV_BYTES + GCM_TAG_BYTES);
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv, { authTagLength: GCM_TAG_BYTES });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
  } catch {
    return undefined;
  }
}

function signLoopbackPayload(payload: SignedLoopbackPayload, key: Buffer): string {
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sigB64 = crypto.createHmac("sha256", key).update(payloadB64).digest("base64url");
  return `${TOKEN_PREFIX}${payloadB64}.${sigB64}`;
}

function verifyLoopbackToken(token: string, now = Date.now()): LoopbackSessionRecord | null {
  if (!token.startsWith(TOKEN_PREFIX)) return null;
  const body = token.slice(TOKEN_PREFIX.length);
  const dotIdx = body.indexOf(".");
  if (dotIdx <= 0 || dotIdx === body.length - 1) return null;
  const payloadB64 = body.slice(0, dotIdx);
  const sigB64 = body.slice(dotIdx + 1);
  const key = resolveSessionSigningKey();
  const expectedSig = crypto.createHmac("sha256", key).update(payloadB64).digest("base64url");
  const suppliedBuf = Buffer.from(sigB64, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (suppliedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(suppliedBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as Partial<SignedLoopbackPayload>;
    if (
      parsed.v !== 1 ||
      typeof parsed.t !== "string" ||
      typeof parsed.u !== "string" ||
      (parsed.r !== "viewer" && parsed.r !== "editor" && parsed.r !== "admin") ||
      typeof parsed.exp !== "number" ||
      !Number.isFinite(parsed.exp) ||
      typeof parsed.jti !== "string" ||
      parsed.jti.length === 0 ||
      parsed.exp <= now ||
      getSessionRings().evicted.has(parsed.jti)
    ) {
      return null;
    }
    const humanSessionToken =
      typeof parsed.sh === "string" && parsed.sh.length > 0 ? openSealedHumanToken(parsed.sh, key) : undefined;
    return {
      tenantId: parsed.t,
      userId: parsed.u,
      role: parsed.r,
      expiresAt: parsed.exp,
      ...(parsed.hw !== undefined ? { isHumanWorkbench: parsed.hw } : {}),
      ...(humanSessionToken ? { humanSessionToken } : {}),
    };
  } catch {
    return null;
  }
}

/** Builds a JSON response with an explicit HTTP status code. */
export function jsonResp(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** Pins the active BFF listening port for Host/Origin validation, or clears it when null. */
export function setBoundBffPort(port: number | null): void {
  const normalized = typeof port === "number" && Number.isInteger(port) && port > 0 ? port : null;
  Reflect.set(globalThis, globalBoundPortKey, normalized);
}

/** Returns the pinned BFF listening port, or null when unbound (e.g. unit tests). */
export function getBoundBffPort(): number | null {
  const val = Reflect.get(globalThis, globalBoundPortKey);
  return typeof val === "number" && Number.isInteger(val) && val > 0 ? val : null;
}

/** Prunes expired tracked session JTIs and evicted tombstones; returns count pruned. */
export function pruneExpiredBffSessions(now = Date.now()): number {
  const { active, evicted } = getSessionRings();
  let removed = 0;
  for (const [jti, exp] of active.entries()) {
    if (exp <= now) {
      active.delete(jti);
      removed += 1;
    }
  }
  for (const [jti, exp] of evicted.entries()) {
    if (exp <= now) {
      evicted.delete(jti);
    }
  }
  return removed;
}

/** Returns count of currently tracked active non-expired BFF session JTIs. */
export function getBffSessionRegistrySize(): number {
  pruneExpiredBffSessions();
  return getSessionRings().active.size;
}

/** Issues a signed stateless BFF loopback token while enforcing bounded capacity eviction (SEC-SESSION-CAP). */
export function issueBffLoopbackSession(input?: {
  tenantId?: string;
  userId?: string;
  role?: "viewer" | "editor" | "admin";
  ttlMs?: number;
  maxCapacity?: number;
  isHumanWorkbench?: boolean;
  humanSessionToken?: string;
}): { sessionToken: string } & LoopbackSessionRecord {
  const now = Date.now();
  const ttlMs = typeof input?.ttlMs === "number" && Number.isFinite(input.ttlMs) ? input.ttlMs : SESSION_TTL_MS;
  const tenantId = input?.tenantId?.trim() || "local-default";
  const userId = input?.userId?.trim() || "local-operator";
  const role = input?.role || "editor";
  const expiresAt = now + ttlMs;
  const key = resolveSessionSigningKey();
  const trimmedHuman = input?.humanSessionToken?.trim();
  const jti = crypto.randomBytes(SESSION_JTI_BYTES).toString("hex");
  const payload: SignedLoopbackPayload = {
    v: 1,
    jti,
    t: tenantId,
    u: userId,
    r: role,
    exp: expiresAt,
    ...(input?.isHumanWorkbench !== undefined ? { hw: input.isHumanWorkbench } : {}),
    ...(trimmedHuman ? { sh: sealHumanToken(trimmedHuman, key) } : {}),
  };
  const rings = getSessionRings();
  pruneExpiredBffSessions(now);
  const maxCap =
    typeof input?.maxCapacity === "number" && Number.isInteger(input.maxCapacity) && input.maxCapacity > 0
      ? input.maxCapacity
      : DEFAULT_MAX_SESSION_CAPACITY;
  if (expiresAt > now) {
    while (rings.active.size >= maxCap) {
      const oldest = rings.active.entries().next().value as [string, number] | undefined;
      if (!oldest) break;
      rings.active.delete(oldest[0]);
      rings.evicted.set(oldest[0], oldest[1]);
      while (rings.evicted.size > DEFAULT_MAX_SESSION_CAPACITY * 2) {
        const oldestEvicted = rings.evicted.keys().next().value as string | undefined;
        if (!oldestEvicted) break;
        rings.evicted.delete(oldestEvicted);
      }
    }
    rings.active.set(jti, expiresAt);
  }
  const sessionToken = signLoopbackPayload(payload, key);
  return {
    sessionToken,
    tenantId,
    userId,
    role,
    expiresAt,
    ...(input?.isHumanWorkbench !== undefined ? { isHumanWorkbench: input.isHumanWorkbench } : {}),
    ...(trimmedHuman ? { humanSessionToken: trimmedHuman } : {}),
  };
}

/** No-op for stateless HMAC tokens; daemon human tokens are re-minted automatically on demand. */
export function setBffSessionHumanToken(_sessionToken: string, _humanSessionToken: string): void {
  // Stateless BFF sessions remain valid across Vite restarts without mutable RAM registries.
}

/** No-op for stateless HMAC tokens; stale daemon tokens trigger transparent re-minting in daemon-client. */
export function clearBffSessionHumanToken(_sessionToken: string): void {
  // Stateless BFF sessions do not retain mutable human token state in RAM.
}

/** Validates that a Host/Origin host string is loopback and matches the expected port when pinned. */
export function isAllowedLoopbackHost(rawHost: string, expectedPort?: number | null): boolean {
  const host = rawHost.trim().toLowerCase();
  let parsedPort: number | null = null;
  if (host !== "127.0.0.1" && host !== "localhost") {
    const match = /^(127\.0\.0\.1|localhost):(\d{1,5})$/.exec(host);
    if (!match) return false;
    const port = Number(match[2]);
    if (!Number.isInteger(port) || port < MIN_PORT || port > MAX_PORT) return false;
    parsedPort = port;
  }
  if (typeof expectedPort === "number" && Number.isInteger(expectedPort) && expectedPort > 0) {
    return parsedPort === expectedPort;
  }
  return true;
}

function isOriginAllowed(origin: string, hostHeader: string, boundPort: number | null): boolean {
  try {
    const originHost = new URL(origin).host;
    return isAllowedLoopbackHost(originHost, boundPort) && originHost.toLowerCase() === hostHeader.trim().toLowerCase();
  } catch {
    return false;
  }
}

/** Verifies loopback Host, Sec-Fetch-Site, Origin, stateless HMAC session token expiry, and viewer write restrictions. */
export function verifyStrictLoopback(
  req: Request,
  fallbackUrl: URL,
  opts?: { allowViewerReadOnlyPost?: boolean }
): { ok: true; session: LoopbackSessionRecord; sessionToken: string } | { ok: false; response: Response } {
  const boundPort = getBoundBffPort();
  const hostHeader = req.headers.get("host") || fallbackUrl.host;
  const sfs = req.headers.get("sec-fetch-site");
  const origin = req.headers.get("origin");
  if (
    !isAllowedLoopbackHost(hostHeader, boundPort) ||
    (sfs && sfs !== "same-origin" && sfs !== "none") ||
    (origin && !isOriginAllowed(origin, hostHeader, boundPort))
  ) {
    return { ok: false, response: jsonResp(HTTP_FORBIDDEN, { code: "ORIGIN_REJECTED", error: "ORIGIN_REJECTED" }) };
  }
  const token = req.headers.get("x-cowok-session-token")?.trim() || "";
  const session = verifyLoopbackToken(token);
  if (!session) {
    return { ok: false, response: jsonResp(HTTP_UNAUTHORIZED, { code: "UNAUTHENTICATED", error: "UNAUTHENTICATED" }) };
  }
  const isViewerWriteBlocked =
    session.role === "viewer" &&
    req.method !== "GET" &&
    req.method !== "HEAD" &&
    !(opts?.allowViewerReadOnlyPost && req.method === "POST");
  if (isViewerWriteBlocked) {
    return { ok: false, response: jsonResp(HTTP_FORBIDDEN, { code: "INSUFFICIENT_ROLE", error: "INSUFFICIENT_ROLE" }) };
  }
  return { ok: true, session, sessionToken: token };
}
