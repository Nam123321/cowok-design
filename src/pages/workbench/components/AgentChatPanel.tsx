// @story 04.1, 04.4
// @implements AC-02, AC-04 (Left-Open Chat Drawer with Node Scope Chips, Zero useEffect)
import React, { useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { CowokToast } from "../../../components/ui/CowokToast";
import { apiChatVault } from "../../../api/chat-vault";
import { DecisionEngineOnboardingCard } from "../../../features/chat-vault/DecisionEngineOnboardingCard";
import { useTranslation } from "../../../hooks/useTranslation";
import type { DeliverableKind } from "../../../lib/validations/deliverables";
import { useAgentChatConversation } from "../hooks/useAgentChatConversation";
import { AgentChatComposer, type DeliverableIntentSelection } from "./AgentChatComposer";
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

const AgentChatOnboardingSection: React.FC<{
  visible: boolean;
  projectId?: string;
  chat: ReturnType<typeof useAgentChatConversation>;
  onOpenSettings?: (tab?: "general" | "models" | "mcp" | "automations") => void;
}> = ({ visible, projectId, chat, onOpenSettings }) => {
  if (!visible) return null;
  const openModelsSettings = onOpenSettings ? () => onOpenSettings("models") : undefined;
  return (
    <div style={{ padding: "8px 10px", borderBottom: "1px solid var(--border-subtle)" }}>
      <DecisionEngineOnboardingCard
        enterpriseLocalOnlyLock={chat.enterpriseLocalOnlyLock}
        onToggleLocalOnlyLock={chat.setEnterpriseLocalOnlyLock}
        selectedModel={chat.decisionConfig?.selectedDecisionModel ?? "typesafe_jev"}
        onSelectModel={chat.selectDecisionModel}
        activeStatus={chat.decisionConfig?.activeStatus}
        hasConfiguredKey={chat.decisionConfig?.hasConfiguredKey ?? false}
        maskedKeyHint={chat.decisionConfig?.maskedKeyHint ?? null}
        projectId={projectId}
        onConfigUpdated={chat.syncDecisionConfig}
        onOpenSettings={openModelsSettings}
        compact
      />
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

const AgentChatExpandedBody: React.FC<{
  props: AgentChatPanelProps;
  chat: ReturnType<typeof useAgentChatConversation>;
  learn: ReturnType<typeof useChatLearnController>;
  showVaultOnboarding: boolean;
  onToggleVaultOnboarding: () => void;
  activeDeliverableIntent: DeliverableKind | null;
  onSelectDeliverableIntent: (sel: DeliverableIntentSelection) => void;
  onClearDeliverableIntent: () => void;
  onSendWithDeliverableIntent: () => void;
}> = (p) => {
  const { t } = useTranslation();
  const { props, chat, learn } = p;
  const latestHumanMsg = [...chat.messages].reverse().find((m) => m.sender === "human") ?? null;
  const candidateInsight = latestHumanMsg?.text.trim() || chat.inputValue.trim();
  const conversationMessageCount = chat.messages.filter((m) => m.id !== "msg-1").length;
  const handlePasteBinaryFiles = (files: File[]) => {
    chat.setChatVaultError(null);
    uploadPastedChatFiles({ files, sessionId: props.activeSessionId || "session-1", projectId: props.projectId, onError: chat.setChatVaultError, fallbackError: t("cas.uploadFailed", "Upload failed") });
  };
  const onProposeCta = () => {
    learn.triggerLearnProposal(candidateInsight, "chat_cta", latestHumanMsg ? `chat_cta:${latestHumanMsg.id}` : "chat_cta:draft").catch(() => undefined);
  };

  return (
    <aside className="workbench-chat-panel" aria-label={t("chat.agentTitle", "cowok Agent")} style={{ width: `${props.width}px`, height: "100%", display: "flex", flexDirection: "column", backgroundColor: "var(--bg-canvas)", borderRight: "1px solid var(--border-subtle)", boxSizing: "border-box", flexShrink: 0, position: "relative", fontFamily: "var(--font-sans)" }}>
      <AgentChatHeader onToggleShorten={props.onToggleShorten} onToggleVaultOnboarding={p.onToggleVaultOnboarding} isVaultOnboardingOpen={p.showVaultOnboarding} proposalControls={props.proposalControls} />
      <AgentChatOnboardingSection visible={p.showVaultOnboarding} projectId={props.projectId} chat={chat} onOpenSettings={props.onOpenSettings} />
      <LeftChatScopeChips projectId={props.projectId} sessionId={props.activeSessionId} selectedNodes={props.selectedNodes || []} activeElementFfId={props.activeElementFfId} onClearElementFfId={props.onClearElementFfId} onDeselectNode={props.onDeselectNode} onFocusNode={props.onFocusNode} />
      <AgentChatStream messages={chat.messages} showScrollBottom={chat.showScrollBottom} onScrollMessages={chat.handleScrollMessages} onScrollToBottom={chat.scrollToBottom} messagesEndRef={chat.messagesEndRef} onSelectSdiVariant={(intentId, pid, variantId) => { chat.handleSelectSdiVariant(intentId, pid, variantId).catch(() => undefined); }} onForkFromMessage={(msg) => { chat.handleForkFromMessage(msg).catch(() => undefined); }} onReplaceVaultReceipt={chat.handleReplaceVaultReceipt} onRevokeVaultReceipt={chat.handleRevokeVaultReceipt} />
      {chat.chatVaultError && <div data-testid="agent-chat-vault-error" style={{ padding: "6px 12px", fontSize: "11px", color: "var(--state-danger)", backgroundColor: "var(--bg-subtle)", borderTop: "1px solid var(--border-subtle)" }}>{chat.chatVaultError}</div>}
      {candidateInsight && <ChatLearnProposeStrip busy={learn.learnBusy} onPropose={onProposeCta} />}
      <AgentChatComposer
        inputValue={chat.inputValue} onInputChange={chat.setInputValue} onSend={p.onSendWithDeliverableIntent} isProcessing={chat.isProcessing} onStop={chat.handleStop}
        attachmentChips={props.attachmentChips || []} onRemoveAttachmentChip={props.onRemoveAttachmentChip} onAttachClick={props.onAttachClick} onAttachFiles={props.onAttachFiles}
        onPasteBinaryFiles={handlePasteBinaryFiles} onOpenSettings={props.onOpenSettings} conversationMessageCount={conversationMessageCount}
        activeDeliverableIntent={p.activeDeliverableIntent} onSelectDeliverableIntent={p.onSelectDeliverableIntent} onClearDeliverableIntent={p.onClearDeliverableIntent}
      />
      {learn.learnToast && <CowokToast tone={learn.learnToast.tone} message={learn.learnToast.message} testId="chat-learn-toast" bottomOffset="raised" onDismiss={learn.dismissToast} />}
    </aside>
  );
};

export const AgentChatPanel: React.FC<AgentChatPanelProps> = (props) => {
  const { t } = useTranslation();
  const [showVaultOnboarding, setShowVaultOnboarding] = useState(false);
  const { resolvedElementFfId, resolvedClearElementFfId } = useStageElementFfIdBridge(props.activeElementFfId, props.onClearElementFfId);
  const chat = useAgentChatConversation({
    attachmentChips: props.attachmentChips || [], onSendMessage: props.onSendMessage, projectId: props.projectId,
    activeSessionId: props.activeSessionId, selectedNodes: props.selectedNodes, attachmentSnippets: props.attachmentSnippets, onClearAttachments: props.onClearAttachments,
  });
  const learn = useChatLearnController({ projectId: props.projectId, inputValue: chat.inputValue, setInputValue: chat.setInputValue, onBaseSend: chat.handleSend, t });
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
      chat={chat} learn={learn} showVaultOnboarding={showVaultOnboarding} onToggleVaultOnboarding={() => setShowVaultOnboarding((v) => !v)}
      activeDeliverableIntent={intent.activeDeliverableIntent} onSelectDeliverableIntent={intent.handleSelectDeliverableIntent}
      onClearDeliverableIntent={() => intent.setActiveDeliverableIntent(null)} onSendWithDeliverableIntent={intent.handleSendWithDeliverableIntent}
    />
  );
};
