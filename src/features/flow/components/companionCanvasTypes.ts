// @story 04.1, 05.1
// @implements AC-03, AC-04, AC-06, AC-09
import type React from "react";
import type { ConflictState, WorkbenchNode } from "../store/flow-workbench-types";
import type { FixtureVariant, ViewportPreset } from "../../../lib/validations/screen-fixture";
import type { useNodeProposalController } from "../../proposals/hooks/useNodeProposalController";
import type { StageWorkstreamMode } from "../utils/stage-capability";

export interface CanvasTabSpecBinding {
  projectId: string;
  tier: 1 | 2;
  specKey: string;
  capsuleId?: string;
  revision: number;
}

export interface CanvasTabItem {
  id: string;
  title: string;
  iconName: string;
  format: "dag" | "slide-cms" | "md" | "assets" | "code";
  defaultLens?: "userflow" | "slide-cms";
  filePath?: string;
  isClosable?: boolean;
  capsuleId?: string;
  deliverableKind?: "app" | "website" | "deck";
  deckId?: string;
  blueprintRelpath?: string;
  markdownContent?: string;
  assetUrl?: string;
  specBinding?: CanvasTabSpecBinding;
}

export interface CompanionCanvasTabProps {
  projectId?: string;
  activePortalKey?: string;
  projectTitle?: string;
  sessionId?: string;
  sessionEntryKind?: StageWorkstreamMode;
  activeTabId?: string;
  onTabChange?: (tabId: string, format: CanvasTabItem["format"]) => void;
  selectedNodeId?: string | null;
  onSelectNode?: (nodeId: string) => void;
  nodes?: WorkbenchNode[];
  transitions?: import("../store/flow-workbench-types").WorkbenchTransition[];
  isDraftDirty?: boolean;
  orphanCount?: number;
  conflictState?: ConflictState | null;
  ambiguityScore?: number;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  onDeployDraft?: () => void;
  onDiscardDraft?: () => void;
  onResolveConflict?: (choice: "keep_mine" | "take_agent" | "inspect_collisions") => void;
  onAttachRegionToChat?: (chipLabel: string) => void;
  onQuoteText?: (text: string) => void;
  onSelectNodeSubState?: (nodeId: string, subState: FixtureVariant) => void;
  onUpdateNodeViewport?: (nodeId: string, vp: ViewportPreset) => void;
  proposalController?: ReturnType<typeof useNodeProposalController>;
  stageSkin?: "sketch-paper" | "brand-color";
  sketchPolishBarNode?: React.ReactNode;
  onRegisterStageSkinSwap?: (fn: ((skin: "sketch-paper" | "brand-color", cssVars?: Record<string, string>) => void) | null) => void;
  onRegisterStageApplyHtml?: (fn: ((html: string) => void) | null) => void;
  onLockedRuleReceipt?: (notice: import("../../../lib/sketch-polish-occ-store").LockedRuleReceiptNotice) => void;
  onNavigateScreen?: (screenId: string) => void;
  onNavigatePluginInstall?: (installAction: string) => void;
  onActiveCapsuleIdChange?: (capsuleId: string | undefined) => void;
  children: React.ReactNode;
}

export interface CmsGuardActionsRef {
  flushAll: () => Promise<boolean>;
  discardAll: () => void;
  applyCustomHtml: (rawHtml: string) => Promise<{ ok: boolean; appliedHtml?: string }>;
}
