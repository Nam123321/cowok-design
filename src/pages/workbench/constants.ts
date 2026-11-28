// @story 04.1
import { WorkbenchNode, WorkbenchTransition } from "../../features/flow/store/flow-workbench-store";
import type { ChatSession } from "./types";

/** Active project IDs always hydrate from SQLite; empty string signals no project selected yet. */
export const DEFAULT_FLOW_PROJECT_ID = "";

export const CHAT_DEFAULT_WIDTH = 340;
export const CHAT_COLLAPSED_RAIL_WIDTH = 40;
export const CHAT_MIN_WIDTH = 220;
export const CHAT_MAX_WIDTH = 500;
export const SIDEBAR_WIDTH = 240;
export const MIN_SELECTION_LENGTH = 5;

export const NEW_NODE_BASE_X = 250;
export const NEW_NODE_BASE_Y = 180;
export const NEW_NODE_STEP_X = 160;
export const NEW_NODE_STEP_Y = 100;
export const MODULO_COLS = 3;
export const MODULO_ROWS = 2;

export const DEFAULT_INITIAL_NODES: WorkbenchNode[] = [];

export const DEFAULT_INITIAL_TRANSITIONS: WorkbenchTransition[] = [];

export type ProjectProvenance = "folder-backed" | "scratch";

export interface WorkbenchProject {
  id: string;
  name: string;
  isExpanded?: boolean;
  provenance?: ProjectProvenance;
  localPath?: string;
}

export const DEFAULT_PROJECTS: WorkbenchProject[] = [];

export const DEFAULT_SESSIONS: ChatSession[] = [];

export function getConditionLabel(edgeType: "main" | "branch" | "fallback" | "loopback"): string {
  if (edgeType === "branch") return "IF Condition";
  if (edgeType === "fallback") return "IF NOT";
  if (edgeType === "loopback") return "Loopback Retry";
  return "Next";
}
