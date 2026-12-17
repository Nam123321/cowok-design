// @story 04.4
import React, { useEffect, useRef, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type { ChatBookmarkEntry } from "../hooks/useChatBookmarks";

const DOCK_ICON_SIZE = 13;
const SMALL_ICON_SIZE = 11;
const WEIGHT_SEMIBOLD = 600;

const FLOATING_DOCK_ANCHOR_STYLE: React.CSSProperties = {
  position: "absolute",
  left: "50%",
  transform: "translateX(-50%)",
  bottom: "12px",
  zIndex: 12,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: "6px",
  pointerEvents: "none",
  maxWidth: "calc(100% - 24px)",
};

const SCROLL_BOTTOM_CIRCLE_STYLE: React.CSSProperties = {
  width: "30px",
  height: "30px",
  borderRadius: "50%",
  backgroundColor: "var(--bg-elevated)",
  border: "1px solid var(--border-default)",
  color: "var(--text-primary)",
  boxShadow: "var(--shadow-md)",
  backdropFilter: "blur(6px)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  cursor: "pointer",
  pointerEvents: "auto",
  transition: "all var(--duration-fast)",
};

const BOOKMARK_DOCK_PILL_STYLE: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "2px",
  height: "30px",
  padding: "0 5px",
  borderRadius: "var(--radius-pill)",
  backgroundColor: "var(--bg-elevated)",
  border: "1px solid var(--border-default)",
  boxShadow: "var(--shadow-md)",
  backdropFilter: "blur(6px)",
  pointerEvents: "auto",
};

const DOCK_ICON_BTN_STYLE: React.CSSProperties = {
  width: "24px",
  height: "24px",
  padding: 0,
  border: "none",
  borderRadius: "50%",
  backgroundColor: "transparent",
  color: "var(--text-primary)",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  cursor: "pointer",
};

const BookmarkPopoverList: React.FC<{
  bookmarks: readonly ChatBookmarkEntry[];
  activeBookmarkId: string | null;
  onJump: (messageId: string) => void;
  onRemove: (messageId: string) => void;
  onClearAll: () => void;
}> = ({ bookmarks, activeBookmarkId, onJump, onRemove, onClearAll }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const titleText = t("chat.bookmarksTitle", "Tin nhắn đã đánh dấu");
  const clearAllText = t("chat.bookmarkClearAll", "Xóa tất cả dấu trang");
  const removeText = t("chat.bookmarkRemove", "Bỏ đánh dấu");

  return (
    <div
      role="dialog"
      aria-label={titleText}
      data-testid="chat-bookmark-popover"
      style={{
        width: "min(290px, calc(100vw - 48px))",
        maxHeight: "220px",
        display: "flex",
        flexDirection: "column",
        borderRadius: "var(--radius-md)",
        backgroundColor: "var(--bg-elevated)",
        border: "1px solid var(--border-default)",
        boxShadow: "var(--shadow-lg)",
        pointerEvents: "auto",
        overflow: "hidden",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "7px 10px", borderBottom: "1px solid var(--border-subtle)" }}>
        <span style={{ fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>
          {`${titleText} (${formatNumber(bookmarks.length)})`}
        </span>
        <button
          type="button"
          data-testid="chat-bookmark-clear-all-btn"
          title={clearAllText}
          aria-label={clearAllText}
          onClick={onClearAll}
          style={{ width: "22px", height: "22px", padding: 0, border: "none", borderRadius: "var(--radius-xs)", backgroundColor: "transparent", color: "var(--text-muted)", display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}
        >
          <BrandIcon name="trash" size={SMALL_ICON_SIZE} color="currentColor" />
        </button>
      </div>
      <div style={{ overflowY: "auto", padding: "4px", display: "flex", flexDirection: "column", gap: "2px" }}>
        {bookmarks.map((entry) => {
          const isActive = activeBookmarkId === entry.messageId;
          return (
            <div
              key={entry.messageId}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "4px",
                borderRadius: "var(--radius-xs)",
                backgroundColor: isActive ? "var(--bg-selected)" : "transparent",
                border: isActive ? "1px solid var(--border-focus)" : "1px solid transparent",
              }}
            >
              <button
                type="button"
                data-testid={`chat-bookmark-jump-${entry.messageId}`}
                onClick={() => onJump(entry.messageId)}
                style={{
                  flex: 1,
                  minWidth: 0,
                  border: "none",
                  background: "transparent",
                  padding: "5px 6px",
                  textAlign: "left",
                  cursor: "pointer",
                  display: "flex",
                  flexDirection: "column",
                  gap: "2px",
                  color: "var(--text-primary)",
                }}
              >
                <span style={{ fontSize: "11px", lineHeight: 1.35, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {entry.snippet || "…"}
                </span>
                <span style={{ fontSize: "9.5px", fontFamily: "var(--font-mono)", color: "var(--text-muted)" }}>
                  {`${entry.sender === "human" ? "You" : "Agent"} · ${entry.timestamp}`}
                </span>
              </button>
              <button
                type="button"
                data-testid={`chat-bookmark-remove-${entry.messageId}`}
                title={removeText}
                aria-label={removeText}
                onClick={(e) => { e.stopPropagation(); onRemove(entry.messageId); }}
                style={{ width: "22px", height: "22px", marginRight: "2px", padding: 0, border: "none", borderRadius: "var(--radius-xs)", backgroundColor: "transparent", color: "var(--text-muted)", display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0 }}
              >
                <BrandIcon name="close" size={SMALL_ICON_SIZE} color="currentColor" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export interface ChatBookmarkDockProps {
  visible?: boolean;
  onInteractionChange?: (active: boolean) => void;
  showScrollBottom: boolean;
  onScrollToBottom: () => void;
  bookmarks?: readonly ChatBookmarkEntry[];
  activeBookmarkId?: string | null;
  onJumpToBookmark?: (messageId: string) => void;
  onJumpPrevBookmark?: () => void;
  onJumpNextBookmark?: () => void;
  onRemoveBookmark?: (messageId: string) => void;
  onClearAllBookmarks?: () => void;
}

export const ChatBookmarkDock: React.FC<ChatBookmarkDockProps> = ({
  visible = true,
  onInteractionChange,
  showScrollBottom,
  onScrollToBottom,
  bookmarks = [],
  activeBookmarkId = null,
  onJumpToBookmark,
  onJumpPrevBookmark,
  onJumpNextBookmark,
  onRemoveBookmark,
  onClearAllBookmarks,
}) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const dockRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    onInteractionChange?.(isHovered || popoverOpen);
  }, [isHovered, popoverOpen, onInteractionChange]);

  useEffect(() => {
    if (bookmarks.length === 0 && popoverOpen) setPopoverOpen(false);
  }, [bookmarks.length, popoverOpen]);

  useEffect(() => {
    if (!popoverOpen) return undefined;
    const onMouseDown = (ev: MouseEvent) => {
      if (!dockRef.current?.contains(ev.target as Node)) setPopoverOpen(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setPopoverOpen(false);
    };
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [popoverOpen]);

  if ((bookmarks.length === 0 && !showScrollBottom) || (!visible && !popoverOpen)) return null;

  const scrollLabel = t("chat.scrollToBottom", "Cuộn xuống cuối trang");
  const prevLabel = t("chat.bookmarkPrev", "Cuộn lên dấu trang trước");
  const nextLabel = t("chat.bookmarkNext", "Cuộn xuống dấu trang tiếp");
  const manageLabel = t("chat.bookmarkManage", "Quản lý dấu trang");
  const activeIdx = activeBookmarkId ? bookmarks.findIndex((b) => b.messageId === activeBookmarkId) : -1;
  const countLabel = activeIdx >= 0
    ? `${formatNumber(activeIdx + 1)}/${formatNumber(bookmarks.length)}`
    : formatNumber(bookmarks.length);

  return (
    <div
      ref={dockRef}
      data-testid="chat-floating-nav-dock"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      style={FLOATING_DOCK_ANCHOR_STYLE}
    >
      {popoverOpen && bookmarks.length > 0 && (
        <BookmarkPopoverList
          bookmarks={bookmarks}
          activeBookmarkId={activeBookmarkId}
          onJump={(id) => { onJumpToBookmark?.(id); setPopoverOpen(false); }}
          onRemove={(id) => onRemoveBookmark?.(id)}
          onClearAll={() => { onClearAllBookmarks?.(); setPopoverOpen(false); }}
        />
      )}
      {bookmarks.length === 0 ? (
        <button type="button" data-testid="chat-scroll-bottom-btn" onClick={onScrollToBottom} title={scrollLabel} aria-label={scrollLabel} style={SCROLL_BOTTOM_CIRCLE_STYLE}>
          <BrandIcon name="arrow-down" size={DOCK_ICON_SIZE} color="currentColor" />
        </button>
      ) : (
        <div data-testid="chat-bookmark-nav-dock" style={BOOKMARK_DOCK_PILL_STYLE}>
          <button type="button" data-testid="chat-bookmark-prev-btn" onClick={onJumpPrevBookmark} title={prevLabel} aria-label={prevLabel} style={DOCK_ICON_BTN_STYLE}>
            <BrandIcon name="chevron-up" size={DOCK_ICON_SIZE} color="currentColor" />
          </button>
          <button
            type="button"
            data-testid="chat-bookmark-manager-btn"
            aria-expanded={popoverOpen}
            title={manageLabel}
            aria-label={manageLabel}
            onClick={() => setPopoverOpen((v) => !v)}
            style={{ height: "24px", padding: "0 6px", border: "none", borderRadius: "var(--radius-pill)", backgroundColor: popoverOpen ? "var(--bg-selected)" : "transparent", color: "var(--text-primary)", display: "inline-flex", alignItems: "center", gap: "4px", cursor: "pointer", fontSize: "10.5px", fontWeight: WEIGHT_SEMIBOLD, fontFamily: "var(--font-mono)" }}
          >
            <BrandIcon name="bookmark-filled" size={SMALL_ICON_SIZE} color="var(--action-primary)" />
            <span>{countLabel}</span>
          </button>
          {bookmarks.length > 1 && (
            <button type="button" data-testid="chat-bookmark-next-btn" onClick={onJumpNextBookmark} title={nextLabel} aria-label={nextLabel} style={DOCK_ICON_BTN_STYLE}>
              <BrandIcon name="chevron-down" size={DOCK_ICON_SIZE} color="currentColor" />
            </button>
          )}
          {showScrollBottom && (
            <>
              <span aria-hidden="true" style={{ width: "1px", height: "14px", backgroundColor: "var(--border-subtle)", margin: "0 2px" }} />
              <button type="button" data-testid="chat-scroll-bottom-btn" onClick={onScrollToBottom} title={scrollLabel} aria-label={scrollLabel} style={DOCK_ICON_BTN_STYLE}>
                <BrandIcon name="arrow-down" size={DOCK_ICON_SIZE} color="currentColor" />
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
};
