// @story 04.1, 04.2
// @implements AC-01, AC-02, AC-03, AC-04
import React from "react";
import { WorkbenchNode, WorkbenchTransition } from "../../features/flow/store/flow-workbench-store";
import { WorkbenchTopNav, ThemeMode } from "./components/WorkbenchTopNav";
import { SessionOverviewPanel } from "./components/SessionOverviewPanel";
import { SettingsModal } from "./components/SettingsModal";
import { NewConversationModal } from "./components/NewConversationModal";
import { OnboardingWizardModal } from "./components/OnboardingWizardModal";
import { DaemonFolderPickerDialog } from "./components/DaemonFolderPickerDialog";
import { WorkbenchBodyLayout } from "./components/WorkbenchBodyLayout";
import { useActivityHeartbeat } from "./hooks/useActivityHeartbeat";
import { useWorkbenchShellState } from "./hooks/useWorkbenchShellState";
import { useOnboardingBootstrap } from "./hooks/useOnboardingBootstrap";
import { useSettingsUrlSync } from "./hooks/useSettingsUrlSync";
import {
  useWorkbenchDrawerOverlays,
  type WorkbenchDrawerOverlaysState,
} from "./hooks/useWorkbenchDrawerOverlays";
import { DEFAULT_FLOW_PROJECT_ID, DEFAULT_INITIAL_NODES, DEFAULT_INITIAL_TRANSITIONS } from "./constants";
import { useTranslation } from "../../hooks/useTranslation";
import { CowokToast } from "../../components/ui/CowokToast";
import { SupportRequestDrawer } from "../../features/support/SupportRequestDrawer";
import { CertificationDrawer } from "../../features/eval-certification/CertificationDrawer";
import { ProjectReadinessModal } from "../../features/visual-qc/ProjectReadinessModal";
import { DesignTournamentStudioDrawer } from "../../features/tournament/DesignTournamentStudioDrawer";
import {
  ContextualStageToolbar,
  resolveStageTabKind,
  resolveStageTabTitle,
} from "./components/ContextualStageToolbar";
import type { LegacySettingsTabId, SettingsTabId } from "../../lib/validations/settings-workspace";
import { apiBrandAssets } from "../../api/brand-assets";
import { apiDeliverables } from "../../api/deliverables";
import { useOverviewInputsCount } from "./hooks/useProjectInputsVault";
import { waitForPendingSessionCreation } from "./hooks/useWorkbenchProjectCreation";
import { sharedChatStore, toSessionChatKey } from "../../features/flow/store/shared-chat-sync";
import { useFormatter } from "../../hooks/useFormatter";
import {
  resolveEffectiveSeverityForProvenance,
  type DeclaredDisplayMode,
  type DesignExceptionWaiver,
  type ProvenanceStatus,
  type SpecQcRuleEvaluation,
  type SpecRuleCode,
} from "../../lib/validations/brand-assets";
import type { DynamicRuleVerdict, QcRunResponseData } from "../../lib/validations/visual-qc";

const DEFAULT_TOAST_DURATION_MS = 5000;
const SPEC_RULE_CODE_LEN = 3;
const DEFAULT_WAIVER_AUDIT_PATH = ".cowok-design/specs/09_QA_ACCEPTANCE.md#approved-user-design-exceptions";
const SPEC_RULE_SOURCE_MAP: Record<SpecRuleCode, string> = {
  R31: "BRAND_IDENTITY.md",
  R32: "DESIGN_TOKENS.md",
  R33: "PATTERN_LIBRARY.md",
  R34: "SURFACE_SPECS.md",
  R35: "CRAFT_AND_INTERACTION.md",
  R36: "DATA_CONTRACT.md",
};

function toSpecRuleCode(raw: string): SpecRuleCode | null {
  const code = raw.slice(0, SPEC_RULE_CODE_LEN);
  if (code === "R31" || code === "R32" || code === "R33" || code === "R34" || code === "R35" || code === "R36") {
    return code;
  }
  return null;
}

function toProvenanceStatus(raw: string): ProvenanceStatus {
  const upper = raw.trim().toUpperCase();
  if (upper === "CONFIRMED") return "CONFIRMED";
  if (upper === "MISSING") return "MISSING";
  return "INFERRED";
}

function toSpecRuleStatus(raw: DynamicRuleVerdict["status"]): SpecQcRuleEvaluation["status"] {
  if (raw === "PASS_WITH_USER_WAIVER") return "PASS_WITH_USER_WAIVER";
  if (raw === "BLOCKER" || raw === "FAIL") return "FAIL";
  if (raw === "WARN") return "WARN";
  if (raw === "INFO") return "INFO";
  return "PASS";
}

function mapDynamicVerdictsToEvaluations(
  verdicts: DynamicRuleVerdict[] | undefined
): SpecQcRuleEvaluation[] {
  if (!verdicts || verdicts.length === 0) return [];
  const mapped: SpecQcRuleEvaluation[] = [];
  for (const item of verdicts) {
    const ruleCode = toSpecRuleCode(item.ruleCode);
    if (!ruleCode) continue;
    const provenanceStatus = toProvenanceStatus(item.provenanceStatus);
    mapped.push({
      ruleCode,
      sourceSpecKey: item.sourceSpecKey || SPEC_RULE_SOURCE_MAP[ruleCode],
      modeId: item.displayModeId || "default",
      provenanceStatus,
      effectiveSeverity: resolveEffectiveSeverityForProvenance(provenanceStatus),
      status: toSpecRuleStatus(item.status),
      message: item.message,
      waiverId: item.waiverId ?? null,
      auditTrailPath: item.auditTrailPath ?? (item.waiverId ? `.cowok-design/specs/09_QA_ACCEPTANCE.md#${item.waiverId}` : DEFAULT_WAIVER_AUDIT_PATH),
    });
  }
  return mapped;
}

function deriveDeclaredModesFromVerdicts(
  compiledModes: DeclaredDisplayMode[],
  verdicts: DynamicRuleVerdict[] | undefined
): DeclaredDisplayMode[] {
  if (compiledModes.length > 0) return compiledModes;
  if (!verdicts || verdicts.length === 0) return [];
  const seen = new Set<string>();
  const out: DeclaredDisplayMode[] = [];
  for (const item of verdicts) {
    const id = item.displayModeId?.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, label: id });
  }
  return out;
}

function useReadinessLayer2State(
  projectId: string,
  isOpen: boolean,
  runResult: QcRunResponseData | null
) {
  const [activeWaivers, setActiveWaivers] = React.useState<DesignExceptionWaiver[]>([]);
  const [compiledModes, setCompiledModes] = React.useState<DeclaredDisplayMode[]>([]);
  const [invalidationTick, setInvalidationTick] = React.useState(0);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const onInvalidated = (ev: Event) => {
      const detailPid = (ev as CustomEvent<{ projectId?: string }>).detail?.projectId;
      if (!detailPid || detailPid === projectId) {
        setInvalidationTick((prev) => prev + 1);
      }
    };
    window.addEventListener("cowok:project-state-invalidated", onInvalidated as EventListener);
    return () => {
      window.removeEventListener("cowok:project-state-invalidated", onInvalidated as EventListener);
    };
  }, [projectId]);

  React.useEffect(() => {
    if (!isOpen || !projectId) return;
    const controller = new AbortController();
    void apiBrandAssets
      .listDesignWaivers(projectId, controller.signal)
      .then((res) => { if (!controller.signal.aborted) setActiveWaivers(res.waivers); })
      .catch(() => undefined);
    void apiBrandAssets
      .compileConstraintsFromSpec(projectId, {}, controller.signal)
      .then((res) => { if (!controller.signal.aborted) setCompiledModes(res.declaredModes); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [projectId, isOpen, invalidationTick]);

  const specRuleEvaluations = React.useMemo(
    () => mapDynamicVerdictsToEvaluations(runResult?.dynamicRuleVerdicts),
    [runResult?.dynamicRuleVerdicts]
  );
  const declaredModes = React.useMemo(
    () => deriveDeclaredModesFromVerdicts(compiledModes, runResult?.dynamicRuleVerdicts),
    [compiledModes, runResult?.dynamicRuleVerdicts]
  );

  return { declaredModes, specRuleEvaluations, activeWaivers };
}

export type { ThemeMode };

export interface WorkbenchShellProps {
  projectId?: string;
  projectName?: string;
  initialNodes?: WorkbenchNode[];
  initialTransitions?: WorkbenchTransition[];
}

function createWorkbenchShellStyle(fontSize: string): React.CSSProperties {
  return {
    display: "flex", flexDirection: "column", width: "100%", height: "100%", minHeight: 0,
    overflow: "hidden", backgroundColor: "var(--bg-canvas)", color: "var(--text-primary)",
    fontFamily: "var(--font-sans)", fontSize,
  };
}

export const WorkbenchSettingsDialog: React.FC<{
  settings: ReturnType<typeof useWorkbenchShellState>["settings"];
  projectId: string;
  onCloseSettings?: () => void;
  onTabChange?: (tab: SettingsTabId) => void;
}> = ({ settings, projectId, onCloseSettings, onTabChange }) => (
  <SettingsModal
    isOpen={settings.isSettingsOpen}
    onClose={onCloseSettings || (() => settings.setIsSettingsOpen(false))}
    projectId={projectId}
    currentTheme={settings.themeMode}
    onThemeChange={settings.setThemeMode}
    currentLocale={settings.currentLocale}
    onLocaleChange={settings.setCurrentLocale}
    currentFontSize={settings.currentFontSize}
    onFontSizeChange={settings.setCurrentFontSize}
    uiDensity={settings.uiDensity}
    onUiDensityChange={settings.setUiDensity}
    performancePrefs={settings.performancePrefs}
    onPerformancePrefsChange={settings.setPerformancePrefs}
    updateChannel={settings.updateChannel}
    onUpdateChannelChange={settings.setUpdateChannel}
    verifiedLicenseSummary={settings.verifiedLicenseSummary}
    onVerifiedLicenseChange={settings.setVerifiedLicenseSummary}
    activeTab={settings.settingsActiveTab}
    onTabChange={onTabChange || settings.setSettingsActiveTab}
  />
);

const WorkbenchConnectedBody: React.FC<{
  shell: ReturnType<typeof useWorkbenchShellState>;
  isOnboardingOpen: boolean;
  isSupportDrawerOpen: boolean;
  isTournamentOpen: boolean;
  isCertificationOpen: boolean;
  tournamentRunCount: number;
  onOpenVisualQc: () => void;
  onOpenTournament: () => void;
  onOpenCertification: () => void;
  onOpenSettingsWithUrl: (tab?: LegacySettingsTabId) => void;
  resolvedProjectName: string;
  resolvedProjectId: string;
  defaultSessionTitle: string;
}> = ({
  shell,
  isOnboardingOpen,
  isSupportDrawerOpen,
  isTournamentOpen,
  isCertificationOpen,
  tournamentRunCount,
  onOpenVisualQc,
  onOpenTournament,
  onOpenCertification,
  onOpenSettingsWithUrl,
  resolvedProjectName,
  resolvedProjectId,
  defaultSessionTitle,
}) => {
  const { t, locale } = useTranslation();
  const { formatTime } = useFormatter({ locale });
  const { settings, sessionManager: sm, store, state } = shell;
  const anyShellModalOpen = Boolean(
    settings.isSettingsOpen || sm.isNewConvoModalOpen || sm.pickerState.isOpen || isOnboardingOpen || isSupportDrawerOpen || isTournamentOpen || isCertificationOpen
  );
  const handleCreateDeliverableSession = React.useCallback(
    (opts: {
      kind: "app" | "website" | "deck";
      sessionMode: "new_clean" | "new_carryover";
      carryoverSummary?: string;
      draftText?: string;
    }) => {
      const titleByKind = {
        deck: t("chat.newDeliverable.sessionDeckTitle", "Presentation mới"),
        website: t("chat.newDeliverable.sessionWebsiteTitle", "Website mới"),
        app: t("chat.newDeliverable.sessionAppTitle", "Web App mới"),
      } as const;
      const sessionTitle = titleByKind[opts.kind];
      const entryKind = opts.kind === "deck" ? "presentation" : "fe-dag";
      const newSessionId = sm.handleCreateInProject(resolvedProjectId, sessionTitle, entryKind);
      const targetKey = toSessionChatKey(resolvedProjectId, newSessionId);
      if (opts.draftText) {
        sharedChatStore.setDraft(targetKey, opts.draftText);
      }
      if (opts.carryoverSummary) {
        const nowMs = Date.now();
        sharedChatStore.appendMessage(targetKey, {
          id: `carryover-${nowMs}`,
          sender: "agent",
          text: `${t("chat.newDeliverable.carryoverBanner", "Tóm tắt ý tưởng chuyển tiếp (kế thừa Brand dự án)")}:\n${opts.carryoverSummary}`,
          timestamp: formatTime(nowMs),
          createdAtMs: nowMs,
        });
      }
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("cowok:deliverable-intent-selected", {
            detail: { sessionId: newSessionId, kind: opts.kind },
          })
        );
      }
      const isUuidProj = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(resolvedProjectId);
      if (isUuidProj) {
        void waitForPendingSessionCreation(newSessionId)
          .then(() =>
            apiDeliverables.createDeliverable(resolvedProjectId, {
              kind: opts.kind,
              title: sessionTitle,
              sessionMode: opts.sessionMode,
              carryoverSummary: opts.carryoverSummary,
              sessionId: newSessionId,
            })
          )
          .then((res) => {
            if (typeof window !== "undefined") {
              window.dispatchEvent(
                new CustomEvent("cowok:open-deliverable-tab", {
                  detail: { projectId: resolvedProjectId, sessionId: newSessionId, capsule: res.capsule },
                })
              );
            }
          })
          .catch(() => undefined);
      }
    },
    [formatTime, resolvedProjectId, sm, t]
  );
  return (
    <WorkbenchBodyLayout
      projectName={resolvedProjectName} projectId={resolvedProjectId} projects={sm.projects} sessions={sm.sessions}
      activeSessionId={sm.activeSessionId} onSelectSession={sm.setActiveSessionId}
      onOpenNewConversationModal={() => sm.setIsNewConvoModalOpen(true)} onOpenSettings={onOpenSettingsWithUrl}
      currentLocale={settings.currentLocale} onLocaleChange={settings.setCurrentLocale} themeMode={settings.themeMode} onThemeChange={settings.setThemeMode}
      isSidebarCollapsed={shell.isSidebarCollapsed} onToggleSidebar={shell.toggleSidebar}
      onToggleProjectFolder={sm.toggleProjectFolder}
      onCreateSessionInProject={(id, customTitle, entryKind) => sm.handleCreateInProject(id, customTitle || defaultSessionTitle, entryKind)}
      onCreateDeliverableSession={handleCreateDeliverableSession}
      onTogglePinSession={sm.handleTogglePinSession} onRenameSession={sm.handleRenameSession}
      onDeleteSession={sm.handleDeleteSession} onRenameProject={sm.handleRenameProject}
      onDeleteProject={sm.handleDeleteProject}
      archivedProjectIds={sm.archivedProjectIds}
      archivedSessionIds={sm.archivedSessionIds}
      onArchiveProject={sm.handleArchiveProject}
      onUnarchiveProject={sm.handleUnarchiveProject}
      onArchiveSession={sm.handleArchiveSession}
      onUnarchiveSession={sm.handleUnarchiveSession}
      onLinkProjectFolder={(id) => {
        const target = sm.projects.find((p) => p.id === id);
        sm.openPromoteFolderPicker(id, target?.name);
      }}
      activeTabId={shell.activeTabId}
      onTabChange={(id, format) => { shell.setActiveTabId(id); store.setActiveFormatTab(format); }}
      splitter={shell.splitter} attachments={shell.attachments} graphHandlers={shell.graphHandlers}
      isModalOpen={anyShellModalOpen}
      onOpenVisualQc={onOpenVisualQc}
      onOpenTournament={onOpenTournament}
      onOpenCertification={onOpenCertification}
      activeTournamentRunCount={tournamentRunCount}
      state={state} store={store}
    />
  );
};

const WorkbenchToastBar: React.FC<{
  kind: "success" | "danger" | "warning";
  message: string;
  undoProjectId?: string;
  testId: string;
  onUndo?: (id: string) => void;
  onDismiss: () => void;
}> = ({ kind, message, undoProjectId, testId, onUndo, onDismiss }) => {
  const { t } = useTranslation();
  const hasUndo = Boolean(undoProjectId && onUndo);
  return (
    <CowokToast
      tone={kind}
      message={message}
      testId={testId}
      actionLabel={hasUndo ? t("workbench.undoRestoreBtn", "Hoàn tác") : undefined}
      actionTestId={hasUndo ? "toast-undo-restore-btn" : undefined}
      onAction={hasUndo && undoProjectId && onUndo ? () => onUndo(undoProjectId) : undefined}
      onDismiss={onDismiss}
      durationMs={hasUndo ? 0 : DEFAULT_TOAST_DURATION_MS}
    />
  );
};

const WorkbenchModalsAndToasts: React.FC<{
  shell: ReturnType<typeof useWorkbenchShellState>;
  resolvedProjectId: string;
  isOnboardingOpen: boolean;
  daemonWarning: string | null;
  onCloseOnboarding: () => void;
  onSetDaemonWarning: (msg: string | null) => void;
  onCloseSettings: () => void;
  onSettingsTabChange: (tab: SettingsTabId) => void;
}> = ({ shell, resolvedProjectId, isOnboardingOpen, daemonWarning, onCloseOnboarding, onSetDaemonWarning, onCloseSettings, onSettingsTabChange }) => {
  const { settings, sessionManager } = shell;
  return (
    <>
      <NewConversationModal
        isOpen={sessionManager.isNewConvoModalOpen} onClose={() => sessionManager.setIsNewConvoModalOpen(false)}
        projects={sessionManager.projects} activeProjectId={sessionManager.activeProjectId}
        existingSessions={sessionManager.sessions}
        onCreateInProject={sessionManager.handleCreateInProject} onCreateNewProject={sessionManager.handleCreateNewProject}
        onCreateStandalone={sessionManager.handleCreateStandalone}
      />
      <DaemonFolderPickerDialog
        isOpen={sessionManager.pickerState.isOpen} mode={sessionManager.pickerState.mode}
        projectId={sessionManager.pickerState.projectId} initialSlug={sessionManager.pickerState.initialSlug}
        onClose={sessionManager.closeFolderPicker}
        onConfirmPromote={async (projId, targetDir) => { await sessionManager.handleConfirmPromote(projId, targetDir); }}
      />
      <OnboardingWizardModal
        isOpen={isOnboardingOpen} onDaemonSyncWarning={onSetDaemonWarning}
        onClose={onCloseOnboarding} onComplete={onCloseOnboarding}
      />
      {daemonWarning && <WorkbenchToastBar kind="warning" message={daemonWarning} testId="workbench-daemon-warning" onDismiss={() => onSetDaemonWarning(null)} />}
      {sessionManager.toastState && (
        <WorkbenchToastBar
          kind={sessionManager.toastState.kind} message={sessionManager.toastState.message}
          undoProjectId={sessionManager.toastState.undoProjectId} testId="workbench-status-toast"
          onUndo={(id) => void sessionManager.handleRestoreProject(id)} onDismiss={sessionManager.dismissToast}
        />
      )}
      <WorkbenchSettingsDialog settings={settings} projectId={resolvedProjectId} onCloseSettings={onCloseSettings} onTabChange={onSettingsTabChange} />
    </>
  );
};

function resolveActiveProject(
  shell: ReturnType<typeof useWorkbenchShellState>,
  fallbackProjectId: string,
  fallbackProjectName: string,
) {
  const { activeSession, sessionManager } = shell;
  const targetId = activeSession?.projectId || sessionManager.activeProjectId || fallbackProjectId;
  const activeProject = sessionManager.projects.find((p) => p.id === targetId);
  return {
    activeProjectId: activeProject?.id,
    resolvedProjectId: activeProject?.id || sessionManager.activeProjectId || fallbackProjectId,
    resolvedProjectName: activeProject?.name || fallbackProjectName,
    activeSessionTitle: activeSession?.title,
    isStandaloneConversation: !activeSession?.projectId,
  };
}

const WorkbenchOverlayDrawers: React.FC<{
  overlays: WorkbenchDrawerOverlaysState;
  resolvedProjectId: string;
  activeProjectId?: string;
  activeTabTitle: string;
  activeTabKind: ReturnType<typeof resolveStageTabKind>;
  locale: string;
}> = ({ overlays, resolvedProjectId, activeProjectId, activeTabTitle, activeTabKind, locale }) => {
  const layer2 = useReadinessLayer2State(
    resolvedProjectId,
    overlays.visualQc.isReadinessOpen,
    overlays.visualQc.runResult
  );
  const handleOpenAuditTrail = React.useCallback(
    (auditPath: string, waiverId?: string) => {
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("cowok:open-spec-audit-trail", {
            detail: { projectId: resolvedProjectId, auditPath, waiverId },
          })
        );
      }
    },
    [resolvedProjectId]
  );

  return (
    <>
      <ProjectReadinessModal
        open={overlays.visualQc.isReadinessOpen}
        projectId={resolvedProjectId}
        onClose={() => overlays.visualQc.setIsReadinessOpen(false)}
        runResult={overlays.visualQc.runResult}
        isRunning={overlays.visualQc.isRunning}
        onRunQc={() => void overlays.visualQc.runQc()}
        onDeterministicFix={() => void overlays.visualQc.runDeterministicFix()}
        declaredModes={layer2.declaredModes}
        specRuleEvaluations={layer2.specRuleEvaluations}
        activeWaivers={layer2.activeWaivers}
        onOpenAuditTrail={handleOpenAuditTrail}
      />
      <DesignTournamentStudioDrawer
        isOpen={overlays.isTournamentOpen}
        onClose={overlays.closeTournament}
        projectId={resolvedProjectId}
        activeTabTitle={activeTabTitle}
        activeTabKind={activeTabKind}
        onActiveRunCountChange={overlays.setTournamentRunCount}
        onCommittedHtml={overlays.emitTournamentCommittedHtml}
      />
      <SupportRequestDrawer isOpen={overlays.isSupportDrawerOpen} onClose={overlays.closeSupport} locale={locale} />
      <CertificationDrawer isOpen={overlays.isCertificationOpen} onClose={overlays.closeCertification} projectId={activeProjectId} locale={locale} />
    </>
  );
};

export const WorkbenchShell: React.FC<WorkbenchShellProps> = ({
  projectId = DEFAULT_FLOW_PROJECT_ID,
  projectName = "cowok-design",
  initialNodes = DEFAULT_INITIAL_NODES,
  initialTransitions = DEFAULT_INITIAL_TRANSITIONS,
}) => {
  const { t } = useTranslation();
  useActivityHeartbeat();
  const shell = useWorkbenchShellState(initialNodes, initialTransitions, projectId);
  const { settings } = shell;
  const proj = resolveActiveProject(shell, projectId, projectName);
  const onboarding = useOnboardingBootstrap();
  const settingsUrl = useSettingsUrlSync(settings);
  const overlays = useWorkbenchDrawerOverlays(proj.resolvedProjectId, shell.activeTabId, shell.activeSession?.id);
  const [isOverviewOpen, setIsOverviewOpen] = React.useState(false);
  const [overviewInitialFocus, setOverviewInitialFocus] = React.useState<"overview" | "specs" | null>(null);
  React.useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onOpenSpecs = () => {
      setOverviewInitialFocus("specs");
      setIsOverviewOpen(true);
    };
    window.addEventListener("cowok:open-hidden-specs", onOpenSpecs);
    return () => window.removeEventListener("cowok:open-hidden-specs", onOpenSpecs);
  }, []);
  const effectiveOverviewCount = useOverviewInputsCount(proj.resolvedProjectId, shell.attachments.attachmentChips);
  const activeTabKind = resolveStageTabKind(shell.activeTabId, shell.state.activeFormatTab);
  const activeTabTitle = resolveStageTabTitle(shell.activeTabId, shell.state.activeFormatTab);

  return (
    <div className={`workbench-shell theme-${settings.themeMode}`} data-theme={settings.themeMode} data-flow-hydrated={shell.isFlowHydrated ? "true" : "false"} style={createWorkbenchShellStyle(settings.currentFontSize)}>
      <WorkbenchTopNav
        projectId={proj.resolvedProjectId}
        projectName={proj.resolvedProjectName}
        activeSessionTitle={proj.activeSessionTitle}
        isStandaloneConversation={proj.isStandaloneConversation}
        themeMode={settings.themeMode}
        onOpenSupportDrawer={overlays.openSupport}
        isSessionOverviewOpen={isOverviewOpen}
        onToggleSessionOverview={() => {
          setOverviewInitialFocus("overview");
          setIsOverviewOpen((v) => !v);
        }}
        overviewCount={effectiveOverviewCount}
        stageToolbarSlot={
          <ContextualStageToolbar
            variant="inline"
            projectId={proj.resolvedProjectId}
            activeTabId={shell.activeTabId}
            activeFormatTab={shell.state.activeFormatTab}
            onOpenVisualQc={overlays.handleOpenVisualQc}
            onOpenTournament={overlays.openTournament}
            onOpenCertification={overlays.openCertification}
            activeTournamentRunCount={overlays.tournamentRunCount}
          />
        }
      />
      <WorkbenchConnectedBody shell={shell} isOnboardingOpen={onboarding.isOnboardingOpen} isSupportDrawerOpen={overlays.isSupportDrawerOpen} isTournamentOpen={overlays.isTournamentOpen} isCertificationOpen={overlays.isCertificationOpen} tournamentRunCount={overlays.tournamentRunCount} onOpenVisualQc={overlays.handleOpenVisualQc} onOpenTournament={overlays.openTournament} onOpenCertification={overlays.openCertification} onOpenSettingsWithUrl={settingsUrl.openSettingsWithUrl} resolvedProjectName={proj.resolvedProjectName} resolvedProjectId={proj.resolvedProjectId} defaultSessionTitle={t("workbench.defaultNewSessionTitle", "Phiên thiết kế mới")} />
      <WorkbenchModalsAndToasts shell={shell} resolvedProjectId={proj.resolvedProjectId} isOnboardingOpen={onboarding.isOnboardingOpen} daemonWarning={onboarding.daemonWarning} onCloseOnboarding={onboarding.closeOnboarding} onSetDaemonWarning={onboarding.setDaemonWarning} onCloseSettings={settingsUrl.closeSettingsWithUrl} onSettingsTabChange={settingsUrl.handleSettingsTabChange} />
      <WorkbenchOverlayDrawers overlays={overlays} resolvedProjectId={proj.resolvedProjectId} activeProjectId={proj.activeProjectId} activeTabTitle={activeTabTitle} activeTabKind={activeTabKind} locale={settings.currentLocale} />
      <SessionOverviewPanel
        isOpen={isOverviewOpen}
        onClose={() => { setIsOverviewOpen(false); setOverviewInitialFocus(null); }}
        projectId={proj.resolvedProjectId}
        activeSessionId={shell.activeSession?.id}
        activePortalKey={shell.state.activePortalKey}
        activeScreenId={shell.state.nodes.find((n) => n.id === shell.state.selectedNodeId)?.screenKey || shell.state.nodes[0]?.screenKey}
        attachmentChips={shell.attachments.attachmentChips}
        attachmentSnippets={shell.attachments.attachmentSnippets}
        activeTournamentRunCount={overlays.tournamentRunCount}
        initialFocus={overviewInitialFocus}
      />
    </div>
  );
};
