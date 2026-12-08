// @story 04.1, 05.1, 05.3, 05.4, 06.3, 17.2
// @implements AC-01, AC-03, AC-04, AC-05, AC-06 (Dual-Pane Stage Left/Right Subpanes with Unified Edit Plane Overlays)
import { useTranslation } from "../../../hooks/useTranslation";
import { resolveScreenPreviewData, type ScreenPreviewData } from "./companion-canvas-data";
import type { StageProps } from "./CompanionDualPaneStage";

export { StageLeftStructureSection } from "./StageLeftStructureSection";
export { DualPaneRightStage } from "./DualPaneRightStage";
export { resolveSlideFormattedAmount, useFormattedLocaleHelpers } from "./dualPaneSlideFormatters";

export function resolveBaseScreenDataForStage(p: StageProps): {
  selectedNode: NonNullable<StageProps["nodes"]>[number] | null;
  baseScreenData: ScreenPreviewData;
} {
  const { t } = useTranslation();
  const selectedNode = p.nodes?.find((n) => n.id === p.selectedNodeId) || null;
  const baseScreenData = resolveScreenPreviewData(selectedNode, p.selectedNodeId, {
    kpiRoute: t("canvas.previewSynthKpiRoute", "Route"),
    kpiState: t("canvas.previewSynthKpiState", "Node Status"),
    kpiType: t("canvas.previewSynthKpiType", "Node Type"),
    actionHint: t("canvas.previewSynthActionHint", "Synthesized live preview from WorkbenchNode metadata."),
    ctaOpen: t("canvas.previewSynthCtaOpen", "Open"),
  });
  return { selectedNode, baseScreenData };
}
