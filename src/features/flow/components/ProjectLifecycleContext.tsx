// @implements Pure Deterministic 9-Spec 4-Stage Lifecycle Context shared between WorkbenchCanvasTabArea & Left Pane
import React, { createContext, useContext } from "react";
import type { DeliverableKind } from "../../../lib/validations/deliverables";
import type { DesignSystemEntryDto } from "../../../lib/validations/design-systems";
import type { CognitivePhase, FlowClosureSummary, StageSkinMode } from "../../sketch-polish/StageSkinToggleBar";

export interface DesignSystemShowcasePinInput {
  id: string;
  title: string;
  category: string;
  rationale: string;
  htmlSnippet?: string;
}

export interface ProjectLifecycleContextValue {
  projectId: string;
  capsuleId?: string;
  kind: DeliverableKind;
  stageSkin: StageSkinMode;
  cognitivePhase: CognitivePhase;
  flowClosureSummary: FlowClosureSummary;
  onChangeSkin: (skin: StageSkinMode) => void;
  onSelectPhase: (phase: CognitivePhase) => void;
  onEnterStyleStage?: () => void;
  onApproveV1: () => void;
  onOpenBrandStudio: () => void;
  onOpenHiddenSpecs: () => void;
  onOpenComponentGallery: () => void;
  onOpenVisualQc?: () => void;
  onOpenTournament?: () => void;
  onOpenPrepLab: () => void;
  onQuoteToChat?: (text: string) => void;
  onPreviewDesignSystemTokens?: (cssVars: Record<string, string>, label: string) => void;
  activeShowcaseEntry?: DesignSystemEntryDto | null;
  compareShowcaseEntries?: DesignSystemEntryDto[];
  onSelectShowcaseEntry?: (entry: DesignSystemEntryDto | null) => void;
  onToggleCompareEntry?: (entry: DesignSystemEntryDto) => void;
  onClearCompareEntries?: () => void;
  onPinShowcaseComponent?: (pin: DesignSystemShowcasePinInput) => void;
}

const ProjectLifecycleContext = createContext<ProjectLifecycleContextValue | null>(null);

export const ProjectLifecycleProvider: React.FC<{
  value: ProjectLifecycleContextValue;
  children: React.ReactNode;
}> = ({ value, children }) => (
  <ProjectLifecycleContext.Provider value={value}>{children}</ProjectLifecycleContext.Provider>
);

export function useProjectLifecycleContext(): ProjectLifecycleContextValue | null {
  return useContext(ProjectLifecycleContext);
}
