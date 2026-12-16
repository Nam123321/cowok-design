// @story 17.2
// @implements AC-01, AC-03, AC-04 (Tab 2: Composable 5-Channel Multi-FX, 24 MIT Micro-Interactions & Surface × Component Dual Filter)
import React, { useMemo, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useTranslation } from "../../../hooks/useTranslation";
import { DEFAULT_MASTER_FX_CATALOG, type CatalogMaterialItem, type FxUiGroup } from "../../../lib/validations/material-vault";
import { FX_STAGE_CSS } from "./FxVisualStage";
import {
  GROUP_HEADERS, ICON_STROKE_WIDTH, ICON_XS, filterEffectsDualDimension, pickBalancedProjectFx,
  type FxScopeTab, type UnifiedEditPlaneEffectsTabProps,
} from "./editPlaneEffectsConstants";
import { ActiveFxStackPanel } from "./FxActiveStackPanel";
import { FxGroupGridSection, FxRecipesStrip, FxScopeAndFilterHeader } from "./FxCatalogCardsAndFilters";

export {
  FX_RECIPES, FX_VI_TITLES, resolveFriendlyFxLabels, filterEffectsDualDimension,
  type UnifiedEditPlaneEffectsTabProps,
} from "./editPlaneEffectsConstants";

const TIP_TITLE_WEIGHT = 700;
const TIP_BODY_LINE_HEIGHT = 1.4;

const FxHowItWorksBanner: React.FC<{ onDismiss: () => void }> = ({ onDismiss }) => {
  const { t } = useTranslation();
  return (
    <div data-testid="uep-how-it-works-tip" style={{ padding: "7px 8px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-subtle)", display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "8px" }}>
      <div style={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: 0 }}>
        <span style={{ fontSize: "9.5px", fontWeight: TIP_TITLE_WEIGHT, letterSpacing: "0.04em", color: "var(--action-primary)" }}>{t("editPlane.fx.howItWorksTitle", "02 · CÁCH HOẠT ĐỘNG")}</span>
        <span style={{ fontSize: "10px", lineHeight: TIP_BODY_LINE_HEIGHT, color: "var(--text-secondary)" }}>{t("editPlane.fx.howItWorksBody", "Chọn tối đa 1 hiệu ứng/kênh chính + 3 phản hồi vi mô, sau đó tinh chỉnh trực tiếp qua thanh trượt tham số.")}</span>
      </div>
      <button type="button" data-testid="uep-dismiss-how-it-works-btn" aria-label={t("editPlane.fx.dismissTip", "Ẩn hướng dẫn")} onClick={onDismiss} style={{ border: "none", background: "transparent", color: "var(--text-muted)", cursor: "pointer", padding: "2px", flexShrink: 0 }}>
        <BrandIcon name="close" size={ICON_XS} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" />
      </button>
    </div>
  );
};

export const UnifiedEditPlaneEffectsTab: React.FC<UnifiedEditPlaneEffectsTabProps> = (p) => {
  const [scopeTab, setScopeTab] = useState<FxScopeTab>("customized");
  const [activeGroup, setActiveGroup] = useState<"all" | FxUiGroup>("all");
  const [showAllContexts, setShowAllContexts] = useState(true);
  const [showHowItWorks, setShowHowItWorks] = useState(false);
  const [reducedMotionPreview, setReducedMotionPreview] = useState(false);
  const catalogPool = p.masterCatalog ?? DEFAULT_MASTER_FX_CATALOG;

  const scopedItems = useMemo(() => {
    const scopeMap: Record<FxScopeTab, readonly CatalogMaterialItem[]> = {
      project: p.projectMaterials?.length ? p.projectMaterials : pickBalancedProjectFx(catalogPool, p.surface, p.archetype),
      personal: p.userGlobalMaterials ?? [],
      customized: p.customizedKit?.length ? p.customizedKit : catalogPool,
    };
    return filterEffectsDualDimension({ items: scopeMap[scopeTab], surface: p.surface, archetype: p.archetype, showAll: showAllContexts });
  }, [catalogPool, p.archetype, p.customizedKit, p.projectMaterials, p.surface, p.userGlobalMaterials, scopeTab, showAllContexts]);

  const visibleGroups = activeGroup === "all" ? GROUP_HEADERS : GROUP_HEADERS.filter((g) => g.group === activeGroup);
  return (
    <div data-testid="uep-effects-tab-body" data-reduced-motion={reducedMotionPreview ? "true" : "false"} style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
      <style>{FX_STAGE_CSS}</style>
      <ActiveFxStackPanel p={p} catalogPool={catalogPool} disabled={Boolean(p.disabled)} showHowItWorks={showHowItWorks} onToggleHowItWorks={() => setShowHowItWorks((v) => !v)} />
      {showHowItWorks && <FxHowItWorksBanner onDismiss={() => setShowHowItWorks(false)} />}
      <FxRecipesStrip catalogPool={catalogPool} disabled={Boolean(p.disabled)} onApplyRecipe={p.onApplyRecipe} />
      <FxScopeAndFilterHeader surface={p.surface} archetype={p.archetype} showAllContexts={showAllContexts} scopeTab={scopeTab} activeGroup={activeGroup} catalogCount={catalogPool.length} reducedMotionPreview={reducedMotionPreview} onToggleShowAll={setShowAllContexts} onToggleReducedMotion={() => setReducedMotionPreview((v) => !v)} onSelectScope={setScopeTab} onSelectGroup={setActiveGroup} onOpenShowroom={p.onOpenShowroom} />
      {visibleGroups.map((grp) => (
        <FxGroupGridSection
          key={grp.group} grp={grp} items={scopedItems.filter((it) => it.uiGroup === grp.group)}
          activeGroup={activeGroup} activeStack={p.activeStack} disabled={Boolean(p.disabled)}
          onToggleEffect={p.onToggleEffect} onPreviewEffect={p.onPreviewEffect}
          onClearPreviewEffect={p.onClearPreviewEffect} onToggleStarPersonal={p.onToggleStarPersonal}
        />
      ))}
    </div>
  );
};
