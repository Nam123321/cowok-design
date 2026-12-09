// @story 04.1, 05.1
// @implements AC-03, AC-04, AC-06, AC-09
import React from "react";
import { guardReadOnlyAction } from "../../snapshots/utils/snapshot-engine";
import { CanvasProposalDrawerHost } from "../../proposals/components/CanvasProposalControls";
import type { useNodeProposalController } from "../../proposals/hooks/useNodeProposalController";
import { applyLaunchpadMaterialToProject, applyStudioSampleFixture, submitLaunchpadProject } from "../utils/companion-canvas-actions";
import { ProjectLaunchpadModal, type LaunchpadMaterialContext } from "./ProjectLaunchpadModal";
import { SampleDataStudioModal, type SampleDataPreset } from "./SampleDataStudioModal";
import type { useDualPaneViewportState } from "../hooks/useCompanionCanvasState";
import type { CompanionCanvasTabProps } from "./companionCanvasTypes";

export const CompanionOverlaysHost: React.FC<{
  props: CompanionCanvasTabProps;
  proposalCtrl: ReturnType<typeof useNodeProposalController>;
  nodeLabelsById: Record<string, string>;
  vp: ReturnType<typeof useDualPaneViewportState>;
  isLaunchpadOpen: boolean;
  setIsLaunchpadOpen: (v: boolean) => void;
  launchpadMaterialContext: LaunchpadMaterialContext | null;
  setLaunchpadMaterialContext: (v: LaunchpadMaterialContext | null) => void;
  isSampleDataOpen: boolean;
  setIsSampleDataOpen: (v: boolean) => void;
  isHistoricalReadOnly: boolean;
}> = (p) => (
  <>
    <CanvasProposalDrawerHost controller={p.proposalCtrl} nodeLabelsById={p.nodeLabelsById} isReadOnly={p.isHistoricalReadOnly} onOpenInlineEditor={guardReadOnlyAction(p.isHistoricalReadOnly, () => p.vp.setIsInlineCodeOpen(true))} />
    <ProjectLaunchpadModal
      isOpen={p.isLaunchpadOpen}
      materialContext={p.launchpadMaterialContext}
      onClose={() => { p.setIsLaunchpadOpen(false); p.setLaunchpadMaterialContext(null); }}
      onLaunchPath={guardReadOnlyAction(p.isHistoricalReadOnly, (pathType, data) => {
        if (p.launchpadMaterialContext) {
          if (pathType === "templates" && data.templateId === "tpl-slide-deck") p.vp.setStructureLens("slide-cms");
          applyLaunchpadMaterialToProject(p.launchpadMaterialContext.projectId, p.launchpadMaterialContext.entryKind, pathType, data).catch(() => undefined);
          return;
        }
        submitLaunchpadProject(pathType, data).catch(() => undefined);
      })}
    />
    <SampleDataStudioModal
      isOpen={p.isSampleDataOpen}
      onClose={() => p.setIsSampleDataOpen(false)}
      onApplyFixture={guardReadOnlyAction(p.isHistoricalReadOnly, (preset: SampleDataPreset, json: string) => {
        applyStudioSampleFixture(p.props.projectId, p.props.selectedNodeId, preset, json).catch(() => undefined);
      })}
    />
  </>
);
