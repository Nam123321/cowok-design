// @story 04.1, 04.2
// @implements AC-01, AC-02
import React from "react";
import { apiWorkbenchSettings } from "../../../api/workbench-settings";

export interface OnboardingBootstrapState {
  isOnboardingOpen: boolean;
  closeOnboarding: () => void;
  daemonWarning: string | null;
  setDaemonWarning: React.Dispatch<React.SetStateAction<string | null>>;
}

export function useOnboardingBootstrap(): OnboardingBootstrapState {
  const [isOnboardingOpen, setIsOnboardingOpen] = React.useState<boolean>(false);
  const [daemonWarning, setDaemonWarning] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    let cancelled = false;
    void apiWorkbenchSettings
      .listAgentSettings()
      .then((rows) => {
        if (cancelled) return;
        const alreadyOnboarded = rows.some((row) => Boolean(row.onboardingDone));
        setIsOnboardingOpen(!alreadyOnboarded);
      })
      .catch(() => {
        // Keep wizard closed if daemon is unreachable or tests mock partial endpoints.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const closeOnboarding = React.useCallback(() => {
    setIsOnboardingOpen(false);
  }, []);

  return {
    isOnboardingOpen,
    closeOnboarding,
    daemonWarning,
    setDaemonWarning,
  };
}
