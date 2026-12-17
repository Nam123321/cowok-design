// @story 04.1, 05.5
// @implements AC-06, AC-08
import type { StructuralSnapshot, WorkbenchNode, WorkbenchTransition } from "./flow-workbench-types";

export const MAX_UNDO_HISTORY = 100;
export const MAX_SESSION_DRAFT_BYTES = 1_048_576;

export interface PersistedDraftEnvelope {
  schema: "cowok-design.draft-session.v2";
  projectId: string;
  sessionId?: string;
  portalKey?: string;
  draftId: string;
  baseSnapshot: StructuralSnapshot;
  nodes: WorkbenchNode[];
  transitions: WorkbenchTransition[];
  savedAt: number;
}

function normalizePortalKey(portalKey?: string): string {
  const trimmed = portalKey?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : "default";
}

function normalizeDraftSessionKey(sessionId?: string): string {
  const trimmed = sessionId?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : "default";
}

function draftStorageKey(projectId: string, portalKey?: string, sessionId?: string): string {
  return `cowok:flow:draft:${projectId}:${normalizeDraftSessionKey(sessionId)}:${normalizePortalKey(portalKey)}`;
}

export function generateDraftUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function capUndoStack(stack: StructuralSnapshot[]): StructuralSnapshot[] {
  if (stack.length <= MAX_UNDO_HISTORY) return stack;
  return stack.slice(stack.length - MAX_UNDO_HISTORY);
}

export function saveSessionDraft(envelope: PersistedDraftEnvelope): boolean {
  if (typeof globalThis.sessionStorage === "undefined") return false;
  const portalKey = normalizePortalKey(envelope.portalKey ?? envelope.baseSnapshot.portalKey);
  const sessionId = envelope.sessionId?.trim() || undefined;
  try {
    const raw = JSON.stringify({ ...envelope, portalKey, ...(sessionId ? { sessionId } : {}) });
    if (new TextEncoder().encode(raw).length > MAX_SESSION_DRAFT_BYTES) {
      return false;
    }
    globalThis.sessionStorage.setItem(draftStorageKey(envelope.projectId, portalKey, sessionId), raw);
    return true;
  } catch {
    return false;
  }
}

export function loadSessionDraft(projectId: string, portalKey = "default", sessionId?: string): PersistedDraftEnvelope | null {
  if (typeof globalThis.sessionStorage === "undefined" || !projectId) return null;
  const targetPortal = normalizePortalKey(portalKey);
  const key = draftStorageKey(projectId, targetPortal, sessionId);
  try {
    const raw = globalThis.sessionStorage.getItem(key);
    if (!raw) return null;
    if (new TextEncoder().encode(raw).length > MAX_SESSION_DRAFT_BYTES) {
      globalThis.sessionStorage.removeItem(key);
      return null;
    }
    const parsed = JSON.parse(raw) as PersistedDraftEnvelope;
    if (
      parsed.schema !== "cowok-design.draft-session.v2" ||
      parsed.projectId !== projectId ||
      normalizeDraftSessionKey(parsed.sessionId) !== normalizeDraftSessionKey(sessionId) ||
      normalizePortalKey(parsed.portalKey ?? parsed.baseSnapshot?.portalKey) !== targetPortal ||
      !parsed.draftId
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearSessionDraft(projectId: string, portalKey = "default", sessionId?: string): void {
  if (typeof globalThis.sessionStorage === "undefined" || !projectId) return;
  try {
    globalThis.sessionStorage.removeItem(draftStorageKey(projectId, portalKey, sessionId));
  } catch {
    // ignore storage restriction
  }
}
