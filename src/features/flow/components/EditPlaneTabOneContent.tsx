// @story 06.2, 17.2
// @implements AC-01, AC-03, AC-04, AC-05
import React, { useEffect, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useTranslation } from "../../../hooks/useTranslation";
import type { BlockMutationOp, IconPatchPayload } from "../utils/sandbox-bridge-protocol";
import type { CatalogMaterialItem, ComponentArchetype, EditPlaneSurface, TableSpecV1 } from "../../../lib/validations/material-vault";
import { UnifiedFormatToolbar } from "./UnifiedFormatToolbar";
import { BrandIconAndAssetPicker } from "./BrandIconAndAssetPicker";
import { ChartAndTableStudioBlock } from "./ChartAndTableStudioBlock";
import { BlockAndRollingStrip } from "./EditPlaneHeaderAndStrip";
import { EditPlaneProjectAndPageTiers } from "./EditPlanePageTiers";
import { ICON_STROKE_WIDTH, ICON_XS, MINI_BTN, type CmsBlockEditorProps } from "./editPlaneShared";
import type { useEditPlaneController } from "./useEditPlaneController";

const NOTES_ROWS = 3;
const NEXT_GRID_COLS: Record<2 | 3 | 4, 2 | 3 | 4> = { 2: 3, 3: 4, 4: 2 };
const GRID_OP_BY_COLS: Record<2 | 3 | 4, BlockMutationOp> = { 2: "gridCols2", 3: "gridCols3", 4: "gridCols4" };
const ICON_ARCHETYPES = new Set<ComponentArchetype>(["icon", "brand_asset", "button", "card"]);
const CHART_ARCHETYPES = new Set<ComponentArchetype>(["chart", "table", "kpi"]);

const IconPickerSection: React.FC<{
  ffId: string; archetype: ComponentArchetype; isLocked: boolean;
  iconPatch?: IconPatchPayload;
  projectMaterials?: CatalogMaterialItem[]; userGlobalMaterials?: CatalogMaterialItem[];
  onApplyIconPatch: (patch: IconPatchPayload) => void;
  onQuickVariations?: (ffId: string, mode: "icon") => void;
  onSaveProjectMaterial?: CmsBlockEditorProps["onSaveProjectMaterial"];
  onSaveUserGlobalMaterial?: CmsBlockEditorProps["onSaveUserGlobalMaterial"];
}> = (p) => {
  const { t } = useTranslation();
  const [showOptionalIconPicker, setShowOptionalIconPicker] = useState(false);
  useEffect(() => { setShowOptionalIconPicker(false); }, [p.ffId]);
  const projectIcons = (p.projectMaterials ?? []).filter((m) => m.materialKind === "icon_svg");
  const personalIcons = (p.userGlobalMaterials ?? []).filter((m) => m.materialKind === "icon_svg");
  const handleSaveCustomIcon = (scope: "project" | "personal", svg: string, slug: string) => {
    if (scope === "project") { void Promise.resolve(p.onSaveProjectMaterial?.({ slug, title: slug, materialKind: "icon_svg", payloadJson: { svg } })).catch(() => undefined); return; }
    p.onSaveUserGlobalMaterial?.({ id: slug, slug, title: slug, promptTerm: slug, materialKind: "icon_svg", fxChannel: "combo", uiGroup: "micro_interactions", license: "INTERNAL", allowedSurfaces: ["fe-app", "slide-deck"], allowedContexts: ["icon"], payloadJson: { svg } });
  };
  const picker = (
    <BrandIconAndAssetPicker
      disabled={p.isLocked}
      selectedIconName={p.iconPatch?.name}
      selectedSize={p.iconPatch?.size}
      selectedColorToken={p.iconPatch?.colorToken}
      brandAssetSlot={p.iconPatch?.brandAssetSlot}
      projectIconMaterials={projectIcons}
      personalIconMaterials={personalIcons}
      onApplyIconPatch={p.onApplyIconPatch}
      onRequestIconVariations={() => p.onQuickVariations?.(p.ffId, "icon")}
      onSaveCustomIcon={handleSaveCustomIcon}
    />
  );
  if (ICON_ARCHETYPES.has(p.archetype)) return picker;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
      <button type="button" data-testid="uep-toggle-icon-picker-btn" disabled={p.isLocked} onClick={() => setShowOptionalIconPicker((v) => !v)} style={{ ...MINI_BTN, justifyContent: "space-between", width: "100%" }}>
        <span>{t("editPlane.icon.optionalToggle", "Gắn thêm Icon / Nhãn minh họa")}</span>
        <BrandIcon name="chevron-down" size={ICON_XS} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" style={{ transform: showOptionalIconPicker ? "rotate(180deg)" : undefined }} />
      </button>
      {showOptionalIconPicker && picker}
    </div>
  );
};

const NavTargetSection: React.FC<{
  isLocked: boolean; navTarget: string; navTargets?: Array<{ id: string; label: string }>;
  onSelect: (val: string) => void;
}> = ({ isLocked, navTarget, navTargets, onSelect }) => {
  const { t } = useTranslation();
  return (
    <div data-testid="uep-nav-target-section" style={{ display: "flex", alignItems: "center", gap: "6px", padding: "6px 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-surface)" }}>
      <label htmlFor="uep-nav-target-select" style={{ fontSize: "10.5px", color: "var(--text-secondary)", whiteSpace: "nowrap" }}>{t("editPlane.nav.targetLabel", "Liên kết đích:")}</label>
      <select id="uep-nav-target-select" disabled={isLocked} value={navTarget} onChange={(e) => onSelect(e.target.value)} style={{ ...MINI_BTN, flex: 1, minWidth: 0 }}>
        <option value="">{t("editPlane.nav.none", "Không chuyển màn")}</option>
        {(navTargets ?? []).map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
      </select>
    </div>
  );
};

export const EditPlaneTabOneContent: React.FC<{
  p: CmsBlockEditorProps; c: ReturnType<typeof useEditPlaneController>;
  surface: EditPlaneSurface; archetype: ComponentArchetype; ffId: string; isLocked: boolean;
}> = ({ p, c, surface, archetype, ffId, isLocked }) => {
  const { t } = useTranslation();
  const chartSlot = p.slots.find((s) => s.slotKind === "chart_json");
  const chartId = chartSlot?.ffId || ffId;
  const cycleCols = () => { const next = NEXT_GRID_COLS[c.gridCols]; c.setGridCols(next); c.dispatchPatch({ blockOp: GRID_OP_BY_COLS[next] }); };
  const copyStyle = () => {
    const snap = { color: c.formatState.textColorToken, backgroundColor: c.formatState.bgColorToken, borderColor: c.formatState.borderColorToken, borderRadius: c.formatState.radiusToken };
    c.setLocalCopied(snap); p.onCopyStyle?.(snap);
  };
  const emitIconPatch = (iconPatch: IconPatchPayload) => {
    c.setIconPatch(iconPatch);
    c.dispatchPatch({ iconPatch }, { itemId: `${ffId}:icon`, category: "component_variant_or_icon", selectorRole: ffId, beforeValue: "icon", afterValue: iconPatch.name || "custom-svg", patchPayload: { iconPatch } });
  };
  return (
    <>
      <EditPlaneProjectAndPageTiers
        densityScale={c.densityScale}
        isLocked={isLocked}
        onSelectDensityScale={(scale) => {
          c.setDensityScale(scale);
          c.dispatchPatch({ densityScale: scale });
          if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("cowok:density-scale-change", { detail: { scale } }));
        }}
      />
      <section data-testid="uep-tier3-component" style={{ display: "flex", flexDirection: "column", gap: "6px", padding: "7px 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-surface)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
          <span style={{ fontSize: "10.5px", fontWeight: 600, color: "var(--text-secondary)" }}>
            {t("editPlane.tier3.title", "Tầng 3 · Phần tử đang chọn")}
          </span>
          <span data-testid="uep-selected-element-badge" style={{ fontSize: "10px", fontFamily: "var(--font-mono)", padding: "1px 5px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-workspace)", border: "1px solid var(--border-subtle)", color: "var(--text-muted)" }}>
            {`${archetype} · ${ffId}`}
          </span>
        </div>
        <div data-testid="uep-direct-canvas-text-hint" style={{ padding: "5px 8px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-subtle)", fontSize: "10.5px", color: "var(--text-secondary)" }}>{t("editPlane.directCanvasTextHint", "Click đúp hoặc nhấn Enter trực tiếp trên Canvas để sửa chữ ngay tại chỗ (tự tạm dừng băng chuyền khi gõ).")}</div>
        <UnifiedFormatToolbar ffId={ffId} archetype={archetype} hasText={archetype !== "icon" && archetype !== "brand_asset"} disabled={isLocked} value={c.formatState} onChange={(next, stylePatch, syncChange) => { c.setFormatState(next); c.dispatchPatch({ stylePatch }, syncChange); }} />
        <BlockAndRollingStrip surface={surface} flowMode={c.flowMode} gridCols={c.gridCols} disabled={isLocked} hasElementChanges={p.hasElementChanges ?? c.localDirty} hasCopiedStyle={p.hasCopiedStyle ?? Boolean(c.localCopied)} siblingCount={p.siblingCount ?? 2} onBlockOp={(op) => c.dispatchPatch({ blockOp: op })} onChangeFlowMode={(mode) => { c.setFlowMode(mode); c.dispatchPatch({ collectionFlowMode: mode }); }} onCycleGridCols={cycleCols} onCopyStyle={copyStyle} onApplyStyle={() => { if (c.localCopied) { c.dispatchPatch({ stylePatch: c.localCopied }); } else { p.onApplyCopiedStyle?.(ffId); } }} onSyncGroup={() => { c.dispatchPatch({ blockOp: "syncGroupStyle" }); p.onSyncGroupStyle?.(ffId); }} />
        {surface === "fe-app" && <NavTargetSection isLocked={isLocked} navTarget={c.navTarget} navTargets={p.navTargets} onSelect={(v) => { c.setNavTarget(v); c.dispatchPatch({ navTarget: v }); }} />}
        <IconPickerSection ffId={ffId} archetype={archetype} isLocked={isLocked} iconPatch={c.iconPatch} projectMaterials={p.projectMaterials} userGlobalMaterials={p.userGlobalMaterials} onApplyIconPatch={emitIconPatch} onQuickVariations={p.onOpenQuickVariations} onSaveProjectMaterial={p.onSaveProjectMaterial} onSaveUserGlobalMaterial={p.onSaveUserGlobalMaterial} />
        {(CHART_ARCHETYPES.has(archetype) || Boolean(chartSlot)) && <ChartAndTableStudioBlock ffId={chartId} rawChartsJson={chartSlot?.chartsJson || chartSlot?.textValue || ""} disabled={isLocked} localOnly={p.localOnly} externalError={p.chartErrorByFfId?.[chartId]} onChangeChartsJson={(nextJson) => { c.setLocalDirty(true); p.onEditField({ ffId: chartId, fieldKey: "slot", slotKind: "chart_json", nextValue: nextJson, previousValue: chartSlot?.chartsJson || "", chartsJson: nextJson }); }} onChangeTableSpec={(tableSpec: TableSpecV1) => c.dispatchPatch({ tableSpec })} onValidateChartSpec={p.onValidateChartSpec} onRenderChartStage={p.onRenderChartStage} onRetryWithCopilot={p.onRetryChartWithCopilot} onSubmitTabularIntake={p.onSubmitTabularIntake} />}
        {surface === "slide-deck" && (
          <div className="ff-cms-notes-tray" data-testid="uep-speaker-notes-tray">
            <label htmlFor="cms-input-speaker-notes" className="ff-cms-field-label">{t("presentation.cms.speakerNotesLabel", "Ghi chú diễn giả (Speaker Notes)")}</label>
            <textarea id="cms-input-speaker-notes" data-testid="cms-input-speaker-notes" rows={NOTES_ROWS} disabled={isLocked} placeholder={t("presentation.cms.speakerNotesPlaceholder", "Nhập lời dẫn cần nói khi trình chiếu...")} value={p.speakerNotes} onCompositionStart={() => p.onComposingChange(true)} onCompositionEnd={() => p.onComposingChange(false)} onChange={(e) => p.onEditSpeakerNotes(e.target.value)} className="ff-cms-textarea" />
          </div>
        )}
      </section>
    </>
  );
};
