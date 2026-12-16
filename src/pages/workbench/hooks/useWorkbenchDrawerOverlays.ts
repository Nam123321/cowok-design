// @story 04.1, 04.2
// @implements AC-01, AC-02, AC-03, AC-04
import React from "react";
import { useVisualQcController } from "../../../features/visual-qc/useVisualQcController";

const DEFAULT_WORKBENCH_PREVIEW_HTML =
  "<main><section data-ff-id='workbench-root'><h1>Workspace</h1></section></main>";

function usePreviewHtmlEventBridge(
  setActivePreviewHtml: React.Dispatch<React.SetStateAction<string>>,
): void {
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const onTournamentCommitted = (ev: Event) => {
      const html = (ev as CustomEvent<{ mergedHtml?: string }>).detail?.mergedHtml;
      if (html && html.trim().length > 0) setActivePreviewHtml(html);
    };
    const onChatPreviewHtml = (ev: Event) => {
      const html = (ev as CustomEvent<{ html?: string }>).detail?.html;
      if (html && html.trim().length > 0) setActivePreviewHtml(html);
    };
    window.addEventListener("cowok:tournament-committed", onTournamentCommitted as EventListener);
    window.addEventListener("cowok:chat-preview-html", onChatPreviewHtml as EventListener);
    return () => {
      window.removeEventListener("cowok:tournament-committed", onTournamentCommitted as EventListener);
      window.removeEventListener("cowok:chat-preview-html", onChatPreviewHtml as EventListener);
    };
  }, [setActivePreviewHtml]);
}

function useTournamentEscapeDismiss(
  isTournamentOpen: boolean,
  setIsTournamentOpen: React.Dispatch<React.SetStateAction<boolean>>,
): void {
  React.useEffect(() => {
    if (!isTournamentOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsTournamentOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isTournamentOpen, setIsTournamentOpen]);
}

function dispatchTournamentCommitted(projectId: string, mergedHtml: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent("cowok:tournament-committed", { detail: { projectId, mergedHtml } }),
  );
}

export function useWorkbenchDrawerOverlays(projectId: string, activeTabId?: string, sessionId?: string) {
  const [isSupportDrawerOpen, setIsSupportDrawerOpen] = React.useState<boolean>(false);
  const [isTournamentOpen, setIsTournamentOpen] = React.useState<boolean>(false);
  const [isCertificationOpen, setIsCertificationOpen] = React.useState<boolean>(false);
  const [tournamentRunCount, setTournamentRunCount] = React.useState<number>(0);
  const [activePreviewHtml, setActivePreviewHtml] = React.useState<string>("");

  usePreviewHtmlEventBridge(setActivePreviewHtml);
  useTournamentEscapeDismiss(isTournamentOpen, setIsTournamentOpen);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const onOpenTournament = () => setIsTournamentOpen(true);
    window.addEventListener("cowok:open-tournament", onOpenTournament as EventListener);
    return () => {
      window.removeEventListener("cowok:open-tournament", onOpenTournament as EventListener);
    };
  }, []);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    window.dispatchEvent(
      new CustomEvent("cowok:tournament-run-count", { detail: { count: tournamentRunCount } }),
    );
  }, [tournamentRunCount]);

  const visualQc = useVisualQcController({
    projectId,
    targetId: activeTabId || "workbench-stage",
    targetKind: "APP_SCREEN",
    html: activePreviewHtml || DEFAULT_WORKBENCH_PREVIEW_HTML,
    sessionId,
  });

  const handleOpenVisualQc = React.useCallback(() => {
    visualQc.setIsReadinessOpen(true);
    if (!visualQc.isRunning) void visualQc.runQc();
  }, [visualQc]);

  const emitTournamentCommittedHtml = React.useCallback(
    (mergedHtml: string) => dispatchTournamentCommitted(projectId, mergedHtml),
    [projectId],
  );

  return {
    isSupportDrawerOpen, openSupport: () => setIsSupportDrawerOpen(true), closeSupport: () => setIsSupportDrawerOpen(false),
    isTournamentOpen, openTournament: () => setIsTournamentOpen(true), closeTournament: () => setIsTournamentOpen(false),
    isCertificationOpen, openCertification: () => setIsCertificationOpen(true), closeCertification: () => setIsCertificationOpen(false),
    tournamentRunCount, setTournamentRunCount, visualQc, handleOpenVisualQc, emitTournamentCommittedHtml,
  };
}

export type WorkbenchDrawerOverlaysState = ReturnType<typeof useWorkbenchDrawerOverlays>;
