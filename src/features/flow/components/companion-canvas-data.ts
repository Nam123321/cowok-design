// @story-04.1
// @implements AC-3
import { DEFAULT_FALLBACK_SLIDE_UID } from "../../../lib/validations/presentation";
import type { WorkbenchNode } from "../store/flow-workbench-types";
import type { CanvasTabItem } from "./CompanionCanvasTab";

export interface SlidePhaseItem {
  id: string;
  code: string;
  title: string;
  headline: string;
  subtitle: string;
  speakerNotes?: string;
  kpi1: number;
  kpi2: string;
  kpi3: string;
}

export interface ScreenPreviewData {
  eyebrow: string;
  headline: string;
  subtitle: string;
  amount: number;
  statusText: string;
  latency: string;
  actionTitle: string;
  ctaLabel: string;
  kpi1Label?: string;
  kpi1Display?: string;
  kpi2Label?: string;
  kpi3Label?: string;
  actionHint?: string;
}

export interface SynthPreviewLabels {
  kpiRoute?: string;
  kpiState?: string;
  kpiType?: string;
  actionHint?: string;
  ctaOpen?: string;
}

export const DEFAULT_TABS: CanvasTabItem[] = [
  {
    id: "tab-userflow",
    title: "app-flow.html",
    iconName: "globe",
    format: "dag",
    defaultLens: "userflow",
    filePath: "src/pages/app-flow.html",
    isClosable: false,
  },
  {
    id: "tab-slide",
    title: "presentation-deck.html",
    iconName: "layers",
    format: "slide-cms",
    defaultLens: "slide-cms",
    filePath: "presentations/presentation-deck.html",
    isClosable: true,
  },
  {
    id: "tab-prd",
    title: "DESIGN.md",
    iconName: "wiki",
    format: "md",
    filePath: "DESIGN.md",
    isClosable: true,
  },
  {
    id: "tab-code",
    title: "Screen.tsx",
    iconName: "code",
    format: "code",
    filePath: "src/components/Screen.tsx",
    isClosable: true,
  },
];

export const INITIAL_SLIDES: SlidePhaseItem[] = [
  {
    id: DEFAULT_FALLBACK_SLIDE_UID,
    code: "SLIDE 01 • OVERVIEW",
    title: "Project Overview",
    headline: "Presentation Workspace",
    subtitle: "Add or generate slides to build your presentation deck.",
    kpi1: 0,
    kpi2: "READY",
    kpi3: "16:9",
  },
  {
    id: "SLD-01ARZ3NDEKTSV4RRFFQ69G5FAW",
    code: "SLIDE 02 • ARCHITECTURE",
    title: "Structure & Flow",
    headline: "System & Screen Structure",
    subtitle: "Outline key screens, flows, and shared design tokens.",
    kpi1: 0,
    kpi2: "DRAFT",
    kpi3: "16:9",
  },
  {
    id: "SLD-01ARZ3NDEKTSV4RRFFQ69G5FAX",
    code: "SLIDE 03 • SUMMARY",
    title: "Next Steps",
    headline: "Review & Export",
    subtitle: "Review slides, capture notes, and export your deck.",
    kpi1: 0,
    kpi2: "DRAFT",
    kpi3: "16:9",
  },
];

export const EMPTY_SCREEN_PREVIEW: ScreenPreviewData = {
  eyebrow: "WORKSPACE • EMPTY STAGE",
  headline: "No Screen Selected",
  subtitle: "Select a screen node from the Userflow graph or add a screen to preview.",
  amount: 0,
  kpi1Label: "Route",
  kpi1Display: "/",
  kpi2Label: "Node Status",
  statusText: "IDLE",
  kpi3Label: "Node Type",
  latency: "SCREEN",
  actionTitle: "Workspace Ready",
  actionHint: "Select or create a screen node in the left pane to synthesize live preview.",
  ctaLabel: "Open /",
};

/**
 * @deprecated Neutral fallback map retained solely for legacy test imports.
 * `resolveScreenPreviewData` always synthesizes previews dynamically from `selectedNode`.
 */
export const SCREEN_PREVIEW_MAP: Record<string, ScreenPreviewData> = {
  "node-scr-01": EMPTY_SCREEN_PREVIEW,
  "node-scr-02": EMPTY_SCREEN_PREVIEW,
  "node-scr-02b": EMPTY_SCREEN_PREVIEW,
  "node-scr-03": EMPTY_SCREEN_PREVIEW,
};

export function synthesizeFallbackScreenPreview(
  node: Pick<WorkbenchNode, "screenKey" | "title" | "routePath" | "status" | "note" | "nodeType" | "activeSubState">,
  labels?: SynthPreviewLabels
): ScreenPreviewData {
  const route = node.routePath || "/";
  const subState = node.activeSubState || "DEFAULT";
  const nodeType = (node.nodeType || "screen").toUpperCase();
  const statusUpper = (node.status || "draft").toUpperCase();
  return {
    eyebrow: `${node.screenKey} • ${nodeType} (${route})`,
    headline: node.title,
    subtitle: node.note?.trim() || `${nodeType} • ${route} • ${subState}`,
    amount: 0,
    kpi1Label: labels?.kpiRoute || "Route",
    kpi1Display: route,
    kpi2Label: labels?.kpiState || "Node Status",
    statusText: `${statusUpper} • ${subState}`,
    kpi3Label: labels?.kpiType || "Node Type",
    latency: nodeType,
    actionTitle: `${node.title} (${node.screenKey})`,
    actionHint: node.note?.trim() || labels?.actionHint || "Synthesized live preview from WorkbenchNode metadata.",
    ctaLabel: `${labels?.ctaOpen || "Open"} ${route}`,
  };
}

export function resolveScreenPreviewData(
  selectedNode?: WorkbenchNode | null,
  selectedNodeId?: string | null,
  labels?: SynthPreviewLabels
): ScreenPreviewData {
  if (selectedNode) {
    return synthesizeFallbackScreenPreview(selectedNode, labels);
  }

  if (selectedNodeId) {
    return synthesizeFallbackScreenPreview(
      {
        screenKey: selectedNodeId,
        title: selectedNodeId,
        routePath: "/",
        status: "draft",
      },
      labels
    );
  }

  return {
    ...EMPTY_SCREEN_PREVIEW,
    kpi1Label: labels?.kpiRoute || EMPTY_SCREEN_PREVIEW.kpi1Label,
    kpi2Label: labels?.kpiState || EMPTY_SCREEN_PREVIEW.kpi2Label,
    kpi3Label: labels?.kpiType || EMPTY_SCREEN_PREVIEW.kpi3Label,
    actionHint: labels?.actionHint || EMPTY_SCREEN_PREVIEW.actionHint,
    ctaLabel: `${labels?.ctaOpen || "Open"} /`,
  };
}

export function createCanvasTabByKind(
  kind: "app-flow" | "slide-deck" | "md" | "assets" | "code",
  tabsCount: number,
  customTitle?: string
): CanvasTabItem {
  const id = `tab-${Date.now()}`;
  const presetMap: Record<string, Omit<CanvasTabItem, "id">> = {
    "app-flow": { title: customTitle || "app-flow.html", iconName: "globe", format: "dag", defaultLens: "userflow", isClosable: true },
    "slide-deck": { title: customTitle || "presentation-deck.html", iconName: "layers", format: "slide-cms", defaultLens: "slide-cms", isClosable: true },
    assets: { title: customTitle || "asset-preview.svg", iconName: "image", format: "assets", filePath: "src/assets/asset-preview.svg", isClosable: true },
    code: { title: customTitle || "Screen.tsx", iconName: "code", format: "code", isClosable: true },
    md: { title: customTitle || `spec-${tabsCount + 1}.md`, iconName: "wiki", format: "md", isClosable: true },
  };
  return { id, ...(presetMap[kind] || presetMap.md) };
}
