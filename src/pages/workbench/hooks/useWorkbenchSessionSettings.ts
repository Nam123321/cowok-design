// @story 04.1, 04.2
// @implements AC-03, AC-04
import { useCallback, useEffect, useRef, useState } from "react";
import { apiHarnessDaemon } from "../../../api/harness-daemon";
import { apiWorkbenchPersistence } from "../../../api/workbench-persistence";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type { ProjectDto } from "../../../lib/validations/harness-daemon";
import type { WorkbenchProject } from "../constants";
import type { ChatSession } from "../types";
import {
  isUuidSessionId,
  loadStandaloneSessionsFromSqlite,
} from "./usePinnedSessionsStorage";
import {
  collectFetchedProjectSessions,
  extractDaemonErrorMessage,
  mapDtoToWorkbenchProject,
  resolveValidatedActiveProjectId,
  toPlaceholderTrashedDto,
  useProjectTrashAndBrowse,
  type WorkbenchToastState,
  writeActiveProjectHint,
} from "./useProjectTrashAndBrowse";
import {
  useLaunchpadEventSync,
  useProjectCreationActions,
} from "./useWorkbenchProjectCreation";
export {
  WORKBENCH_SETTINGS_STORAGE_KEY,
  loadPersistedSettings,
  savePersistedSettings,
  useWorkbenchSettings,
} from "./useWorkbenchSettingsStorage";

export function resolveTargetProjectId(projectId?: string | null): string | null {
  if (projectId && projectId.trim().length > 0) return projectId.trim();
  if (typeof window !== "undefined") {
    const bootstrapDefault = window.__COWOK_BOOTSTRAP__?.defaultProjectId;
    if (bootstrapDefault && bootstrapDefault.trim().length > 0) return bootstrapDefault.trim();
    const stored =
      window.localStorage.getItem("cowok:active-project-id") ||
      window.localStorage.getItem("cowok.activeProjectId");
    if (stored && stored.trim().length > 0) return stored.trim();
  }
  return null;
}

function isGenuineStandaloneSession(s: ChatSession): boolean {
  return !s.projectId || s.projectId === "general" || s.projectId === "standalone";
}

interface SessionCrudDeps {
  projectsRef: React.MutableRefObject<WorkbenchProject[]>;
  sessionsRef: React.MutableRefObject<ChatSession[]>;
  activeSessionIdRef: React.MutableRefObject<string>;
  activeProjectIdRef: React.MutableRefObject<string>;
  setActiveSessionIdState: React.Dispatch<React.SetStateAction<string>>;
  setActiveProjectId: React.Dispatch<React.SetStateAction<string>>;
  setSessions: React.Dispatch<React.SetStateAction<ChatSession[]>>;
  setProjects: React.Dispatch<React.SetStateAction<WorkbenchProject[]>>;
  showToast: (next: WorkbenchToastState) => void;
  addTrashedProject: (proj: ProjectDto) => void;
  t: (key: string, fallback: string) => string;
}

function executeProjectDelete(id: string, deps: SessionCrudDeps, notifyErr: (err: unknown) => void) {
  const { projectsRef, sessionsRef, activeProjectIdRef, activeSessionIdRef, setProjects, setSessions, setActiveProjectId, setActiveSessionIdState, addTrashedProject, showToast, t } = deps;
  const prevProjects = projectsRef.current;
  const prevSessions = sessionsRef.current;
  const prevActProj = activeProjectIdRef.current;
  const prevActSess = activeSessionIdRef.current;
  const removed = prevProjects.find((p) => p.id === id);
  const nextProjs = prevProjects.filter((p) => p.id !== id);
  const nextSessions = prevSessions.filter((s) => s.projectId !== id);
  setProjects(nextProjs);
  setSessions(nextSessions);
  if (prevActProj === id) {
    const nextProjId = nextProjs[0]?.id || "";
    setActiveProjectId(nextProjId);
    setActiveSessionIdState(nextSessions.find((s) => s.projectId === nextProjId)?.id ?? nextSessions[0]?.id ?? "");
  }
  void apiHarnessDaemon.deleteProject(id).then((res) => {
    if (removed) addTrashedProject(toPlaceholderTrashedDto(removed, res.trash_deleted_at || Date.now()));
    showToast({ kind: "warning", message: `${t("workbench.projectDeletedToast", "Đã chuyển dự án vào Thùng rác")}: ${removed?.name || id}`, undoProjectId: id });
  }).catch((err) => {
    setProjects(prevProjects);
    setSessions(prevSessions);
    setActiveProjectId(prevActProj);
    setActiveSessionIdState(prevActSess);
    notifyErr(err);
  });
}

function useSessionRenameDeleteActions(deps: SessionCrudDeps, notifyErr: (err: unknown) => void) {
  const { sessionsRef, activeSessionIdRef, setActiveSessionIdState, setSessions } = deps;
  const handleTogglePinSession = useCallback((id: string) => {
    const target = sessionsRef.current.find((s) => s.id === id);
    if (!target) return;
    const prevPinned = Boolean(target.isPinned);
    const nextPinned = !prevPinned;
    setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, isPinned: nextPinned } : s)));
    if (!isUuidSessionId(id)) return;
    void apiWorkbenchPersistence.patchChatSession(id, { isPinned: nextPinned }).catch((err) => {
      setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, isPinned: prevPinned } : s)));
      notifyErr(err);
    });
  }, [notifyErr, sessionsRef, setSessions]);

  const handleRenameSession = useCallback((id: string, title: string) => {
    const trimmed = title.trim();
    if (!trimmed) return;
    const target = sessionsRef.current.find((s) => s.id === id);
    const prevTitle = target?.title;
    setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, title: trimmed } : s)));
    if (!isUuidSessionId(id)) return;
    const req = target?.projectId
      ? apiHarnessDaemon.updateSession(target.projectId, id, { title: trimmed })
      : apiWorkbenchPersistence.patchChatSession(id, { title: trimmed });
    void req.catch((err) => {
      if (prevTitle !== undefined) setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, title: prevTitle } : s)));
      notifyErr(err);
    });
  }, [notifyErr, sessionsRef, setSessions]);

  const handleDeleteSession = useCallback((id: string) => {
    const prev = sessionsRef.current;
    const prevAct = activeSessionIdRef.current;
    const target = prev.find((s) => s.id === id);
    const remaining = prev.filter((s) => s.id !== id);
    setSessions(remaining);
    if (prevAct === id) setActiveSessionIdState(remaining[0]?.id ?? "");
    if (!isUuidSessionId(id)) return;
    const req = target?.projectId
      ? apiHarnessDaemon.deleteSession(target.projectId, id)
      : apiWorkbenchPersistence.deleteChatSession(id);
    void req.catch((err) => {
      setSessions(prev);
      setActiveSessionIdState(prevAct);
      notifyErr(err);
    });
  }, [activeSessionIdRef, notifyErr, sessionsRef, setActiveSessionIdState, setSessions]);

  return { handleTogglePinSession, handleRenameSession, handleDeleteSession };
}

const ARCHIVED_PROJECTS_STORAGE_KEY = "cowok:archived-projects:v1";
const ARCHIVED_SESSIONS_STORAGE_KEY = "cowok:archived-sessions:v1";

function loadArchivedIdSet(storageKey: string): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(storageKey);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function saveArchivedIdSet(storageKey: string, ids: string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(ids));
  } catch {
    // ignore storage quota errors
  }
}

function useSessionCrudActions(deps: SessionCrudDeps) {
  const { projectsRef, setProjects, showToast, t } = deps;
  const notifyErr = useCallback((err: unknown) => {
    showToast({ kind: "danger", message: extractDaemonErrorMessage(err, t("workbench.daemonActionError", "Lỗi đồng bộ Daemon SQLite V7")) });
  }, [showToast, t]);

  const sessionActions = useSessionRenameDeleteActions(deps, notifyErr);

  const handleRenameProject = useCallback((id: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const prevName = projectsRef.current.find((p) => p.id === id)?.name;
    setProjects((prev) => prev.map((p) => (p.id === id ? { ...p, name: trimmed } : p)));
    void apiHarnessDaemon.updateProject(id, { name: trimmed }).catch((err) => {
      if (prevName !== undefined) setProjects((prev) => prev.map((p) => (p.id === id ? { ...p, name: prevName } : p)));
      notifyErr(err);
    });
  }, [notifyErr, projectsRef, setProjects]);

  const handleDeleteProject = useCallback((id: string) => executeProjectDelete(id, deps, notifyErr), [deps, notifyErr]);

  return { ...sessionActions, handleRenameProject, handleDeleteProject };
}

interface InitialHydrationArgs {
  syncProjectDtos: (dtos: ProjectDto[]) => { activeDtos: ProjectDto[] };
  setProjects: React.Dispatch<React.SetStateAction<WorkbenchProject[]>>;
  setActiveProjectId: React.Dispatch<React.SetStateAction<string>>;
  setSessions: React.Dispatch<React.SetStateAction<ChatSession[]>>;
  setActiveSessionIdState: React.Dispatch<React.SetStateAction<string>>;
  formatTime: (v: number) => string;
  onError: (err: unknown) => void;
}

async function runInitialHydrationPass(args: InitialHydrationArgs, isCancelled: () => boolean) {
  const { syncProjectDtos, setProjects, setActiveProjectId, setSessions, setActiveSessionIdState, formatTime, onError } = args;
  const standalonePromise = loadStandaloneSessionsFromSqlite(formatTime);
  try {
    const [list, standaloneHydrated] = await Promise.all([
      apiHarnessDaemon.listProjects({ includeTrashed: true }),
      standalonePromise,
    ]);
    if (!Array.isArray(list) || isCancelled()) return;
    const { activeDtos } = syncProjectDtos(list);
    const mappedProjs = activeDtos.map(mapDtoToWorkbenchProject);
    const targetProjId = resolveValidatedActiveProjectId(mappedProjs);
    setProjects((prev) => {
      const seen = new Set(mappedProjs.map((p) => p.id));
      return [...mappedProjs, ...prev.filter((p) => !seen.has(p.id))];
    });
    setActiveProjectId((curr) => curr || targetProjId);
    const standaloneIds = new Set(standaloneHydrated.standaloneSessions.map((s) => s.id));
    if (mappedProjs.length === 0) {
      setSessions((prev) => [
        ...standaloneHydrated.standaloneSessions,
        ...prev.filter((ex) => isGenuineStandaloneSession(ex) && !standaloneIds.has(ex.id)),
      ]);
      setActiveSessionIdState((curr) => curr || standaloneHydrated.standaloneSessions[0]?.id || "");
      return;
    }
    const settled = await Promise.allSettled(
      mappedProjs.map(async (proj) => ({ projId: proj.id, sessList: await apiHarnessDaemon.listSessions(proj.id) }))
    );
    if (isCancelled()) return;
    const { fetchedByProject, allFetchedSessions, seenIds } = collectFetchedProjectSessions(settled, formatTime);
    const hydratedFetched = allFetchedSessions.map((s) => ({
      ...s,
      isPinned: s.isPinned || Boolean(standaloneHydrated.pinnedById.get(s.id)),
    }));
    const allSeenIds = new Set([...seenIds, ...standaloneIds]);
    setSessions((prev) => [
      ...hydratedFetched,
      ...standaloneHydrated.standaloneSessions.filter((s) => !seenIds.has(s.id)),
      ...prev.filter((ex) => isGenuineStandaloneSession(ex) && !allSeenIds.has(ex.id)),
    ]);
    const targetSessions = fetchedByProject.get(targetProjId) || allFetchedSessions;
    setActiveSessionIdState((curr) => curr || targetSessions[0]?.id || standaloneHydrated.standaloneSessions[0]?.id || "");
  } catch (err) {
    if (!isCancelled()) {
      const standaloneHydrated = await standalonePromise;
      if (isCancelled()) return;
      const standaloneIds = new Set(standaloneHydrated.standaloneSessions.map((s) => s.id));
      setProjects([]);
      setSessions((prev) => [
        ...standaloneHydrated.standaloneSessions,
        ...prev.filter((ex) => isGenuineStandaloneSession(ex) && !standaloneIds.has(ex.id)),
      ]);
      setActiveProjectId("");
      setActiveSessionIdState(standaloneHydrated.standaloneSessions[0]?.id || "");
      onError(err);
    }
  }
}

function useInitialProjectHydration(args: InitialHydrationArgs) {
  const argsRef = useRef(args);
  argsRef.current = args;
  useEffect(() => {
    let cancelled = false;
    void runInitialProjectHydrationPassWrapper(argsRef, () => cancelled);
    return () => { cancelled = true; };
  }, []);
}

function runInitialProjectHydrationPassWrapper(
  argsRef: React.MutableRefObject<InitialHydrationArgs>,
  isCancelled: () => boolean
) {
  return runInitialHydrationPass(argsRef.current, isCancelled);
}

export function useWorkbenchProjectsAndSessions() {
  const { t, locale } = useTranslation();
  const { formatTime } = useFormatter({ locale });
  const justNowText = t("workbench.justNow", "Vừa xong");
  const [projects, setProjects] = useState<WorkbenchProject[]>([]);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionIdState] = useState("");
  const [activeProjectId, setActiveProjectIdState] = useState("");
  const [isNewConvoModalOpen, setIsNewConvoModalOpen] = useState(false);

  const projectsRef = useRef(projects); projectsRef.current = projects;
  const sessionsRef = useRef(sessions); sessionsRef.current = sessions;
  const activeSessionIdRef = useRef(activeSessionId); activeSessionIdRef.current = activeSessionId;
  const activeProjectIdRef = useRef(activeProjectId); activeProjectIdRef.current = activeProjectId;

  const setActiveProjectId: React.Dispatch<React.SetStateAction<string>> = useCallback((valOrFn) => {
    const next = typeof valOrFn === "function" ? valOrFn(activeProjectIdRef.current) : valOrFn;
    setActiveProjectIdState(next); writeActiveProjectHint(next);
  }, []);

  const setActiveSessionId: React.Dispatch<React.SetStateAction<string>> = useCallback((valOrFn) => {
    const next = typeof valOrFn === "function" ? valOrFn(activeSessionIdRef.current) : valOrFn;
    setActiveSessionIdState(next);
    const hit = sessionsRef.current.find((s) => s.id === next);
    if (hit?.projectId) setActiveProjectId(hit.projectId);
  }, [setActiveProjectId]);

  const trash = useProjectTrashAndBrowse({ setProjects, setActiveProjectId, t });
  const { showToast, syncProjectDtos } = trash;
  const handleHydrationError = useCallback((err: unknown) => {
    showToast({ kind: "danger", message: extractDaemonErrorMessage(err, t("workbench.daemonActionError", "Lỗi đồng bộ Daemon SQLite V7")) });
  }, [showToast, t]);
  useInitialProjectHydration({ syncProjectDtos, setProjects, setActiveProjectId, setSessions, setActiveSessionIdState, formatTime, onError: handleHydrationError });
  useLaunchpadEventSync({ justNowText, sessionsRef, activeSessionIdRef, activeProjectIdRef, setProjects, setSessions, setActiveProjectId, setActiveSessionIdState, showToast, t });

  const toggleProjectFolder = useCallback((id: string) => {
    setProjects((prev) => prev.map((p) => (p.id === id ? { ...p, isExpanded: p.isExpanded === false } : p)));
  }, []);
  const creation = useProjectCreationActions({ justNowText, sessionsRef, activeSessionIdRef, activeProjectIdRef, setProjects, setSessions, setActiveProjectId, setActiveSessionIdState, showToast, t });
  const crud = useSessionCrudActions({ projectsRef, sessionsRef, activeSessionIdRef, activeProjectIdRef, setActiveSessionIdState, setActiveProjectId, setSessions, setProjects, showToast, addTrashedProject: trash.addTrashedProject, t });
  const [archivedProjectIds, setArchivedProjectIds] = useState<string[]>(() => loadArchivedIdSet(ARCHIVED_PROJECTS_STORAGE_KEY));
  const [archivedSessionIds, setArchivedSessionIds] = useState<string[]>(() => loadArchivedIdSet(ARCHIVED_SESSIONS_STORAGE_KEY));

  const handleArchiveProject = useCallback((id: string) => {
    setArchivedProjectIds((prev) => {
      if (prev.includes(id)) return prev;
      const next = [...prev, id];
      saveArchivedIdSet(ARCHIVED_PROJECTS_STORAGE_KEY, next);
      if (activeProjectIdRef.current === id) {
        const nextActiveProj = projectsRef.current.find((p) => p.id !== id && !next.includes(p.id));
        const nextProjId = nextActiveProj?.id || "";
        setActiveProjectId(nextProjId);
        const nextSess = sessionsRef.current.find((s) => s.projectId === nextProjId);
        setActiveSessionIdState(nextSess?.id ?? "");
      }
      return next;
    });
    const name = projectsRef.current.find((p) => p.id === id)?.name || id;
    showToast({ kind: "success", message: `${t("workbench.projectArchivedToast", "Đã lưu trữ dự án")}: ${name}` });
  }, [setActiveProjectId, showToast, t]);

  const handleUnarchiveProject = useCallback((id: string) => {
    setArchivedProjectIds((prev) => {
      const next = prev.filter((x) => x !== id);
      saveArchivedIdSet(ARCHIVED_PROJECTS_STORAGE_KEY, next);
      return next;
    });
    if (!activeProjectIdRef.current) {
      setActiveProjectId(id);
    }
  }, [setActiveProjectId]);

  const handleArchiveSession = useCallback((id: string) => {
    setArchivedSessionIds((prev) => {
      if (prev.includes(id)) return prev;
      const next = [...prev, id];
      saveArchivedIdSet(ARCHIVED_SESSIONS_STORAGE_KEY, next);
      if (activeSessionIdRef.current === id) {
        const nextSess = sessionsRef.current.find((s) => s.id !== id && !next.includes(s.id));
        setActiveSessionIdState(nextSess?.id ?? "");
      }
      return next;
    });
    const title = sessionsRef.current.find((s) => s.id === id)?.title || id;
    showToast({ kind: "success", message: `${t("workbench.sessionArchivedToast", "Đã lưu trữ hội thoại")}: ${title}` });
  }, [showToast, t]);

  const handleUnarchiveSession = useCallback((id: string) => {
    setArchivedSessionIds((prev) => {
      const next = prev.filter((x) => x !== id);
      saveArchivedIdSet(ARCHIVED_SESSIONS_STORAGE_KEY, next);
      return next;
    });
  }, []);

  return {
    projects, sessions, activeSessionId, setActiveSessionId, activeProjectId, setActiveProjectId,
    isNewConvoModalOpen, setIsNewConvoModalOpen, toggleProjectFolder,
    archivedProjectIds, archivedSessionIds,
    handleArchiveProject, handleUnarchiveProject, handleArchiveSession, handleUnarchiveSession,
    ...creation, ...crud, ...trash,
  };
}
