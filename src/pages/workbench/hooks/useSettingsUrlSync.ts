// @story 04.1, 04.2, 16.6
// @implements AC-01, AC-02, AC-03
import React from "react";
import {
  normalizeSettingsTab,
  type LegacySettingsTabId,
  type SettingsTabId,
} from "../../../lib/validations/settings-workspace";

export interface SettingsUrlSyncInput {
  isSettingsOpen: boolean;
  openSettings: (tab?: LegacySettingsTabId) => void;
  setIsSettingsOpen: (open: boolean) => void;
  setSettingsActiveTab: (tab: LegacySettingsTabId) => void;
}

export interface SettingsUrlSyncResult {
  openSettingsWithUrl: (tab?: LegacySettingsTabId) => void;
  closeSettingsWithUrl: () => void;
  handleSettingsTabChange: (tab: SettingsTabId) => void;
}

function pushOrUpdateSettingsUrl(
  normalized: SettingsTabId,
  previousUrlRef: React.MutableRefObject<string | null>,
): void {
  if (typeof window === "undefined") return;
  if (!window.location.pathname.startsWith("/settings")) {
    previousUrlRef.current = `${window.location.pathname}${window.location.search}`;
    const params = new URLSearchParams(window.location.search);
    params.set("tab", normalized);
    window.history.pushState({ cowokSettings: true }, "", `/settings?${params.toString()}`);
    return;
  }
  const url = new URL(window.location.href);
  if (url.searchParams.get("tab") !== normalized) {
    url.searchParams.set("tab", normalized);
    window.history.replaceState({ cowokSettings: true }, "", `${url.pathname}${url.search}`);
  }
}

function useSettingsPopStateSync(
  isSettingsOpen: boolean,
  openSettings: (tab?: LegacySettingsTabId) => void,
  setIsSettingsOpen: (open: boolean) => void,
): void {
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const onPopState = () => {
      if (window.location.pathname.startsWith("/settings")) {
        const rawTab = new URLSearchParams(window.location.search).get("tab");
        openSettings(normalizeSettingsTab(rawTab));
        return;
      }
      if (isSettingsOpen) setIsSettingsOpen(false);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [isSettingsOpen, openSettings, setIsSettingsOpen]);
}

export function useSettingsUrlSync({
  isSettingsOpen,
  openSettings,
  setIsSettingsOpen,
  setSettingsActiveTab,
}: SettingsUrlSyncInput): SettingsUrlSyncResult {
  const previousUrlRef = React.useRef<string | null>(null);
  useSettingsPopStateSync(isSettingsOpen, openSettings, setIsSettingsOpen);

  const openSettingsWithUrl = React.useCallback(
    (tab?: LegacySettingsTabId) => {
      const normalized = normalizeSettingsTab(tab);
      pushOrUpdateSettingsUrl(normalized, previousUrlRef);
      openSettings(normalized);
    },
    [openSettings],
  );

  const closeSettingsWithUrl = React.useCallback(() => {
    setIsSettingsOpen(false);
    if (typeof window !== "undefined" && window.location.pathname.startsWith("/settings")) {
      const targetUrl = previousUrlRef.current || "/";
      previousUrlRef.current = null;
      window.history.replaceState(null, "", targetUrl);
    }
  }, [setIsSettingsOpen]);

  const handleSettingsTabChange = React.useCallback(
    (tab: SettingsTabId) => {
      setSettingsActiveTab(tab);
      if (typeof window !== "undefined" && window.location.pathname.startsWith("/settings")) {
        const url = new URL(window.location.href);
        url.searchParams.set("tab", tab);
        window.history.replaceState({ cowokSettings: true }, "", `${url.pathname}${url.search}`);
      }
    },
    [setSettingsActiveTab],
  );

  return { openSettingsWithUrl, closeSettingsWithUrl, handleSettingsTabChange };
}
