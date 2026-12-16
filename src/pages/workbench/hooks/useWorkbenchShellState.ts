// @story 04.1
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { apiFlowWorkbench } from "../../../api/flow-workbench";
import {
  createNewFlowWorkbenchStore,
  FlowWorkbenchState,
  WorkbenchNode,
  WorkbenchTransition,
} from "../../../features/flow/store/flow-workbench-store";
import { calculateGraphMetrics } from "../../../features/flow/utils/graph-analysis";
import {
  DEFAULT_FLOW_PROJECT_ID,
  DEFAULT_INITIAL_NODES,
  DEFAULT_INITIAL_TRANSITIONS,
} from "../constants";
import { useWorkbenchAttachments } from "./useWorkbenchAttachments";
import { useWorkbenchGraphHandlers } from "./useWorkbenchGraphHandlers";
import { useWorkbenchProjectsAndSessions, useWorkbenchSettings } from "./useWorkbenchSessionSettings";
import { useWorkbenchSplitter } from "./useWorkbenchSplitter";

export { useWorkbenchProjectsAndSessions, useWorkbenchSettings };

// @transient-algorithm singleflight in-flight GET promise deduplication map
const inFlightSnapshotRequests = new Map<string, ReturnType<typeof apiFlowWorkbench.getSnapshot>>();

function fetchSnapshotSingleflight(projectId: string, portalKey?: string) {
  const cacheKey = `${projectId}::${portalKey || ""}`;
  const existing = inFlightSnapshotRequests.get(cacheKey);
  if (existing) return existing;
  const request = apiFlowWorkbench.getSnapshot(projectId, portalKey).finally(() => {
    inFlightSnapshotRequests.delete(cacheKey);
  });
  inFlightSnapshotRequests.set(cacheKey, request);
  return request;
}

function useProjectStateInvalidationTick(resolvedProjectId: string, hydratedProjectRef: React.MutableRefObject<string | null>): number {
  const [invalidateTick, setInvalidateTick] = useState(0);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onInvalidated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ projectId?: string }>).detail;
      if (detail?.projectId && detail.projectId !== resolvedProjectId) return;
      hydratedProjectRef.current = null;
      setInvalidateTick((n) => n + 1);
    };
    window.addEventListener("cowok:project-state-invalidated", onInvalidated);
    return () => window.removeEventListener("cowok:project-state-invalidated", onInvalidated);
  }, [hydratedProjectRef, resolvedProjectId]);
  return invalidateTick;
}

function useRemoteProjectHydration(
  resolvedProjectId: string,
  store: ReturnType<typeof createNewFlowWorkbenchStore>
): boolean {
  const hydratedProjectRef = useRef<string | null>(null);
  const [isFlowHydrated, setIsFlowHydrated] = useState(false);
  const invalidateTick = useProjectStateInvalidationTick(resolvedProjectId, hydratedProjectRef);

  useEffect(() => {
    if (!resolvedProjectId || typeof window === "undefined" || typeof fetch !== "function") {
      setIsFlowHydrated(true);
      return;
    }
    if (hydratedProjectRef.current === resolvedProjectId && invalidateTick === 0) {
      setIsFlowHydrated(true);
      return;
    }

    let cancelled = false;
    setIsFlowHydrated(false);
    const snapState = store.getState();
    const activePortal =
      snapState.projectId === resolvedProjectId ? snapState.activePortalKey : undefined;
    void fetchSnapshotSingleflight(resolvedProjectId, activePortal)
      .then((remoteSnap) => {
        if (cancelled) return;
        hydratedProjectRef.current = resolvedProjectId;
        store.setNetworkSyncEnabled(true, resolvedProjectId);
        store.hydrateFromSnapshot(remoteSnap, true);
        if (!cancelled) setIsFlowHydrated(true);
      })
      .catch(() => {
        if (!cancelled) {
          hydratedProjectRef.current = resolvedProjectId;
          setIsFlowHydrated(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [invalidateTick, resolvedProjectId, store]);

  return isFlowHydrated;
}

function useResponsiveSidebarCollapse(): [boolean, () => void] {
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const isSidebarRef = useRef(isSidebarCollapsed);
  isSidebarRef.current = isSidebarCollapsed;
  const wasOpenBeforeInlineRef = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleResize = () => {
      if (window.innerWidth < 1024) {
        wasOpenBeforeInlineRef.current = false;
        setIsSidebarCollapsed(true);
      }
    };
    const handleInlineFallback = (ev: Event) => {
      const open = Boolean((ev as CustomEvent<{ open?: boolean }>).detail?.open);
      if (open && !isSidebarRef.current) {
        wasOpenBeforeInlineRef.current = true;
        setIsSidebarCollapsed(true);
      } else if (!open && wasOpenBeforeInlineRef.current) {
        wasOpenBeforeInlineRef.current = false;
        if (window.innerWidth >= 1024) setIsSidebarCollapsed(false);
      }
    };
    handleResize();
    window.addEventListener("resize", handleResize);
    window.addEventListener("cowok:presenter-inline-fallback", handleInlineFallback);
    return () => {
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("cowok:presenter-inline-fallback", handleInlineFallback);
    };
  }, []);
  const toggleSidebar = useCallback(() => {
    wasOpenBeforeInlineRef.current = false;
    setIsSidebarCollapsed((prev) => !prev);
  }, []);
  return [isSidebarCollapsed, toggleSidebar];
}

export function useWorkbenchShellState(
  initialNodes: WorkbenchNode[] = DEFAULT_INITIAL_NODES,
  initialTransitions: WorkbenchTransition[] = DEFAULT_INITIAL_TRANSITIONS,
  initialProjectId: string = DEFAULT_FLOW_PROJECT_ID
) {
  const store = useMemo(
    () => createNewFlowWorkbenchStore(initialNodes, initialTransitions, { projectId: initialProjectId, enableNetworkLayoutSync: false }),
    [initialNodes, initialTransitions, initialProjectId]
  );
  const state: FlowWorkbenchState = useSyncExternalStore(store.subscribe, store.getState);
  const settings = useWorkbenchSettings();
  const sessionManager = useWorkbenchProjectsAndSessions();
  const activeSession = useMemo(
    () => sessionManager.sessions.find((s) => s.id === sessionManager.activeSessionId),
    [sessionManager.sessions, sessionManager.activeSessionId]
  );
  const resolvedProjectId = activeSession?.projectId || sessionManager.activeProjectId || initialProjectId;
  const splitter = useWorkbenchSplitter();
  const attachments = useWorkbenchAttachments(resolvedProjectId);
  const graphHandlers = useWorkbenchGraphHandlers(store, state.nodes.length);
  const [isSidebarCollapsed, toggleSidebar] = useResponsiveSidebarCollapse();
  const [activeTabId, setActiveTabId] = useState("tab-userflow");

  const isFlowHydrated = useRemoteProjectHydration(resolvedProjectId, store);

  const metrics = useMemo(
    () => calculateGraphMetrics(state.nodes.map((n) => ({ id: n.id })), state.transitions.map((t) => ({ source: t.sourceNodeId, target: t.targetNodeId }))),
    [state.nodes, state.transitions]
  );

  return {
    store, state, settings, sessionManager, splitter, attachments, graphHandlers, metrics,
    activeSession, isSidebarCollapsed, toggleSidebar, isChatCollapsed: splitter.isChatShortened,
    toggleChat: splitter.handleToggleShortenChat, activeTabId, setActiveTabId, isFlowHydrated,
  };
}
