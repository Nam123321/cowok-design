// @story 05.4
// @implements AC-01, AC-02, AC-03, AC-04, AC-05
import { useCallback, useEffect, useRef, useState } from "react";
import { getClarifySession, postClarifyDirection } from "../../api/sketch-polish";
import {
  computeEffectivePatchStack,
  enqueueSerializedScreenPatch,
  hydrateScreenOccHistory,
  type LockedRuleReceiptNotice,
  type PendingLockedPatchDescriptor,
} from "../../lib/sketch-polish-occ-store";
import type {
  ClarifySessionData,
  LockedRuleChangeReceipt,
} from "../../lib/validations/sketch-polish";
import type { CognitivePhase, StageSkinMode } from "./StageSkinToggleBar";
import type { SteeringChipId } from "./SteeringChipsBar";
import {
  useCognitivePhaseFlow,
  useStyleTasteState,
  type PopularComponentId,
  type ThemeModeOption,
} from "./useCognitivePhaseFlow";
import {
  useSketchThemeSync,
  useSkinSwapAction,
  useStageBridgeRegistrations,
  type StageApplyHtmlFn,
} from "./useSketchStageSkin";

export type { PopularComponentId, ThemeModeOption };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STEERING_TARGET_FF_ID = "sec-header";

export interface SketchPolishControllerParams {
  projectId?: string;
  sessionId?: string;
  screenId?: string;
  portalKey?: string;
  hasActiveScreen?: boolean;
  isReadOnly?: boolean;
  locale: "vi" | "en";
  hasExistingBrandTokens?: boolean;
}

function applyHydratedPatchSnapshot(opts: {
  projectId?: string;
  sessionId?: string;
  data: { patches: ReadonlyArray<{ astRevision: number; ffId: string; opKind: string; payloadJson: Record<string, unknown>; lockedRuleReceipt?: { applied: boolean } | null }>; htmlSnapshot: string };
  stageApplyHtmlRef: React.MutableRefObject<StageApplyHtmlFn | null>;
  pendingHydratedHtmlRef: React.MutableRefObject<string | null>;
  setCanUndo: (v: boolean) => void;
  setActiveChipId: (v: SteeringChipId | null) => void;
}): void {
  const activeStack = computeEffectivePatchStack(opts.data.patches);
  opts.setCanUndo(activeStack.length > 0);
  const topApplied = activeStack[activeStack.length - 1];
  if (topApplied?.opKind === "STEERING_CHIP" && typeof topApplied.payloadJson?.chipId === "string") {
    opts.setActiveChipId(topApplied.payloadJson.chipId as SteeringChipId);
  }
  const hydratedHtml = opts.data.htmlSnapshot.trim();
  if (hydratedHtml.length > 0) {
    if (opts.stageApplyHtmlRef.current) {
      opts.stageApplyHtmlRef.current(opts.data.htmlSnapshot);
    } else {
      opts.pendingHydratedHtmlRef.current = opts.data.htmlSnapshot;
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("cowok:chat-preview-html", { detail: { projectId: opts.projectId, sessionId: opts.sessionId, html: opts.data.htmlSnapshot } }));
    }
  } else {
    opts.pendingHydratedHtmlRef.current = null;
  }
}

function useSketchPolishHydration(opts: {
  isValidProject: boolean;
  projectId?: string;
  sessionId?: string;
  screenId: string;
  portalKey?: string;
  hasActiveScreen?: boolean;
  stageApplyHtmlRef: React.MutableRefObject<StageApplyHtmlFn | null>;
  pendingHydratedHtmlRef: React.MutableRefObject<string | null>;
  setCanUndo: (v: boolean) => void;
  setActiveChipId: (v: SteeringChipId | null) => void;
  setOklchWarning: (v: string | null) => void;
  setLockedRuleReceipt: (v: LockedRuleChangeReceipt | null) => void;
  setPendingLockedPatch: (v: PendingLockedPatchDescriptor | null) => void;
  setClarifySession: (v: ClarifySessionData | null) => void;
  setGoalPrompt: (v: string) => void;
  setClarifyLocale: (v: "vi" | "en") => void;
  setSyncError: (v: string | null) => void;
}) {
  const {
    isValidProject, projectId, sessionId, screenId, portalKey, hasActiveScreen = true, stageApplyHtmlRef, pendingHydratedHtmlRef,
    setCanUndo, setActiveChipId, setOklchWarning, setLockedRuleReceipt, setPendingLockedPatch,
    setClarifySession, setGoalPrompt, setClarifyLocale, setSyncError,
  } = opts;
  const scopeKey = `${projectId ?? ""}::${sessionId ?? ""}::${portalKey ?? ""}`;
  const prevScopeRef = useRef<string>(scopeKey);
  useEffect(() => {
    const scopeChanged = prevScopeRef.current !== scopeKey;
    prevScopeRef.current = scopeKey;
    setCanUndo(false);
    setSyncError(null);
    setActiveChipId(null);
    setLockedRuleReceipt(null);
    setPendingLockedPatch(null);
    pendingHydratedHtmlRef.current = null;
    if (scopeChanged || hasActiveScreen === false) {
      setOklchWarning(null);
      setClarifySession(null);
      setGoalPrompt("");
    }
    if (!isValidProject || !projectId || typeof fetch !== "function" || hasActiveScreen === false) return;
    let cancelled = false;
    void Promise.allSettled([hydrateScreenOccHistory(projectId, screenId, portalKey), getClarifySession(projectId)]).then(
      ([patchRes, clarifyRes]) => {
        if (cancelled) return;
        if (patchRes.status === "fulfilled") {
          applyHydratedPatchSnapshot({ projectId, sessionId, data: patchRes.value.data, stageApplyHtmlRef, pendingHydratedHtmlRef, setCanUndo, setActiveChipId });
        } else {
          setSyncError(patchRes.reason instanceof Error ? patchRes.reason.message : "patch_hydrate_failed");
        }
        if (clarifyRes.status === "fulfilled" && clarifyRes.value.data.session) {
          const s = clarifyRes.value.data.session;
          setClarifySession(s);
          setGoalPrompt(s.goalPrompt);
          setClarifyLocale(s.locale);
        }
      }
    );
    return () => { cancelled = true; };
  }, [hasActiveScreen, isValidProject, pendingHydratedHtmlRef, portalKey, projectId, scopeKey, screenId, sessionId, setActiveChipId, setCanUndo, setClarifyLocale, setClarifySession, setGoalPrompt, setLockedRuleReceipt, setOklchWarning, setPendingLockedPatch, setSyncError, stageApplyHtmlRef]);
}

function useChipPatchAction(opts: {
  isValidProject: boolean;
  projectId?: string;
  screenId: string;
  portalKey?: string;
  stageApplyHtmlRef: React.MutableRefObject<StageApplyHtmlFn | null>;
  setActiveChipId: (v: SteeringChipId | null) => void;
  setIsApplying: (v: boolean) => void;
  setCanUndo: (v: boolean) => void;
  setOklchWarning: (v: string | null) => void;
  setLockedRuleReceipt: (v: LockedRuleChangeReceipt | null) => void;
  setPendingLockedPatch: (v: PendingLockedPatchDescriptor | null) => void;
}) {
  const { isValidProject, projectId, screenId, portalKey, stageApplyHtmlRef, setActiveChipId, setIsApplying, setCanUndo, setOklchWarning, setLockedRuleReceipt, setPendingLockedPatch } = opts;
  return useCallback(async (chipId: SteeringChipId, confirmOverride = false) => {
    setActiveChipId(chipId);
    setCanUndo(true);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("cowok:steering-chip-apply", { detail: { chipId } }));
    }
    if (!isValidProject || !projectId) return;
    setIsApplying(true);
    try {
      const payloadJson = { chipId };
      const res = await enqueueSerializedScreenPatch({
        projectId, screenId, portalKey, ffId: STEERING_TARGET_FF_ID, opKind: "STEERING_CHIP", payloadJson, confirmLockedRuleOverride: confirmOverride,
      });
      setCanUndo(res.data.undoAvailable);
      if (res.data.oklchGuard?.warning) setOklchWarning(res.data.oklchGuard.warning);
      if (res.data.htmlSnapshot && (!res.data.lockedRuleReceipt || res.data.lockedRuleReceipt.applied)) {
        stageApplyHtmlRef.current?.(res.data.htmlSnapshot);
      }
      if (res.data.lockedRuleReceipt?.requiresReview) {
        setLockedRuleReceipt(res.data.lockedRuleReceipt);
        setPendingLockedPatch({ projectId, screenId, portalKey, ffId: STEERING_TARGET_FF_ID, opKind: "STEERING_CHIP", payloadJson });
      } else {
        setLockedRuleReceipt(null);
        setPendingLockedPatch(null);
      }
    } catch { /* keep optimistic selection if offline */ } finally {
      setIsApplying(false);
    }
  }, [isValidProject, portalKey, projectId, screenId, setActiveChipId, setCanUndo, setIsApplying, setLockedRuleReceipt, setOklchWarning, setPendingLockedPatch, stageApplyHtmlRef]);
}

function useUndoPatchAction(opts: {
  isValidProject: boolean;
  projectId?: string;
  screenId: string;
  portalKey?: string;
  stageApplyHtmlRef: React.MutableRefObject<StageApplyHtmlFn | null>;
  setActiveChipId: (v: SteeringChipId | null) => void;
  setIsApplying: (v: boolean) => void;
}) {
  const { isValidProject, projectId, screenId, portalKey, stageApplyHtmlRef, setActiveChipId, setIsApplying } = opts;
  return useCallback(async () => {
    setActiveChipId(null);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("cowok:steering-chip-apply", { detail: { chipId: null } }));
    }
    if (!isValidProject || !projectId) { return; }
    setIsApplying(true);
    try {
      const res = await enqueueSerializedScreenPatch({ projectId, screenId, portalKey, ffId: STEERING_TARGET_FF_ID, opKind: "UNDO", payloadJson: {} });
      if (res.data.htmlSnapshot) stageApplyHtmlRef.current?.(res.data.htmlSnapshot);
      setActiveChipId(null);
    } catch { /* ignore offline undo error */ } finally {
      setIsApplying(false);
    }
  }, [isValidProject, portalKey, projectId, screenId, setActiveChipId, setIsApplying, stageApplyHtmlRef]);
}

function useLiveDirectionAction(opts: {
  isValidProject: boolean;
  projectId?: string;
  goalPrompt: string;
  clarifyLocale: "vi" | "en";
  clarifySession: ClarifySessionData | null;
  setClarifySession: (s: ClarifySessionData | null) => void;
}) {
  const { isValidProject, projectId, goalPrompt, clarifyLocale, clarifySession, setClarifySession } = opts;
  return useCallback(async (directionId: string) => {
    if (!isValidProject || !projectId) return;
    const trimmedGoal = goalPrompt.trim() || "Design executive SaaS workspace";
    if (
      clarifySession &&
      clarifySession.activeDirectionId === directionId &&
      clarifySession.goalPrompt === trimmedGoal &&
      clarifySession.locale === clarifyLocale
    ) {
      return;
    }
    try {
      const res = await postClarifyDirection({
        projectId,
        goalPrompt: trimmedGoal,
        locale: clarifyLocale,
        activeDirectionId: directionId,
        expectedGenerationEpoch: clarifySession?.generationEpoch,
      });
      setClarifySession(res.data);
    } catch { /* keep modal interactive if offline */ }
  }, [clarifyLocale, clarifySession, goalPrompt, isValidProject, projectId, setClarifySession]);
}

function useConfirmLockedOverrideAction(opts: {
  pendingLockedPatch: PendingLockedPatchDescriptor | null;
  stageApplyHtmlRef: React.MutableRefObject<StageApplyHtmlFn | null>;
  setIsApplying: (v: boolean) => void;
  setLockedRuleReceipt: (v: LockedRuleChangeReceipt | null) => void;
  setPendingLockedPatch: (v: PendingLockedPatchDescriptor | null) => void;
}) {
  const { pendingLockedPatch, stageApplyHtmlRef, setIsApplying, setLockedRuleReceipt, setPendingLockedPatch } = opts;
  return useCallback(() => {
    if (!pendingLockedPatch) { setLockedRuleReceipt(null); return; }
    setIsApplying(true);
    void enqueueSerializedScreenPatch({ ...pendingLockedPatch, confirmLockedRuleOverride: true })
      .then((res) => {
        if (res.data.htmlSnapshot) stageApplyHtmlRef.current?.(res.data.htmlSnapshot);
        pendingLockedPatch.onApplied?.();
        setLockedRuleReceipt(null);
        setPendingLockedPatch(null);
      })
      .catch(() => undefined)
      .finally(() => setIsApplying(false));
  }, [pendingLockedPatch, setIsApplying, setLockedRuleReceipt, setPendingLockedPatch, stageApplyHtmlRef]);
}

export function useSketchPolishController(params: SketchPolishControllerParams) {
  const { projectId, sessionId, screenId = "default", portalKey, hasActiveScreen = true, isReadOnly = false, locale, hasExistingBrandTokens = false } = params;
  const isOverviewOrReadOnly = isReadOnly || portalKey?.trim().toLowerCase() === "all";
  const isValidProject = Boolean(projectId && UUID_RE.test(projectId));
  const [cognitivePhase, setCognitivePhase] = useState<CognitivePhase>(hasExistingBrandTokens ? "polish" : "sketch");
  const [stageSkin, setStageSkin] = useState<StageSkinMode>(hasExistingBrandTokens ? "brand-color" : "sketch-paper");
  const [activeChipId, setActiveChipId] = useState<SteeringChipId | null>(null);
  const [isApplying, setIsApplying] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const [oklchWarning, setOklchWarning] = useState<string | null>(null);
  const [lastSwapMs, setLastSwapMs] = useState<number | null>(null);
  const [lockedRuleReceipt, setLockedRuleReceipt] = useState<LockedRuleChangeReceipt | null>(null);
  const [pendingLockedPatch, setPendingLockedPatch] = useState<PendingLockedPatchDescriptor | null>(null);
  const [isClarifyOpen, setIsClarifyOpen] = useState(false);
  const [clarifySession, setClarifySession] = useState<ClarifySessionData | null>(null);
  const [goalPrompt, setGoalPrompt] = useState("");
  const [clarifyLocale, setClarifyLocale] = useState<"vi" | "en">(locale);
  const [syncError, setSyncError] = useState<string | null>(null);

  const taste = useStyleTasteState();
  const { stageSkinSwapRef, stageApplyHtmlRef, pendingHydratedHtmlRef, onRegisterStageSkinSwap, onRegisterStageApplyHtml } = useStageBridgeRegistrations(stageSkin, projectId, sessionId);
  useSketchThemeSync(stageSkin, stageSkinSwapRef);
  useSketchPolishHydration({ isValidProject, projectId, sessionId, screenId, portalKey, hasActiveScreen, stageApplyHtmlRef, pendingHydratedHtmlRef, setCanUndo, setActiveChipId, setOklchWarning, setLockedRuleReceipt, setPendingLockedPatch, setClarifySession, setGoalPrompt, setClarifyLocale, setSyncError });
  const executeChipPatch = useChipPatchAction({ isValidProject: isValidProject && !isOverviewOrReadOnly, projectId, screenId, portalKey, stageApplyHtmlRef, setActiveChipId, setIsApplying, setCanUndo, setOklchWarning, setLockedRuleReceipt, setPendingLockedPatch });
  const rawUndo = useUndoPatchAction({ isValidProject: isValidProject && !isOverviewOrReadOnly, projectId, screenId, portalKey, stageApplyHtmlRef, setActiveChipId, setIsApplying });
  const rawChangeSkin = useSkinSwapAction(stageSkinSwapRef, setStageSkin, setOklchWarning, setLastSwapMs);
  const rawSwitchLiveDirection = useLiveDirectionAction({ isValidProject: isValidProject && !isOverviewOrReadOnly, projectId, goalPrompt, clarifyLocale, clarifySession, setClarifySession });
  const rawConfirmRuleOverride = useConfirmLockedOverrideAction({ pendingLockedPatch, stageApplyHtmlRef, setIsApplying, setLockedRuleReceipt, setPendingLockedPatch });
  const handleChangeSkin: typeof rawChangeSkin = (nextSkin, brandCssVars) => { if (!isOverviewOrReadOnly) rawChangeSkin(nextSkin, brandCssVars); };
  const handleSwitchLiveDirection: typeof rawSwitchLiveDirection = async (directionId) => { if (!isOverviewOrReadOnly) await rawSwitchLiveDirection(directionId); };
  const handleConfirmRuleOverride = () => { if (!isOverviewOrReadOnly) rawConfirmRuleOverride(); };
  const phaseFlow = useCognitivePhaseFlow({ cognitivePhase, stageSkin, setCognitivePhase, setIsClarifyOpen, handleChangeSkin, handleSwitchLiveDirection });
  const handleLockedRuleNotice = useCallback((notice: LockedRuleReceiptNotice) => { setLockedRuleReceipt(notice.receipt); setPendingLockedPatch(notice.pendingPatch); }, []);

  return {
    cognitivePhase, stageSkin, activeChipId, isApplying, canUndo, oklchWarning, lastSwapMs, lockedRuleReceipt, syncError,
    isClarifyOpen, clarifySession, goalPrompt, clarifyLocale, setGoalPrompt, setClarifyLocale, setIsClarifyOpen,
    ...taste, ...phaseFlow,
    dismissLockedRuleReceipt: () => { setLockedRuleReceipt(null); setPendingLockedPatch(null); },
    onRegisterStageSkinSwap, onRegisterStageApplyHtml, handleLockedRuleNotice, handleChangeSkin,
    handleSelectChip: (chipId: SteeringChipId) => { if (!isOverviewOrReadOnly) void executeChipPatch(chipId, false); },
    handleUndo: () => { if (!isOverviewOrReadOnly) void rawUndo(); }, handleSwitchLiveDirection, handleConfirmRuleOverride,
  };
}
