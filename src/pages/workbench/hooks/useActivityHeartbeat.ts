// @story 16.5
// @implements AC-01, AC-02 (Workbench Foreground Active-Time Heartbeat Collector — Opt-In & Zero-PII)
import { useEffect } from "react";
import { emitActivityHeartbeat } from "../../../api/cloud-admin-analytics";
import { apiDecision } from "../../../api/decision";
import { apiSupport } from "../../../api/support";
import type { AuthState, PlanTier } from "../../../lib/validations/cloud-admin-analytics";
import { loadPersistedSettings } from "../../../utils/workbench-settings-storage";

export const TELEMETRY_INSTALL_ID_STORAGE_KEY = "cowok:telemetry:install-id";
export const HEARTBEAT_FLUSH_INTERVAL_MS = 60_000;
export const HEARTBEAT_IDLE_CAP_MS = 60_000;
export const HEARTBEAT_MIN_FLUSH_DURATION_MS = 5_000;

const HASH_HEX_PREFIX_LEN = 32;
const HEX_RADIX = 16;
const HEX_BYTE_WIDTH = 2;
const RANDOM_FALLBACK_BYTES = 16;
const DEFAULT_APP_VERSION = "1.0.0-rc.1";
const WORKBENCH_HOST_CLIENT = "workbench";
const ZERO_COUNT = 0;
const SINGLE_SESSION = 1;
const VALID_PLAN_TIERS = new Set<PlanTier>(["free", "pro", "team", "enterprise"]);

interface HeartbeatState {
  installId: string;
  hasActiveByos: boolean;
  isVisible: boolean;
  lastSampleAtMs: number;
  lastInteractionAtMs: number;
  accumulatedActiveMs: number;
  pendingSessions: number;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(HEX_RADIX).padStart(HEX_BYTE_WIDTH, "0")).join(
    ""
  );
}

function generateLocalInstallUuid(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi?.randomUUID) return cryptoApi.randomUUID();
  const bytes = new Uint8Array(RANDOM_FALLBACK_BYTES);
  if (cryptoApi?.getRandomValues) {
    cryptoApi.getRandomValues(bytes);
  }
  return `inst-${bytesToHex(bytes)}`;
}

function getOrCreateLocalInstallUuid(): string {
  try {
    const existing = window.localStorage.getItem(TELEMETRY_INSTALL_ID_STORAGE_KEY);
    if (existing && existing.trim().length > ZERO_COUNT) return existing.trim();
    const created = generateLocalInstallUuid();
    window.localStorage.setItem(TELEMETRY_INSTALL_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return generateLocalInstallUuid();
  }
}

export async function resolveHashedLocalInstallId(): Promise<string> {
  const rawId = getOrCreateLocalInstallUuid();
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    return `inst-${rawId.replace(/[^A-Za-z0-9_-]/g, "").slice(ZERO_COUNT, HASH_HEX_PREFIX_LEN)}`;
  }
  const encoded = new TextEncoder().encode(rawId);
  const digest = await subtle.digest("SHA-256", encoded);
  const hex = bytesToHex(new Uint8Array(digest)).slice(ZERO_COUNT, HASH_HEX_PREFIX_LEN);
  return `sha256:${hex}`;
}

function normalizePlanTier(raw: string | undefined): PlanTier {
  const lower = (raw ?? "").trim().toLowerCase() as PlanTier;
  return VALID_PLAN_TIERS.has(lower) ? lower : "free";
}

function resolveAuthAndPlan(hasActiveByos: boolean, nowMs: number): {
  authState: AuthState;
  planTier: PlanTier;
} {
  const settings = loadPersistedSettings();
  const license = settings.verifiedLicenseSummary;
  const isLicenseValid = Boolean(
    license && (license.expiresAtMs === null || license.expiresAtMs > nowMs)
  );
  if (isLicenseValid && license) {
    return { authState: "licensed", planTier: normalizePlanTier(license.planTier) };
  }
  const hasByosEndpoint = Boolean(settings.byosEndpoint && settings.byosEndpoint.trim().length > ZERO_COUNT);
  if (hasActiveByos || hasByosEndpoint) {
    return { authState: "byos_connected", planTier: "free" };
  }
  return { authState: "anonymous", planTier: "free" };
}

function resolveAppVersion(): string {
  if (typeof import.meta !== "undefined" && import.meta.env?.VITE_APP_VERSION) {
    return String(import.meta.env.VITE_APP_VERSION);
  }
  return DEFAULT_APP_VERSION;
}

function sampleActiveWindow(state: HeartbeatState, nowMs: number): void {
  if (!state.isVisible || state.lastInteractionAtMs <= ZERO_COUNT) {
    state.lastSampleAtMs = nowMs;
    return;
  }
  const activeUntil = Math.min(nowMs, state.lastInteractionAtMs + HEARTBEAT_IDLE_CAP_MS);
  if (activeUntil > state.lastSampleAtMs) {
    state.accumulatedActiveMs += activeUntil - state.lastSampleAtMs;
  }
  state.lastSampleAtMs = nowMs;
}

function flushHeartbeatIfReady(state: HeartbeatState, nowMs: number): void {
  sampleActiveWindow(state, nowMs);
  const durationMs = Math.round(state.accumulatedActiveMs);
  if (durationMs < HEARTBEAT_MIN_FLUSH_DURATION_MS) return;

  const sessionsCount = state.pendingSessions;
  state.accumulatedActiveMs = ZERO_COUNT;
  state.pendingSessions = ZERO_COUNT;
  const { authState, planTier } = resolveAuthAndPlan(state.hasActiveByos, nowMs);

  void emitActivityHeartbeat({
    installId: state.installId,
    authState,
    planTier,
    transactionType: "chat_turn",
    transactionsCount: ZERO_COUNT,
    turnsCount: ZERO_COUNT,
    activeDurationMs: durationMs,
    sessionsCount,
    errorCount: ZERO_COUNT,
    p95LatencyMs: ZERO_COUNT,
    appVersion: resolveAppVersion(),
    hostClient: WORKBENCH_HOST_CLIENT,
    occurredAtMs: nowMs,
  }).catch(() => undefined);
}

async function detectConnectedByos(): Promise<boolean> {
  try {
    const res = await apiDecision.listByosAccounts();
    return res.data.accounts.some((acc) => acc.isActive);
  } catch {
    return false;
  }
}

function attachActivityListeners(state: HeartbeatState): () => void {
  const onInteraction = () => {
    const nowMs = Date.now();
    sampleActiveWindow(state, nowMs);
    state.lastInteractionAtMs = nowMs;
  };
  const onVisibilityChange = () => {
    const nowMs = Date.now();
    if (document.visibilityState === "hidden") {
      flushHeartbeatIfReady(state, nowMs);
      state.isVisible = false;
      return;
    }
    state.isVisible = true;
    state.lastSampleAtMs = nowMs;
    if (state.pendingSessions === ZERO_COUNT) {
      state.pendingSessions = SINGLE_SESSION;
    }
  };
  const onPageHide = () => {
    flushHeartbeatIfReady(state, Date.now());
    state.isVisible = false;
  };
  window.addEventListener("pointerdown", onInteraction, { passive: true });
  window.addEventListener("keydown", onInteraction, { passive: true });
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("pagehide", onPageHide);
  const timerId = window.setInterval(() => {
    flushHeartbeatIfReady(state, Date.now());
  }, HEARTBEAT_FLUSH_INTERVAL_MS);

  return () => {
    window.clearInterval(timerId);
    window.removeEventListener("pointerdown", onInteraction);
    window.removeEventListener("keydown", onInteraction);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("pagehide", onPageHide);
  };
}

export function useActivityHeartbeat(): void {
  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return;
    let cancelled = false;
    let detach: (() => void) | null = null;

    const bootstrap = async (): Promise<void> => {
      const prefs = await apiSupport.getTelemetryPreferences().catch(() => null);
      if (cancelled || !prefs?.data.effectiveEnabled) return;

      const [installId, hasActiveByos] = await Promise.all([
        resolveHashedLocalInstallId(),
        detectConnectedByos(),
      ]);
      if (cancelled) return;

      const nowMs = Date.now();
      const state: HeartbeatState = {
        installId,
        hasActiveByos,
        isVisible: document.visibilityState === "visible",
        lastSampleAtMs: nowMs,
        lastInteractionAtMs: ZERO_COUNT,
        accumulatedActiveMs: ZERO_COUNT,
        pendingSessions: SINGLE_SESSION,
      };
      detach = attachActivityListeners(state);
    };

    void bootstrap();
    return () => {
      cancelled = true;
      detach?.();
    };
  }, []);
}
