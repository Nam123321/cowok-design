// @story 18.4
// @implements Project-scoped Session Picker hook extracted from PluginCenterWorkspace (zero useEffect in view layer)
import { useEffect, useState } from "react";
import { apiHarnessDaemon } from "../../../api/harness-daemon";
import type { TenantHudSessionOption } from "../TenantHarnessHudPanel";

function resolveActiveSessionId(explicitSessionId?: string, projectId?: string): string {
  if (explicitSessionId?.trim()) return explicitSessionId.trim();
  if (typeof window === "undefined") return "";
  const fromQuery = new URLSearchParams(window.location.search).get("sessionId")?.trim();
  if (fromQuery) return fromQuery;
  try {
    const scopedKey = projectId?.trim() ? `cowok.activeSessionId.${projectId.trim()}` : "";
    const stored =
      (scopedKey ? window.localStorage.getItem(scopedKey)?.trim() : "") ||
      window.localStorage.getItem("cowok.activeSessionId")?.trim() ||
      window.localStorage.getItem("cowok:active-session-id")?.trim();
    if (stored) return stored;
  } catch {
    /* ignore storage restrictions */
  }
  return "";
}

function syncSessionQueryAndStorage(projectId: string, nextSessionId: string): void {
  if (typeof window === "undefined") return;
  try {
    if (projectId.trim() && nextSessionId.trim()) {
      window.localStorage.setItem(`cowok.activeSessionId.${projectId.trim()}`, nextSessionId.trim());
    }
  } catch {
    /* ignore storage restrictions */
  }
  const url = new URL(window.location.href);
  if (url.pathname !== "/plugins" && url.pathname !== "/plugins/") return;
  if (nextSessionId.trim()) url.searchParams.set("sessionId", nextSessionId.trim());
  else url.searchParams.delete("sessionId");
  window.history.replaceState({}, "", `${url.pathname}${url.search}`);
}

export function useProjectSessionPicker(projectId: string, explicitSessionId?: string) {
  const [selectedSessionId, setSelectedSessionId] = useState<string>(() =>
    resolveActiveSessionId(explicitSessionId, projectId)
  );
  const [sessions, setSessions] = useState<TenantHudSessionOption[]>([]);

  useEffect(() => {
    const nextResolved = resolveActiveSessionId(explicitSessionId, projectId);
    if (nextResolved) setSelectedSessionId(nextResolved);
  }, [explicitSessionId, projectId]);

  useEffect(() => {
    if (!projectId.trim()) {
      setSessions([]);
      return;
    }
    let cancelled = false;
    apiHarnessDaemon
      .listSessions(projectId)
      .then((rows) => {
        if (cancelled) return;
        const mapped = Array.isArray(rows)
          ? rows.map((row) => ({ id: row.id, title: row.title || row.id }))
          : [];
        setSessions(mapped);
      })
      .catch(() => {
        if (!cancelled) setSessions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const onSelectSession = (nextId: string) => {
    setSelectedSessionId(nextId);
    syncSessionQueryAndStorage(projectId, nextId);
  };

  return { selectedSessionId, sessions, onSelectSession };
}
