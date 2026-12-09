// @story 06.5, 15.1
// @implements U9, EC-09 (SQLite Chart Draft Hydration & 500ms Debounced OCC Persistence with AbortController)
import { useEffect, useRef } from "react";
import { apiWorkbenchPersistence, WorkbenchPersistenceApiError } from "../../../../api/workbench-persistence";
import type {
  StudioCallout,
  StudioCommentPin,
  StudioDataRow,
  StudioSnapshot,
} from "./types";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DRAFT_SAVE_DEBOUNCE_MS = 500;
const HTTP_CONFLICT = 409;
const ACTUAL_REVISION_RE = /actual revision is (\d+)/i;

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = (err as { name?: unknown }).name;
  return name === "AbortError";
}

function isStaleRevisionError(err: unknown): boolean {
  if (err instanceof WorkbenchPersistenceApiError) {
    return err.status === HTTP_CONFLICT || err.code === "STALE_REVISION";
  }
  if (!err || typeof err !== "object") return false;
  const rec = err as { status?: unknown; code?: unknown; message?: unknown };
  return (
    rec.status === HTTP_CONFLICT ||
    rec.code === "STALE_REVISION" ||
    (typeof rec.message === "string" && rec.message.includes("STALE_REVISION"))
  );
}

function parseActualRevisionFromError(err: unknown): number | null {
  const msg = err instanceof Error ? err.message : "";
  const match = msg.match(ACTUAL_REVISION_RE);
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

export function extractSnapshotFromDraftPayload(
  payload: unknown,
  fallback: StudioSnapshot
): StudioSnapshot | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const record = payload as Record<string, unknown>;
  const candidate =
    record.snapshot && typeof record.snapshot === "object" && !Array.isArray(record.snapshot)
      ? (record.snapshot as Record<string, unknown>)
      : record;
  if (typeof candidate.title !== "string" && !Array.isArray(candidate.rows)) return null;
  const rawWidgets =
    candidate.widgets && typeof candidate.widgets === "object" && !Array.isArray(candidate.widgets)
      ? (candidate.widgets as Partial<StudioSnapshot["widgets"]>)
      : {};
  return {
    ...fallback,
    ...(candidate as Partial<StudioSnapshot>),
    widgets: { ...fallback.widgets, ...rawWidgets },
    rows: Array.isArray(candidate.rows) ? (candidate.rows as StudioDataRow[]) : fallback.rows,
    pins: Array.isArray(candidate.pins) ? (candidate.pins as StudioCommentPin[]) : fallback.pins,
    callouts: Array.isArray(candidate.callouts)
      ? (candidate.callouts as StudioCallout[])
      : fallback.callouts,
  };
}

export interface StudioDraftPersistenceParams {
  isOpen: boolean;
  projectId: string;
  draftKey: string;
  initialSnapshot: StudioSnapshot;
  snapshot: StudioSnapshot;
  resetSnapshot: (next: StudioSnapshot) => void;
  setSourceRows: (rows: StudioDataRow[]) => void;
}

async function resolveSyncedRevision(
  projectId: string,
  draftKey: string,
  err: unknown,
  signal: AbortSignal
): Promise<number | null> {
  try {
    const latest = await apiWorkbenchPersistence.getChartDraft(projectId, draftKey);
    if (signal.aborted) return null;
    if (latest.draft) return latest.draft.revision;
  } catch (syncErr) {
    if (isAbortError(syncErr) || signal.aborted) return null;
  }
  return parseActualRevisionFromError(err);
}

interface DraftPersistenceRefs {
  revisionRef: React.MutableRefObject<number>;
  lastPersistedJsonRef: React.MutableRefObject<string>;
  activeScopeRef: React.MutableRefObject<string>;
}

function recordSavedDraftRevision(
  refs: DraftPersistenceRefs,
  revision: number,
  nextJson: string,
  scopeKey: string,
  signal: AbortSignal
): void {
  if (refs.activeScopeRef.current !== scopeKey) return;
  refs.revisionRef.current = Math.max(refs.revisionRef.current, revision);
  if (!signal.aborted) {
    refs.lastPersistedJsonRef.current = nextJson;
  }
}

async function executeSerializedChartDraftSave(opts: {
  refs: DraftPersistenceRefs;
  projectId: string;
  draftKey: string;
  scopeKey: string;
  payload: Record<string, unknown>;
  nextJson: string;
  signal: AbortSignal;
}): Promise<void> {
  const { refs, projectId, draftKey, scopeKey, payload, nextJson, signal } = opts;
  if (signal.aborted || refs.activeScopeRef.current !== scopeKey) return;
  try {
    const saved = await apiWorkbenchPersistence.putChartDraft(projectId, draftKey, {
      payload,
      expectedRevision: refs.revisionRef.current,
    });
    recordSavedDraftRevision(refs, saved.draft.revision, nextJson, scopeKey, signal);
  } catch (err) {
    if (refs.activeScopeRef.current !== scopeKey || isAbortError(err)) return;
    if (!isStaleRevisionError(err)) return;
    const syncedRev = await resolveSyncedRevision(projectId, draftKey, err, signal);
    if (syncedRev === null || signal.aborted || refs.activeScopeRef.current !== scopeKey) return;
    refs.revisionRef.current = Math.max(refs.revisionRef.current, syncedRev);
    try {
      const retried = await apiWorkbenchPersistence.putChartDraft(projectId, draftKey, {
        payload,
        expectedRevision: syncedRev,
      });
      recordSavedDraftRevision(refs, retried.draft.revision, nextJson, scopeKey, signal);
    } catch {
      /* keep synced revision for next edit */
    }
  }
}

export function useStudioDraftPersistence(params: StudioDraftPersistenceParams): void {
  const { isOpen, projectId, draftKey, initialSnapshot, snapshot, resetSnapshot, setSourceRows } = params;
  const revisionRef = useRef<number>(0);
  const isHydratedRef = useRef<boolean>(false);
  const lastPersistedJsonRef = useRef<string>(JSON.stringify(initialSnapshot));
  const saveAbortRef = useRef<AbortController | null>(null);
  const inFlightSaveRef = useRef<Promise<void>>(Promise.resolve());
  const activeScopeRef = useRef<string>("");

  useEffect(() => {
    if (!isOpen || !UUID_RE.test(projectId)) {
      activeScopeRef.current = "";
      isHydratedRef.current = false;
      return;
    }
    const scopeKey = `${projectId}:${draftKey}`;
    activeScopeRef.current = scopeKey;
    const controller = new AbortController();
    isHydratedRef.current = false;
    void apiWorkbenchPersistence
      .getChartDraft(projectId, draftKey)
      .then((res) => {
        if (controller.signal.aborted || activeScopeRef.current !== scopeKey) return;
        if (res.draft) {
          revisionRef.current = res.draft.revision;
          const restored = extractSnapshotFromDraftPayload(res.draft.payload, initialSnapshot);
          if (restored) {
            lastPersistedJsonRef.current = JSON.stringify(restored);
            resetSnapshot(restored);
            setSourceRows(restored.rows.map((r) => ({ ...r })));
          }
        } else {
          revisionRef.current = 0;
        }
        isHydratedRef.current = true;
      })
      .catch((err) => {
        if (isAbortError(err) || controller.signal.aborted) return;
        isHydratedRef.current = true;
      });
    return () => {
      controller.abort();
    };
  }, [draftKey, initialSnapshot, isOpen, projectId, resetSnapshot, setSourceRows]);

  useEffect(() => {
    if (!isOpen || !UUID_RE.test(projectId) || !isHydratedRef.current) return;
    const scopeKey = `${projectId}:${draftKey}`;
    const nextJson = JSON.stringify(snapshot);
    if (nextJson === lastPersistedJsonRef.current) return;

    saveAbortRef.current?.abort();
    const controller = new AbortController();
    saveAbortRef.current = controller;

    const timer = globalThis.setTimeout(() => {
      if (controller.signal.aborted || activeScopeRef.current !== scopeKey) return;
      const payload = snapshot as unknown as Record<string, unknown>;
      const refs: DraftPersistenceRefs = { revisionRef, lastPersistedJsonRef, activeScopeRef };
      const runSave = () =>
        executeSerializedChartDraftSave({
          refs,
          projectId,
          draftKey,
          scopeKey,
          payload,
          nextJson,
          signal: controller.signal,
        });
      inFlightSaveRef.current = inFlightSaveRef.current.then(runSave, runSave);
    }, DRAFT_SAVE_DEBOUNCE_MS);

    return () => {
      globalThis.clearTimeout(timer);
      controller.abort();
    };
  }, [draftKey, isOpen, projectId, snapshot]);
}
