// @story 04.4, 18.2
// @implements Human message attachment cards and collapsible bubble extracted from ChatStreamPrimitives
import React, { useLayoutEffect, useRef, useState } from "react";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { useTranslation } from "@/hooks/useTranslation";
import { VaultReceiptCard } from "@/features/chat-vault/VaultReceiptCard";
import {
  dispatchOpenCanvasFileTab,
  resolveCanvasTabParamsForFile,
} from "@/features/flow/utils/open-canvas-file";
import { useChatImagePreviewUrl } from "@/features/chat-vault/chat-image-preview-store";
import { extractHumanMessageAttachments, type ParsedChatAttachment } from "../chat-message-attachments";
import { BookmarkMessageButton, ForkFromTurnButton, HumanBubbleActionStrip } from "./ChatStreamActions";
import { renderHumanBodyWithQuotePills } from "./QuoteTagPills";
import {
  ATTACHMENT_ICON_SIZE,
  HUMAN_BUBBLE_HEIGHT_SLACK_PX,
  HUMAN_BUBBLE_LONG_CHAR_LIMIT,
  HUMAN_BUBBLE_LONG_LINE_LIMIT,
  HUMAN_BUBBLE_MAX_HEIGHT_PX,
  WEIGHT_SEMIBOLD,
  type ChatMessage,
} from "./chatStreamTypes";

const SCROLL_TOP_SLACK_PX = 12;
const FADE_OVERLAY_HEIGHT_PX = 34;
const IMAGE_BADGE_ICON_SIZE = 11;
const WEIGHT_MEDIUM = 500;

const HumanAttachmentCard: React.FC<{ att: ParsedChatAttachment; projectId?: string }> = ({ att, projectId }) => {
  const { t } = useTranslation();
  const isFile = att.kind === "file";
  const imageUrl = useChatImagePreviewUrl(att.rawToken, undefined, projectId);
  const openInCanvas = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!isFile) return;
    const base = resolveCanvasTabParamsForFile(att.rawToken);
    dispatchOpenCanvasFileTab(imageUrl ? { ...base, assetUrl: imageUrl } : base);
  };
  if (isFile && imageUrl) {
    return (
      <button
        type="button"
        data-testid="chat-human-attachment-chip"
        title={t("overview.openFileInCanvas", "Mở tệp trên Canvas")}
        onClick={openInCanvas}
        style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-start", gap: "4px", maxWidth: "176px", padding: "4px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)", cursor: "pointer", overflow: "hidden" }}
      >
        <img src={imageUrl} alt={att.label} data-testid="chat-human-attachment-image" style={{ width: "160px", maxHeight: "108px", objectFit: "cover", borderRadius: "var(--radius-xs)", display: "block" }} />
        <span style={{ display: "inline-flex", alignItems: "center", gap: "4px", maxWidth: "100%", fontSize: "10.5px", color: "var(--text-secondary)", fontFamily: "var(--font-mono)" }}>
          <BrandIcon name="image" size={IMAGE_BADGE_ICON_SIZE} color="var(--action-primary)" />
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{att.label}</span>
        </span>
      </button>
    );
  }
  return (
    <button
      type="button"
      data-testid="chat-human-attachment-chip"
      title={isFile ? t("overview.openFileInCanvas", "Mở tệp trên Canvas") : att.label}
      onClick={openInCanvas}
      style={{ display: "inline-flex", alignItems: "center", gap: "6px", maxWidth: "100%", padding: "4px 8px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)", fontSize: "11.5px", fontWeight: WEIGHT_MEDIUM, cursor: isFile ? "pointer" : "default" }}
    >
      <BrandIcon name={att.kind === "folder" ? "folder" : "file"} size={ATTACHMENT_ICON_SIZE} color="var(--text-secondary)" />
      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{att.label}</span>
    </button>
  );
};

const HumanAttachmentStrip: React.FC<{ attachments: readonly ParsedChatAttachment[]; projectId?: string }> = ({ attachments, projectId }) => {
  if (attachments.length === 0) return null;
  return (
    <div data-testid="chat-human-attachments-row" style={{ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: "6px", maxWidth: "100%" }}>
      {attachments.map((att) => <HumanAttachmentCard key={att.rawToken} att={att} projectId={projectId} />)}
    </div>
  );
};

function useHumanBubbleOverflow(bodyRef: React.RefObject<HTMLDivElement | null>, cleanBody: string): boolean {
  const [isOverflowing, setIsOverflowing] = useState(false);
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) {
      setIsOverflowing(false);
      return;
    }
    const measure = () => {
      setIsOverflowing(el.scrollHeight > 0 && el.scrollHeight > HUMAN_BUBBLE_MAX_HEIGHT_PX + HUMAN_BUBBLE_HEIGHT_SLACK_PX);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [bodyRef, cleanBody]);
  return isOverflowing;
}

function usePreserveScrollTopOnCollapse(
  msgRootRef: React.RefObject<HTMLDivElement | null>,
  pendingCollapseAnchorRef: React.MutableRefObject<boolean>,
  expanded: boolean
): void {
  useLayoutEffect(() => {
    if (expanded || !pendingCollapseAnchorRef.current) return;
    pendingCollapseAnchorRef.current = false;
    const rootEl = msgRootRef.current;
    const streamEl = rootEl?.closest(".chat-message-stream") as HTMLElement | null;
    if (!rootEl || !streamEl) return;
    const rootRect = rootEl.getBoundingClientRect();
    const streamRect = streamEl.getBoundingClientRect();
    if (rootRect.top < streamRect.top) {
      streamEl.dataset.programmaticScrollAt = String(Date.now());
      streamEl.scrollTop = Math.max(0, streamEl.scrollTop + (rootRect.top - streamRect.top - SCROLL_TOP_SLACK_PX));
    }
  }, [expanded, msgRootRef, pendingCollapseAnchorRef]);
}

const HumanExpandToggleButton: React.FC<{
  msgId: string;
  expanded: boolean;
  onToggle: () => void;
}> = ({ msgId, expanded, onToggle }) => {
  const { t } = useTranslation();
  const label = expanded ? t("chat.seeLess", "Thu gọn") : t("chat.seeMore", "Xem thêm");
  return (
    <button
      type="button"
      data-testid={`chat-human-expand-toggle-${msgId}`}
      aria-expanded={expanded}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      style={{ marginTop: "4px", padding: "4px 0 0", border: "none", background: "transparent", color: "var(--action-primary)", fontSize: "11.5px", fontWeight: WEIGHT_SEMIBOLD, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: "4px" }}
    >
      <span>{label}</span>
      <BrandIcon name={expanded ? "chevron-up" : "chevron-down"} size={IMAGE_BADGE_ICON_SIZE} color="currentColor" />
    </button>
  );
};

export interface HumanMessageItemProps {
  msg: ChatMessage;
  projectId?: string;
  displayTime: string;
  isBookmarked: boolean;
  bookmarkStyle: React.CSSProperties;
  onToggleBookmark?: (messageId: string) => void;
  onRecallMessage?: (msg: ChatMessage) => void;
  onForkFromMessage?: (msg: ChatMessage) => void;
  onReplaceVaultReceipt?: (receiptId: string, newSecret: string) => Promise<void>;
  onRevokeVaultReceipt?: (receiptId: string) => Promise<void>;
}

export const HumanMessageItem: React.FC<HumanMessageItemProps> = ({
  msg, projectId, displayTime, isBookmarked, bookmarkStyle, onToggleBookmark,
  onRecallMessage, onForkFromMessage, onReplaceVaultReceipt, onRevokeVaultReceipt,
}) => {
  const { t } = useTranslation();
  const [isHovered, setIsHovered] = useState(false);
  const [isFocusWithin, setIsFocusWithin] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const msgRootRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const pendingCollapseAnchorRef = useRef(false);
  const { attachments, cleanBody } = extractHumanMessageAttachments(msg.text);
  const isOverflowing = useHumanBubbleOverflow(bodyRef, cleanBody);
  const isLong = isOverflowing || cleanBody.length > HUMAN_BUBBLE_LONG_CHAR_LIMIT || cleanBody.split("\n").length > HUMAN_BUBBLE_LONG_LINE_LIMIT;
  usePreserveScrollTopOnCollapse(msgRootRef, pendingCollapseAnchorRef, expanded);

  const toggleExpanded = () => {
    if (!isLong) return;
    const rootEl = msgRootRef.current;
    const streamEl = rootEl?.closest(".chat-message-stream") as HTMLElement | null;
    if (expanded && rootEl && streamEl && rootEl.getBoundingClientRect().top < streamEl.getBoundingClientRect().top) {
      pendingCollapseAnchorRef.current = true;
    }
    setExpanded((v) => !v);
  };

  const handleBubbleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isLong || (e.target as HTMLElement | null)?.closest("button, a")) return;
    if (typeof window !== "undefined" && window.getSelection()?.toString().trim()) return;
    toggleExpanded();
  };

  const showBubble = cleanBody.length > 0 || attachments.length === 0;
  return (
    <div
      ref={msgRootRef}
      data-chat-msg-id={msg.id}
      data-bookmarked={isBookmarked ? "true" : undefined}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onFocus={() => setIsFocusWithin(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setIsFocusWithin(false); }}
      style={{ alignSelf: "flex-end", maxWidth: "86%", display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "4px", padding: "2px 4px", ...bookmarkStyle }}
    >
      <HumanAttachmentStrip attachments={attachments} projectId={projectId} />
      {showBubble ? (
        <div style={{ display: "flex", alignItems: "center", gap: "2px", maxWidth: "100%" }}>
          <BookmarkMessageButton msgId={msg.id} isBookmarked={isBookmarked} onToggleBookmark={onToggleBookmark} />
          <ForkFromTurnButton msg={msg} onForkFromMessage={onForkFromMessage} />
          <div onClick={handleBubbleClick} className="chat-human-bubble" data-testid="chat-human-bubble" style={{ backgroundColor: "var(--human-soft)", color: "var(--text-primary)", border: "1px solid var(--human-border)", padding: "8px 12px", borderRadius: "12px 12px 2px 12px", fontSize: "12.5px", lineHeight: "1.5", whiteSpace: "pre-wrap", wordBreak: "break-word", cursor: isLong ? "pointer" : "text", maxWidth: "100%" }}>
            <div ref={bodyRef} data-testid={`chat-human-bubble-body-${msg.id}`} style={isLong && !expanded ? { maxHeight: `${HUMAN_BUBBLE_MAX_HEIGHT_PX}px`, overflow: "hidden", position: "relative" } : { position: "relative" }}>
              {renderHumanBodyWithQuotePills(cleanBody, msg.id, msgRootRef, t, projectId)}
              {isLong && !expanded && <div aria-hidden="true" style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: `${FADE_OVERLAY_HEIGHT_PX}px`, background: "linear-gradient(to bottom, transparent, var(--human-soft))", pointerEvents: "none" }} />}
            </div>
            {isLong && <HumanExpandToggleButton msgId={msg.id} expanded={expanded} onToggle={toggleExpanded} />}
          </div>
        </div>
      ) : (
        <div style={{ display: "flex", alignItems: "center", gap: "2px" }}>
          <BookmarkMessageButton msgId={msg.id} isBookmarked={isBookmarked} onToggleBookmark={onToggleBookmark} />
          <ForkFromTurnButton msg={msg} onForkFromMessage={onForkFromMessage} />
        </div>
      )}
      <div style={{ display: "inline-flex", alignItems: "center", justifyContent: "flex-end", gap: "4px", minHeight: "20px", paddingRight: "2px" }}>
        <HumanBubbleActionStrip msg={msg} visible={isHovered || isFocusWithin} onRecallMessage={onRecallMessage} onAfterRecall={() => { setIsHovered(false); setIsFocusWithin(false); }} />
        <span data-testid={`chat-msg-time-${msg.id}`} style={{ fontFamily: "var(--font-mono)", fontSize: "10px", color: "var(--text-muted)" }}>{displayTime}</span>
      </div>
      {msg.vaultReceipt && <VaultReceiptCard receipt={msg.vaultReceipt} onReplace={onReplaceVaultReceipt} onRevoke={onRevokeVaultReceipt} />}
    </div>
  );
};
