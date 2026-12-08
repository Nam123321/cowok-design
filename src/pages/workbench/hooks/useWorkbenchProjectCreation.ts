// @story 04.1, 04.2
// @implements AC-03, AC-04 (Project creation and Launchpad / Fork event synchronization)
import { useCallback, useEffect, useRef } from "react";
import { apiHarnessDaemon } from "../../../api/harness-daemon";
import { apiVersionSnapshot } from "../../../api/version-snapshot";
import { apiWorkbenchPersistence } from "../../../api/workbench-persistence";
import { ProjectDtoSchema } from "../../../lib/validations/harness-daemon";
import type { WorkbenchProject } from "../constants";
import { SESSION_FORKED_EVENT } from "../../../features/flow/store/shared-chat-sync";
import type { ChatSession, PostCreateProjectOptions } from "../types";
import {
  extractDaemonErrorMessage,
  mapDtoToWorkbenchProject,
  toManagedSlug,
  type WorkbenchToastState,
} from "./useProjectTrashAndBrowse";
import { handleSessionForkedEvent } from "./useSessionForkSync";

// @transient-algorithm: in-flight session creation promise deduplicator
const pendingSessionCreations = new Map<string, Promise<unknown>>();

export function registerPendingSessionCreation(sessionId: string, promise: Promise<unknown>): void {
  const tracked = promise.catch(() => undefined).finally(() => {
    if (pendingSessionCreations.get(sessionId) === tracked) {
      pendingSessionCreations.delete(sessionId);
    }
  });
  pendingSessionCreations.set(sessionId, tracked);
}

export async function waitForPendingSessionCreation(sessionId: string): Promise<void> {
  const pending = pendingSessionCreations.get(sessionId);
  if (pending) await pending;
}

export interface ProjectSyncDeps {
  justNowText: string;
  sessionsRef: React.MutableRefObject<ChatSession[]>;
  activeSessionIdRef: React.MutableRefObject<string>;
  activeProjectIdRef: React.MutableRefObject<string>;
  setProjects: React.Dispatch<React.SetStateAction<WorkbenchProject[]>>;
  setSessions: React.Dispatch<React.SetStateAction<ChatSession[]>>;
  setActiveProjectId: React.Dispatch<React.SetStateAction<string>>;
  setActiveSessionIdState: React.Dispatch<React.SetStateAction<string>>;
  showToast: (toast: WorkbenchToastState) => void;
  t: (k: string, fallback: string) => string;
}

export type CreateProjectArgs = [
  name: string,
  title: string,
  provenance?: "folder-backed" | "scratch",
  location?: string | { localPath?: string; managedSlug?: string },
  entryKind?: "fe-dag" | "presentation",
  options?: PostCreateProjectOptions,
];

function resolveProjectLocationArg(location?: string | { localPath?: string; managedSlug?: string }) {
  if (!location) return {};
  return typeof location === "string" ? { localPath: location } : location;
}

function generateSafeUuidV4(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6]! & 0x0f) | 0x40;
    bytes[8] = (bytes[8]! & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return `id-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function buildNewProjectObjects(input: {
  projectName: string;
  initialTitle: string;
  provenance: "folder-backed" | "scratch";
  justNowText: string;
  localPath?: string;
  managedSlug?: string;
}): { newProj: WorkbenchProject; newSession: ChatSession; slug: string } {
  const newProjId = generateSafeUuidV4();
  const newSessionId = generateSafeUuidV4();
  const slug = toManagedSlug(input.managedSlug || input.projectName);
  const resolvedPath = input.localPath || (input.provenance === "scratch" ? `~/.cowok-design/projects/${slug}` : `~/CowokProjects/${slug}`);
  return {
    slug,
    newProj: { id: newProjId, name: input.projectName, isExpanded: true, provenance: input.provenance, localPath: resolvedPath },
    newSession: { id: newSessionId, title: input.initialTitle, projectId: newProjId, updatedAt: input.justNowText },
  };
}

function readEventErrorMessage(ev: Event, fallback: string): string {
  const detail = (ev as CustomEvent<{ message?: unknown }>).detail;
  return typeof detail?.message === "string" && detail.message.trim() ? detail.message : fallback;
}

function handleLaunchpadCreatedDto(ev: Event, deps: ProjectSyncDeps) {
  const { justNowText, sessionsRef, activeSessionIdRef, activeProjectIdRef, setProjects, setSessions, setActiveProjectId, setActiveSessionIdState, showToast, t } = deps;
  const rawDetail = (ev as CustomEvent<Record<string, unknown>>).detail;
  const parsed = ProjectDtoSchema.safeParse(rawDetail);
  if (!parsed.success) return;
  const entryKind: "fe-dag" | "presentation" = rawDetail?.entryKind === "presentation" ? "presentation" : "fe-dag";
  const dto = parsed.data;
  const mapped = mapDtoToWorkbenchProject(dto);
  setProjects((prev) => (prev.some((p) => p.id === dto.id) ? prev.map((p) => (p.id === dto.id ? mapped : p)) : [...prev, mapped]));
  setActiveProjectId(dto.id);
  if (!sessionsRef.current.some((s) => s.projectId === dto.id) && typeof crypto?.randomUUID === "function") {
    const prevSnapshot = { sess: sessionsRef.current, actSess: activeSessionIdRef.current, actProj: activeProjectIdRef.current };
    const sId = crypto.randomUUID();
    const initialTitle = t("workbench.defaultNewSessionTitle", "Phiên thiết kế mới");
    setSessions((prev) => [{ id: sId, title: initialTitle, projectId: dto.id, entryKind, updatedAt: justNowText }, ...prev]);
    setActiveSessionIdState(sId);
    const createP = apiHarnessDaemon.createSession(dto.id, { id: sId, title: initialTitle, entry_kind: entryKind }).catch((err) => {
      setProjects((prev) => prev.filter((p) => p.id !== dto.id));
      setSessions(prevSnapshot.sess);
      setActiveSessionIdState(prevSnapshot.actSess);
      setActiveProjectId(prevSnapshot.actProj);
      void apiHarnessDaemon.deleteProject(dto.id).catch(() => {});
      showToast({ kind: "warning", message: extractDaemonErrorMessage(err, t("workbench.daemonActionError", "Lỗi đồng bộ Daemon SQLite V7")) });
    });
    registerPendingSessionCreation(sId, createP);
  }
  showToast({ kind: "success", message: `${t("workbench.projectCreatedToast", "Đã tạo dự án mới trong SQLite V7")}: ${dto.name}` });
}

export function useLaunchpadEventSync(deps: ProjectSyncDeps) {
  const depsRef = useRef(deps);
  depsRef.current = deps;
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onProjectCreated = (ev: Event) => handleLaunchpadCreatedDto(ev, depsRef.current);
    const onSessionForked = (ev: Event) => handleSessionForkedEvent(ev, depsRef.current);
    const onProjectError = (ev: Event) => {
      const current = depsRef.current;
      const daemonErrFallback = current.t("workbench.daemonActionError", "Lỗi đồng bộ Daemon SQLite V7");
      const msg = readEventErrorMessage(ev, daemonErrFallback);
      current.showToast({ kind: "danger", message: current.t("launchpad.createError", "Unable to create Launchpad project: {{message}}").replace("{{message}}", msg) });
    };
    const onForkError = (ev: Event) => {
      const current = depsRef.current;
      const daemonErrFallback = current.t("workbench.daemonActionError", "Lỗi đồng bộ Daemon SQLite V7");
      const msg = readEventErrorMessage(ev, daemonErrFallback);
      current.showToast({ kind: "danger", message: msg });
    };
    const onFixtureError = (ev: Event) => {
      const current = depsRef.current;
      const daemonErrFallback = current.t("workbench.daemonActionError", "Lỗi đồng bộ Daemon SQLite V7");
      const msg = readEventErrorMessage(ev, daemonErrFallback);
      current.showToast({ kind: "danger", message: current.t("sampleData.saveError", "Unable to save sample fixture: {{message}}").replace("{{message}}", msg) });
    };
    window.addEventListener("cowok:project-created", onProjectCreated);
    window.addEventListener(SESSION_FORKED_EVENT, onSessionForked);
    window.addEventListener("cowok:project-create-error", onProjectError);
    window.addEventListener("cowok:session-fork-error", onForkError);
    window.addEventListener("cowok:sample-fixture-error", onFixtureError);
    return () => {
      window.removeEventListener("cowok:project-created", onProjectCreated);
      window.removeEventListener(SESSION_FORKED_EVENT, onSessionForked);
      window.removeEventListener("cowok:project-create-error", onProjectError);
      window.removeEventListener("cowok:session-fork-error", onForkError);
      window.removeEventListener("cowok:sample-fixture-error", onFixtureError);
    };
  }, []);
}

function postCreateProjectFollowups(args: {
  dto: { id: string; name: string };
  enrichedSession: ChatSession;
  resolvedEntryKind: "fe-dag" | "presentation";
  options?: PostCreateProjectOptions;
  prevSnapshot: { sess: ChatSession[]; actSess: string; actProj: string };
  deps: ProjectSyncDeps;
}) {
  const { dto, enrichedSession, resolvedEntryKind, options, prevSnapshot, deps } = args;
  const { setProjects, setSessions, setActiveProjectId, setActiveSessionIdState, showToast, t } = deps;
  if (options?.githubRepoUrl) {
    void apiVersionSnapshot.bindGitRemote(dto.id, options.githubRepoUrl).catch((gitErr) => {
      showToast({ kind: "warning", message: extractDaemonErrorMessage(gitErr, t("workbench.daemonActionError", "Lỗi đồng bộ Daemon SQLite V7")) });
    });
  }
  void apiHarnessDaemon
    .createSession(dto.id, { id: enrichedSession.id, title: enrichedSession.title, entry_kind: resolvedEntryKind })
    .then(() => {
      if (options?.openMaterialLaunchpad && typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("cowok:open-launchpad", {
          detail: { mode: "post-create-material", projectId: dto.id, projectName: dto.name, entryKind: resolvedEntryKind },
        }));
      }
    })
    .catch((sessErr) => {
      setProjects((prev) => prev.filter((p) => p.id !== dto.id));
      setSessions(prevSnapshot.sess);
      setActiveSessionIdState(prevSnapshot.actSess);
      setActiveProjectId(prevSnapshot.actProj);
      void apiHarnessDaemon.deleteProject(dto.id).catch(() => {});
      showToast({ kind: "warning", message: extractDaemonErrorMessage(sessErr, t("workbench.daemonActionError", "Lỗi đồng bộ Daemon SQLite V7")) });
    });
}

function appendUniqueSlugSuffix(baseSlug: string): string {
  const rand = Math.floor(1000 + Math.random() * 9000).toString(36);
  const ts = Date.now().toString(36).slice(-4);
  const trimmed = baseSlug.slice(0, 54).replace(/[-_]+$/g, "") || "cowok-project";
  return `${trimmed}-${ts}${rand}`;
}

function isProjectSlugConflictError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  return /UNIQUE_CONSTRAINT|projects\.slug|409/i.test(raw);
}

function executeCreateNewProject(
  input: {
    name: string;
    title: string;
    provenance: "folder-backed" | "scratch";
    location?: string | { localPath?: string; managedSlug?: string };
    entryKind?: "fe-dag" | "presentation";
    options?: PostCreateProjectOptions;
  },
  deps: ProjectSyncDeps
) {
  const { justNowText, sessionsRef, activeSessionIdRef, setProjects, setSessions, setActiveProjectId, setActiveSessionIdState, showToast, t } = deps;
  const prevSnapshot = { sess: sessionsRef.current, actSess: activeSessionIdRef.current, actProj: deps.activeProjectIdRef.current };
  const { localPath, managedSlug } = resolveProjectLocationArg(input.location);
  const { newProj, newSession, slug } = buildNewProjectObjects({
    projectName: input.name, initialTitle: input.title, provenance: input.provenance, justNowText, localPath, managedSlug,
  });
  const resolvedEntryKind = input.entryKind ?? ("fe-dag" as const);
  const enrichedSession = { ...newSession, entryKind: resolvedEntryKind };
  const isManaged = input.provenance === "folder-backed" && (!localPath || localPath.endsWith(`/CowokProjects/${managedSlug || slug}`));

  const attemptCreate = (candidateSlug: string, allowRetry: boolean): void => {
    const candidateManaged = isManaged ? (managedSlug ? `${candidateSlug}` : candidateSlug) : undefined;
    const effectiveWorkspaceRoot =
      input.provenance === "scratch"
        ? null
        : isManaged && !localPath
          ? null
          : (localPath || null);

    void apiHarnessDaemon.createProject({
      id: newProj.id,
      slug: candidateSlug,
      managed_slug: candidateManaged,
      name: newProj.name,
      product_brief: `Created via workbench in ${input.provenance} mode (${resolvedEntryKind})`,
      workspace_root: effectiveWorkspaceRoot,
      provenance: input.provenance,
    }).then((dto) => {
      const mapped = mapDtoToWorkbenchProject(dto);
      setProjects((prev) => (prev.some((p) => p.id === dto.id) ? prev.map((p) => (p.id === dto.id ? mapped : p)) : [...prev, mapped]));
      setSessions((prev) => (prev.some((s) => s.id === enrichedSession.id) ? prev : [enrichedSession, ...prev]));
      setActiveSessionIdState(enrichedSession.id);
      setActiveProjectId(dto.id);
      showToast({ kind: "success", message: `${t("workbench.projectCreatedToast", "Đã tạo dự án mới trong SQLite V7")}: ${dto.name}` });
      postCreateProjectFollowups({ dto, enrichedSession, resolvedEntryKind, options: input.options, prevSnapshot, deps });
    }).catch((err) => {
      if (allowRetry && isProjectSlugConflictError(err)) {
        attemptCreate(appendUniqueSlugSuffix(slug), false);
        return;
      }
      const fallbackMsg = isProjectSlugConflictError(err)
        ? t("workbench.projectSlugConflict", "Tên hoặc mã dự án đã tồn tại (kể cả trong Thùng rác). Vui lòng chọn tên hoặc thư mục khác.")
        : extractDaemonErrorMessage(err, t("workbench.daemonActionError", "Lỗi đồng bộ Daemon SQLite V7"));
      showToast({ kind: "danger", message: fallbackMsg });
    });
  };

  attemptCreate(slug, true);
}

export function useProjectCreationActions(deps: ProjectSyncDeps) {
  const { justNowText, sessionsRef, activeSessionIdRef, activeProjectIdRef, setSessions, setActiveProjectId, setActiveSessionIdState, showToast, t } = deps;
  const handleCreateInProject = useCallback((targetProjectId: string, title: string, entryKind: "fe-dag" | "presentation" = "fe-dag"): string => {
    const prev = { sess: sessionsRef.current, actSess: activeSessionIdRef.current, actProj: activeProjectIdRef.current };
    const sId = typeof crypto?.randomUUID === "function" ? crypto.randomUUID() : `session-${Date.now()}`;
    setSessions((cur) => [{ id: sId, title, projectId: targetProjectId, entryKind, updatedAt: justNowText }, ...cur]);
    setActiveSessionIdState(sId);
    setActiveProjectId(targetProjectId);
    const createP = apiHarnessDaemon.createSession(targetProjectId, { id: sId, title, entry_kind: entryKind }).catch((err) => {
      setSessions(prev.sess);
      setActiveSessionIdState(prev.actSess);
      setActiveProjectId(prev.actProj);
      showToast({ kind: "danger", message: extractDaemonErrorMessage(err, t("workbench.daemonActionError", "Lỗi đồng bộ Daemon SQLite V7")) });
    });
    registerPendingSessionCreation(sId, createP);
    return sId;
  }, [activeProjectIdRef, activeSessionIdRef, justNowText, sessionsRef, setActiveProjectId, setActiveSessionIdState, setSessions, showToast, t]);

  const handleCreateNewProject = useCallback((...args: CreateProjectArgs) => {
    const [name, title, provenance = "folder-backed", location, entryKind = "fe-dag", options] = args;
    executeCreateNewProject({ name, title, provenance, location, entryKind, options }, deps);
  }, [deps]);

  const handleCreateStandalone = useCallback((title: string, entryKind: "fe-dag" | "presentation" = "fe-dag") => {
    const prev = { sess: sessionsRef.current, actSess: activeSessionIdRef.current };
    const sId = generateSafeUuidV4();
    const optimistic: ChatSession = { id: sId, title, projectId: undefined, entryKind, isPinned: false, updatedAt: justNowText };
    setSessions((cur) => [optimistic, ...cur]);
    setActiveSessionIdState(sId);
    const createP = apiWorkbenchPersistence
      .createStandaloneSession({ id: sId, title, entryKind })
      .then((dto) => {
        setSessions((cur) =>
          cur.map((s) =>
            s.id === sId
              ? { ...s, id: dto.id, title: dto.title, entryKind: dto.entryKind, isPinned: dto.isPinned, projectId: undefined }
              : s
          )
        );
      })
      .catch((err) => {
        setSessions(prev.sess);
        setActiveSessionIdState(prev.actSess);
        showToast({ kind: "danger", message: extractDaemonErrorMessage(err, t("workbench.daemonActionError", "Lỗi đồng bộ Daemon SQLite V7")) });
      });
    registerPendingSessionCreation(sId, createP);
  }, [activeSessionIdRef, justNowText, sessionsRef, setActiveSessionIdState, setSessions, showToast, t]);

  return { handleCreateInProject, handleCreateNewProject, handleCreateStandalone };
}
