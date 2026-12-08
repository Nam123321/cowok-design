// @story-04.1, 04.5
// @implements AC-01, AC-03
import React, { useState, useEffect, useCallback, useRef } from "react";
import { apiWorkbenchPersistence } from "../../../api/workbench-persistence";
import { apiDeliverables } from "../../../api/deliverables";
import type { DeliverableCapsuleDto } from "../../../lib/validations/deliverables";
import { DEFAULT_TABS, createCanvasTabByKind } from "../components/companion-canvas-data";
import type { CanvasTabItem } from "../components/companionCanvasTypes";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TAB_SAVE_DEBOUNCE_MS = 400;

function isAbortErr(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

function serializeTabsState(tabs: CanvasTabItem[], activeTabId: string): string {
  return JSON.stringify({ tabs, activeTabId });
}

function buildTabFromCapsule(capsule: DeliverableCapsuleDto): CanvasTabItem {
  const isDeck = capsule.kind === "deck";
  return {
    id: `tab-cap-${capsule.id}`,
    title: capsule.htmlRelpath.split("/").pop() || `${capsule.slug}.html`,
    iconName: isDeck ? "layers" : "globe",
    format: isDeck ? "slide-cms" : "dag",
    defaultLens: isDeck ? "slide-cms" : "userflow",
    filePath: capsule.htmlRelpath,
    isClosable: true,
    capsuleId: capsule.id,
    deliverableKind: capsule.kind,
    deckId: capsule.deckId ?? undefined,
    blueprintRelpath: capsule.blueprintRelpath,
  };
}

function useLoadWorkspaceTabs(opts: {
  projectId: string | undefined;
  hydratedProjectRef: React.MutableRefObject<string | null>;
  lastSavedPayloadRef: React.MutableRefObject<string>;
  setTabs: React.Dispatch<React.SetStateAction<CanvasTabItem[]>>;
  setInternalActiveTabId: React.Dispatch<React.SetStateAction<string>>;
}) {
  const { projectId, hydratedProjectRef, lastSavedPayloadRef, setTabs, setInternalActiveTabId } = opts;
  useEffect(() => {
    const validProject = Boolean(projectId && UUID_RE.test(projectId));
    hydratedProjectRef.current = null;
    if (!validProject || !projectId) {
      lastSavedPayloadRef.current = serializeTabsState(DEFAULT_TABS, DEFAULT_TABS[0]!.id);
      return;
    }
    const controller = new AbortController();
    apiWorkbenchPersistence
      .getWorkspaceTabs(projectId)
      .then((res) => {
        if (controller.signal.aborted) return;
        const resolvedTabs = res.tabs.length > 0 ? res.tabs : DEFAULT_TABS;
        const hasActive = res.activeTabId && resolvedTabs.some((t) => t.id === res.activeTabId);
        const resolvedActiveId = hasActive ? res.activeTabId! : resolvedTabs[0]!.id;
        lastSavedPayloadRef.current = serializeTabsState(resolvedTabs, resolvedActiveId);
        hydratedProjectRef.current = projectId;
        setTabs(resolvedTabs);
        setInternalActiveTabId(resolvedActiveId);
      })
      .catch((err) => {
        if (controller.signal.aborted || isAbortErr(err)) return;
        lastSavedPayloadRef.current = serializeTabsState(DEFAULT_TABS, DEFAULT_TABS[0]!.id);
        hydratedProjectRef.current = projectId;
      });
    return () => controller.abort();
  }, [hydratedProjectRef, lastSavedPayloadRef, projectId, setInternalActiveTabId, setTabs]);
}

function useWorkspaceTabsPersistence(opts: {
  projectId: string | undefined;
  tabs: CanvasTabItem[];
  activeTabId: string;
  setTabs: React.Dispatch<React.SetStateAction<CanvasTabItem[]>>;
  setInternalActiveTabId: React.Dispatch<React.SetStateAction<string>>;
}) {
  const { projectId, tabs, activeTabId, setTabs, setInternalActiveTabId } = opts;
  const hydratedProjectRef = useRef<string | null>(null);
  const lastSavedPayloadRef = useRef<string>("");
  const lastSaveErrRef = useRef<string | null>(null);
  useLoadWorkspaceTabs({ projectId, hydratedProjectRef, lastSavedPayloadRef, setTabs, setInternalActiveTabId });

  useEffect(() => {
    if (!projectId || !UUID_RE.test(projectId) || hydratedProjectRef.current !== projectId) return;
    const serialized = serializeTabsState(tabs, activeTabId);
    if (serialized === lastSavedPayloadRef.current) return;
    const controller = new AbortController();
    const timerId = window.setTimeout(() => {
      if (controller.signal.aborted) return;
      apiWorkbenchPersistence
        .putWorkspaceTabs(projectId, { tabs, activeTabId })
        .then(() => { if (!controller.signal.aborted) lastSavedPayloadRef.current = serialized; })
        .catch((err) => { if (!controller.signal.aborted && !isAbortErr(err)) lastSaveErrRef.current = err instanceof Error ? err.message : "save-failed"; });
    }, TAB_SAVE_DEBOUNCE_MS);
    return () => { window.clearTimeout(timerId); controller.abort(); };
  }, [activeTabId, projectId, tabs]);
}

function useDeliverableListLoader(
  projectId: string | undefined,
  setCapsules: React.Dispatch<React.SetStateAction<DeliverableCapsuleDto[]>>
) {
  const loadErrRef = useRef<string | null>(null);
  useEffect(() => {
    if (!projectId || !UUID_RE.test(projectId)) {
      setCapsules([]);
      return;
    }
    let cancelled = false;
    apiDeliverables
      .listDeliverables(projectId)
      .then((res) => { if (!cancelled) setCapsules(res.capsules); })
      .catch((err) => { if (!cancelled && !isAbortErr(err)) loadErrRef.current = err instanceof Error ? err.message : "load-failed"; });
    return () => { cancelled = true; };
  }, [projectId, setCapsules]);
}

interface OpenDeliverableDetail {
  projectId?: string;
  capsule?: DeliverableCapsuleDto;
  kind?: "app" | "website" | "deck";
  title?: string;
}

function useOpenDeliverableTabListener(opts: {
  projectId: string | undefined;
  tabsLength: number;
  setCapsules: React.Dispatch<React.SetStateAction<DeliverableCapsuleDto[]>>;
  setTabs: React.Dispatch<React.SetStateAction<CanvasTabItem[]>>;
  handleTabSelect: (tabId: string, format: CanvasTabItem["format"]) => void;
}) {
  const { projectId, tabsLength, setCapsules, setTabs, handleTabSelect } = opts;
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onOpen = (ev: Event) => {
      const detail = (ev as CustomEvent<OpenDeliverableDetail>).detail;
      if (!detail || (detail.projectId && projectId && detail.projectId !== projectId)) return;
      if (detail.capsule) {
        const cap = detail.capsule;
        setCapsules((prev) => (prev.some((c) => c.id === cap.id) ? prev.map((c) => (c.id === cap.id ? cap : c)) : [...prev, cap]));
        const nextTab = buildTabFromCapsule(cap);
        setTabs((prev) => (prev.some((t) => t.id === nextTab.id || t.capsuleId === cap.id) ? prev : [...prev, nextTab]));
        handleTabSelect(nextTab.id, nextTab.format);
        return;
      }
      if (detail.kind) {
        const nextTab = createCanvasTabByKind(detail.kind === "deck" ? "slide-deck" : "app-flow", tabsLength, detail.title);
        nextTab.deliverableKind = detail.kind;
        setTabs((prev) => [...prev, nextTab]);
        handleTabSelect(nextTab.id, nextTab.format);
      }
    };
    window.addEventListener("cowok:open-deliverable-tab", onOpen);
    return () => window.removeEventListener("cowok:open-deliverable-tab", onOpen);
  }, [handleTabSelect, projectId, setCapsules, setTabs, tabsLength]);
}

function buildBlueprintTabItem(opts: {
  capsuleId?: string;
  title: string;
  blueprintRelpath?: string;
  markdownContent: string;
}): CanvasTabItem {
  const bpTabId = opts.capsuleId ? `tab-bp-${opts.capsuleId}` : `tab-bp-${opts.title.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
  return {
    id: bpTabId,
    title: `BLUEPRINT.md (${opts.title})`,
    iconName: "wiki",
    format: "md",
    filePath: opts.blueprintRelpath || "BLUEPRINT.md",
    isClosable: true,
    capsuleId: opts.capsuleId,
    blueprintRelpath: opts.blueprintRelpath,
    markdownContent: opts.markdownContent,
  };
}

function useTabLifecycleMutators(opts: {
  tabs: CanvasTabItem[];
  activeTab: CanvasTabItem;
  setTabs: React.Dispatch<React.SetStateAction<CanvasTabItem[]>>;
  setIsNewTabMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  handleTabSelect: (tabId: string, format: CanvasTabItem["format"]) => void;
}) {
  const { tabs, activeTab, setTabs, setIsNewTabMenuOpen, handleTabSelect } = opts;
  const openDeliverableBlueprintTab = useCallback((bpOpts: {
    capsuleId?: string; title: string; blueprintRelpath?: string; markdownContent: string;
  }) => {
    const bpTab = buildBlueprintTabItem(bpOpts);
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === bpTab.id);
      if (idx < 0) return [...prev, bpTab];
      const copy = [...prev];
      copy[idx] = { ...copy[idx]!, markdownContent: bpOpts.markdownContent };
      return copy;
    });
    handleTabSelect(bpTab.id, "md");
  }, [handleTabSelect, setTabs]);

  const handleCreateTab = (kind: "app-flow" | "slide-deck" | "md" | "assets" | "code", customTitle?: string) => {
    const newTab = createCanvasTabByKind(kind, tabs.length, customTitle);
    setTabs((prev) => [...prev, newTab]);
    setIsNewTabMenuOpen(false);
    handleTabSelect(newTab.id, newTab.format);
  };
  const handleClose = (e: React.MouseEvent, tabId: string) => {
    e.stopPropagation();
    if (tabs.length <= 1) return;
    const nextTabs = tabs.filter((item) => item.id !== tabId);
    setTabs(nextTabs);
    if (activeTab.id === tabId) handleTabSelect(nextTabs[0].id, nextTabs[0].format);
  };
  return { openDeliverableBlueprintTab, handleCreateTab, handleClose };
}

export function useTabNavigationState(
  propActiveTabId?: string,
  onTabChange?: (tabId: string, format: CanvasTabItem["format"]) => void,
  projectId?: string
) {
  const [tabs, setTabs] = useState<CanvasTabItem[]>(DEFAULT_TABS);
  const [capsules, setCapsules] = useState<DeliverableCapsuleDto[]>([]);
  const [internalActiveTabId, setInternalActiveTabId] = useState<string>("tab-userflow");
  const [isNewTabMenuOpen, setIsNewTabMenuOpen] = useState(false);
  const activeTab = tabs.find((item) => item.id === (propActiveTabId || internalActiveTabId)) || tabs[0];

  useWorkspaceTabsPersistence({ projectId, tabs, activeTabId: activeTab.id, setTabs, setInternalActiveTabId });
  useDeliverableListLoader(projectId, setCapsules);

  const handleTabSelect = useCallback((tabId: string, format: CanvasTabItem["format"]) => {
    setInternalActiveTabId(tabId);
    onTabChange?.(tabId, format);
  }, [onTabChange]);

  useOpenDeliverableTabListener({ projectId, tabsLength: tabs.length, setCapsules, setTabs, handleTabSelect });
  const mutators = useTabLifecycleMutators({ tabs, activeTab, setTabs, setIsNewTabMenuOpen, handleTabSelect });
  return { tabs, capsules, activeTab, isNewTabMenuOpen, setIsNewTabMenuOpen, handleTabSelect, ...mutators };
}
