// @story 18.4
// @implements Unified Observability & Cost Tab inside Settings Shell (Law of Simplicity + Non-Tech Metric Guides)
import React, { useEffect, useState } from "react";
import { apiHarnessDaemon } from "../../api/harness-daemon";
import { useTranslation } from "../../hooks/useTranslation";
import { HarnessTelemetryPanel } from "../../features/plugins/HarnessTelemetryPanel";
import {
  TenantHarnessHudPanel,
  type TenantHudSessionOption,
} from "../../features/plugins/TenantHarnessHudPanel";
import type { ObservabilitySubTabId } from "../../lib/validations/settings-workspace";

export interface SettingsObservabilityPaneProps {
  projectId: string;
  activeSubTab: ObservabilitySubTabId;
  activeSessionId?: string;
}

function resolveInitialSessionId(explicitSessionId?: string, projectId?: string): string {
  if (explicitSessionId?.trim()) return explicitSessionId.trim();
  if (typeof window === "undefined") return "";
  const fromQuery = new URLSearchParams(window.location.search).get("sessionId")?.trim();
  if (fromQuery) return fromQuery;
  try {
    const scopedKey = projectId?.trim() ? `cowok.activeSessionId.${projectId.trim()}` : "";
    return (
      (scopedKey ? window.localStorage.getItem(scopedKey)?.trim() : "") ||
      window.localStorage.getItem("cowok.activeSessionId")?.trim() ||
      window.localStorage.getItem("cowok:active-session-id")?.trim() ||
      ""
    );
  } catch {
    return "";
  }
}

function persistSelectedSession(projectId: string, nextSessionId: string): void {
  if (typeof window === "undefined") return;
  try {
    if (projectId.trim() && nextSessionId.trim()) {
      window.localStorage.setItem(`cowok.activeSessionId.${projectId.trim()}`, nextSessionId.trim());
    }
  } catch {
    /* ignore storage restrictions */
  }
  const url = new URL(window.location.href);
  if (!url.pathname.startsWith("/settings")) return;
  if (nextSessionId.trim()) url.searchParams.set("sessionId", nextSessionId.trim());
  else url.searchParams.delete("sessionId");
  window.history.replaceState(null, "", `${url.pathname}${url.search}`);
}

function useObservabilitySessionPicker(projectId: string, explicitSessionId?: string) {
  const [selectedSessionId, setSelectedSessionId] = useState<string>(() =>
    resolveInitialSessionId(explicitSessionId, projectId)
  );
  const [sessions, setSessions] = useState<TenantHudSessionOption[]>([]);

  useEffect(() => {
    const resolved = resolveInitialSessionId(explicitSessionId, projectId);
    if (resolved) setSelectedSessionId(resolved);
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
        if (mapped.length > 0) {
          setSelectedSessionId((prev) => prev || mapped[0].id);
        }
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
    persistSelectedSession(projectId, nextId);
  };

  return { selectedSessionId, sessions, onSelectSession };
}

export const SettingsObservabilityPane: React.FC<SettingsObservabilityPaneProps> = ({
  projectId,
  activeSubTab,
  activeSessionId,
}) => {
  const { t } = useTranslation();
  const picker = useObservabilitySessionPicker(projectId, activeSessionId);

  return (
    <div
      data-testid="settings-pane-observability"
      aria-label={t("settings.navObservability", "Hiệu suất & Chi phí")}
      style={{ display: "flex", flexDirection: "column", gap: "14px" }}
    >
      {activeSubTab === "overview" ? (
        <div data-testid="settings-observability-overview">
          <HarnessTelemetryPanel projectId={projectId} />
        </div>
      ) : (
        <div data-testid="settings-observability-session">
          <TenantHarnessHudPanel
            activeSessionId={picker.selectedSessionId}
            sessions={picker.sessions}
            onSelectSession={picker.onSelectSession}
          />
        </div>
      )}
    </div>
  );
};
