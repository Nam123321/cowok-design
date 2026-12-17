// @story 04.4
// @implements AC-02 (Shared Chat Stream Item & Model Constants in components/)
import React, { useLayoutEffect, useRef, useState } from "react";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { useFormatter } from "@/hooks/useFormatter";
import { useTranslation } from "@/hooks/useTranslation";
import { VaultReceiptCard } from "@/features/chat-vault/VaultReceiptCard";
import {
  dispatchOpenCanvasFileTab,
  resolveCanvasTabParamsForFile,
} from "@/features/flow/utils/open-canvas-file";
import type { ReactTraceStep, SkillTraceSummary, VaultReceiptDto } from "@/lib/validations/chat-vault";
import { formatRelativeChatTime } from "@/utils/formatRelativeChatTime";
import { useChatImagePreviewUrl } from "@/features/chat-vault/chat-image-preview-store";
import { extractHumanMessageAttachments, type ParsedChatAttachment } from "./chat-message-attachments";
import { ChatMessageProse, type ProseNodeLinkTarget } from "./ChatMessageProse";

export interface SdiClarificationCardData {
  intentId: string;
  projectId: string;
  status: "clarifying" | "ready" | "executed";
  ambiguityScore: number;
  variants: Array<{ id: string; title: string; description: string }>;
  selectedVariantId?: string;
}

export interface ChatMessage {
  id: string;
  sender: "human" | "agent";
  text: string;
  timestamp: string;
  createdAtMs?: number;
  vaultReceipt?: VaultReceiptDto | null;
  sdiClarification?: SdiClarificationCardData;
  reactTrace?: ReactTraceStep[] | null;
  skillTrace?: SkillTraceSummary | null;
  durationMs?: number;
}

export const AVAILABLE_CHAT_MODELS: Array<{ id: string; label: string }> = [];

const FORK_ICON_SIZE = 11;
const DS_PILL_ICON_SIZE = 12;
const WEIGHT_SEMIBOLD = 600;
const DS_CTA_PATTERN =
  /design system|design-system|thư viện|phong cách|brand direction|cowok:\/\/design-craft\/catalogs\/design-systems/i;

export function shouldShowDesignSystemCta(msg: ChatMessage): boolean {
  if (msg.sender !== "agent" || msg.id === "msg-1") return false;
  return DS_CTA_PATTERN.test(msg.text);
}

const DesignSystemDiscoveryPill: React.FC<{ msg: ChatMessage }> = ({ msg }) => {
  const { t } = useTranslation();
  if (!shouldShowDesignSystemCta(msg)) return null;
  const label = t("designSystems.chatCtaPill", "✦ Khám phá Thư viện 134 Design System");
  return (
    <div style={{ marginTop: "8px", display: "flex", alignItems: "center", gap: "6px" }}>
      <button
        type="button"
        data-testid="chat-open-ds-library-pill"
        onClick={() => {
          window.dispatchEvent(new CustomEvent("cowok:open-lifecycle-tab"));
          window.dispatchEvent(new CustomEvent("cowok:open-design-system-explorer", { detail: {} }));
        }}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: "6px",
          padding: "5px 10px",
          borderRadius: "var(--radius-md)",
          border: "1px solid var(--border-default)",
          backgroundColor: "var(--bg-elevated)",
          color: "var(--text-primary)",
          fontSize: "11.5px",
          fontWeight: WEIGHT_SEMIBOLD,
          cursor: "pointer",
        }}
      >
        <BrandIcon name="sparkles" size={DS_PILL_ICON_SIZE} strokeWidth={1.85} color="currentColor" />
        <span>{label}</span>
      </button>
    </div>
  );
};

const ForkFromTurnButton: React.FC<{
  msg: ChatMessage;
  onForkFromMessage?: (msg: ChatMessage) => void;
}> = ({ msg, onForkFromMessage }) => {
  const { t } = useTranslation();
  if (!onForkFromMessage || msg.id === "msg-1") return null;
  const label = t("chat.forkFromHere", "Rẽ nhánh hội thoại từ đây");
  return (
    <button
      type="button"
      data-testid={`chat-fork-msg-btn-${msg.id}`}
      title={label}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onForkFromMessage(msg);
      }}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: "20px",
        height: "20px",
        padding: 0,
        borderRadius: "var(--radius-xs)",
        border: "1px solid transparent",
        background: "transparent",
        color: "var(--text-muted)",
        cursor: "pointer",
        flexShrink: 0,
      }}
    >
      <BrandIcon name="git-branch" size={FORK_ICON_SIZE} color="currentColor" />
    </button>
  );
};

const SdiClarificationBox: React.FC<{
  sdi: SdiClarificationCardData;
}> = ({ sdi }) => {
  const { t } = useTranslation();
  if (!sdi.variants.length) return null;
  const picked = sdi.variants.find((v) => v.id === sdi.selectedVariantId);
  if (sdi.status === "ready" || sdi.status === "executed") {
    return (
      <div
        data-testid="sdi-clarification-receipt"
        style={{
          marginTop: "6px",
          padding: "5px 9px",
          borderRadius: "var(--radius-sm)",
          backgroundColor: "var(--bg-subtle)",
          border: "1px solid var(--border-subtle)",
          display: "inline-flex",
          alignItems: "center",
          gap: "6px",
          fontSize: "11px",
          color: "var(--text-secondary)",
        }}
      >
        <BrandIcon name="check" size={12} color="var(--state-success)" />
        <span>
          {`${t("sdi.clarificationResolved", "Đã chọn hướng thiết kế:")} `}
          <strong style={{ color: "var(--text-primary)", fontWeight: WEIGHT_SEMIBOLD }}>
            {picked?.title ?? sdi.selectedVariantId ?? ""}
          </strong>
        </span>
      </div>
    );
  }
  return (
    <div
      data-testid="sdi-clarification-card"
      style={{
        marginTop: "6px",
        padding: "5px 9px",
        borderRadius: "var(--radius-sm)",
        backgroundColor: "var(--bg-subtle)",
        border: "1px solid var(--border-default)",
        display: "inline-flex",
        alignItems: "center",
        gap: "6px",
        fontSize: "11px",
        color: "var(--text-secondary)",
      }}
    >
      <BrandIcon name="help" size={12} color="var(--action-primary)" />
      <span>{t("chat.hitlWaitingBelow", "Đang chờ bạn chọn phương án ở khay bên dưới...")}</span>
    </div>
  );
};

const AgentTraceSummaryRow: React.FC<{
  msgId: string;
  reactTrace?: ReactTraceStep[] | null;
  skillTrace?: SkillTraceSummary | null;
}> = ({ msgId, reactTrace, skillTrace }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const [expanded, setExpanded] = React.useState(false);
  const steps = reactTrace ?? [];
  const skills = skillTrace?.activatedSkills ?? [];
  if (steps.length === 0 && skills.length === 0) return null;
  const stepLabel = t("chat.traceStepsCount", "{{n}} bước").replace("{{n}}", formatNumber(steps.length));
  const skillLabel = t("chat.traceSkillsCount", "{{n}} kỹ năng").replace("{{n}}", formatNumber(skills.length));
  return (
    <div style={{ marginBottom: "6px", width: "100%" }}>
      <button
        type="button"
        data-testid={`chat-trace-summary-${msgId}`}
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        style={{
          border: "none",
          background: "transparent",
          padding: "2px 0",
          display: "inline-flex",
          alignItems: "center",
          gap: "5px",
          fontSize: "11px",
          color: "var(--text-muted)",
          cursor: "pointer",
        }}
      >
        <span>{`${stepLabel} · ${skillLabel}`}</span>
        <BrandIcon name={expanded ? "chevron-down" : "chevron-right"} size={10} color="currentColor" />
      </button>
      {expanded && (
        <div
          data-testid={`chat-trace-details-${msgId}`}
          style={{
            marginTop: "4px",
            padding: "6px 9px",
            borderRadius: "var(--radius-sm)",
            border: "1px solid var(--border-subtle)",
            backgroundColor: "var(--bg-subtle)",
            display: "flex",
            flexDirection: "column",
            gap: "5px",
            fontSize: "11px",
          }}
        >
          {skills.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
              {skills.map((sk) => (
                <span key={sk.skillId} style={{ padding: "1px 6px", borderRadius: "var(--radius-pill)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: "var(--text-secondary)", fontFamily: "var(--font-mono)", fontSize: "10px" }}>
                  {sk.skillId}
                </span>
              ))}
            </div>
          )}
          {steps.map((st, idx) => (
            <div key={`${st.step}-${idx}`} style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "8px", color: "var(--text-secondary)" }}>
              <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>
                {st.toolName ? <code style={{ fontFamily: "var(--font-mono)", fontSize: "10px", color: "var(--text-primary)", marginRight: "5px" }}>{st.toolName}</code> : null}
                {st.summary}
              </span>
              <span style={{ flexShrink: 0, fontFamily: "var(--font-mono)", fontSize: "10px", color: "var(--text-muted)" }}>
                {`${formatNumber(st.durationMs)}ms`}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

const BookmarkMessageButton: React.FC<{
  msgId: string;
  isBookmarked: boolean;
  onToggleBookmark?: (messageId: string) => void;
}> = ({ msgId, isBookmarked, onToggleBookmark }) => {
  const { t } = useTranslation();
  if (!onToggleBookmark || msgId === "msg-1") return null;
  const label = isBookmarked
    ? t("chat.bookmarkRemove", "Bỏ đánh dấu")
    : t("chat.bookmarkAdd", "Đánh dấu tin nhắn");
  return (
    <button
      type="button"
      data-testid={`chat-bookmark-msg-btn-${msgId}`}
      aria-pressed={isBookmarked}
      title={label}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onToggleBookmark(msgId);
      }}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: "20px",
        height: "20px",
        padding: 0,
        borderRadius: "var(--radius-xs)",
        border: "1px solid transparent",
        background: "transparent",
        color: isBookmarked ? "var(--action-primary)" : "var(--text-muted)",
        cursor: "pointer",
        flexShrink: 0,
      }}
    >
      <BrandIcon name={isBookmarked ? "bookmark-filled" : "bookmark"} size={FORK_ICON_SIZE} color="currentColor" />
    </button>
  );
};

function buildMessageBookmarkStyle(isBookmarked: boolean, isHighlighted: boolean): React.CSSProperties {
  if (isHighlighted) {
    return {
      backgroundColor: "var(--bg-selected)",
      borderRadius: "var(--radius-sm)",
      boxShadow: "inset 2px 0 0 var(--action-primary)",
      transition: "background-color 0.25s ease",
    };
  }
  if (isBookmarked) {
    return {
      borderRadius: "var(--radius-sm)",
      boxShadow: "inset 2px 0 0 var(--action-primary)",
    };
  }
  return {};
}

const HUMAN_ACTION_BTN_STYLE: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: "20px",
  height: "20px",
  padding: 0,
  borderRadius: "var(--radius-xs)",
  border: "1px solid transparent",
  background: "transparent",
  color: "var(--text-muted)",
  cursor: "pointer",
  flexShrink: 0,
};

const HumanBubbleActionStrip: React.FC<{
  msg: ChatMessage;
  visible: boolean;
  onRecallMessage?: (msg: ChatMessage) => void;
  onAfterRecall: () => void;
}> = ({ msg, visible, onRecallMessage, onAfterRecall }) => {
  const { t } = useTranslation();
  const [copied, setCopied] = React.useState(false);
  const copyTimerRef = React.useRef<number | null>(null);
  const isMountedRef = React.useRef(true);

  React.useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (copyTimerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    void navigator.clipboard?.writeText(msg.text).then(() => {
      if (!isMountedRef.current) return;
      setCopied(true);
      if (typeof window !== "undefined") {
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => {
          if (isMountedRef.current) setCopied(false);
          copyTimerRef.current = null;
        }, 1500);
      }
    }).catch(() => {});
  };

  const recallLabel = t("chat.recallPrompt", "Thu hồi để sửa");
  const copyLabel = copied ? t("chat.copiedPrompt", "Đã chép") : t("chat.copyPrompt", "Sao chép");

  return (
    <div
      data-testid={`chat-human-actions-${msg.id}`}
      data-visible={visible ? "true" : "false"}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "2px",
        opacity: visible ? 1 : 0,
        pointerEvents: visible ? "auto" : "none",
        transition: "opacity 120ms ease",
      }}
    >
      {onRecallMessage && (
        <button
          type="button"
          data-testid={`chat-recall-msg-btn-${msg.id}`}
          title={recallLabel}
          aria-label={recallLabel}
          onClick={(e) => {
            e.stopPropagation();
            onRecallMessage(msg);
            onAfterRecall();
          }}
          style={HUMAN_ACTION_BTN_STYLE}
        >
          <BrandIcon name="reply" size={FORK_ICON_SIZE} color="currentColor" />
        </button>
      )}
      <button
        type="button"
        data-testid={`chat-copy-msg-btn-${msg.id}`}
        title={copyLabel}
        aria-label={copyLabel}
        onClick={handleCopy}
        style={{
          ...HUMAN_ACTION_BTN_STYLE,
          color: copied ? "var(--state-success)" : "var(--text-muted)",
        }}
      >
        <BrandIcon name={copied ? "check" : "copy"} size={FORK_ICON_SIZE} color="currentColor" />
      </button>
    </div>
  );
};

const HUMAN_BUBBLE_MAX_HEIGHT_PX = 180;
const HUMAN_BUBBLE_LONG_CHAR_LIMIT = 360;
const HUMAN_BUBBLE_LONG_LINE_LIMIT = 7;

const HumanAttachmentCard: React.FC<{
  att: ParsedChatAttachment;
  projectId?: string;
}> = ({ att, projectId }) => {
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
        style={{
          display: "inline-flex",
          flexDirection: "column",
          alignItems: "flex-start",
          gap: "4px",
          maxWidth: "176px",
          padding: "4px",
          borderRadius: "var(--radius-sm)",
          border: "1px solid var(--border-default)",
          backgroundColor: "var(--bg-surface)",
          color: "var(--text-primary)",
          cursor: "pointer",
          overflow: "hidden",
        }}
      >
        <img
          src={imageUrl}
          alt={att.label}
          data-testid="chat-human-attachment-image"
          style={{ width: "160px", maxHeight: "108px", objectFit: "cover", borderRadius: "var(--radius-xs)", display: "block" }}
        />
        <span style={{ display: "inline-flex", alignItems: "center", gap: "4px", maxWidth: "100%", fontSize: "10.5px", color: "var(--text-secondary)", fontFamily: "var(--font-mono)" }}>
          <BrandIcon name="image" size={11} color="var(--action-primary)" />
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
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "6px",
        maxWidth: "100%",
        padding: "4px 8px",
        borderRadius: "var(--radius-sm)",
        border: "1px solid var(--border-default)",
        backgroundColor: "var(--bg-surface)",
        color: "var(--text-primary)",
        fontSize: "11.5px",
        fontWeight: 500,
        cursor: isFile ? "pointer" : "default",
      }}
    >
      <BrandIcon
        name={att.kind === "folder" ? "folder" : "file"}
        size={12}
        color="var(--text-secondary)"
      />
      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {att.label}
      </span>
    </button>
  );
};

const HumanAttachmentStrip: React.FC<{
  attachments: readonly ParsedChatAttachment[];
  projectId?: string;
}> = ({ attachments, projectId }) => {
  if (attachments.length === 0) return null;
  return (
    <div
      data-testid="chat-human-attachments-row"
      style={{
        display: "flex",
        flexWrap: "wrap",
        justifyContent: "flex-end",
        gap: "6px",
        maxWidth: "100%",
      }}
    >
      {attachments.map((att) => (
        <HumanAttachmentCard key={att.rawToken} att={att} projectId={projectId} />
      ))}
    </div>
  );
};

const HumanMessageItem: React.FC<{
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
}> = ({
  msg,
  projectId,
  displayTime,
  isBookmarked,
  bookmarkStyle,
  onToggleBookmark,
  onRecallMessage,
  onForkFromMessage,
  onReplaceVaultReceipt,
  onRevokeVaultReceipt,
}) => {
  const { t } = useTranslation();
  const [isHovered, setIsHovered] = useState(false);
  const [isFocusWithin, setIsFocusWithin] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [isOverflowing, setIsOverflowing] = useState(false);
  const msgRootRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const pendingCollapseAnchorRef = useRef(false);

  const { attachments, cleanBody } = extractHumanMessageAttachments(msg.text);
  const textHeuristicLong =
    cleanBody.length > HUMAN_BUBBLE_LONG_CHAR_LIMIT ||
    cleanBody.split("\n").length > HUMAN_BUBBLE_LONG_LINE_LIMIT;
  const isLong = isOverflowing || textHeuristicLong;

  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) {
      setIsOverflowing(false);
      return;
    }
    const measure = () => {
      if (el.scrollHeight > 0) {
        setIsOverflowing(el.scrollHeight > HUMAN_BUBBLE_MAX_HEIGHT_PX + 12);
      } else {
        setIsOverflowing(false);
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [cleanBody]);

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
      streamEl.scrollTop = Math.max(0, streamEl.scrollTop + (rootRect.top - streamRect.top - 12));
    }
  }, [expanded]);

  const toggleExpanded = () => {
    if (!isLong) return;
    if (expanded) {
      const rootEl = msgRootRef.current;
      const streamEl = rootEl?.closest(".chat-message-stream") as HTMLElement | null;
      if (rootEl && streamEl && rootEl.getBoundingClientRect().top < streamEl.getBoundingClientRect().top) {
        pendingCollapseAnchorRef.current = true;
      }
    }
    setExpanded((v) => !v);
  };

  const handleBubbleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isLong) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, a")) return;
    const selectedText = typeof window !== "undefined" ? window.getSelection()?.toString().trim() : "";
    if (selectedText) return;
    toggleExpanded();
  };

  const showBubble = cleanBody.length > 0 || attachments.length === 0;
  const showActions = isHovered || isFocusWithin;
  const toggleLabel = expanded
    ? t("chat.seeLess", "Thu gọn")
    : t("chat.seeMore", "Xem thêm");

  return (
    <div
      ref={msgRootRef}
      data-chat-msg-id={msg.id}
      data-bookmarked={isBookmarked ? "true" : undefined}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onFocus={() => setIsFocusWithin(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsFocusWithin(false);
        }
      }}
      style={{ alignSelf: "flex-end", maxWidth: "86%", display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "4px", padding: "2px 4px", ...bookmarkStyle }}
    >
      <HumanAttachmentStrip attachments={attachments} projectId={projectId} />
      {showBubble && (
        <div style={{ display: "flex", alignItems: "center", gap: "2px", maxWidth: "100%" }}>
          <BookmarkMessageButton msgId={msg.id} isBookmarked={isBookmarked} onToggleBookmark={onToggleBookmark} />
          <ForkFromTurnButton msg={msg} onForkFromMessage={onForkFromMessage} />
          <div
            onClick={handleBubbleClick}
            className="chat-human-bubble"
            data-testid="chat-human-bubble"
            style={{ backgroundColor: "var(--human-soft)", color: "var(--text-primary)", border: "1px solid var(--human-border)", padding: "8px 12px", borderRadius: "12px 12px 2px 12px", fontSize: "12.5px", lineHeight: "1.5", whiteSpace: "pre-wrap", wordBreak: "break-word", cursor: isLong ? "pointer" : "text", maxWidth: "100%" }}
          >
            <div
              ref={bodyRef}
              data-testid={`chat-human-bubble-body-${msg.id}`}
              style={
                isLong && !expanded
                  ? { maxHeight: `${HUMAN_BUBBLE_MAX_HEIGHT_PX}px`, overflow: "hidden", position: "relative" }
                  : { position: "relative" }
              }
            >
              {cleanBody}
              {isLong && !expanded && (
                <div
                  aria-hidden="true"
                  style={{
                    position: "absolute",
                    left: 0,
                    right: 0,
                    bottom: 0,
                    height: "34px",
                    background: "linear-gradient(to bottom, transparent, var(--human-soft))",
                    pointerEvents: "none",
                  }}
                />
              )}
            </div>
            {isLong && (
              <button
                type="button"
                data-testid={`chat-human-expand-toggle-${msg.id}`}
                aria-expanded={expanded}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleExpanded();
                }}
                style={{
                  marginTop: "4px",
                  padding: "4px 0 0",
                  border: "none",
                  background: "transparent",
                  color: "var(--action-primary)",
                  fontSize: "11.5px",
                  fontWeight: WEIGHT_SEMIBOLD,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "4px",
                }}
              >
                <span>{toggleLabel}</span>
                <BrandIcon name={expanded ? "chevron-up" : "chevron-down"} size={11} color="currentColor" />
              </button>
            )}
          </div>
        </div>
      )}
      {!showBubble && (
        <div style={{ display: "flex", alignItems: "center", gap: "2px" }}>
          <BookmarkMessageButton msgId={msg.id} isBookmarked={isBookmarked} onToggleBookmark={onToggleBookmark} />
          <ForkFromTurnButton msg={msg} onForkFromMessage={onForkFromMessage} />
        </div>
      )}
      <div
        style={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "flex-end",
          gap: "4px",
          minHeight: "20px",
          paddingRight: "2px",
        }}
      >
        <HumanBubbleActionStrip
          msg={msg}
          visible={showActions}
          onRecallMessage={onRecallMessage}
          onAfterRecall={() => {
            setIsHovered(false);
            setIsFocusWithin(false);
          }}
        />
        <span data-testid={`chat-msg-time-${msg.id}`} style={{ fontFamily: "var(--font-mono)", fontSize: "10px", color: "var(--text-muted)" }}>
          {displayTime}
        </span>
      </div>
      {msg.vaultReceipt && <VaultReceiptCard receipt={msg.vaultReceipt} onReplace={onReplaceVaultReceipt} onRevoke={onRevokeVaultReceipt} />}
    </div>
  );
};

export const ChatStreamItem: React.FC<{
  msg: ChatMessage;
  projectId?: string;
  availableNodes?: ReadonlyArray<ProseNodeLinkTarget>;
  onFocusNode?: (nodeId: string) => void;
  isBookmarked?: boolean;
  isBookmarkHighlighted?: boolean;
  onToggleBookmark?: (messageId: string) => void;
  onRecallMessage?: (msg: ChatMessage) => void;
  onSelectSdiVariant?: (intentId: string, projectId: string, variantId: string) => void;
  onForkFromMessage?: (msg: ChatMessage) => void;
  onReplaceVaultReceipt?: (receiptId: string, newSecret: string) => Promise<void>;
  onRevokeVaultReceipt?: (receiptId: string) => Promise<void>;
}> = ({
  msg,
  projectId,
  availableNodes,
  onFocusNode,
  isBookmarked = false,
  isBookmarkHighlighted = false,
  onToggleBookmark,
  onRecallMessage,
  onSelectSdiVariant,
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
    <div
      data-chat-msg-id={msg.id}
      data-bookmarked={isBookmarked ? "true" : undefined}
      className="chat-agent-prose"
      data-quotable="true"
      style={{ alignSelf: "stretch", width: "100%", color: "var(--text-primary)", fontSize: "13px", lineHeight: "1.6", padding: "4px 6px", boxSizing: "border-box", wordBreak: "break-word", ...bookmarkStyle }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "6px", marginBottom: "4px", fontSize: "11px", color: "var(--text-muted)" }}>
        <span style={{ fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>{t("chat.agentTitle", "cowok Agent")}</span>
        <span>•</span>
        <span data-testid={`chat-msg-time-${msg.id}`} style={{ fontFamily: "var(--font-mono)", fontSize: "10px" }}>{displayTime}</span>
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
