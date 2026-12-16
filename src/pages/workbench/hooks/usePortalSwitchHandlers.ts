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
  capturedPortal: string;
  plan?: SynthesizedFlowPlan;
  store: FlowWorkbenchStore;
  latestScopeRef: React.MutableRefObject<{ projectId: string; portalKey: string }>;
  reloadSeqRef?: React.MutableRefObject<number>;
  restoreSessionDraft?: boolean;
  onError?: (msg: string) => void;
}) {
  const seq = opts.reloadSeqRef ? ++opts.reloadSeqRef.current : 0;
  const isLatest = () =>
    (!opts.reloadSeqRef || seq === opts.reloadSeqRef.current) &&
    opts.latestScopeRef.current.projectId === opts.projectId &&
    opts.latestScopeRef.current.portalKey === opts.capturedPortal;
  try {
    const snap = await apiFlowWorkbench.getSnapshot(opts.projectId, opts.capturedPortal);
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
  portalKey: string;
  state: FlowWorkbenchState;
  store: FlowWorkbenchStore;
  confirmMsg: string;
  seqRef: React.MutableRefObject<number>;
  latestProjectRef: React.MutableRefObject<string>;
  onPortalError: (msg: string | null) => void;
}) {
  const curPortal = opts.state.activePortalKey ?? "default";
  if (!opts.projectId || !confirmDiscardDraftOnPortalChange({ isDirty: opts.state.isDraftDirty, nextPortal: opts.portalKey, currentPortal: curPortal, confirmMsg: opts.confirmMsg })) return;
  const shouldClearOldDraft = opts.state.isDraftDirty && opts.portalKey !== curPortal;
  const seq = ++opts.seqRef.current;
  opts.onPortalError(null);
  try {
    const snap = await apiFlowWorkbench.getSnapshot(opts.projectId, opts.portalKey);
    if (seq === opts.seqRef.current && opts.latestProjectRef.current === opts.projectId) {
      if (shouldClearOldDraft) clearSessionDraft(opts.projectId, curPortal);
      opts.store.hydrateFromSnapshot(snap, opts.portalKey !== "all");
    }
  } catch (err) {
    if (seq === opts.seqRef.current && opts.latestProjectRef.current === opts.projectId) opts.onPortalError(errMsg(err));
  }
}

async function executePortalCreate(opts: {
  projectId: string;
  portalKey: string;
  title: string;
  state: FlowWorkbenchState;
  store: FlowWorkbenchStore;
  confirmMsg: string;
  seqRef: React.MutableRefObject<number>;
  latestProjectRef: React.MutableRefObject<string>;
  onPortalError: (msg: string | null) => void;
}) {
  const curPortal = opts.state.activePortalKey ?? "default";
  if (!opts.projectId || !confirmDiscardDraftOnPortalChange({ isDirty: opts.state.isDraftDirty, nextPortal: opts.portalKey, currentPortal: curPortal, confirmMsg: opts.confirmMsg })) return;
  const shouldClearOldDraft = opts.state.isDraftDirty && opts.portalKey !== curPortal;
  const seq = ++opts.seqRef.current;
  opts.onPortalError(null);
  try {
    await apiFlowWorkbench.createPortal(opts.projectId, { portalKey: opts.portalKey, title: opts.title });
    const snap = await apiFlowWorkbench.getSnapshot(opts.projectId, opts.portalKey);
    if (seq === opts.seqRef.current && opts.latestProjectRef.current === opts.projectId) {
      if (shouldClearOldDraft) clearSessionDraft(opts.projectId, curPortal);
      opts.store.hydrateFromSnapshot(snap, false);
    }
  } catch (err) {
    if (seq === opts.seqRef.current && opts.latestProjectRef.current === opts.projectId) opts.onPortalError(errMsg(err));
    throw err;
  }
}

export function usePortalSwitchHandlers(opts: {
  projectId: string;
  state: FlowWorkbenchState;
  store: FlowWorkbenchStore;
  confirmMsg: string;
  onPortalError: (msg: string | null) => void;
}) {
  const { projectId, state, store, confirmMsg, onPortalError } = opts;
  const portalReqSeqRef = useRef(0);
  const latestProjectRef = useRef(projectId);
  latestProjectRef.current = projectId;
  useEffect(() => { portalReqSeqRef.current += 1; }, [projectId]);

  const handleSelectPortal = (portalKey: string) =>
    executePortalSwitch({ projectId, portalKey, state, store, confirmMsg, seqRef: portalReqSeqRef, latestProjectRef, onPortalError });
  const handleCreatePortal = (portalKey: string, title: string) =>
    executePortalCreate({ projectId, portalKey, title, state, store, confirmMsg, seqRef: portalReqSeqRef, latestProjectRef, onPortalError });
  return { handleSelectPortal, handleCreatePortal };
}
