// @story 04.1, 05.1, 06.2
import type { ExtendedFfPatchPayload } from "../utils/sandbox-bridge-protocol";

export const MAX_FIELD_CHARS = 8_000;
export const APP_CMS_STORAGE_PREFIX = "cowok:app-cms:v2";
export const FORBIDDEN_RECORD_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export interface AppCmsStorageScope {
  tenantId?: string | null;
  projectId?: string | null;
  sessionId?: string | null;
  portalKey?: string | null;
}

export function buildAppCmsStorageKey(scope?: AppCmsStorageScope): string {
  const safeTenant = (scope?.tenantId?.trim() || "default").replace(/[^a-zA-Z0-9._-]/g, "_");
  const safeProject = (scope?.projectId?.trim() || "draft").replace(/[^a-zA-Z0-9._-]/g, "_");
  const cleanSession = scope?.sessionId?.trim();
  const safeSession = cleanSession ? cleanSession.replace(/[^a-zA-Z0-9._-]/g, "_") : null;
  const cleanPortal = scope?.portalKey?.trim().toLowerCase() || "default";
  const safePortal = cleanPortal === "default" ? null : cleanPortal.replace(/[^a-zA-Z0-9._-]/g, "_");
  const parts = [APP_CMS_STORAGE_PREFIX, safeTenant, safeProject];
  if (safeSession) parts.push(safeSession);
  if (safePortal) parts.push(safePortal);
  return parts.join(":");
}

export function sanitizeStringRecord(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof k === "string" && !FORBIDDEN_RECORD_KEYS.has(k) && typeof v === "string") {
      clean[k] = v.slice(0, MAX_FIELD_CHARS);
    }
  }
  return clean;
}

function sanitizeElementPatchRecord(raw: unknown): Record<string, ExtendedFfPatchPayload> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const clean: Record<string, ExtendedFfPatchPayload> = {};
  for (const [ffId, patch] of Object.entries(raw)) {
    if (
      typeof ffId === "string" &&
      !FORBIDDEN_RECORD_KEYS.has(ffId.toLowerCase()) &&
      patch &&
      typeof patch === "object" &&
      !Array.isArray(patch)
    ) {
      clean[ffId] = patch as ExtendedFfPatchPayload;
    }
  }
  return clean;
}

export function readPersistedAppCmsState(scope?: AppCmsStorageScope): {
  overrides: Record<string, Record<string, string>>;
  notes: Record<string, string>;
  elementPatches: Record<string, ExtendedFfPatchPayload>;
} {
  if (typeof window === "undefined") return { overrides: {}, notes: {}, elementPatches: {} };
  try {
    const raw = window.localStorage?.getItem(buildAppCmsStorageKey(scope));
    if (!raw) return { overrides: {}, notes: {}, elementPatches: {} };
    const parsed = JSON.parse(raw) as { overrides?: unknown; notes?: unknown; elementPatches?: unknown };
    const overrides: Record<string, Record<string, string>> = {};
    if (parsed?.overrides && typeof parsed.overrides === "object" && !Array.isArray(parsed.overrides)) {
      for (const [screenKey, fields] of Object.entries(parsed.overrides)) {
        if (typeof screenKey === "string" && !FORBIDDEN_RECORD_KEYS.has(screenKey)) {
          overrides[screenKey] = sanitizeStringRecord(fields);
        }
      }
    }
    return {
      overrides,
      notes: sanitizeStringRecord(parsed?.notes),
      elementPatches: sanitizeElementPatchRecord(parsed?.elementPatches),
    };
  } catch {
    return { overrides: {}, notes: {}, elementPatches: {} };
  }
}

export function writePersistedAppCmsState(opts: {
  tenantId?: string | null;
  projectId?: string | null;
  sessionId?: string | null;
  portalKey?: string | null;
  overrides?: Record<string, Record<string, string>>;
  notes?: Record<string, string>;
  elementPatches?: Record<string, ExtendedFfPatchPayload>;
}): void {
  if (typeof window === "undefined") return;
  if (opts.portalKey?.trim().toLowerCase() === "all") return;
  try {
    const scope = { tenantId: opts.tenantId, projectId: opts.projectId, sessionId: opts.sessionId, portalKey: opts.portalKey };
    const key = buildAppCmsStorageKey(scope);
    const prev = opts.overrides === undefined || opts.notes === undefined || opts.elementPatches === undefined
      ? readPersistedAppCmsState(scope)
      : null;
    const payload = {
      overrides: opts.overrides ?? prev?.overrides ?? {},
      notes: opts.notes ?? prev?.notes ?? {},
      elementPatches: opts.elementPatches ?? prev?.elementPatches ?? {},
    };
    window.localStorage?.setItem(key, JSON.stringify(payload));
  } catch { /* ignore storage quota errors */ }
}
