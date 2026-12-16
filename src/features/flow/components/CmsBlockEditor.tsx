// @story 06.2, 17.2
// @implements AC-01, AC-03, AC-04, AC-05 (2-Tab Unified Left Edit Plane: Thuộc tính & Dữ liệu | Hiệu ứng, Dirty-Gated Header & Zero Duplicate Save)
import React from "react";
import { useTranslation } from "../../../hooks/useTranslation";
import { IME_COMPOSING_KEY_CODE } from "../utils/cms-draft-storage";
import type { ComponentArchetype, EditPlaneSurface } from "../../../lib/validations/material-vault";
import { EffectsShowroomModal } from "./EffectsShowroomModal";
import { useMasterCatalogHydration } from "./PreSaveHarmonyPopover";
import type { CmsBlockEditorProps } from "./editPlaneShared";
import { EditPlaneStatusBanners, PinnedEditPlaneHeader } from "./EditPlaneHeaderAndStrip";
import { useEditPlaneController } from "./useEditPlaneController";
import { EditPlaneTabOneContent } from "./EditPlaneTabOneContent";
import { EditPlaneEffectsBridge } from "./EditPlaneEffectsBridge";

export type { CmsBlockEditorProps } from "./editPlaneShared";

const TAB_FONT_WEIGHT = 600;

const tabBtnStyle = (active: boolean): React.CSSProperties => ({
  height: "32px",
  border: "none",
  borderBottom: active ? "2px solid var(--action-primary)" : "2px solid transparent",
  backgroundColor: active ? "var(--bg-selected)" : "transparent",
  color: active ? "var(--text-primary)" : "var(--text-secondary)",
  fontSize: "11px",
  fontWeight: TAB_FONT_WEIGHT,
  cursor: "pointer",
});

export const CmsBlockEditor: React.FC<CmsBlockEditorProps> = (p) => {
  const { t } = useTranslation();
  const surface: EditPlaneSurface = p.surface ?? (p.structureLens === "slide-cms" ? "slide-deck" : "fe-app");
  const archetype: ComponentArchetype = p.selectedArchetype ?? "card";
  const ffId = p.selectedElementFfId || p.slots[0]?.ffId || p.activeSlide?.id || "ff-selected";
  const isLocked = Boolean(p.isReadOnly || p.customHtmlOverride || (p.copilotLease && p.copilotLease.leaseState !== "unlocked"));
  const c = useEditPlaneController(p, ffId);
  const elementLocked = p.isElementLocked !== undefined ? p.isElementLocked : c.localLocked;
  const controlsLocked = isLocked || elementLocked;
  const { masterCatalog, customizedKit } = useMasterCatalogHydration(surface, archetype);

  const onKeyDown = (ev: React.KeyboardEvent<HTMLElement>) => {
    if (ev.key !== "Escape" || p.isPresenting || ev.nativeEvent.isComposing || ev.keyCode === IME_COMPOSING_KEY_CODE) return;
    ev.stopPropagation();
    p.onCloseDrawer();
  };

  return (
    <section id="cms-slide-over-drawer" data-testid="cms-slide-over-drawer" role="region" aria-busy={p.isHydrating ? "true" : undefined} aria-label={t("editPlane.drawerLabel", "Khung biên tập hợp nhất 2 Tab")} onKeyDown={onKeyDown} className="ff-cms-drawer">
      <PinnedEditPlaneHeader
        structureLens={p.structureLens} backButtonRef={p.backButtonRef} ffId={ffId} archetype={archetype}
        hasElementChanges={p.hasElementChanges ?? c.localDirty} hasPromotableChanges={p.hasPromotableChanges ?? c.localPromotable}
        promotableCount={p.promotableChangesCount ?? (c.localPromotable ? 1 : 0)} isLocked={elementLocked} isReadOnly={isLocked}
        onCloseDrawer={p.onCloseDrawer}
        onToggleLock={() => { c.setLocalLocked((v) => !v); p.onToggleElementLock?.(ffId); }}
        onPromoteSpec={() => p.onOpenProjectSync?.()}
        onQuickVariations={() => p.onOpenQuickVariations?.(ffId, c.activeTab === "effects" ? "fx" : "layout")}
      />
      <div role="tablist" data-testid="unified-edit-plane-tabs" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", borderBottom: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)" }}>
        <button type="button" role="tab" aria-selected={c.activeTab === "edit"} data-testid="uep-tab-edit" onClick={() => c.setActiveTab("edit")} style={tabBtnStyle(c.activeTab === "edit")}>{t("editPlane.tabs.propertiesAndData", "1. Thuộc tính & Dữ liệu")}</button>
        <button type="button" role="tab" aria-selected={c.activeTab === "effects"} data-testid="uep-tab-effects" onClick={() => c.setActiveTab("effects")} style={tabBtnStyle(c.activeTab === "effects")}>{t("editPlane.tabs.effects", "2. Hiệu ứng")}</button>
      </div>
      <div className="ff-cms-scroll-body" style={{ display: "flex", flexDirection: "column", gap: "8px", padding: "8px" }}>
        <EditPlaneStatusBanners elementLocked={elementLocked} copilotLease={p.copilotLease} overflowAlert={p.overflowAlert} />
        {c.activeTab === "edit" ? (
          <EditPlaneTabOneContent p={p} c={c} surface={surface} archetype={archetype} ffId={ffId} isLocked={controlsLocked} />
        ) : (
          <EditPlaneEffectsBridge p={p} c={c} surface={surface} archetype={archetype} ffId={ffId} controlsLocked={controlsLocked} masterCatalog={masterCatalog} customizedKit={customizedKit} />
        )}
      </div>
      <EffectsShowroomModal isOpen={c.isShowroomOpen} surface={surface} archetype={archetype} activeFxIds={c.activeFxStack.map((x) => x.fxId)} activeStack={c.activeFxStack} catalog={masterCatalog} onToggleEffect={c.toggleFx} onToggleStarPersonal={p.onSaveUserGlobalMaterial} onClose={() => c.setIsShowroomOpen(false)} />
    </section>
  );
};
