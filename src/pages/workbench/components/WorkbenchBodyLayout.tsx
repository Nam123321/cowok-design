// @story 04.1, 04.4
// @implements AC-01, AC-02, AC-04, AC-06, AC-07, AC-08
import React from "react";
import { apiFlowExecution } from "@/api/flow-execution";
import { apiElementComment } from "@/api/element-comment";
import {
  dispatchNavigateToComment,
  registerCommentTarget,
} from "@/features/flow/utils/comment-navigation-registry";
import { useTranslation } from "../../../hooks/useTranslation";
import { FlowWorkbenchState, createNewFlowWorkbenchStore } from "../../../features/flow/store/flow-workbench-store";
import { sharedChatStore } from "../../../features/flow/store/shared-chat-sync";
import { MainSidebar, ChatSession } from "./MainSidebar";
import { AgentChatPanel } from "./AgentChatPanel";
import { CanvasTabItem } from "../../../features/flow/components/CompanionCanvasTab";
import { useNodeProposalController } from "../../../features/proposals/hooks/useNodeProposalController";
import { useWorkbenchSplitter } from "../hooks/useWorkbenchSplitter";
import { useWorkbenchAttachments } from "../hooks/useWorkbenchAttachments";
import { useWorkbenchGraphHandlers } from "../hooks/useWorkbenchGraphHandlers";
import type { LegacySettingsTabId } from "../../../lib/validations/settings-workspace";
import type { JitPermissionCard } from "../../../lib/validations/bot-fleet";
import type { JitPermissionCardStatus, JitPermissionDecisionSubmission } from "../../../components/workbench/JitPermissionCard";
import { ThemeMode } from "./WorkbenchTopNav";
import { DEFAULT_FLOW_PROJECT_ID, WorkbenchProject } from "../constants";
import { WorkbenchCanvasTabArea, WorkbenchSplitterDivider } from "./WorkbenchCanvasTabArea";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface WorkbenchBodyLayoutProps {
  projectName: string;
  projectId?: string;
  projects: WorkbenchProject[];
  sessions: ChatSession[];
  activeSessionId: string;
  onSelectSession: (id: string) => void;
  onOpenNewConversationModal: () => void;
  onOpenSettings: (tab?: LegacySettingsTabId) => void;
  currentLocale: string;
  onLocaleChange?: (locale: string) => void;
  themeMode: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
  isSidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  onToggleProjectFolder: (projId: string) => void;
  onCreateSessionInProject?: (projId: string, title?: string, entryKind?: "fe-dag" | "presentation") => void;
  onCreateDeliverableSession?: (opts: {
    kind: "app" | "website" | "deck";
    sessionMode: "new_clean" | "new_carryover";
    carryoverSummary?: string;
    draftText?: string;
  }) => void;
  onTogglePinSession?: (sessionId: string) => void;
  onRenameSession?: (sessionId: string, newTitle: string) => void;
  onDeleteSession?: (sessionId: string) => void;
  onRenameProject?: (projId: string, newName: string) => void;
  onDeleteProject?: (projId: string) => void;
  archivedProjectIds?: string[];
  archivedSessionIds?: string[];
  onArchiveProject?: (projId: string) => void;
  onUnarchiveProject?: (projId: string) => void;
  onArchiveSession?: (sessionId: string) => void;
  onUnarchiveSession?: (sessionId: string) => void;
  onLinkProjectFolder?: (projId: string) => void;
  pendingPermissionCard?: JitPermissionCard | null;
  pendingPermissionStatus?: JitPermissionCardStatus;
  pendingPermissionError?: string | null;
  onPermissionDecision?: (submission: JitPermissionDecisionSubmission) => Promise<void> | void;
  activeTabId: string;
  onTabChange: (id: string, format: CanvasTabItem["format"]) => void;
  splitter: ReturnType<typeof useWorkbenchSplitter>;
  attachments: ReturnType<typeof useWorkbenchAttachments>;
  graphHandlers: ReturnType<typeof useWorkbenchGraphHandlers>;
  isModalOpen?: boolean;
  onOpenVisualQc?: () => void;
  onOpenTournament?: () => void;
  onOpenCertification?: () => void;
  activeTournamentRunCount?: number;
  state: FlowWorkbenchState;
  store: ReturnType<typeof createNewFlowWorkbenchStore>;
}

const VIEWPORT_FOCUS_OFFSET_X = 300;
const VIEWPORT_FOCUS_OFFSET_Y = 200;
const QUOTE_PILL_Z_INDEX = 100;
const FONT_WEIGHT_SEMIBOLD = 600;

function useSlideStudioAutoCollapse(isChatShortened: boolean, toggleShortenChat: () => void) {
  React.useEffect(() => {
    const onSlideStudioEntered = () => { if (!isChatShortened) toggleShortenChat(); };
    window.addEventListener("cowok:slide-studio-entered", onSlideStudioEntered);
    return () => window.removeEventListener("cowok:slide-studio-entered", onSlideStudioEntered);
  }, [isChatShortened, toggleShortenChat]);
}

function useWorkbenchBodyController(p: WorkbenchBodyLayoutProps, canvasProjectId: string | undefined) {
  useSlideStudioAutoCollapse(p.splitter.isChatShortened, p.splitter.handleToggleShortenChat);
  const resolvedProjectId = canvasProjectId ?? "";
  const focusNode = React.useCallback((nodeId: string) => {
    p.store.selectNode(nodeId, false);
    const hasDagViewport =
      typeof document !== "undefined" && Boolean(document.querySelector('[data-testid="dag-canvas-2d"]'));
    if (hasDagViewport) {
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("cowok:focus-dag-node", { detail: { nodeId, targetZoom: 1 } }));
      }
      return;
    }
    const target = p.state.nodes.find((n) => n.id === nodeId);
    if (target) p.store.setViewport({ panX: -target.posX + VIEWPORT_FOCUS_OFFSET_X, panY: -target.posY + VIEWPORT_FOCUS_OFFSET_Y, zoom: 1 });
  }, [p.state.nodes, p.store]);
  React.useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onNavigateToComment = (ev: Event) => {
      const detail = (ev as CustomEvent<{ nodeId?: string }>).detail;
      if (!detail?.nodeId) return;
      focusNode(detail.nodeId);
    };
    const onLookupByShortId = (ev: Event) => {
      const detail = (ev as CustomEvent<{ shortId?: string; projectId?: string }>).detail;
      const shortId = detail?.shortId?.trim();
      const targetProjId = detail?.projectId || canvasProjectId;
      if (!shortId || !targetProjId || !UUID_RE.test(targetProjId)) return;
      const candidateNodes = p.state.nodes.slice(0, 40);
      void Promise.allSettled(
        candidateNodes.map(async (node) => {
          const list = await apiElementComment.getComments(targetProjId, node.id);
          for (const c of list) {
            registerCommentTarget({
              commentId: c.id,
              projectId: c.projectId || targetProjId,
              nodeId: c.nodeId || node.id,
              elementFfId: c.elementFfId,
              commentBody: c.content,
            });
          }
          return list.find((c) => c.id.endsWith(shortId)) ?? null;
        })
      ).then((results) => {
        for (const res of results) {
          if (res.status === "fulfilled" && res.value) {
            const c = res.value;
            dispatchNavigateToComment({
              nodeId: c.nodeId,
              commentId: c.id,
              shortId,
              elementFfId: c.elementFfId,
            });
            return;
          }
        }
      });
    };
    window.addEventListener("cowok:navigate-to-comment", onNavigateToComment);
    window.addEventListener("cowok:navigate-to-comment-lookup", onLookupByShortId);
    return () => {
      window.removeEventListener("cowok:navigate-to-comment", onNavigateToComment);
      window.removeEventListener("cowok:navigate-to-comment-lookup", onLookupByShortId);
    };
  }, [canvasProjectId, focusNode, p.state.nodes]);
  const handleSelectNodeSubSession = (compositeKey: string, projId: string, sessId: string, nodeId: string) => {
    p.onSelectSession(sessId);
    p.store.selectNode(nodeId);
    sharedChatStore.markScopeCleared(compositeKey);
    if (UUID_RE.test(projId)) {
      void apiFlowExecution.markNodeSessionRead(projId, { sessionId: sessId, nodeId }).then(() => sharedChatStore.bumpSubSessionsVersion()).catch(() => {});
    }
    focusNode(nodeId);
  };
  const selectedScopeNodes = p.state.nodes.filter((n) => n.id === p.state.selectedNodeId || (p.state.selectedNodeIds && p.state.selectedNodeIds.includes(n.id)));
  const primaryNode = selectedScopeNodes.find((n) => n.id === p.state.selectedNodeId) || selectedScopeNodes[0] || null;
  const sessionNodeIds = React.useMemo(() => p.state.nodes.map((n) => n.id), [p.state.nodes]);
  const proposalCtrl = useNodeProposalController({
    projectId: canvasProjectId, activeSessionId: p.activeSessionId, sessionNodeIds, selectedNodeId: p.state.selectedNodeId,
    selectedNodeKey: primaryNode?.screenKey || null, isModalOpen: Boolean(p.isModalOpen), isInlineCodeOpen: false,
  });
  return { resolvedProjectId, focusNode, handleSelectNodeSubSession, selectedScopeNodes, primaryNode, proposalCtrl };
}

const QuoteFloatingPill: React.FC<{ quoteTooltip: WorkbenchBodyLayoutProps["attachments"]["quoteTooltip"]; onQuote: (text: string) => void }> = ({ quoteTooltip, onQuote }) => {
  const { t } = useTranslation();
  if (!quoteTooltip?.visible) return null;
  return (
    <div
      className="quote-floating-pill" data-testid="quote-floating-pill"
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => onQuote(quoteTooltip.text)}
      style={{ position: "fixed", left: `${quoteTooltip.x}px`, top: `${quoteTooltip.y}px`, zIndex: QUOTE_PILL_Z_INDEX, display: "flex", alignItems: "center", gap: "4px", padding: "4px 10px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-elevated)", border: "1px solid var(--action-primary)", boxShadow: "var(--shadow-lg)", color: "var(--text-primary)", fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, cursor: "pointer", userSelect: "none" }}
    >
      <span>{t("chat.quoteToChat", "Quote vào Chat")}</span>
    </div>
  );
};

export const WorkbenchBodyLayout: React.FC<WorkbenchBodyLayoutProps> = (p) => {
  const { t } = useTranslation();
  const activeSession = p.sessions.find((s) => s.id === p.activeSessionId);
  const isStandaloneSession = Boolean(activeSession && !activeSession.projectId);
  const canvasProjectId = isStandaloneSession ? undefined : (p.projectId || DEFAULT_FLOW_PROJECT_ID);
  const { resolvedProjectId, focusNode, handleSelectNodeSubSession, selectedScopeNodes, primaryNode, proposalCtrl } = useWorkbenchBodyController(p, canvasProjectId);
  const sidebarProjectId = p.projectId || DEFAULT_FLOW_PROJECT_ID;
  const activeSubSessionKey = canvasProjectId && p.state.selectedNodeId ? `${canvasProjectId}::${p.activeSessionId}::${p.state.selectedNodeId}` : null;
  const chatProjectId = isStandaloneSession ? undefined : resolvedProjectId;
  const chatAvailableNodes = React.useMemo(
    () => p.state.nodes.map((n) => ({ id: n.id, screenKey: n.screenKey, title: n.title })),
    [p.state.nodes]
  );
  return (
    <div className="workbench-body-layout" aria-label={t("workbench.appName", "cowok-design")} style={{ display: "flex", flex: 1, minHeight: 0, minWidth: 0, overflowX: "auto", overflowY: "hidden", position: "relative", scrollBehavior: "smooth", width: "100%" }}>
      <MainSidebar
        projectName={p.projectName} projectId={sidebarProjectId} projects={p.projects} sessions={p.sessions}
        activeSessionId={p.activeSessionId} nodes={p.state.nodes} activeSubSessionKey={activeSubSessionKey}
        onSelectSession={p.onSelectSession} onSelectNodeSubSession={handleSelectNodeSubSession}
        onOpenNewConversationModal={p.onOpenNewConversationModal} onOpenSettings={p.onOpenSettings}
        currentLocale={p.currentLocale} onLocaleChange={p.onLocaleChange} themeMode={p.themeMode} onThemeChange={p.onThemeChange}
        isCollapsed={p.isSidebarCollapsed} onToggleCollapse={p.onToggleSidebar}
        onToggleProjectFolder={p.onToggleProjectFolder} onCreateSessionInProject={p.onCreateSessionInProject}
        onTogglePinSession={p.onTogglePinSession} onRenameSession={p.onRenameSession} onDeleteSession={p.onDeleteSession}
        onRenameProject={p.onRenameProject} onDeleteProject={p.onDeleteProject} onLinkProjectFolder={p.onLinkProjectFolder}
        archivedProjectIds={p.archivedProjectIds} archivedSessionIds={p.archivedSessionIds}
        onArchiveProject={p.onArchiveProject} onUnarchiveProject={p.onUnarchiveProject}
        onArchiveSession={p.onArchiveSession} onUnarchiveSession={p.onUnarchiveSession}
      />
      <div className="dual-main-panel" style={{ display: "flex", flex: 1, minWidth: 0, minHeight: 0, height: "100%", overflow: "hidden", position: "relative" }}>
        <AgentChatPanel
          projectId={chatProjectId} activeSessionId={p.activeSessionId} availableNodes={chatAvailableNodes} selectedNodes={selectedScopeNodes}
          onDeselectNode={(id) => p.store.selectNode(id, true)} onFocusNode={focusNode}
          width={p.splitter.chatWidth} isShortened={p.splitter.isChatShortened}
          onToggleShorten={p.splitter.handleToggleShortenChat} attachmentChips={p.attachments.attachmentChips}
          attachmentSnippets={p.attachments.attachmentSnippets}
          onRemoveAttachmentChip={p.attachments.handleRemoveAttachmentChip} onAttachFiles={p.attachments.handleAddFileChips}
          onClearAttachments={p.attachments.handleClearAttachments} onOpenSettings={p.onOpenSettings}
          onCreateDeliverableSession={p.onCreateDeliverableSession}
          pendingPermissionCard={p.pendingPermissionCard}
          pendingPermissionStatus={p.pendingPermissionStatus}
          pendingPermissionError={p.pendingPermissionError}
          onPermissionDecision={p.onPermissionDecision}
          proposalControls={{ selectedNodeId: p.state.selectedNodeId, selectedNodeKey: primaryNode?.screenKey || null, proposalsCount: proposalCtrl.proposalsCount, isDesignerTalkOpen: proposalCtrl.isDesignerTalkOpen, isDrawerOpen: proposalCtrl.isDrawerOpen, onToggleDesignerTalk: () => proposalCtrl.setIsDesignerTalkOpen((prev) => !prev), onToggleDrawer: () => proposalCtrl.setIsDrawerOpen((prev) => !prev) }}
        />
        <WorkbenchSplitterDivider isDragging={p.splitter.isDraggingSplitter} onMouseDown={p.splitter.handleSplitterMouseDown} />
        <WorkbenchCanvasTabArea
          state={p.state} store={p.store} projectId={canvasProjectId} chatProjectId={chatProjectId} sessionId={p.activeSessionId}
          sessionTitle={activeSession?.title} sessionEntryKind={activeSession?.entryKind} activeTabId={p.activeTabId} onTabChange={p.onTabChange}
          graphHandlers={p.graphHandlers} onCommentOnNode={p.attachments.handleCommentOnNode}
          onAddQuoteChip={p.attachments.handleAddQuoteChip} isLeftChatCollapsed={p.splitter.isChatShortened}
          attachmentChips={p.attachments.attachmentChips} attachmentSnippets={p.attachments.attachmentSnippets}
          onRemoveAttachmentChip={p.attachments.handleRemoveAttachmentChip}
          onAttachFiles={p.attachments.handleAddFileChips}
          onClearAttachments={p.attachments.handleClearAttachments}
          onOpenSettings={p.onOpenSettings} onOpenLeftChat={p.splitter.isChatShortened ? p.splitter.handleToggleShortenChat : undefined}
          onOpenVisualQc={p.onOpenVisualQc}
          onOpenTournament={p.onOpenTournament}
          onOpenCertification={p.onOpenCertification}
          activeTournamentRunCount={p.activeTournamentRunCount}
          proposalController={proposalCtrl}
        />
        {p.splitter.isDraggingSplitter && (
          <div
            data-testid="workbench-splitter-drag-shield"
            style={{ position: "fixed", inset: 0, zIndex: 9999, cursor: "col-resize", userSelect: "none" }}
          />
        )}
      </div>
      <QuoteFloatingPill quoteTooltip={p.attachments.quoteTooltip} onQuote={p.attachments.handleAddQuoteChip} />
    </div>
  );
};
