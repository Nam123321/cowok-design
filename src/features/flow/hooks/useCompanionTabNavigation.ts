// @story-04.1, 04.5
// @implements AC-01, AC-03
import React, { useState, useEffect, useCallback, useRef } from "react";
import { apiWorkbenchPersistence } from "../../../api/workbench-persistence";
import { apiDeliverables } from "../../../api/deliverables";
import { registerOpenCanvasTabFiles } from "../../../components/workbench/FileMentionPopover";
import type { DeliverableCapsuleDto } from "../../../lib/validations/deliverables";
import {
  createCanvasTabByKind,
  INITIAL_MINIMAL_TABS,
  isLegacyDummySeedTabs,
} from "../components/companion-canvas-data";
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

function normalizeSessionId(sessionId?: string): string | undefined {
  const trimmed = sessionId?.trim();
  return trimmed ? trimmed : undefined;
}

function createInitialTabsForSession(sessionEntryKind?: "fe-dag" | "presentation"): CanvasTabItem[] {
  if (sessionEntryKind === "presentation") {
    return [createCanvasTabByKind("slide-deck", 0)];
  }
  return INITIAL_MINIMAL_TABS;
}

function filterCapsulesForSession(
  capsules: DeliverableCapsuleDto[],
  sessionId: string | undefined
): DeliverableCapsuleDto[] {
  if (!sessionId) return capsules;
  return capsules.filter((c) => c.sessionId === sessionId);
}

function useLoadWorkspaceTabs(opts: {
  projectId: string | undefined;
  sessionId: string | undefined;
  sessionEntryKind?: "fe-dag" | "presentation";
  hydratedScopeRef: React.MutableRefObject<string | null>;
  lastSavedPayloadRef: React.MutableRefObject<string>;
  setTabs: React.Dispatch<React.SetStateAction<CanvasTabItem[]>>;
  setInternalActiveTabId: React.Dispatch<React.SetStateAction<string>>;
  onHydratedActiveTab?: (tabId: string, format: CanvasTabItem["format"]) => void;
}) {
  const { projectId, sessionId, sessionEntryKind, hydratedScopeRef, lastSavedPayloadRef, setTabs, setInternalActiveTabId, onHydratedActiveTab } = opts;
  const onHydratedActiveTabRef = useRef(onHydratedActiveTab);
  onHydratedActiveTabRef.current = onHydratedActiveTab;
  useEffect(() => {
    const validProject = Boolean(projectId && UUID_RE.test(projectId));
    const cleanSid = normalizeSessionId(sessionId);
    const scopeKey = `${validProject && projectId ? projectId : "standalone"}::${cleanSid ?? ""}`;
    const fallbackTabs = createInitialTabsForSession(sessionEntryKind);
    const fallbackActiveId = fallbackTabs[0]?.id ?? "";
    hydratedScopeRef.current = null;
    lastSavedPayloadRef.current = serializeTabsState(fallbackTabs, fallbackActiveId);
    setTabs(fallbackTabs);
    setInternalActiveTabId(fallbackActiveId);

    if ((!validProject || !projectId) && !cleanSid) {
      return;
    }

    const controller = new AbortController();
    const tabsRequest =
      validProject && projectId
        ? (cleanSid
            ? apiWorkbenchPersistence.getWorkspaceTabs(projectId, cleanSid)
            : apiWorkbenchPersistence.getWorkspaceTabs(projectId)
          ).catch(() => ({ tabs: [], activeTabId: undefined }))
        : apiWorkbenchPersistence.getSessionCanvasTabs(cleanSid!).catch(() => ({ tabs: [], activeTabId: undefined }));
    const capsulesRequest =
      validProject && projectId
        ? apiDeliverables.listDeliverables(projectId).catch(() => ({ capsules: [] as DeliverableCapsuleDto[] }))
        : Promise.resolve({ capsules: [] as DeliverableCapsuleDto[] });

    Promise.all([tabsRequest, capsulesRequest])
      .then(([res, delivRes]) => {
        if (controller.signal.aborted) return;
        const capsuleTabs = filterCapsulesForSession(delivRes.capsules ?? [], cleanSid).map(buildTabFromCapsule);
        const legacyDummySeed = res.tabs.length > 0 && isLegacyDummySeedTabs(res.tabs);
        const savedTabs = legacyDummySeed ? [] : res.tabs;
        const rev = "revision" in res && typeof res.revision === "number" ? res.revision : 0;
        const explicitlyClearedTabs = !legacyDummySeed && rev > 0 && savedTabs.length === 0;
        const resolvedTabs = explicitlyClearedTabs
          ? []
          : savedTabs.length > 0
            ? savedTabs
            : capsuleTabs.length > 0
              ? capsuleTabs
              : fallbackTabs;
        const hasActive =
          !legacyDummySeed &&
          Boolean(res.activeTabId && resolvedTabs.some((t) => t.id === res.activeTabId));
        const resolvedActiveId = resolvedTabs.length === 0 ? "" : hasActive ? res.activeTabId! : resolvedTabs[0]!.id;
        const resolvedActiveTab = resolvedTabs.find((t) => t.id === resolvedActiveId);
        lastSavedPayloadRef.current = serializeTabsState(resolvedTabs, resolvedActiveId);
        hydratedScopeRef.current = scopeKey;
        setTabs(resolvedTabs);
        setInternalActiveTabId(resolvedActiveId);
        onHydratedActiveTabRef.current?.(resolvedActiveId, resolvedActiveTab?.format ?? "dag");
        if (legacyDummySeed) {
          const savePromise =
            validProject && projectId
              ? cleanSid
                ? apiWorkbenchPersistence.putWorkspaceTabs(projectId, { tabs: resolvedTabs, activeTabId: resolvedActiveId }, cleanSid)
                : apiWorkbenchPersistence.putWorkspaceTabs(projectId, { tabs: resolvedTabs, activeTabId: resolvedActiveId })
              : cleanSid
                ? apiWorkbenchPersistence.putSessionCanvasTabs(cleanSid, { tabs: resolvedTabs, activeTabId: resolvedActiveId })
                : Promise.resolve();
          savePromise.catch(() => {});
        }
      })
      .catch((err) => {
        if (controller.signal.aborted || isAbortErr(err)) return;
        lastSavedPayloadRef.current = serializeTabsState(fallbackTabs, fallbackActiveId);
        hydratedScopeRef.current = scopeKey;
      });
    return () => controller.abort();
  }, [hydratedScopeRef, lastSavedPayloadRef, projectId, sessionEntryKind, sessionId, setInternalActiveTabId, setTabs]);
}

function useWorkspaceTabsPersistence(opts: {
  projectId: string | undefined;
  sessionId: string | undefined;
  sessionEntryKind?: "fe-dag" | "presentation";
  tabs: CanvasTabItem[];
  activeTabId: string;
  setTabs: React.Dispatch<React.SetStateAction<CanvasTabItem[]>>;
  setInternalActiveTabId: React.Dispatch<React.SetStateAction<string>>;
  onHydratedActiveTab?: (tabId: string, format: CanvasTabItem["format"]) => void;
}) {
  const { projectId, sessionId, sessionEntryKind, tabs, activeTabId, setTabs, setInternalActiveTabId, onHydratedActiveTab } = opts;
  const hydratedScopeRef = useRef<string | null>(null);
  const lastSavedPayloadRef = useRef<string>("");
  const lastSaveErrRef = useRef<string | null>(null);
  const validProject = Boolean(projectId && UUID_RE.test(projectId));
  const cleanSid = normalizeSessionId(sessionId);
  const scopeKey = `${validProject && projectId ? projectId : "standalone"}::${cleanSid ?? ""}`;
  useLoadWorkspaceTabs({ projectId, sessionId: cleanSid, sessionEntryKind, hydratedScopeRef, lastSavedPayloadRef, setTabs, setInternalActiveTabId, onHydratedActiveTab });

  useEffect(() => {
    if ((!validProject || !projectId) && !cleanSid) return;
    if (hydratedScopeRef.current !== scopeKey) return;
    const serialized = serializeTabsState(tabs, activeTabId);
    if (serialized === lastSavedPayloadRef.current) return;
    const controller = new AbortController();
    const timerId = window.setTimeout(() => {
      if (controller.signal.aborted) return;
      const saveReq =
        validProject && projectId
          ? cleanSid
            ? apiWorkbenchPersistence.putWorkspaceTabs(projectId, { tabs, activeTabId }, cleanSid)
            : apiWorkbenchPersistence.putWorkspaceTabs(projectId, { tabs, activeTabId })
          : apiWorkbenchPersistence.putSessionCanvasTabs(cleanSid!, { tabs, activeTabId });
      saveReq
        .then(() => { if (!controller.signal.aborted) lastSavedPayloadRef.current = serialized; })
        .catch((err) => { if (!controller.signal.aborted && !isAbortErr(err)) lastSaveErrRef.current = err instanceof Error ? err.message : "save-failed"; });
    }, TAB_SAVE_DEBOUNCE_MS);
    return () => { window.clearTimeout(timerId); controller.abort(); };
  }, [activeTabId, cleanSid, projectId, scopeKey, tabs, validProject]);
}

function useDeliverableListLoader(
  projectId: string | undefined,
  sessionId: string | undefined,
  setCapsules: React.Dispatch<React.SetStateAction<DeliverableCapsuleDto[]>>
) {
  const loadErrRef = useRef<string | null>(null);
  useEffect(() => {
    setCapsules([]);
    if (!projectId || !UUID_RE.test(projectId)) {
      return;
    }
    const cleanSid = normalizeSessionId(sessionId);
    let cancelled = false;
    apiDeliverables
      .listDeliverables(projectId)
      .then((res) => { if (!cancelled) setCapsules(filterCapsulesForSession(res.capsules, cleanSid)); })
      .catch((err) => { if (!cancelled && !isAbortErr(err)) loadErrRef.current = err instanceof Error ? err.message : "load-failed"; });
    return () => { cancelled = true; };
  }, [projectId, sessionId, setCapsules]);
}

interface OpenDeliverableDetail {
  projectId?: string;
  sessionId?: string;
  capsule?: DeliverableCapsuleDto;
  kind?: "app" | "website" | "deck";
  title?: string;
}

export interface OpenCanvasFileTabDetail {
  projectId?: string;
  sessionId?: string;
  tabId: string;
  title: string;
  format: "md" | "assets" | "code";
  filePath?: string;
  markdownContent?: string;
  assetUrl?: string;
  specBinding?: CanvasTabItem["specBinding"];
}

function useOpenCanvasFileTabListener(opts: {
  projectId: string | undefined;
  sessionId: string | undefined;
  setTabs: React.Dispatch<React.SetStateAction<CanvasTabItem[]>>;
  handleTabSelect: (tabId: string, format: CanvasTabItem["format"]) => void;
}) {
  const { projectId, sessionId, setTabs, handleTabSelect } = opts;
  useEffect(() => {
    if (typeof window === "undefined") return;
    const cleanSid = normalizeSessionId(sessionId);
    const onOpenFile = (ev: Event) => {
      const d = (ev as CustomEvent<OpenCanvasFileTabDetail>).detail;
      if (!d?.tabId) return;
      if (d.projectId && d.projectId !== projectId) return;
      if (d.sessionId && cleanSid && d.sessionId !== cleanSid) return;
      const iconName = d.format === "assets" ? "sparkles" : d.format === "code" ? "code" : "wiki";
      const nextTab: CanvasTabItem = {
        id: d.tabId,
        title: d.title,
        iconName,
        format: d.format,
        filePath: d.filePath || d.title,
        isClosable: true,
        ...(d.markdownContent !== undefined ? { markdownContent: d.markdownContent } : {}),
        ...(d.assetUrl !== undefined ? { assetUrl: d.assetUrl } : {}),
        ...(d.specBinding !== undefined ? { specBinding: d.specBinding } : {}),
      };
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === nextTab.id);
        if (idx < 0) return [...prev, nextTab];
        const copy = [...prev];
        copy[idx] = { ...copy[idx]!, ...nextTab };
        return copy;
      });
      handleTabSelect(nextTab.id, nextTab.format);
    };
    window.addEventListener("cowok:open-canvas-file-tab", onOpenFile);
    return () => window.removeEventListener("cowok:open-canvas-file-tab", onOpenFile);
  }, [handleTabSelect, projectId, sessionId, setTabs]);
}

function useOpenDeliverableTabListener(opts: {
  projectId: string | undefined;
  sessionId: string | undefined;
  tabsLength: number;
  setCapsules: React.Dispatch<React.SetStateAction<DeliverableCapsuleDto[]>>;
  setTabs: React.Dispatch<React.SetStateAction<CanvasTabItem[]>>;
  handleTabSelect: (tabId: string, format: CanvasTabItem["format"]) => void;
}) {
  const { projectId, sessionId, tabsLength, setCapsules, setTabs, handleTabSelect } = opts;
  useEffect(() => {
    if (typeof window === "undefined") return;
    const cleanSid = normalizeSessionId(sessionId);
    const onOpen = (ev: Event) => {
      const detail = (ev as CustomEvent<OpenDeliverableDetail>).detail;
      if (!detail) return;
      if (detail.projectId && detail.projectId !== projectId) return;
      if (detail.sessionId && cleanSid && detail.sessionId !== cleanSid) return;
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
  }, [handleTabSelect, projectId, sessionId, setCapsules, setTabs, tabsLength]);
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

  const openCapsuleTab = useCallback(
    (capsule: DeliverableCapsuleDto) => {
      const nextTab = buildTabFromCapsule(capsule);
      setTabs((prev) => (prev.some((t) => t.id === nextTab.id || t.capsuleId === capsule.id) ? prev : [...prev, nextTab]));
      setIsNewTabMenuOpen(false);
      handleTabSelect(nextTab.id, nextTab.format);
    },
    [handleTabSelect, setIsNewTabMenuOpen, setTabs]
  );

  const openSpecTab = useCallback(
    (specKey: string, title: string, markdownContent: string) => {
      const tabId = `tab-spec-${specKey.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
      const nextTab: CanvasTabItem = {
        id: tabId,
        title,
        iconName: "wiki",
        format: "md",
        filePath: specKey,
        isClosable: true,
        markdownContent,
      };
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === tabId);
        if (idx < 0) return [...prev, nextTab];
        const copy = [...prev];
        copy[idx] = { ...copy[idx]!, markdownContent };
        return copy;
      });
      setIsNewTabMenuOpen(false);
      handleTabSelect(tabId, "md");
    },
    [handleTabSelect, setIsNewTabMenuOpen, setTabs]
  );

  const updateTabMarkdown = useCallback(
    (tabId: string, nextMarkdown: string, nextRevision?: number) => {
      setTabs((prev) =>
        prev.map((t) => {
          if (t.id !== tabId) return t;
          const nextBinding =
            t.specBinding && typeof nextRevision === "number"
              ? { ...t.specBinding, revision: nextRevision }
              : t.specBinding;
          return { ...t, markdownContent: nextMarkdown, ...(nextBinding ? { specBinding: nextBinding } : {}) };
        })
      );
    },
    [setTabs]
  );

  const handleCreateTab = (kind: "app-flow" | "slide-deck" | "md" | "assets" | "code", customTitle?: string) => {
    const newTab = createCanvasTabByKind(kind, tabs.length, customTitle);
    setTabs((prev) => [...prev, newTab]);
    setIsNewTabMenuOpen(false);
    handleTabSelect(newTab.id, newTab.format);
  };
  const handleClose = (e: React.MouseEvent, tabId: string) => {
    e.stopPropagation();
    const nextTabs = tabs.filter((item) => item.id !== tabId);
    setTabs(nextTabs);
    if (nextTabs.length === 0) {
      handleTabSelect("", "dag");
      return;
    }
    if (activeTab.id === tabId) handleTabSelect(nextTabs[0]!.id, nextTabs[0]!.format);
  };
  return { openDeliverableBlueprintTab, openCapsuleTab, openSpecTab, updateTabMarkdown, handleCreateTab, handleClose };
}

const EMPTY_SENTINEL_TAB: CanvasTabItem = {
  id: "",
  title: "",
  iconName: "globe",
  format: "dag",
  defaultLens: "userflow",
  filePath: "",
  isClosable: true,
};

export function useTabNavigationState(
  propActiveTabId?: string,
  onTabChange?: (tabId: string, format: CanvasTabItem["format"]) => void,
  projectId?: string,
  sessionId?: string,
  sessionEntryKind?: "fe-dag" | "presentation"
) {
  const [tabs, setTabs] = useState<CanvasTabItem[]>(() => createInitialTabsForSession(sessionEntryKind));
  const [capsules, setCapsules] = useState<DeliverableCapsuleDto[]>([]);
  const [internalActiveTabId, setInternalActiveTabId] = useState<string>(() => createInitialTabsForSession(sessionEntryKind)[0]?.id ?? "tab-userflow");
  const [isNewTabMenuOpen, setIsNewTabMenuOpen] = useState(false);
  const activeTab = tabs.find((item) => item.id === (propActiveTabId || internalActiveTabId)) || tabs[0] || EMPTY_SENTINEL_TAB;

  useWorkspaceTabsPersistence({ projectId, sessionId, sessionEntryKind, tabs, activeTabId: activeTab.id, setTabs, setInternalActiveTabId, onHydratedActiveTab: onTabChange });
  useDeliverableListLoader(projectId, sessionId, setCapsules);

  useEffect(() => {
    registerOpenCanvasTabFiles(tabs);
  }, [tabs]);

  const handleTabSelect = useCallback((tabId: string, format: CanvasTabItem["format"]) => {
    setInternalActiveTabId(tabId);
    onTabChange?.(tabId, format);
  }, [onTabChange]);

  useOpenDeliverableTabListener({ projectId, sessionId, tabsLength: tabs.length, setCapsules, setTabs, handleTabSelect });
  useOpenCanvasFileTabListener({ projectId, sessionId, setTabs, handleTabSelect });
  const mutators = useTabLifecycleMutators({ tabs, activeTab, setTabs, setIsNewTabMenuOpen, handleTabSelect });
  return { tabs, capsules, activeTab, isNewTabMenuOpen, setIsNewTabMenuOpen, handleTabSelect, ...mutators };
}
