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

function fetchSnapshotSingleflight(projectId: string, portalKey?: string, sessionId?: string) {
  const cacheKey = `${projectId}::${sessionId || ""}::${portalKey || ""}`;
  const existing = inFlightSnapshotRequests.get(cacheKey);
  if (existing) return existing;
  const request = apiFlowWorkbench.getSnapshot(projectId, portalKey, sessionId).finally(() => {
    inFlightSnapshotRequests.delete(cacheKey);
  });
  inFlightSnapshotRequests.set(cacheKey, request);
  return request;
}

function useProjectStateInvalidationTick(
  resolvedProjectId: string | undefined,
  activeSessionId: string | undefined,
  hydratedScopeRef: React.MutableRefObject<string | null>
): number {
  const [invalidateTick, setInvalidateTick] = useState(0);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onInvalidated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ projectId?: string; sessionId?: string }>).detail;
      if (detail?.projectId && resolvedProjectId && detail.projectId !== resolvedProjectId) return;
      if (detail?.sessionId && activeSessionId && detail.sessionId !== activeSessionId) return;
      hydratedScopeRef.current = null;
      setInvalidateTick((n) => n + 1);
    };
    window.addEventListener("cowok:project-state-invalidated", onInvalidated);
    return () => window.removeEventListener("cowok:project-state-invalidated", onInvalidated);
  }, [activeSessionId, hydratedScopeRef, resolvedProjectId]);
  return invalidateTick;
}

function useRemoteProjectHydration(
  resolvedProjectId: string | undefined,
  activeSessionId: string | undefined,
  store: ReturnType<typeof createNewFlowWorkbenchStore>
): boolean {
  const hydratedScopeRef = useRef<string | null>(null);
  const lastResetScopeRef = useRef<string | null>(null);
  const [isFlowHydrated, setIsFlowHydrated] = useState(false);
  const invalidateTick = useProjectStateInvalidationTick(resolvedProjectId, activeSessionId, hydratedScopeRef);
  const scopeKey = `${resolvedProjectId ?? "standalone"}::${activeSessionId ?? ""}`;

  useEffect(() => {
    const scopeChanged = lastResetScopeRef.current !== null && lastResetScopeRef.current !== scopeKey;
    const firstStandalone = lastResetScopeRef.current === null && !resolvedProjectId;
    if (scopeChanged || firstStandalone) {
      store.resetToEmptyCanvas(resolvedProjectId ?? "", activeSessionId);
    }
    lastResetScopeRef.current = scopeKey;

    if (!resolvedProjectId || typeof window === "undefined" || typeof fetch !== "function") {
      hydratedScopeRef.current = scopeKey;
      store.setNetworkSyncEnabled(false, resolvedProjectId ?? "", activeSessionId);
      setIsFlowHydrated(true);
      return;
    }
    if (hydratedScopeRef.current === scopeKey && invalidateTick === 0) {
      setIsFlowHydrated(true);
      return;
    }

    let cancelled = false;
    setIsFlowHydrated(false);
    const snapState = store.getState();
    const sameScope =
      snapState.projectId === resolvedProjectId &&
      (snapState.sessionId ?? "") === (activeSessionId ?? "");
    const activePortal = !scopeChanged && sameScope ? snapState.activePortalKey : undefined;
    void fetchSnapshotSingleflight(resolvedProjectId, activePortal, activeSessionId)
      .then((remoteSnap) => {
        if (cancelled) return;
        hydratedScopeRef.current = scopeKey;
        store.setNetworkSyncEnabled(true, resolvedProjectId, activeSessionId);
        store.hydrateFromSnapshot(remoteSnap, true);
        if (!cancelled) setIsFlowHydrated(true);
      })
      .catch(() => {
        if (!cancelled) {
          hydratedScopeRef.current = scopeKey;
          store.setNetworkSyncEnabled(true, resolvedProjectId, activeSessionId);
          setIsFlowHydrated(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeSessionId, invalidateTick, resolvedProjectId, scopeKey, store]);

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
  const isStandaloneSession = Boolean(activeSession && !activeSession.projectId);
  const resolvedProjectId = isStandaloneSession
    ? undefined
    : (activeSession?.projectId || sessionManager.activeProjectId || initialProjectId);
  const splitter = useWorkbenchSplitter();
  const attachments = useWorkbenchAttachments(resolvedProjectId, sessionManager.activeSessionId);
  const graphHandlers = useWorkbenchGraphHandlers(store, state.nodes.length);
  const [isSidebarCollapsed, toggleSidebar] = useResponsiveSidebarCollapse();
  const [activeTabId, setActiveTabId] = useState("");

  useEffect(() => {
    setActiveTabId("");
  }, [resolvedProjectId, sessionManager.activeSessionId]);

  const isFlowHydrated = useRemoteProjectHydration(resolvedProjectId, sessionManager.activeSessionId, store);

  const metrics = useMemo(
    () => calculateGraphMetrics(state.nodes.map((n) => ({ id: n.id })), state.transitions.map((t) => ({ source: t.sourceNodeId, target: t.targetNodeId }))),
    [state.nodes, state.transitions]
  );

  return {
    store, state, settings, sessionManager, splitter, attachments, graphHandlers, metrics,
    activeSession, canvasProjectId: resolvedProjectId, isSidebarCollapsed, toggleSidebar, isChatCollapsed: splitter.isChatShortened,
    toggleChat: splitter.handleToggleShortenChat, activeTabId, setActiveTabId, isFlowHydrated,
  };
}
