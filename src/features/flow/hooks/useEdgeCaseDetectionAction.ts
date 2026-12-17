// @story 05.5, 17.3
// @implements Non-destructive incremental edge-case detection & selection apply hook
import { useEffect, useRef, useState } from "react";
import { apiFlowSynthesize } from "@/api/flow-synthesize";
import type { ApplyEdgeCasesResult, EdgeCaseCandidate } from "@/lib/validations/flow-synthesize";

interface EdgeCaseDetectionHookParams {
  projectId: string;
  sessionId?: string;
  activePortalKey?: string;
  onToggleEdgeCaseFlows: (next: boolean) => void;
  isReadOnly: boolean;
  isDraftDirty?: boolean;
  confirmDiscardDraftMsg?: string;
  genericDetectErr: string;
  genericApplyErr: string;
  onAppliedEdgeCases?: (res: ApplyEdgeCasesResult) => void;
}

function toggleSetMember(prev: Set<string>, id: string): Set<string> {
  const next = new Set(prev);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

function extractDetectError(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function canExecutePortalMutation(projectId: string, busy: boolean, isReadOnly: boolean, portalKey: string): boolean {
  return Boolean(projectId) && !busy && !isReadOnly && portalKey !== "all";
}

function nextScopedAbortSignal(ctrlRef: React.MutableRefObject<AbortController | null>): AbortSignal {
  ctrlRef.current?.abort();
  const next = new AbortController();
  ctrlRef.current = next;
  return next.signal;
}

async function runDetectRequest(opts: {
  projectId: string;
  sessionId?: string;
  portalKey: string;
  seqRef: React.MutableRefObject<number>;
  abortRef: React.MutableRefObject<AbortController | null>;
  setIsDetecting: (v: boolean) => void;
  setErrorMessage: (v: string | null) => void;
  setCandidates: (v: EdgeCaseCandidate[]) => void;
  setSelectedIds: (v: Set<string>) => void;
  setIsOpen: (v: boolean) => void;
  fallbackError: string;
}) {
  const seq = ++opts.seqRef.current;
  const signal = nextScopedAbortSignal(opts.abortRef);
  opts.setIsDetecting(true);
  opts.setErrorMessage(null);
  try {
    const resp = await apiFlowSynthesize.detectEdgeCases({ projectId: opts.projectId, portalKey: opts.portalKey }, signal, opts.sessionId);
    if (seq !== opts.seqRef.current || signal.aborted) return;
    opts.setCandidates(resp.data.candidates);
    opts.setSelectedIds(new Set(resp.data.candidates.map((c) => c.candidateId)));
    opts.setIsOpen(true);
  } catch (err) {
    if (seq === opts.seqRef.current && !signal.aborted) opts.setErrorMessage(extractDetectError(err, opts.fallbackError));
  } finally {
    if (seq === opts.seqRef.current) opts.setIsDetecting(false);
  }
}

const MAX_APPLY_BATCH_SIZE = 64;

async function applyInBatches(opts: {
  projectId: string;
  sessionId?: string;
  portalKey: string;
  chosen: EdgeCaseCandidate[];
  signal: AbortSignal;
}): Promise<ApplyEdgeCasesResult> {
  let latestRes: ApplyEdgeCasesResult = { projectId: opts.projectId, portalKey: opts.portalKey, addedNodes: [], addedEdges: [], skippedDuplicateCount: 0, totalEdgeCaseCount: 0 };
  const addedNodes: ApplyEdgeCasesResult["addedNodes"] = [];
  const addedEdges: ApplyEdgeCasesResult["addedEdges"] = [];
  let skippedDuplicateCount = 0;
  for (let i = 0; i < opts.chosen.length; i += MAX_APPLY_BATCH_SIZE) {
    const batch = opts.chosen.slice(i, i + MAX_APPLY_BATCH_SIZE);
    const resp = await apiFlowSynthesize.applyEdgeCases({ projectId: opts.projectId, portalKey: opts.portalKey, candidates: batch }, opts.signal, opts.sessionId);
    addedNodes.push(...resp.data.addedNodes);
    addedEdges.push(...resp.data.addedEdges);
    skippedDuplicateCount += resp.data.skippedDuplicateCount;
    latestRes = { ...resp.data, addedNodes, addedEdges, skippedDuplicateCount };
  }
  return latestRes;
}

async function runApplyRequest(opts: {
  projectId: string;
  sessionId?: string;
  portalKey: string;
  chosen: EdgeCaseCandidate[];
  seqRef: React.MutableRefObject<number>;
  abortRef: React.MutableRefObject<AbortController | null>;
  setIsApplying: (v: boolean) => void;
  setErrorMessage: (v: string | null) => void;
  setIsOpen: (v: boolean) => void;
  onAppliedEdgeCases?: (res: ApplyEdgeCasesResult) => void;
  onToggleEdgeCaseFlows: (next: boolean) => void;
  fallbackError: string;
}) {
  const seq = ++opts.seqRef.current;
  const signal = nextScopedAbortSignal(opts.abortRef);
  opts.setIsApplying(true);
  opts.setErrorMessage(null);
  try {
    const result = await applyInBatches({ projectId: opts.projectId, sessionId: opts.sessionId, portalKey: opts.portalKey, chosen: opts.chosen, signal });
    if (seq !== opts.seqRef.current || signal.aborted) return;
    opts.setIsOpen(false);
    opts.onAppliedEdgeCases?.(result);
    opts.onToggleEdgeCaseFlows(true);
  } catch (err) {
    if (seq === opts.seqRef.current && !signal.aborted) opts.setErrorMessage(extractDetectError(err, opts.fallbackError));
  } finally {
    if (seq === opts.seqRef.current) opts.setIsApplying(false);
  }
}

function confirmDiscardIfDirty(isDirty?: boolean, msg?: string): boolean {
  if (!isDirty || typeof window === "undefined" || typeof window.confirm !== "function") return true;
  return window.confirm(msg || "Bạn có thay đổi nháp chưa triển khai. Thêm nhánh ngoại lệ và bỏ thay đổi nháp?");
}

export function useEdgeCaseDetectionAction(params: EdgeCaseDetectionHookParams) {
  const [isOpen, setIsOpen] = useState(false);
  const [isDetecting, setIsDetecting] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [candidates, setCandidates] = useState<EdgeCaseCandidate[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const currentPortal = (params.activePortalKey || "default").trim();
  const detectSeqRef = useRef(0);
  const applySeqRef = useRef(0);
  const detectAbortRef = useRef<AbortController | null>(null);
  const applyAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    detectSeqRef.current += 1; applySeqRef.current += 1;
    detectAbortRef.current?.abort(); applyAbortRef.current?.abort();
    setIsOpen(false); setCandidates([]); setSelectedIds(new Set());
    setIsDetecting(false); setIsApplying(false); setErrorMessage(null);
    return () => { detectAbortRef.current?.abort(); applyAbortRef.current?.abort(); };
  }, [params.projectId, params.sessionId, currentPortal]);

  const isBusy = isDetecting || isApplying;
  const runDetect = async () => {
    if (!canExecutePortalMutation(params.projectId, isBusy, params.isReadOnly, currentPortal)) return;
    if (isOpen) { setIsOpen(false); return; }
    await runDetectRequest({ projectId: params.projectId, sessionId: params.sessionId, portalKey: currentPortal, seqRef: detectSeqRef, abortRef: detectAbortRef, setIsDetecting, setErrorMessage, setCandidates, setSelectedIds, setIsOpen, fallbackError: params.genericDetectErr });
  };

  const applySelected = async () => {
    const chosen = candidates.filter((c) => selectedIds.has(c.candidateId));
    if (chosen.length === 0 || !canExecutePortalMutation(params.projectId, isBusy, params.isReadOnly, currentPortal)) return;
    if (!confirmDiscardIfDirty(params.isDraftDirty, params.confirmDiscardDraftMsg)) return;
    await runApplyRequest({ projectId: params.projectId, sessionId: params.sessionId, portalKey: currentPortal, chosen, seqRef: applySeqRef, abortRef: applyAbortRef, setIsApplying, setErrorMessage, setIsOpen, onAppliedEdgeCases: params.onAppliedEdgeCases, onToggleEdgeCaseFlows: params.onToggleEdgeCaseFlows, fallbackError: params.genericApplyErr });
  };

  const toggleCandidateId = (id: string) => setSelectedIds((prev) => toggleSetMember(prev, id));
  const toggleAllCandidates = () => setSelectedIds((prev) => (prev.size === candidates.length ? new Set() : new Set(candidates.map((c) => c.candidateId))));
  return { isOpen, setIsOpen, isDetecting, isApplying, candidates, selectedIds, errorMessage, runDetect, applySelected, toggleCandidateId, toggleAllCandidates };
}
