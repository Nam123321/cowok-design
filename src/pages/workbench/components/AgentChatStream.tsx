// @story 04.1, 04.4
import React, { useRef } from "react";
import { ChatStreamItem, type ChatMessage } from "@/components/workbench/ChatPrimitivesBridge";
import type { ChatBookmarkEntry } from "../hooks/useChatBookmarks";
import { ChatBookmarkDock } from "./ChatBookmarkDock";
import { ChatLiveActivityBlock, type LiveStreamState } from "./ChatLiveActivityBlock";

export { ChatStreamItem, type ChatMessage };

interface AgentChatStreamProps {
  messages: ChatMessage[];
  liveStream?: LiveStreamState | null;
  showScrollBottom: boolean;
  onScrollMessages: (e: React.UIEvent<HTMLDivElement>) => void;
  onScrollToBottom: () => void;
  messagesEndRef: React.RefObject<HTMLDivElement | null>;
  onSelectSdiVariant?: (intentId: string, projectId: string, variantId: string) => void;
  onForkFromMessage?: (msg: ChatMessage) => void;
  onReplaceVaultReceipt?: (receiptId: string, newSecret: string) => Promise<void>;
  onRevokeVaultReceipt?: (receiptId: string) => Promise<void>;
  bookmarkedIds?: ReadonlySet<string>;
  orderedBookmarks?: readonly ChatBookmarkEntry[];
  activeBookmarkId?: string | null;
  highlightedMessageId?: string | null;
  onToggleBookmark?: (messageId: string) => void;
  onRecallMessage?: (msg: ChatMessage) => void;
  onRemoveBookmark?: (messageId: string) => void;
  onClearAllBookmarks?: () => void;
  onJumpToBookmark?: (messageId: string, streamEl?: HTMLDivElement | null) => void;
  onJumpPrevBookmark?: (streamEl?: HTMLDivElement | null) => void;
  onJumpNextBookmark?: (streamEl?: HTMLDivElement | null) => void;
}

const STREAM_WRAPPER_STYLE: React.CSSProperties = {
  position: "relative",
  flex: 1,
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
};

const STREAM_CONTAINER_STYLE: React.CSSProperties = {
  flex: 1, minHeight: 0, overflowY: "auto", padding: "14px 14px", display: "flex", flexDirection: "column",
  gap: "14px", backgroundColor: "var(--bg-canvas)", position: "relative",
};

export const AgentChatStream: React.FC<AgentChatStreamProps> = ({
  messages,
  liveStream,
  showScrollBottom,
  onScrollMessages,
  onScrollToBottom,
  messagesEndRef,
  onSelectSdiVariant,
  onForkFromMessage,
  onReplaceVaultReceipt,
  onRevokeVaultReceipt,
  bookmarkedIds,
  orderedBookmarks,
  activeBookmarkId,
  highlightedMessageId,
  onToggleBookmark,
  onRecallMessage,
  onRemoveBookmark,
  onClearAllBookmarks,
  onJumpToBookmark,
  onJumpPrevBookmark,
  onJumpNextBookmark,
}) => {
  const streamContainerRef = useRef<HTMLDivElement | null>(null);

  return (
    <div style={STREAM_WRAPPER_STYLE}>
      <div ref={streamContainerRef} onScroll={onScrollMessages} className="chat-message-stream" data-testid="chat-message-stream" style={STREAM_CONTAINER_STYLE}>
        {messages.map((msg) => (
          <ChatStreamItem
            key={msg.id}
            msg={msg}
            isBookmarked={Boolean(bookmarkedIds?.has(msg.id))}
            isBookmarkHighlighted={highlightedMessageId === msg.id}
            onToggleBookmark={onToggleBookmark}
            onRecallMessage={onRecallMessage}
            onSelectSdiVariant={onSelectSdiVariant}
            onForkFromMessage={onForkFromMessage}
            onReplaceVaultReceipt={onReplaceVaultReceipt}
            onRevokeVaultReceipt={onRevokeVaultReceipt}
          />
        ))}
        <ChatLiveActivityBlock liveStream={liveStream} />
        <div ref={messagesEndRef} />
      </div>
      <ChatBookmarkDock
        showScrollBottom={showScrollBottom}
        onScrollToBottom={onScrollToBottom}
        bookmarks={orderedBookmarks}
        activeBookmarkId={activeBookmarkId}
        onJumpToBookmark={(id) => onJumpToBookmark?.(id, streamContainerRef.current)}
        onJumpPrevBookmark={() => onJumpPrevBookmark?.(streamContainerRef.current)}
        onJumpNextBookmark={() => onJumpNextBookmark?.(streamContainerRef.current)}
        onRemoveBookmark={onRemoveBookmark}
        onClearAllBookmarks={onClearAllBookmarks}
      />
    </div>
  );
};
