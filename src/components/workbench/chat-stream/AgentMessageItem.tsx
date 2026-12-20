// @story 04.4, 18.2
// @implements Agent message stream item renderer extracted from ChatStreamPrimitives
import React from "react";
import { useTranslation } from "@/hooks/useTranslation";
import { VaultReceiptCard } from "@/features/chat-vault/VaultReceiptCard";
import { ChatMessageProse, type ProseNodeLinkTarget } from "../ChatMessageProse";
import {
  AgentTraceSummaryRow,
  BookmarkMessageButton,
  DesignSystemDiscoveryPill,
  ForkFromTurnButton,
  SdiClarificationBox,
} from "./ChatStreamActions";
import { WEIGHT_SEMIBOLD, type ChatMessage } from "./chatStreamTypes";

export interface AgentMessageItemProps {
  msg: ChatMessage;
  displayTime: string;
  availableNodes?: ReadonlyArray<ProseNodeLinkTarget>;
  onFocusNode?: (nodeId: string) => void;
  isBookmarked: boolean;
  bookmarkStyle: React.CSSProperties;
  onToggleBookmark?: (messageId: string) => void;
  onForkFromMessage?: (msg: ChatMessage) => void;
  onReplaceVaultReceipt?: (receiptId: string, newSecret: string) => Promise<void>;
  onRevokeVaultReceipt?: (receiptId: string) => Promise<void>;
}

export const AgentMessageItem: React.FC<AgentMessageItemProps> = ({
  msg,
  displayTime,
  availableNodes,
  onFocusNode,
  isBookmarked,
  bookmarkStyle,
  onToggleBookmark,
  onForkFromMessage,
  onReplaceVaultReceipt,
  onRevokeVaultReceipt,
}) => {
  const { t } = useTranslation();
  return (
    <div
      data-chat-msg-id={msg.id}
      data-bookmarked={isBookmarked ? "true" : undefined}
      className="chat-agent-prose"
      data-quotable="true"
      style={{ alignSelf: "stretch", width: "100%", color: "var(--text-primary)", fontSize: "13px", lineHeight: "1.6", padding: "4px 6px", boxSizing: "border-box", wordBreak: "break-word", ...bookmarkStyle }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "6px", marginBottom: "4px", fontSize: "11px", color: "var(--text-muted)" }}>
        <span style={{ fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>
          {t("chat.agentTitle", "cowok Agent")}
        </span>
        <span>•</span>
        <span data-testid={`chat-msg-time-${msg.id}`} style={{ fontFamily: "var(--font-mono)", fontSize: "10px" }}>
          {displayTime}
        </span>
        <span style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: "2px" }}>
          <BookmarkMessageButton msgId={msg.id} isBookmarked={isBookmarked} onToggleBookmark={onToggleBookmark} />
          <ForkFromTurnButton msg={msg} onForkFromMessage={onForkFromMessage} />
        </span>
      </div>
      <div style={{ paddingLeft: "2px" }}>
        <AgentTraceSummaryRow msgId={msg.id} reactTrace={msg.reactTrace} skillTrace={msg.skillTrace} />
        <ChatMessageProse text={msg.text} availableNodes={availableNodes} onFocusNode={onFocusNode} />
        <DesignSystemDiscoveryPill msg={msg} />
      </div>
      {msg.vaultReceipt && <VaultReceiptCard receipt={msg.vaultReceipt} onReplace={onReplaceVaultReceipt} onRevoke={onRevokeVaultReceipt} />}
      {msg.sdiClarification && <SdiClarificationBox sdi={msg.sdiClarification} />}
    </div>
  );
};
