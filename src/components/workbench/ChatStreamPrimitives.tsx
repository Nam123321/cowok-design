// @story 04.4, 18.2
// @implements Thin Strangler-Fig facade preserving ChatStreamPrimitives exports
import React from "react";
import { useTranslation } from "@/hooks/useTranslation";
import { formatRelativeChatTime } from "@/utils/formatRelativeChatTime";
import type { ProseNodeLinkTarget } from "./ChatMessageProse";
import { AgentMessageItem } from "./chat-stream/AgentMessageItem";
import { HumanMessageItem } from "./chat-stream/HumanMessageItem";
import {
  AVAILABLE_CHAT_MODELS,
  buildMessageBookmarkStyle,
  shouldShowDesignSystemCta,
  type ChatMessage,
  type SdiClarificationCardData,
} from "./chat-stream/chatStreamTypes";

export {
  AVAILABLE_CHAT_MODELS,
  shouldShowDesignSystemCta,
  type ChatMessage,
  type SdiClarificationCardData,
};

export interface ChatStreamItemProps {
  msg: ChatMessage;
  projectId?: string;
  availableNodes?: ReadonlyArray<ProseNodeLinkTarget>;
  onFocusNode?: (nodeId: string) => void;
  isBookmarked?: boolean;
  isBookmarkHighlighted?: boolean;
  onToggleBookmark?: (messageId: string) => void;
  onRecallMessage?: (msg: ChatMessage) => void;
  /** @deprecated Clarification choices are rendered interactively in the composer tray. */
  onSelectSdiVariant?: (intentId: string, projectId: string, variantId: string) => void;
  onForkFromMessage?: (msg: ChatMessage) => void;
  onReplaceVaultReceipt?: (receiptId: string, newSecret: string) => Promise<void>;
  onRevokeVaultReceipt?: (receiptId: string) => Promise<void>;
}

export const ChatStreamItem: React.FC<ChatStreamItemProps> = ({
  msg,
  projectId,
  availableNodes,
  onFocusNode,
  isBookmarked = false,
  isBookmarkHighlighted = false,
  onToggleBookmark,
  onRecallMessage,
  onForkFromMessage,
  onReplaceVaultReceipt,
  onRevokeVaultReceipt,
}) => {
  const { t, locale } = useTranslation();
  const displayTime = formatRelativeChatTime(msg.createdAtMs, msg.timestamp, locale, t);
  const bookmarkStyle = buildMessageBookmarkStyle(isBookmarked, isBookmarkHighlighted);
  if (msg.sender === "human") {
    return (
      <HumanMessageItem
        msg={msg}
        projectId={projectId}
        displayTime={displayTime}
        isBookmarked={isBookmarked}
        bookmarkStyle={bookmarkStyle}
        onToggleBookmark={onToggleBookmark}
        onRecallMessage={onRecallMessage}
        onForkFromMessage={onForkFromMessage}
        onReplaceVaultReceipt={onReplaceVaultReceipt}
        onRevokeVaultReceipt={onRevokeVaultReceipt}
      />
    );
  }
  return (
    <AgentMessageItem
      msg={msg}
      displayTime={displayTime}
      availableNodes={availableNodes}
      onFocusNode={onFocusNode}
      isBookmarked={isBookmarked}
      bookmarkStyle={bookmarkStyle}
      onToggleBookmark={onToggleBookmark}
      onForkFromMessage={onForkFromMessage}
      onReplaceVaultReceipt={onReplaceVaultReceipt}
      onRevokeVaultReceipt={onRevokeVaultReceipt}
    />
  );
};
