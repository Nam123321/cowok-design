// @story 08.4, 18.4
// @implements Unified /plugins Route Projection into Settings Workspace Shell (Extensions & Observability)
import React, { useEffect, useState } from "react";
import { apiHarnessDaemon } from "../../api/harness-daemon";
import { PLUGIN_CENTER_ENTRYPOINTS } from "../../features/plugin-center/entrypoints";
import { registerFeatureEntrypoints } from "../../host/slot-registry";
import {
  resolveSettingsRoute,
  type SettingsSubTabId,
  type SettingsTabId,
} from "../../lib/validations/settings-workspace";
import { SettingsWorkspacePage } from "../settings/SettingsWorkspacePage";
import { DEFAULT_FLOW_PROJECT_ID } from "../workbench/constants";
import { writeActiveProjectHint } from "../workbench/hooks/useProjectTrashAndBrowse";

registerFeatureEntrypoints(PLUGIN_CENTER_ENTRYPOINTS);

export interface PluginCenterPageProps {
  projectId?: string;
}

interface PluginsRouteContext {
  projectId: string;
  activeSessionId?: string;
  initialTab: SettingsTabId;
  initialSubTab: SettingsSubTabId | null;
  initialLearnFilter: "ALL" | "PROPOSED" | "ACCEPTED" | "REJECTED";
}

function resolvePluginsRouteContext(explicitProjectId?: string): PluginsRouteContext {
  if (typeof window === "undefined") {
    return {
      projectId: explicitProjectId || DEFAULT_FLOW_PROJECT_ID,
      initialTab: "extensions",
      initialSubTab: "plugins",
      initialLearnFilter: "ALL",
    };
  }
  const params = new URLSearchParams(window.location.search);
  let storedProj = "";
  try {
    storedProj = window.localStorage.getItem("cowok.activeProjectId")?.trim() || "";
  } catch {
    storedProj = "";
  }
  const projectId = explicitProjectId || params.get("projectId")?.trim() || storedProj || DEFAULT_FLOW_PROJECT_ID;
  const sessionId = params.get("sessionId")?.trim() || undefined;
  const rawTab = (params.get("tab") || "").trim().toLowerCase();
  const rawSub = params.get("sub")?.trim() || undefined;
  const resolved = rawTab
    ? resolveSettingsRoute(rawTab, rawSub)
    : { tab: "extensions" as SettingsTabId, subTab: "plugins" as SettingsSubTabId };
  return {
    projectId,
    activeSessionId: sessionId,
    initialTab: resolved.tab,
    initialSubTab: resolved.subTab,
    initialLearnFilter: rawTab === "learn" ? "PROPOSED" : "ALL",
  };
}

export const PluginCenterPage: React.FC<PluginCenterPageProps> = ({ projectId }) => {
  const ctx = resolvePluginsRouteContext(projectId);
  const [resolvedProjectId, setResolvedProjectId] = useState<string>(ctx.projectId);

  useEffect(() => {
    if (ctx.projectId) {
      setResolvedProjectId(ctx.projectId);
      return;
    }
    let cancelled = false;
    void apiHarnessDaemon
      .listProjects()
      .then((projects) => {
        if (cancelled) return;
        const firstActive = projects.find((proj) => !proj.trash_deleted_at) ?? projects[0];
        if (firstActive?.id) {
          setResolvedProjectId(firstActive.id);
          writeActiveProjectHint(firstActive.id);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [ctx.projectId]);

  return (
    <SettingsWorkspacePage
      projectId={resolvedProjectId}
      activeSessionId={ctx.activeSessionId}
      initialTab={ctx.initialTab}
      initialSubTab={ctx.initialSubTab}
      initialLearnFilter={ctx.initialLearnFilter}
    />
  );
};
