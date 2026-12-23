// @story 04.1, 04.4
// @implements AC-02, AC-04 (Left-Open Chat Drawer with Node Scope Chips, Zero useEffect)
import React, { useEffect, useState } from "react";
import { apiBotFleet } from "../../../api/bot-fleet";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { CowokToast } from "../../../components/ui/CowokToast";
import {
  JitPermissionCard,
  type JitPermissionCardStatus,
  type JitPermissionDecisionSubmission,
} from "../../../components/workbench/JitPermissionCard";
import { persistPastedChatFiles } from "../../../features/chat-vault/chat-image-preview-store";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type { JitPermissionCard as JitPermissionCardData } from "../../../lib/validations/bot-fleet";
import type { DeliverableKind } from "../../../lib/validations/deliverables";
import { sharedChatStore, toSessionChatKey } from "../../../features/flow/store/shared-chat-sync";
import {
  TAB_DRAG_STATE_EVENT,
  type CanvasTabDragState,
} from "../../../features/flow/utils/canvas-tab-pointer-drag";
import { useAgentChatConversation } from "../hooks/useAgentChatConversation";
import { useChatBookmarks } from "../hooks/useChatBookmarks";
import { useChatTurnQueue } from "../hooks/useChatTurnQueue";
import { AgentChatComposer, type DeliverableIntentSelection } from "./AgentChatComposer";
import { ChatHitlQuestionTray, extractActiveHitlQuestion } from "./ChatHitlQuestionTray";
import { ChatQueueTray } from "./ChatQueueTray";
import { type ChatMessage } from "./AgentChatStream";
import { AgentChatStream } from "./AgentChatStream";
import {
  AgentChatHeader,
  ChatCollapsedRail,
  LeftChatScopeChips,
  type ChatProposalControls,
  type ScopeNodeChip,
} from "./AgentChatPanelRail";
import {
  useChatLearnController,
  useDeliverableIntentHandlers,
  useStageElementFfIdBridge,
} from "./useChatLearnAndElementBridge";

export type { ChatMessage, ChatProposalControls, ScopeNodeChip };

export interface AgentChatPanelProps {
  projectId?: string;
  activeSessionId?: string;
  availableNodes?: ReadonlyArray<{ id: string; screenKey: string; title?: string }>;
  selectedNodes?: ScopeNodeChip[];
  onDeselectNode?: (nodeId: string) => void;
  onFocusNode?: (nodeId: string) => void;
  isShortened: boolean;
  onToggleShorten: () => void;
  width: number;
  attachmentChips?: string[];
  attachmentSnippets?: Record<string, string>;
  onRemoveAttachmentChip?: (chip: string) => void;
  onSendMessage?: (text: string) => void;
  onAttachClick?: () => void;
  onAttachFiles?: (fileNames: string[], snippetsByName?: Record<string, string>) => void;
  onClearAttachments?: () => void;
  onOpenSettings?: (tab?: "general" | "models" | "mcp" | "automations") => void;
  proposalControls?: ChatProposalControls;
  activeElementFfId?: string | null;
  onClearElementFfId?: () => void;
  onCreateDeliverableSession?: (opts: {
    kind: DeliverableKind;
    sessionMode: "new_clean" | "new_carryover";
    carryoverSummary?: string;
    draftText?: string;
  }) => void;
  pendingPermissionCard?: JitPermissionCardData | null;
  pendingPermissionStatus?: JitPermissionCardStatus;
  pendingPermissionError?: string | null;
  onPermissionDecision?: (submission: JitPermissionDecisionSubmission) => Promise<void> | void;
}

const LEARN_ICON_SIZE = 11;
const LEARN_BTN_WEIGHT = 600;
const STROKE_DEFAULT = 1.85;

const ChatLearnProposeStrip: React.FC<{ busy: boolean; onPropose: () => void }> = ({ busy, onPropose }) => {
  const { t } = useTranslation();
  return (
    <div style={{ padding: "4px 12px 0", display: "flex", alignItems: "center", justifyContent: "flex-end", gap: "6px" }}>
      <button
        type="button" data-testid="chat-learn-propose-btn" disabled={busy} onClick={onPropose}
        style={{
          display: "inline-flex", alignItems: "center", gap: "5px", padding: "3px 8px", borderRadius: "var(--radius-pill)",
          border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-surface)", color: "var(--text-secondary)",
          fontSize: "10.5px", fontWeight: LEARN_BTN_WEIGHT, cursor: busy ? "wait" : "pointer",
        }}
      >
        <BrandIcon name="sparkles" size={LEARN_ICON_SIZE} strokeWidth={STROKE_DEFAULT} color="var(--action-primary)" />
        <span>{t("learnPropose.saveAsLessonBtn", "Lưu thành bài học")}</span>
      </button>
    </div>
  );
};

function focusChatComposerInput(): void {
  if (typeof document === "undefined") return;
  document.querySelector<HTMLTextAreaElement>('[data-testid="chat-composer-textarea"]')?.focus();
}

function useExpandedChatTurnState(opts: {
  props: AgentChatPanelProps;
  chat: ReturnType<typeof useAgentChatConversation>;
  learn: ReturnType<typeof useChatLearnController>;
}) {
  const { t, locale } = useTranslation();
  const { formatTime } = useFormatter({ locale });
  const { props, chat, learn } = opts;
  const sessionKey = toSessionChatKey(props.projectId, props.activeSessionId);
  const bookmarks = useChatBookmarks(sessionKey, chat.messages);
  const queue = useChatTurnQueue({
    sessionKey, projectId: props.projectId, activeSessionId: props.activeSessionId, isProcessing: chat.isProcessing,
    processingBySession: chat.processingBySession, stoppedManuallyRef: chat.stoppedManuallyRef,
    stoppedManuallyBySessionRef: chat.stoppedManuallyBySessionRef, setInputValue: chat.setInputValue,
    onClearAttachments: props.onClearAttachments, onStopActiveTurn: chat.handleStop,
    onDispatchExplicitTurn: chat.dispatchExplicitTurn, formatTime, t,
  });

  useEffect(() => {
    chat.setSteerInjectedHandler(queue.acknowledgeInjectedSteers);
    return () => chat.setSteerInjectedHandler(null);
  }, [chat.setSteerInjectedHandler, queue.acknowledgeInjectedSteers]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.dispatchEvent(new CustomEvent("cowok:session-queue-state", { detail: { sessionKey, isProcessing: chat.isProcessing, queuedCount: queue.queuedTurns.length } }));
  }, [sessionKey, chat.isProcessing, queue.queuedTurns.length]);

  const latestHumanMsg = [...chat.messages].reverse().find((m) => m.sender === "human") ?? null;
  const candidateInsight = latestHumanMsg?.text.trim() || chat.inputValue.trim();
  return {
    t, sessionKey, bookmarks, queue, candidateInsight,
    activeHitlQuestion: extractActiveHitlQuestion(chat.messages),
    conversationMessageCount: chat.messages.filter((m) => m.id !== "msg-1").length,
    handleQueueSend: () => queue.enqueueTurn({ text: chat.inputValue, attachmentChips: props.attachmentChips || [], attachmentSnippets: props.attachmentSnippets }),
    handlePasteBinaryFiles: (files: File[]) => {
      chat.setChatVaultError(null);
      persistPastedChatFiles({ files, sessionId: props.activeSessionId || "session-1", projectId: props.projectId, onError: chat.setChatVaultError, fallbackError: t("cas.uploadFailed", "Upload failed") });
    },
    onProposeCta: () => learn.triggerLearnProposal(candidateInsight, "chat_cta", latestHumanMsg ? `chat_cta:${latestHumanMsg.id}` : "chat_cta:draft").catch(() => undefined),
  };
}

const AgentChatExpandedBody: React.FC<{
  props: AgentChatPanelProps;
  chat: ReturnType<typeof useAgentChatConversation>;
  learn: ReturnType<typeof useChatLearnController>;
  activeDeliverableIntent: DeliverableKind | null;
  onSelectDeliverableIntent: (sel: DeliverableIntentSelection) => void;
  onClearDeliverableIntent: () => void;
  onSendWithDeliverableIntent: () => void;
}> = (p) => {
  const { props, chat, learn } = p;
  const { t, sessionKey, bookmarks, queue, candidateInsight, activeHitlQuestion, conversationMessageCount, handleQueueSend, handlePasteBinaryFiles, onProposeCta } = useExpandedChatTurnState({ props, chat, learn });
  const [pointerDragState, setPointerDragState] = useState<CanvasTabDragState | null>(null);
  const [livePermStatus, setLivePermStatus] = useState<JitPermissionCardStatus>("pending");
  const [livePermError, setLivePermError] = useState<string | null>(null);
  const [dismissedPermId, setDismissedPermId] = useState<string | null>(null);
  const rawLivePermCard = chat.liveStream?.pendingPermissionCard ?? null;
  const activePermissionCard =
    props.pendingPermissionCard ??
    (rawLivePermCard && rawLivePermCard.requestId !== dismissedPermId ? rawLivePermCard : null);

  useEffect(() => {
    setLivePermStatus("pending");
    setLivePermError(null);
  }, [activePermissionCard?.requestId]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onDragState = (ev: Event) => {
      const detail = (ev as CustomEvent<CanvasTabDragState>).detail;
      if (!detail || !detail.active) {
        setPointerDragState(null);
        return;
      }
      setPointerDragState(detail);
    };
    window.addEventListener(TAB_DRAG_STATE_EVENT, onDragState);
    return () => window.removeEventListener(TAB_DRAG_STATE_EVENT, onDragState);
  }, []);

  const isHoveringPanel = pointerDragState?.active && pointerDragState.hoverTarget === "chat-composer";
  const isAnyTabDragging = Boolean(pointerDragState?.active);
  const dropHint = chat.inputValue.trim()
    ? t("chat.dropInsertInlineTagHint", "Thả để chèn thẻ gọn tại con trỏ")
    : t("chat.dropAttachTrayHint", "Thả để đính kèm vào khung chat");

  return (
    <aside
      className="workbench-chat-panel"
      data-drag-over={isHoveringPanel ? "true" : undefined}
      aria-label={t("chat.agentTitle", "cowok Agent")}
      style={{
        width: `${props.width}px`,
        height: "100%",
        minHeight: 0,
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
        backgroundColor: "var(--bg-canvas)",
        borderRight: "1px solid var(--border-subtle)",
        outline: isHoveringPanel
          ? "2px solid var(--action-primary)"
          : isAnyTabDragging
            ? "1.5px dashed var(--border-focus)"
            : "none",
        outlineOffset: "-2px",
        boxSizing: "border-box",
        flexShrink: 0,
        position: "relative",
        fontFamily: "var(--font-sans)",
        transition: "outline-color 140ms ease, box-shadow 140ms ease",
        boxShadow: isHoveringPanel ? "inset 0 0 0 4px var(--focus-ring)" : "none",
      }}
    >
      {isAnyTabDragging && (
        <div
          data-testid="chat-panel-tab-drop-overlay"
          style={{
            position: "absolute",
            inset: "10px",
            borderRadius: "var(--radius-md)",
            backgroundColor: "var(--bg-selected)",
            border: isHoveringPanel
              ? "2px dashed var(--action-primary)"
              : "1.5px dashed var(--border-focus)",
            boxShadow: isHoveringPanel ? "0 12px 32px rgba(75, 127, 255, 0.22)" : "none",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: "6px",
            padding: "16px",
            textAlign: "center",
            opacity: isHoveringPanel ? 0.94 : 0.72,
            zIndex: 40,
            pointerEvents: "none",
            transition: "opacity 140ms ease, transform 140ms ease, border-color 140ms ease",
            transform: isHoveringPanel ? "scale(1)" : "scale(0.985)",
          }}
        >
          <span
            style={{
              width: "36px",
              height: "36px",
              borderRadius: "50%",
              backgroundColor: isHoveringPanel ? "var(--action-primary)" : "var(--bg-surface)",
              color: isHoveringPanel ? "var(--action-primary-fg)" : "var(--action-primary)",
              border: "1px solid var(--border-focus)",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              transition: "all 140ms ease",
            }}
          >
            <BrandIcon name="file" size={16} color="currentColor" />
          </span>
          <span style={{ fontSize: "12.5px", fontWeight: 600, color: "var(--action-primary)" }}>
            {dropHint}
          </span>
          <span
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: "11px",
              color: "var(--text-secondary)",
              maxWidth: "90%",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {pointerDragState?.shortLabel}
          </span>
        </div>
      )}
      <AgentChatHeader onToggleShorten={props.onToggleShorten} proposalControls={props.proposalControls} />
      <AgentChatStream
        messages={chat.messages} projectId={props.projectId} availableNodes={props.availableNodes} onFocusNode={props.onFocusNode}
        liveStream={chat.liveStream} showScrollBottom={chat.showScrollBottom}
        onScrollMessages={chat.handleScrollMessages} onScrollToBottom={chat.scrollToBottom} messagesEndRef={chat.messagesEndRef}
        onSelectSdiVariant={(intentId, pid, variantId) => { chat.handleSelectSdiVariant(intentId, pid, variantId).catch(() => undefined); }}
        onForkFromMessage={(msg) => { chat.handleForkFromMessage(msg).catch(() => undefined); }}
        onReplaceVaultReceipt={chat.handleReplaceVaultReceipt} onRevokeVaultReceipt={chat.handleRevokeVaultReceipt}
        bookmarkedIds={bookmarks.bookmarkedIds} orderedBookmarks={bookmarks.orderedBookmarks} activeBookmarkId={bookmarks.activeBookmarkId}
        highlightedMessageId={bookmarks.highlightedMessageId} onToggleBookmark={bookmarks.toggleBookmark}
        onRecallMessage={(msg) => { void chat.handleRecallMessage(msg).finally(() => focusChatComposerInput()); }}
        onRemoveBookmark={bookmarks.removeBookmark} onClearAllBookmarks={bookmarks.clearAllBookmarks}
        onJumpToBookmark={bookmarks.jumpToBookmark} onJumpPrevBookmark={bookmarks.jumpPrevBookmark} onJumpNextBookmark={bookmarks.jumpNextBookmark}
      />
      {chat.chatVaultError && <div data-testid="agent-chat-vault-error" style={{ padding: "6px 12px", fontSize: "11px", color: "var(--state-danger)", backgroundColor: "var(--bg-subtle)", borderTop: "1px solid var(--border-subtle)" }}>{chat.chatVaultError}</div>}
      {candidateInsight && <ChatLearnProposeStrip busy={learn.learnBusy} onPropose={onProposeCta} />}
      <ChatHitlQuestionTray
        question={activeHitlQuestion}
        onConfirmOption={(q, ids) => {
          if (q.sourceKind === "sdi" && q.intentId && q.projectId && ids[0]) { chat.handleSelectSdiVariant(q.intentId, q.projectId, ids[0]).catch(() => undefined); return; }
          const pickedText = q.options.filter((o) => ids.includes(o.id)).map((o) => o.title).join(", ");
          if (pickedText) chat.dispatchExplicitTurn({ text: pickedText });
        }}
        onConfirmCustom={(q, customText, ids) => {
          if (q.sourceKind === "sdi" && q.intentId) sharedChatStore.resolveSdiClarification(sessionKey, q.intentId, ids[0] ?? "custom", "ready");
          const pickedTitles = q.options.filter((o) => ids.includes(o.id)).map((o) => o.title);
          chat.dispatchExplicitTurn({ text: pickedTitles.length > 0 ? `${pickedTitles.join(", ")} — ${customText}` : customText });
        }}
      />
      {activePermissionCard && (
        <JitPermissionCard
          card={activePermissionCard}
          status={props.pendingPermissionCard ? props.pendingPermissionStatus : livePermStatus}
          errorMessage={props.pendingPermissionCard ? props.pendingPermissionError : livePermError}
          onDecision={async (submission) => {
            if (props.onPermissionDecision) {
              await props.onPermissionDecision(submission);
              return;
            }
            setLivePermStatus("submitting");
            setLivePermError(null);
            try {
              await apiBotFleet.submitPermissionDecision(submission);
              setLivePermStatus("resolved");
              setDismissedPermId(submission.requestId);
            } catch (err) {
              setLivePermStatus("pending");
              setLivePermError(err instanceof Error ? err.message : String(err));
            }
          }}
        />
      )}
      <ChatQueueTray items={queue.queuedTurns} onEdit={queue.editQueuedTurn} onRunNow={queue.runQueuedTurnNow} onRemove={queue.removeQueuedTurn} />
      <LeftChatScopeChips projectId={props.projectId} sessionId={props.activeSessionId} selectedNodes={props.selectedNodes || []} activeElementFfId={props.activeElementFfId} onClearElementFfId={props.onClearElementFfId} onDeselectNode={props.onDeselectNode} onFocusNode={props.onFocusNode} />
      <AgentChatComposer
        projectId={props.projectId} inputValue={chat.inputValue} onInputChange={chat.setInputValue} onSend={p.onSendWithDeliverableIntent} onQueueSend={handleQueueSend} isProcessing={chat.isProcessing} onStop={chat.handleStop}
        attachmentChips={props.attachmentChips || []} attachmentSnippets={props.attachmentSnippets} onRemoveAttachmentChip={props.onRemoveAttachmentChip} onAttachClick={props.onAttachClick} onAttachFiles={props.onAttachFiles}
        onPasteBinaryFiles={handlePasteBinaryFiles} onOpenSettings={props.onOpenSettings} conversationMessageCount={conversationMessageCount}
        activeDeliverableIntent={p.activeDeliverableIntent} onSelectDeliverableIntent={p.onSelectDeliverableIntent} onClearDeliverableIntent={p.onClearDeliverableIntent}
      />
      {learn.learnToast && <CowokToast tone={learn.learnToast.tone} message={learn.learnToast.message} testId="chat-learn-toast" bottomOffset="raised" onDismiss={learn.dismissToast} />}
    </aside>
  );
};

export const AgentChatPanel: React.FC<AgentChatPanelProps> = (props) => {
  const { resolvedElementFfId, resolvedClearElementFfId } = useStageElementFfIdBridge(props.activeElementFfId, props.onClearElementFfId);
  const chat = useAgentChatConversation({
    attachmentChips: props.attachmentChips || [], onSendMessage: props.onSendMessage, projectId: props.projectId,
    activeSessionId: props.activeSessionId, selectedNodes: props.selectedNodes, attachmentSnippets: props.attachmentSnippets, onClearAttachments: props.onClearAttachments,
  });
  const learn = useChatLearnController({ projectId: props.projectId, inputValue: chat.inputValue, setInputValue: chat.setInputValue, onBaseSend: chat.handleSend, t: useTranslation().t });
  const intent = useDeliverableIntentHandlers({
    projectId: props.projectId, activeSessionId: props.activeSessionId, messages: chat.messages,
    inputValue: chat.inputValue, setInputValue: chat.setInputValue, onCreateDeliverableSession: props.onCreateDeliverableSession, onComposerSend: learn.handleComposerSend,
  });

  if (props.isShortened) {
    return <ChatCollapsedRail onToggleShorten={props.onToggleShorten} proposalControls={props.proposalControls} attachmentsCount={props.attachmentChips?.length || 0} />;
  }
  return (
    <AgentChatExpandedBody
      props={{ ...props, activeElementFfId: resolvedElementFfId, onClearElementFfId: resolvedClearElementFfId }}
      chat={chat} learn={learn}
      activeDeliverableIntent={intent.activeDeliverableIntent} onSelectDeliverableIntent={intent.handleSelectDeliverableIntent}
      onClearDeliverableIntent={() => intent.setActiveDeliverableIntent(null)} onSendWithDeliverableIntent={intent.handleSendWithDeliverableIntent}
    />
  );
};
