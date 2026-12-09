// @story 06.2, 17.2
// @implements AC-01, AC-03, AC-04, AC-05
import { useEffect, useRef, useState } from "react";
import type { ExtendedFfPatchPayload } from "../utils/sandbox-bridge-protocol";
import {
  applyFxPreviewWithRules,
  applyFxToggleWithRules,
  type CatalogMaterialItem,
  type CollectionFlowMode,
  type DensityScalePreset,
  type FxEasingPreset,
  type FxSpeedPreset,
  type FxStackEntry,
  type FxStaggerDelay,
  type PendingSyncChange,
} from "../../../lib/validations/material-vault";
import type { FormatToolbarState } from "./UnifiedFormatToolbar";
import {
  DEFAULT_FX_SPEED_MS,
  hydrateFormatStateFromPatch,
  type CmsBlockEditorProps,
  type ElementEditSnapshot,
} from "./editPlaneShared";

function buildSnapshotFromExternal(
  cached: ElementEditSnapshot | undefined,
  ext: ExtendedFfPatchPayload | undefined,
  flags: { hasElementChanges?: boolean; hasPromotableChanges?: boolean; isElementLocked?: boolean }
): ElementEditSnapshot {
  return {
    formatState: cached?.formatState ?? hydrateFormatStateFromPatch(ext),
    flowMode: cached?.flowMode ?? ext?.collectionFlowMode ?? "grid",
    gridCols: cached?.gridCols ?? 3,
    navTarget: cached?.navTarget ?? ext?.navTarget ?? "",
    densityScale: cached?.densityScale ?? ext?.densityScale ?? 1.0,
    iconPatch: cached?.iconPatch ?? ext?.iconPatch,
    localDirty: cached?.localDirty ?? Boolean(flags.hasElementChanges),
    localPromotable: cached?.localPromotable ?? Boolean(flags.hasPromotableChanges),
    localLocked: cached?.localLocked ?? Boolean(flags.isElementLocked),
    activeFxStack: cached?.activeFxStack ?? ext?.fxStack ?? [],
    savedComboSig: cached?.savedComboSig ?? "",
    speedMs: cached?.speedMs ?? ext?.speedMs ?? DEFAULT_FX_SPEED_MS,
    staggerDelayMs: cached?.staggerDelayMs ?? ext?.staggerDelayMs ?? 0,
    easingPreset: cached?.easingPreset ?? ext?.easingPreset ?? "cinematic",
  };
}

function useEditPlaneFxActions(opts: {
  ffId: string; activeFxStack: FxStackEntry[]; setActiveFxStack: (next: FxStackEntry[]) => void;
  speedMs: FxSpeedPreset; staggerDelayMs: FxStaggerDelay; easingPreset: FxEasingPreset;
  dispatchPatch: (patch: ExtendedFfPatchPayload, syncChange?: PendingSyncChange) => void;
  onPreviewElementPatch?: (ffId: string, patch: ExtendedFfPatchPayload) => void;
}) {
  const { ffId, activeFxStack, setActiveFxStack, speedMs, staggerDelayMs, easingPreset, dispatchPatch, onPreviewElementPatch } = opts;
  const toggleFx = (item: CatalogMaterialItem) => {
    const next = applyFxToggleWithRules(activeFxStack, item);
    setActiveFxStack(next);
    dispatchPatch({ fxStack: next, speedMs, staggerDelayMs, easingPreset }, {
      itemId: `${ffId}:fx:${item.id}`, category: "motion_or_micro_fx", selectorRole: ffId,
      beforeValue: "prev", afterValue: item.id, patchPayload: { fxStack: next },
    });
  };
  const applyRecipe = (items: CatalogMaterialItem[]) => {
    const next: FxStackEntry[] = items.map((item) => ({
      channel: item.fxChannel, fxId: item.id, cssVars: item.cssVars ?? {},
      motionAttr: item.motionAttr, microAttr: item.microAttr, iconAnimAttr: item.iconAnimAttr,
    }));
    setActiveFxStack(next);
    dispatchPatch({ fxStack: next, speedMs, staggerDelayMs, easingPreset }, {
      itemId: `${ffId}:fx:recipe`, category: "motion_or_micro_fx", selectorRole: ffId,
      beforeValue: "prev", afterValue: items.map((x) => x.id).join("+") || "none", patchPayload: { fxStack: next },
    });
  };
  const previewFx = (item: CatalogMaterialItem) => {
    onPreviewElementPatch?.(ffId, { fxStack: applyFxPreviewWithRules(activeFxStack, item), speedMs, staggerDelayMs, easingPreset });
  };
  const clearPreviewFx = () => {
    onPreviewElementPatch?.(ffId, { fxStack: activeFxStack, speedMs, staggerDelayMs, easingPreset });
  };
  return { toggleFx, applyRecipe, previewFx, clearPreviewFx };
}

function useElementSnapshotSync(
  ffId: string,
  p: CmsBlockEditorProps,
  current: ElementEditSnapshot,
  applySnapshot: (s: ElementEditSnapshot) => void
) {
  const elementCacheRef = useRef<Map<string, ElementEditSnapshot>>(new Map());
  const prevFfIdRef = useRef<string>(ffId);
  const latestRef = useRef({ p, applySnapshot });
  latestRef.current = { p, applySnapshot };

  useEffect(() => {
    if (prevFfIdRef.current === ffId) return;
    prevFfIdRef.current = ffId;
    const { p: latest, applySnapshot: apply } = latestRef.current;
    apply(buildSnapshotFromExternal(elementCacheRef.current.get(ffId), latest.initialElementPatch, {
      hasElementChanges: latest.hasElementChanges,
      hasPromotableChanges: latest.hasPromotableChanges,
      isElementLocked: latest.isElementLocked,
    }));
  }, [ffId]);

  useEffect(() => {
    if (prevFfIdRef.current === ffId) elementCacheRef.current.set(ffId, current);
  }, [current, ffId]);
}

export function useEditPlaneController(p: CmsBlockEditorProps, ffId: string) {
  const [activeTab, setActiveTab] = useState<"edit" | "effects">("edit");
  const [formatState, setFormatState] = useState<FormatToolbarState>(() => hydrateFormatStateFromPatch(p.initialElementPatch));
  const [flowMode, setFlowMode] = useState<CollectionFlowMode>(() => p.initialElementPatch?.collectionFlowMode ?? "grid");
  const [gridCols, setGridCols] = useState<2 | 3 | 4>(3);
  const [navTarget, setNavTarget] = useState(() => p.initialElementPatch?.navTarget ?? "");
  const [localDirty, setLocalDirty] = useState(() => Boolean(p.hasElementChanges));
  const [localPromotable, setLocalPromotable] = useState(() => Boolean(p.hasPromotableChanges));
  const [localLocked, setLocalLocked] = useState(() => Boolean(p.isElementLocked));
  const [localCopied, setLocalCopied] = useState<Record<string, string> | null>(null);
  const [activeFxStack, setActiveFxStack] = useState<FxStackEntry[]>(() => p.initialElementPatch?.fxStack ?? []);
  const [savedComboSig, setSavedComboSig] = useState("");
  const [speedMs, setSpeedMs] = useState<FxSpeedPreset>(() => p.initialElementPatch?.speedMs ?? DEFAULT_FX_SPEED_MS);
  const [staggerDelayMs, setStaggerDelayMs] = useState<FxStaggerDelay>(() => p.initialElementPatch?.staggerDelayMs ?? 0);
  const [easingPreset, setEasingPreset] = useState<FxEasingPreset>(() => p.initialElementPatch?.easingPreset ?? "cinematic");
  const [densityScale, setDensityScale] = useState<DensityScalePreset>(
    () => p.initialElementPatch?.densityScale ?? 1.0
  );
  const [iconPatch, setIconPatch] = useState<ExtendedFfPatchPayload["iconPatch"]>(
    () => p.initialElementPatch?.iconPatch
  );
  const [isShowroomOpen, setIsShowroomOpen] = useState(false);

  const snapshot: ElementEditSnapshot = {
    formatState, flowMode, gridCols, navTarget, densityScale, iconPatch, activeFxStack, savedComboSig, speedMs, staggerDelayMs, easingPreset, localDirty, localPromotable, localLocked,
  };
  useElementSnapshotSync(ffId, p, snapshot, (s) => {
    setFormatState(s.formatState); setFlowMode(s.flowMode); setGridCols(s.gridCols); setNavTarget(s.navTarget);
    setDensityScale(s.densityScale); setIconPatch(s.iconPatch);
    setLocalDirty(s.localDirty); setLocalPromotable(s.localPromotable); setLocalLocked(s.localLocked);
    setActiveFxStack(s.activeFxStack); setSavedComboSig(s.savedComboSig); setSpeedMs(s.speedMs);
    setStaggerDelayMs(s.staggerDelayMs); setEasingPreset(s.easingPreset);
  });

  const dispatchPatch = (patch: ExtendedFfPatchPayload, syncChange?: PendingSyncChange) => {
    setLocalDirty(true);
    if (syncChange && !syncChange.localOnly) setLocalPromotable(true);
    p.onApplyElementPatch?.(ffId, patch, syncChange);
  };
  const fxActions = useEditPlaneFxActions({
    ffId, activeFxStack, setActiveFxStack, speedMs, staggerDelayMs, easingPreset, dispatchPatch, onPreviewElementPatch: p.onPreviewElementPatch,
  });
  const comboSig = activeFxStack.map((x) => `${x.channel}:${x.fxId}`).sort().join("|");
  return {
    activeTab, setActiveTab, formatState, setFormatState, flowMode, setFlowMode, gridCols, setGridCols,
    navTarget, setNavTarget, localDirty, setLocalDirty, localPromotable, localLocked, setLocalLocked,
    localCopied, setLocalCopied, activeFxStack, setActiveFxStack, savedComboSig, setSavedComboSig,
    speedMs, setSpeedMs, staggerDelayMs, setStaggerDelayMs, easingPreset, setEasingPreset,
    densityScale, setDensityScale, iconPatch, setIconPatch, isShowroomOpen, setIsShowroomOpen, dispatchPatch, ...fxActions, comboSig,
  };
}
