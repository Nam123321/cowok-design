// @story 06.4, 14.2, 17.1
// @implements AC-01, AC-04, ADR-008 (Compile-time stripped SuperAdmin Plane 2 entry via VITE_ENABLE_CLOUD_ADMIN)
import React, { Suspense, useEffect } from "react";
import { loadPersistedSettings } from "./utils/workbench-settings-storage";
import { PluginCenterPage } from "./pages/plugins/PluginCenterPage";
import { SettingsWorkspacePage } from "./pages/settings/SettingsWorkspacePage";
import { PresenterConsoleWindow } from "./features/flow/components/PresenterConsoleWindow";
import { WorkbenchShell } from "./pages/workbench/WorkbenchShell";
import "./styles/tokens.css";

const LazySuperAdminPortalPage =
  import.meta.env.VITE_ENABLE_CLOUD_ADMIN === "true"
    ? React.lazy(() => import("./portals/superadmin"))
    : null;

function resolvePresenterDeckIdFromLocation() {
  if (typeof window === "undefined") return null;
  const match = /^\/presenter\/([^/]+)\/?$/.exec(window.location.pathname);
  if (!match || !match[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function renderActiveView({
  presenterDeckId,
  isSuperAdminRoute,
  isPluginCenterRoute,
  isSettingsRoute,
}) {
  if (presenterDeckId) {
    return <PresenterConsoleWindow deckId={presenterDeckId} />;
  }
  if (import.meta.env.VITE_ENABLE_CLOUD_ADMIN === "true" && isSuperAdminRoute && LazySuperAdminPortalPage) {
    return (
      <Suspense fallback={<div role="status" aria-busy="true" style={{ padding: "24px", color: "var(--text-secondary)" }} />}>
        <LazySuperAdminPortalPage />
      </Suspense>
    );
  }
  if (isPluginCenterRoute) {
    return <PluginCenterPage />;
  }
  if (isSettingsRoute) {
    return <SettingsWorkspacePage />;
  }
  return <WorkbenchShell />;
}

function useGlobalThemeSync() {
  useEffect(() => {
    if (typeof document === "undefined") return;
    const syncGlobalTheme = () => {
      const persisted = loadPersistedSettings();
      if (persisted.theme) document.documentElement.dataset.theme = persisted.theme;
      if (persisted.fontSize) {
        document.documentElement.dataset.fontSize = persisted.fontSize;
        document.documentElement.style.setProperty("--app-font-size", persisted.fontSize);
      }
      if (persisted.uiDensity) document.documentElement.dataset.density = persisted.uiDensity;
    };
    syncGlobalTheme();
    window.addEventListener("cowok:settings-changed", syncGlobalTheme);
    window.addEventListener("storage", syncGlobalTheme);
    return () => {
      window.removeEventListener("cowok:settings-changed", syncGlobalTheme);
      window.removeEventListener("storage", syncGlobalTheme);
    };
  }, []);
}

export default function App() {
  useGlobalThemeSync();

  const nonce =
    (typeof import.meta !== "undefined" &&
      import.meta.env &&
      (import.meta.env.VITE_WATCHMEN_NONCE ||
        import.meta.env.VITE_QA_NONCE ||
        import.meta.env.WATCHMEN_NONCE)) ||
    "";
  const pathname = typeof window !== "undefined" ? window.location.pathname : "";
  const isPluginCenterRoute = pathname === "/plugins" || pathname === "/plugins/";
  const isSettingsRoute = pathname === "/settings" || pathname === "/settings/";
  const isSuperAdminRoute =
    import.meta.env.VITE_ENABLE_CLOUD_ADMIN === "true" &&
    (pathname === "/admin" || pathname.startsWith("/admin/"));
  const presenterDeckId = resolvePresenterDeckIdFromLocation();

  return (
    <div id="cowok-app-container">
      <div
        id="watchmen-nonce-marker"
        data-watchmen-nonce={nonce}
        style={{ display: "none" }}
      >
        {nonce}
      </div>
      {renderActiveView({
        presenterDeckId,
        isSuperAdminRoute,
        isPluginCenterRoute,
        isSettingsRoute,
      })}
    </div>
  );
}
