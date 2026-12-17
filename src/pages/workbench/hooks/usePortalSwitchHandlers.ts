// @story 04.1, 04.4, 04.5
import type React from "react";
import { useEffect, useRef } from "react";
import { apiFlowWorkbench } from "../../../api/flow-workbench";
import type { SynthesizedFlowPlan } from "../../../lib/validations/flow-synthesize";
import { mapSynthesizedPlanToWorkbenchGraph } from "../../../features/flow/components/DagCanvas2D";
import type { FlowWorkbenchStore } from "../../../features/flow/store/flow-workbench-store";
import type { FlowWorkbenchState } from "../../../features/flow/store/flow-workbench-types";
import { clearSessionDraft } from "../../../features/flow/store/session-recovery";

export async function reloadSnapshotAfterSynthesize(opts: {
  projectId: string;
  sessionId?: string;
  capturedPortal: string;
  plan?: SynthesizedFlowPlan;
  store: FlowWorkbenchStore;
  latestScopeRef: React.MutableRefObject<{ projectId: string; sessionId?: string; portalKey: string }>;
  reloadSeqRef?: React.MutableRefObject<number>;
  restoreSessionDraft?: boolean;
  onError?: (msg: string) => void;
}) {
  const seq = opts.reloadSeqRef ? ++opts.reloadSeqRef.current : 0;
  const isLatest = () =>
    (!opts.reloadSeqRef || seq === opts.reloadSeqRef.current) &&
    opts.latestScopeRef.current.projectId === opts.projectId &&
    (opts.latestScopeRef.current.sessionId ?? "") === (opts.sessionId ?? "") &&
    opts.latestScopeRef.current.portalKey === opts.capturedPortal;
  try {
    const snap = await apiFlowWorkbench.getSnapshot(opts.projectId, opts.capturedPortal, opts.sessionId);
    if (isLatest()) {
      opts.store.hydrateFromSnapshot(snap, opts.restoreSessionDraft ?? opts.capturedPortal !== "all");
    }
  } catch (err) {
    if (isLatest()) {
      if (opts.plan) {
        const mapped = mapSynthesizedPlanToWorkbenchGraph(opts.plan);
        opts.store.hydrate(mapped.nodes, mapped.transitions);
      } else {
        opts.onError?.(err instanceof Error ? err.message : String(err));
      }
    }
  }
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function confirmDiscardDraftOnPortalChange(opts: {
  isDirty: boolean;
  nextPortal: string;
  currentPortal: string;
  confirmMsg: string;
}): boolean {
  if (!opts.isDirty || opts.nextPortal === opts.currentPortal || typeof window === "undefined") return true;
  if (typeof window.confirm === "function" && !window.confirm(opts.confirmMsg)) return false;
  return true;
}

async function executePortalSwitch(opts: {
  projectId: string;
  sessionId?: string;
  portalKey: string;
  state: FlowWorkbenchState;
  store: FlowWorkbenchStore;
  confirmMsg: string;
  seqRef: React.MutableRefObject<number>;
  latestScopeKeyRef: React.MutableRefObject<string>;
  onPortalError: (msg: string | null) => void;
}) {
  const curPortal = opts.state.activePortalKey ?? "default";
  if (!opts.projectId || !confirmDiscardDraftOnPortalChange({ isDirty: opts.state.isDraftDirty, nextPortal: opts.portalKey, currentPortal: curPortal, confirmMsg: opts.confirmMsg })) return;
  const shouldClearOldDraft = opts.state.isDraftDirty && opts.portalKey !== curPortal;
  const expectedScopeKey = `${opts.projectId}::${opts.sessionId ?? ""}`;
  const seq = ++opts.seqRef.current;
  opts.onPortalError(null);
  try {
    const snap = await apiFlowWorkbench.getSnapshot(opts.projectId, opts.portalKey, opts.sessionId);
    if (seq === opts.seqRef.current && opts.latestScopeKeyRef.current === expectedScopeKey) {
      if (shouldClearOldDraft) clearSessionDraft(opts.projectId, curPortal, opts.sessionId);
      opts.store.hydrateFromSnapshot(snap, opts.portalKey !== "all");
    }
  } catch (err) {
    if (seq === opts.seqRef.current && opts.latestScopeKeyRef.current === expectedScopeKey) opts.onPortalError(errMsg(err));
  }
}

async function executePortalCreate(opts: {
  projectId: string;
  sessionId?: string;
  portalKey: string;
  title: string;
  state: FlowWorkbenchState;
  store: FlowWorkbenchStore;
  confirmMsg: string;
  seqRef: React.MutableRefObject<number>;
  latestScopeKeyRef: React.MutableRefObject<string>;
  onPortalError: (msg: string | null) => void;
}) {
  const curPortal = opts.state.activePortalKey ?? "default";
  if (!opts.projectId || !confirmDiscardDraftOnPortalChange({ isDirty: opts.state.isDraftDirty, nextPortal: opts.portalKey, currentPortal: curPortal, confirmMsg: opts.confirmMsg })) return;
  const shouldClearOldDraft = opts.state.isDraftDirty && opts.portalKey !== curPortal;
  const expectedScopeKey = `${opts.projectId}::${opts.sessionId ?? ""}`;
  const cleanSid = opts.sessionId?.trim();
  const seq = ++opts.seqRef.current;
  opts.onPortalError(null);
  try {
    await apiFlowWorkbench.createPortal(opts.projectId, {
      portalKey: opts.portalKey,
      title: opts.title,
      ...(cleanSid ? { sessionId: cleanSid } : {}),
    });
    const snap = await apiFlowWorkbench.getSnapshot(opts.projectId, opts.portalKey, opts.sessionId);
    if (seq === opts.seqRef.current && opts.latestScopeKeyRef.current === expectedScopeKey) {
      if (shouldClearOldDraft) clearSessionDraft(opts.projectId, curPortal, opts.sessionId);
      opts.store.hydrateFromSnapshot(snap, false);
    }
  } catch (err) {
    if (seq === opts.seqRef.current && opts.latestScopeKeyRef.current === expectedScopeKey) opts.onPortalError(errMsg(err));
    throw err;
  }
}

export function usePortalSwitchHandlers(opts: {
  projectId: string;
  sessionId?: string;
  state: FlowWorkbenchState;
  store: FlowWorkbenchStore;
  confirmMsg: string;
  onPortalError: (msg: string | null) => void;
}) {
  const { projectId, sessionId, state, store, confirmMsg, onPortalError } = opts;
  const scopeKey = `${projectId}::${sessionId ?? ""}`;
  const portalReqSeqRef = useRef(0);
  const latestScopeKeyRef = useRef(scopeKey);
  latestScopeKeyRef.current = scopeKey;
  useEffect(() => { portalReqSeqRef.current += 1; }, [scopeKey]);

  const handleSelectPortal = (portalKey: string) =>
    executePortalSwitch({ projectId, sessionId, portalKey, state, store, confirmMsg, seqRef: portalReqSeqRef, latestScopeKeyRef, onPortalError });
  const handleCreatePortal = (portalKey: string, title: string) =>
    executePortalCreate({ projectId, sessionId, portalKey, title, state, store, confirmMsg, seqRef: portalReqSeqRef, latestScopeKeyRef, onPortalError });
  return { handleSelectPortal, handleCreatePortal };
}
