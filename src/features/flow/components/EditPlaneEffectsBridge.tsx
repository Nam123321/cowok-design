// @story 06.2, 17.2
// @implements AC-01, AC-03, AC-04, AC-05
import React, { useState } from "react";
import type { CatalogMaterialItem, ComponentArchetype, EditPlaneSurface, FxChannel } from "../../../lib/validations/material-vault";
import { UnifiedEditPlaneEffectsTab } from "./UnifiedEditPlaneEffectsTab";
import type { CmsBlockEditorProps } from "./editPlaneShared";
import type { useEditPlaneController } from "./useEditPlaneController";

const MIN_COMBO_FX_COUNT = 2;
const FULL_TIMELINE_PCT = 100;

function useFxComboSaveHandler(p: CmsBlockEditorProps, c: ReturnType<typeof useEditPlaneController>) {
  const [comboSaveError, setComboSaveError] = useState<string | null>(null);
  const timing = { speedMs: c.speedMs, staggerDelayMs: c.staggerDelayMs, easingPreset: c.easingPreset };
  const handleSaveCombo = async () => {
    setComboSaveError(null);
    try {
      await p.onSaveProjectMaterial?.({
        slug: `combo-${Date.now()}`,
        title: c.activeFxStack.map((x) => x.fxId).join(" + "),
        materialKind: "fx_combo",
        payloadJson: { fxStack: c.activeFxStack, ...timing },
      });
      c.setSavedComboSig(c.comboSig);
    } catch (err) {
      setComboSaveError(err instanceof Error ? err.message : "Failed to save FX combo");
    }
  };
  return { timing, comboSaveError, handleSaveCombo };
}

export const EditPlaneEffectsBridge: React.FC<{
  p: CmsBlockEditorProps;
  c: ReturnType<typeof useEditPlaneController>;
  surface: EditPlaneSurface;
  archetype: ComponentArchetype;
  ffId: string;
  controlsLocked: boolean;
  masterCatalog: readonly CatalogMaterialItem[];
  customizedKit?: CatalogMaterialItem[];
}> = ({ p, c, surface, archetype, ffId, controlsLocked, masterCatalog, customizedKit }) => {
  const { timing, comboSaveError, handleSaveCombo } = useFxComboSaveHandler(p, c);
  const handleParamOverride = (fxId: string, over: Record<string, number>, cssVars: Record<string, string>) => {
    const next = c.activeFxStack.map((entry) => (entry.fxId === fxId ? { ...entry, over, cssVars: { ...entry.cssVars, ...cssVars } } : entry));
    c.setActiveFxStack(next);
    c.dispatchPatch({ fxStack: next, ...timing }, {
      itemId: `${ffId}:fx:param:${fxId}`, category: "motion_or_micro_fx", selectorRole: ffId,
      beforeValue: "default", afterValue: JSON.stringify({ presetId: fxId, over }),
      patchPayload: { fxStack: next, parametricOverride: { presetId: fxId, over } },
    });
  };
  const handleScrubTimeline = (pct: number) => {
    const clampedPct = Math.max(0, Math.min(FULL_TIMELINE_PCT, pct));
    const next = c.activeFxStack.map((entry, idx) => (idx === 0 ? { ...entry, cssVars: { ...entry.cssVars, "--cowok-fx-scrub": `${clampedPct}%` } } : entry));
    p.onPreviewElementPatch?.(ffId, { fxStack: next, ...timing });
  };
  return (
    <>
      {comboSaveError && (
        <div role="alert" data-testid="uep-save-fx-combo-error" style={{ fontSize: "10.5px", color: "var(--state-danger)", padding: "4px 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--state-danger)", backgroundColor: "var(--bg-subtle)" }}>
          {comboSaveError}
        </div>
      )}
      <UnifiedEditPlaneEffectsTab
        key={ffId} elementFfId={ffId} surface={surface} archetype={archetype} disabled={controlsLocked}
        activeStack={c.activeFxStack} hasUnsavedCombo={c.activeFxStack.length >= MIN_COMBO_FX_COUNT && c.comboSig !== c.savedComboSig}
        speedMs={c.speedMs} staggerDelayMs={c.staggerDelayMs} easingPreset={c.easingPreset}
        projectMaterials={p.projectMaterials} customizedKit={customizedKit} userGlobalMaterials={p.userGlobalMaterials} masterCatalog={masterCatalog}
        onToggleEffect={c.toggleFx} onApplyRecipe={c.applyRecipe} onPreviewEffect={c.previewFx} onClearPreviewEffect={c.clearPreviewFx}
        onRemoveFxId={(fxId: string) => { const next = c.activeFxStack.filter((e) => e.fxId !== fxId); c.setActiveFxStack(next); c.dispatchPatch({ fxStack: next, ...timing }); }}
        onRemoveChannel={(ch: FxChannel) => { const next = c.activeFxStack.filter((e) => e.channel !== ch); c.setActiveFxStack(next); c.dispatchPatch({ fxStack: next, ...timing }); }}
        onChangeSpeed={(ms) => { c.setSpeedMs(ms); c.dispatchPatch({ fxStack: c.activeFxStack, ...timing, speedMs: ms }); }}
        onChangeStagger={(ms) => { c.setStaggerDelayMs(ms); c.dispatchPatch({ fxStack: c.activeFxStack, ...timing, staggerDelayMs: ms }); }}
        onChangeEasing={(preset) => { c.setEasingPreset(preset); c.dispatchPatch({ fxStack: c.activeFxStack, ...timing, easingPreset: preset }); }}
        onChangeParamOverride={handleParamOverride} onScrubTimeline={handleScrubTimeline}
        onReplay={() => c.dispatchPatch({ fxStack: c.activeFxStack, ...timing })}
        onSaveCombo={handleSaveCombo}
        onToggleStarPersonal={p.onSaveUserGlobalMaterial} onOpenShowroom={() => c.setIsShowroomOpen(true)}
      />
    </>
  );
};
