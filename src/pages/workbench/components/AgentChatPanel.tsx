// @story 04.1, 04.4
// @implements AC-02, AC-04 (Left-Open Chat Drawer with Node Scope Chips, Zero useEffect)
import React, { useEffect } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { CowokToast } from "../../../components/ui/CowokToast";
import { apiChatVault } from "../../../api/chat-vault";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type { DeliverableKind } from "../../../lib/validations/deliverables";
import { sharedChatStore, toSessionChatKey } from "../../../features/flow/store/shared-chat-sync";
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

function uploadPastedChatFiles(opts: {
  files: File[];
  sessionId: string;
  projectId?: string;
  onError: (msg: string) => void;
  fallbackError: string;
}): void {
  for (const f of opts.files) {
    apiChatVault
      .uploadAttachment({ sessionId: opts.sessionId, projectId: opts.projectId ?? null, file: f, filename: f.name })
      .catch((err) => { opts.onError(err instanceof Error ? err.message : opts.fallbackError); });
  }
}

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
      uploadPastedChatFiles({ files, sessionId: props.activeSessionId || "session-1", projectId: props.projectId, onError: chat.setChatVaultError, fallbackError: t("cas.uploadFailed", "Upload failed") });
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

  return (
    <aside className="workbench-chat-panel" aria-label={t("chat.agentTitle", "cowok Agent")} style={{ width: `${props.width}px`, height: "100%", minHeight: 0, overflow: "hidden", display: "flex", flexDirection: "column", backgroundColor: "var(--bg-canvas)", borderRight: "1px solid var(--border-subtle)", boxSizing: "border-box", flexShrink: 0, position: "relative", fontFamily: "var(--font-sans)" }}>
      <AgentChatHeader
        onToggleShorten={props.onToggleShorten}
        proposalControls={props.proposalControls}
      />
      <AgentChatStream
        messages={chat.messages} liveStream={chat.liveStream} showScrollBottom={chat.showScrollBottom}
        onScrollMessages={chat.handleScrollMessages} onScrollToBottom={chat.scrollToBottom} messagesEndRef={chat.messagesEndRef}
        onSelectSdiVariant={(intentId, pid, variantId) => { chat.handleSelectSdiVariant(intentId, pid, variantId).catch(() => undefined); }}
        onForkFromMessage={(msg) => { chat.handleForkFromMessage(msg).catch(() => undefined); }}
        onReplaceVaultReceipt={chat.handleReplaceVaultReceipt} onRevokeVaultReceipt={chat.handleRevokeVaultReceipt}
        bookmarkedIds={bookmarks.bookmarkedIds} orderedBookmarks={bookmarks.orderedBookmarks} activeBookmarkId={bookmarks.activeBookmarkId}
        highlightedMessageId={bookmarks.highlightedMessageId} onToggleBookmark={bookmarks.toggleBookmark}
        onRecallMessage={(msg) => { chat.setInputValue(msg.text); focusChatComposerInput(); }}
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
      <ChatQueueTray items={queue.queuedTurns} onEdit={queue.editQueuedTurn} onRunNow={queue.runQueuedTurnNow} onRemove={queue.removeQueuedTurn} />
      <LeftChatScopeChips projectId={props.projectId} sessionId={props.activeSessionId} selectedNodes={props.selectedNodes || []} activeElementFfId={props.activeElementFfId} onClearElementFfId={props.onClearElementFfId} onDeselectNode={props.onDeselectNode} onFocusNode={props.onFocusNode} />
      <AgentChatComposer
        inputValue={chat.inputValue} onInputChange={chat.setInputValue} onSend={p.onSendWithDeliverableIntent} onQueueSend={handleQueueSend} isProcessing={chat.isProcessing} onStop={chat.handleStop}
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
