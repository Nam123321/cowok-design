// @story 04.1, 05.1, 05.4, 06.2
// @implements AC-03, AC-05, AC-07 (Element-level Edit Plane State & Harmony Tracker)
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { enqueueSerializedScreenPatch } from "../../../lib/sketch-polish-occ-store";
import type { PostPatchByFfIdFn } from "./useCmsSlideEditorController";
import type { ElementDirtyRecord, ExtendedFfPatchPayload } from "../utils/sandbox-bridge-protocol";
import {
  classifyChangeScope,
  runPreSaveHarmonyAudit,
  type HarmonyAuditResult,
  type PendingSyncChange,
} from "../../../lib/validations/material-vault";
import {
  buildAppCmsStorageKey,
  FORBIDDEN_RECORD_KEYS,
  readPersistedAppCmsState,
  writePersistedAppCmsState,
} from "./appScreenCmsHelpers";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_FF_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

function mergeElementDirtyRecord(
  prev: ElementDirtyRecord | undefined,
  isLocked: boolean,
  syncChange?: PendingSyncChange
): ElementDirtyRecord {
  const cur = prev ?? { hasElementChanges: false, hasPromotableChanges: false, isLocked, pendingChanges: [] };
  const nextChanges = syncChange ? [...cur.pendingChanges.filter((c) => c.itemId !== syncChange.itemId), syncChange] : cur.pendingChanges;
  const scope = classifyChangeScope(nextChanges);
  return { hasElementChanges: true, hasPromotableChanges: scope.hasPromotable, isLocked, pendingChanges: nextChanges };
}

function mergeElementPatchMap(
  prev: Record<string, ExtendedFfPatchPayload>,
  ffId: string,
  patch: ExtendedFfPatchPayload
): Record<string, ExtendedFfPatchPayload> {
  const existing = prev[ffId] ?? {};
  return {
    ...prev,
    [ffId]: {
      ...existing,
      ...patch,
      stylePatch: patch.stylePatch ? { ...(existing.stylePatch ?? {}), ...patch.stylePatch } : existing.stylePatch,
    },
  };
}

function postElementBridgePatch(
  postPatchByFfIdRef: React.MutableRefObject<PostPatchByFfIdFn | null>,
  ffId: string,
  patch: ExtendedFfPatchPayload
): void {
  (postPatchByFfIdRef.current as ((id: string, p: ExtendedFfPatchPayload) => void) | null)?.(ffId, patch);
}

function persistElementFlagPatch(opts: {
  projectId?: string;
  screenId: string;
  portalKey?: string;
  ffId: string;
  payloadJson: Record<string, unknown>;
  onError?: (message: string) => void;
}): void {
  if (!opts.projectId || !UUID_RE.test(opts.projectId) || !SAFE_FF_ID_RE.test(opts.ffId) || typeof fetch !== "function") return;
  void enqueueSerializedScreenPatch({
    projectId: opts.projectId,
    screenId: opts.screenId,
    portalKey: opts.portalKey,
    ffId: opts.ffId,
    opKind: "TOKEN_SWAP",
    payloadJson: opts.payloadJson,
  }).catch((err: unknown) => {
    opts.onError?.(err instanceof Error ? err.message : "Failed to persist element flag change");
  });
}

function useElementFlagCallbacks(opts: {
  projectId?: string;
  portalKey?: string;
  activeScreenKey: string;
  isReadOnly: boolean;
  postPatchByFfIdRef: React.MutableRefObject<PostPatchByFfIdFn | null>;
  lockedRef: React.MutableRefObject<Record<string, boolean>>;
  setLockedByFfId: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  onPersistError: (message: string | null) => void;
}) {
  const { projectId, portalKey, activeScreenKey, isReadOnly, postPatchByFfIdRef, lockedRef, setLockedByFfId, onPersistError } = opts;

  const toggleElementLock = useCallback((ffId: string) => {
    if (isReadOnly || FORBIDDEN_RECORD_KEYS.has(ffId.toLowerCase())) return;
    const nextLocked = !lockedRef.current[ffId];
    onPersistError(null);
    setLockedByFfId((prev) => ({ ...prev, [ffId]: nextLocked }));
    postElementBridgePatch(postPatchByFfIdRef, ffId, { locked: nextLocked });
    persistElementFlagPatch({ projectId, screenId: activeScreenKey, portalKey, ffId, payloadJson: { locked: nextLocked, dataCowokLocked: nextLocked }, onError: onPersistError });
  }, [activeScreenKey, isReadOnly, lockedRef, onPersistError, portalKey, postPatchByFfIdRef, projectId, setLockedByFfId]);

  const applyLocalWaiver = useCallback((ffId: string, note: string) => {
    if (isReadOnly || !ffId || FORBIDDEN_RECORD_KEYS.has(ffId.toLowerCase())) return;
    onPersistError(null);
    postElementBridgePatch(postPatchByFfIdRef, ffId, { localOverride: true });
    persistElementFlagPatch({ projectId, screenId: activeScreenKey, portalKey, ffId, payloadJson: { localOverride: true, waiverNote: note }, onError: onPersistError });
  }, [activeScreenKey, isReadOnly, onPersistError, portalKey, postPatchByFfIdRef, projectId]);

  return { toggleElementLock, applyLocalWaiver };
}

async function flushDirtyElementPatches(opts: {
  tenantId?: string;
  projectId?: string;
  sessionId?: string;
  portalKey?: string;
  screenId: string;
  patches: Record<string, ExtendedFfPatchPayload>;
}): Promise<{ flushedIds: string[]; persistedLocally: boolean }> {
  const entries = Object.entries(opts.patches).filter(
    ([ffId]) => SAFE_FF_ID_RE.test(ffId) && !FORBIDDEN_RECORD_KEYS.has(ffId.toLowerCase())
  );
  if (entries.length === 0) return { flushedIds: [], persistedLocally: false };
  const canSyncBackend = Boolean(opts.projectId && UUID_RE.test(opts.projectId) && typeof fetch === "function");
  if (!canSyncBackend) {
    writePersistedAppCmsState({ tenantId: opts.tenantId, projectId: opts.projectId, sessionId: opts.sessionId, portalKey: opts.portalKey, elementPatches: opts.patches });
    return { flushedIds: [], persistedLocally: true };
  }
  const flushedIds: string[] = [];
  for (const [ffId, patch] of entries) {
    await enqueueSerializedScreenPatch({
      projectId: opts.projectId!,
      screenId: opts.screenId,
      portalKey: opts.portalKey,
      ffId,
      opKind: "TOKEN_SWAP",
      payloadJson: patch as Record<string, unknown>,
    });
    flushedIds.push(ffId);
  }
  return { flushedIds, persistedLocally: false };
}

function useElementPatchScopeEffect(opts: {
  tenantId?: string;
  projectId?: string;
  sessionId?: string;
  portalKey?: string;
  setElementPatchByFfId: React.Dispatch<React.SetStateAction<Record<string, ExtendedFfPatchPayload>>>;
  setDirtyByFfId: React.Dispatch<React.SetStateAction<Record<string, ElementDirtyRecord>>>;
  setLockedByFfId: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  setCopiedStyle: React.Dispatch<React.SetStateAction<Record<string, string> | null>>;
  setActiveFxCountByFfId: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  setElementPersistError: React.Dispatch<React.SetStateAction<string | null>>;
}) {
  const { tenantId, projectId, sessionId, portalKey, setElementPatchByFfId, setDirtyByFfId, setLockedByFfId, setCopiedStyle, setActiveFxCountByFfId, setElementPersistError } = opts;
  const storageKey = buildAppCmsStorageKey({ tenantId, projectId, sessionId, portalKey });
  const scopeKey = `${storageKey}::${projectId ?? ""}::${sessionId ?? ""}::${portalKey ?? ""}`;
  const prevKeyRef = useRef(scopeKey);
  useEffect(() => {
    if (prevKeyRef.current === scopeKey) return;
    prevKeyRef.current = scopeKey;
    const restored = readPersistedAppCmsState({ tenantId, projectId, sessionId, portalKey });
    setElementPatchByFfId(restored.elementPatches);
    setDirtyByFfId({});
    setLockedByFfId({});
    setCopiedStyle(null);
    setActiveFxCountByFfId({});
    setElementPersistError(null);
  }, [portalKey, projectId, scopeKey, sessionId, setActiveFxCountByFfId, setCopiedStyle, setDirtyByFfId, setElementPatchByFfId, setElementPersistError, setLockedByFfId, tenantId]);
}

function useFlushElementPatches(opts: {
  tenantId?: string;
  projectId?: string;
  sessionId?: string;
  portalKey?: string;
  activeScreenKey: string;
  elementPatchRef: React.MutableRefObject<Record<string, ExtendedFfPatchPayload>>;
  setElementPatchByFfId: React.Dispatch<React.SetStateAction<Record<string, ExtendedFfPatchPayload>>>;
  setElementPersistError: React.Dispatch<React.SetStateAction<string | null>>;
}) {
  const { setElementPatchByFfId, setElementPersistError } = opts;
  return useCallback(async (): Promise<boolean> => {
    setElementPersistError(null);
    try {
      const { flushedIds } = await flushDirtyElementPatches({
        tenantId: opts.tenantId, projectId: opts.projectId, sessionId: opts.sessionId, portalKey: opts.portalKey, screenId: opts.activeScreenKey, patches: opts.elementPatchRef.current,
      });
      if (flushedIds.length > 0) {
        setElementPatchByFfId((prev) => {
          const next = { ...prev };
          for (const id of flushedIds) delete next[id];
          writePersistedAppCmsState({ tenantId: opts.tenantId, projectId: opts.projectId, sessionId: opts.sessionId, portalKey: opts.portalKey, elementPatches: next });
          return next;
        });
      }
      return true;
    } catch (err) {
      setElementPersistError(err instanceof Error ? err.message : "Failed to persist Edit Plane changes");
      return false;
    }
  }, [opts.activeScreenKey, opts.elementPatchRef, opts.portalKey, opts.projectId, opts.sessionId, opts.tenantId, setElementPatchByFfId, setElementPersistError]);
}

function useElementPatchSyncActions(opts: {
  tenantId?: string;
  projectId?: string;
  sessionId?: string;
  portalKey?: string;
  activeScreenKey: string;
  isReadOnly: boolean;
  postPatchByFfIdRef: React.MutableRefObject<PostPatchByFfIdFn | null>;
  lockedRef: React.MutableRefObject<Record<string, boolean>>;
  elementPatchRef: React.MutableRefObject<Record<string, ExtendedFfPatchPayload>>;
  setElementPatchByFfId: React.Dispatch<React.SetStateAction<Record<string, ExtendedFfPatchPayload>>>;
  setDirtyByFfId: React.Dispatch<React.SetStateAction<Record<string, ElementDirtyRecord>>>;
  setActiveFxCountByFfId: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  setElementPersistError: React.Dispatch<React.SetStateAction<string | null>>;
}) {
  const { setElementPersistError, setElementPatchByFfId, setDirtyByFfId, setActiveFxCountByFfId } = opts;
  const applyElementPatch = useCallback(
    (ffId: string, patch: ExtendedFfPatchPayload, syncChange?: PendingSyncChange) => {
      if (opts.isReadOnly || FORBIDDEN_RECORD_KEYS.has(ffId.toLowerCase())) return;
      setElementPersistError(null);
      postElementBridgePatch(opts.postPatchByFfIdRef, ffId, patch);
      if (Array.isArray(patch.fxStack)) setActiveFxCountByFfId((prev) => ({ ...prev, [ffId]: patch.fxStack!.length }));
      setElementPatchByFfId((prev) => mergeElementPatchMap(prev, ffId, patch));
      setDirtyByFfId((prev) => ({ ...prev, [ffId]: mergeElementDirtyRecord(prev[ffId], Boolean(opts.lockedRef.current[ffId]), syncChange) }));
    },
    [opts.isReadOnly, opts.lockedRef, opts.postPatchByFfIdRef, setActiveFxCountByFfId, setDirtyByFfId, setElementPatchByFfId, setElementPersistError]
  );

  const previewElementPatch = useCallback(
    (ffId: string, patch: ExtendedFfPatchPayload) => {
      if (opts.isReadOnly || FORBIDDEN_RECORD_KEYS.has(ffId.toLowerCase())) return;
      postElementBridgePatch(opts.postPatchByFfIdRef, ffId, patch);
    },
    [opts.isReadOnly, opts.postPatchByFfIdRef]
  );

  const flushElementPatches = useFlushElementPatches(opts);

  return { applyElementPatch, previewElementPatch, flushElementPatches };
}

export function useElementEditPlaneTracker(opts: {
  tenantId?: string;
  projectId?: string;
  sessionId?: string;
  portalKey?: string;
  activeScreenKey: string;
  isReadOnly: boolean;
  postPatchByFfIdRef: React.MutableRefObject<PostPatchByFfIdFn | null>;
}) {
  const [dirtyByFfId, setDirtyByFfId] = useState<Record<string, ElementDirtyRecord>>({});
  const [lockedByFfId, setLockedByFfId] = useState<Record<string, boolean>>({});
  const [copiedStyle, setCopiedStyle] = useState<Record<string, string> | null>(null);
  const [activeFxCountByFfId, setActiveFxCountByFfId] = useState<Record<string, number>>({});
  const [elementPatchByFfId, setElementPatchByFfId] = useState<Record<string, ExtendedFfPatchPayload>>(
    () => readPersistedAppCmsState({ tenantId: opts.tenantId, projectId: opts.projectId, sessionId: opts.sessionId, portalKey: opts.portalKey }).elementPatches
  );
  const [elementPersistError, setElementPersistError] = useState<string | null>(null);
  const lockedRef = useRef(lockedByFfId);
  lockedRef.current = lockedByFfId;
  const elementPatchRef = useRef(elementPatchByFfId);
  elementPatchRef.current = elementPatchByFfId;
  useElementPatchScopeEffect({
    tenantId: opts.tenantId, projectId: opts.projectId, sessionId: opts.sessionId, portalKey: opts.portalKey,
    setElementPatchByFfId, setDirtyByFfId, setLockedByFfId, setCopiedStyle, setActiveFxCountByFfId, setElementPersistError,
  });

  const { applyElementPatch, previewElementPatch, flushElementPatches } = useElementPatchSyncActions({
    ...opts, lockedRef, elementPatchRef, setElementPatchByFfId, setDirtyByFfId, setActiveFxCountByFfId, setElementPersistError,
  });

  const { toggleElementLock, applyLocalWaiver } = useElementFlagCallbacks({ ...opts, lockedRef, setLockedByFfId, onPersistError: setElementPersistError });
  const clearElementDirty = useCallback(() => setDirtyByFfId({}), []);
  const pendingSyncChanges = useMemo(() => Object.values(dirtyByFfId).flatMap((r) => r.pendingChanges), [dirtyByFfId]);
  const evaluateHarmony = useCallback(
    (ffId?: string, contrastRatio?: number): HarmonyAuditResult =>
      runPreSaveHarmonyAudit({ changes: pendingSyncChanges, activeFxCount: ffId ? (activeFxCountByFfId[ffId] ?? 0) : 0, contrastRatio }),
    [activeFxCountByFfId, pendingSyncChanges]
  );

  return {
    dirtyByFfId, lockedByFfId, copiedStyle, setCopiedStyle, elementPatchByFfId, elementPersistError,
    clearElementPersistError: () => setElementPersistError(null), pendingSyncChanges, applyElementPatch,
    previewElementPatch, flushElementPatches, toggleElementLock, applyLocalWaiver, clearElementDirty, evaluateHarmony,
  };
}
