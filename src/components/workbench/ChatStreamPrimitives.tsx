// @story 04.4
// @implements AC-02 (Shared Chat Stream Item & Model Constants in components/)
import React from "react";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { useFormatter } from "@/hooks/useFormatter";
import { useTranslation } from "@/hooks/useTranslation";
import { VaultReceiptCard } from "@/features/chat-vault/VaultReceiptCard";
import type { ReactTraceStep, SkillTraceSummary, VaultReceiptDto } from "@/lib/validations/chat-vault";
import { formatRelativeChatTime } from "@/utils/formatRelativeChatTime";
import { ChatMessageProse } from "./ChatMessageProse";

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
  gap: "4px",
  height: "22px",
  padding: "0 7px",
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-surface)",
  color: "var(--text-secondary)",
  fontSize: "10.5px",
  fontWeight: WEIGHT_SEMIBOLD,
  cursor: "pointer",
};

const HumanBubbleActionStrip: React.FC<{
  msg: ChatMessage;
  onRecallMessage?: (msg: ChatMessage) => void;
  onAfterRecall: () => void;
}> = ({ msg, onRecallMessage, onAfterRecall }) => {
  const { t } = useTranslation();
  const [copied, setCopied] = React.useState(false);

  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    void navigator.clipboard?.writeText(msg.text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }).catch(() => {});
  };

  return (
    <div
      data-testid={`chat-human-actions-${msg.id}`}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "5px",
        padding: "3px 6px",
        borderRadius: "var(--radius-sm)",
        border: "1px solid var(--border-default)",
        backgroundColor: "var(--bg-elevated)",
        boxShadow: "var(--shadow-sm)",
      }}
    >
      {onRecallMessage && (
        <button
          type="button"
          data-testid={`chat-recall-msg-btn-${msg.id}`}
          onClick={(e) => {
            e.stopPropagation();
            onRecallMessage(msg);
            onAfterRecall();
          }}
          style={HUMAN_ACTION_BTN_STYLE}
        >
          <BrandIcon name="reply" size={FORK_ICON_SIZE} color="currentColor" />
          <span>{t("chat.recallPrompt", "Thu hồi để sửa")}</span>
        </button>
      )}
      <button
        type="button"
        data-testid={`chat-copy-msg-btn-${msg.id}`}
        onClick={handleCopy}
        style={HUMAN_ACTION_BTN_STYLE}
      >
        <BrandIcon name={copied ? "check" : "copy"} size={FORK_ICON_SIZE} color={copied ? "var(--state-success)" : "currentColor"} />
        <span>{copied ? t("chat.copiedPrompt", "Đã chép") : t("chat.copyPrompt", "Sao chép")}</span>
      </button>
    </div>
  );
};

export const ChatStreamItem: React.FC<{
  msg: ChatMessage;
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
  const [showHumanActions, setShowHumanActions] = React.useState(false);
  const displayTime = formatRelativeChatTime(msg.createdAtMs, msg.timestamp, locale, t);
  const bookmarkStyle = buildMessageBookmarkStyle(isBookmarked, isBookmarkHighlighted);
  if (msg.sender === "human") {
    return (
      <div
        data-chat-msg-id={msg.id}
        data-bookmarked={isBookmarked ? "true" : undefined}
        style={{ alignSelf: "flex-end", maxWidth: "86%", display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "4px", padding: "2px 4px", ...bookmarkStyle }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "2px" }}>
          <BookmarkMessageButton msgId={msg.id} isBookmarked={isBookmarked} onToggleBookmark={onToggleBookmark} />
          <ForkFromTurnButton msg={msg} onForkFromMessage={onForkFromMessage} />
          <div
            role="button"
            tabIndex={0}
            aria-expanded={showHumanActions}
            onClick={() => setShowHumanActions((v) => !v)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                setShowHumanActions((v) => !v);
              }
            }}
            className="chat-human-bubble"
            data-testid="chat-human-bubble"
            style={{ backgroundColor: "var(--human-soft)", color: "var(--text-primary)", border: "1px solid var(--human-border)", padding: "8px 12px", borderRadius: "12px 12px 2px 12px", fontSize: "12.5px", lineHeight: "1.5", whiteSpace: "pre-wrap", wordBreak: "break-word", cursor: "pointer" }}
          >
            {msg.text}
          </div>
        </div>
        {showHumanActions && (
          <HumanBubbleActionStrip msg={msg} onRecallMessage={onRecallMessage} onAfterRecall={() => setShowHumanActions(false)} />
        )}
        <span data-testid={`chat-msg-time-${msg.id}`} style={{ fontFamily: "var(--font-mono)", fontSize: "10px", color: "var(--text-muted)", paddingRight: "2px" }}>
          {displayTime}
        </span>
        {msg.vaultReceipt && <VaultReceiptCard receipt={msg.vaultReceipt} onReplace={onReplaceVaultReceipt} onRevoke={onRevokeVaultReceipt} />}
      </div>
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
        <ChatMessageProse text={msg.text} />
        <DesignSystemDiscoveryPill msg={msg} />
      </div>
      {msg.vaultReceipt && <VaultReceiptCard receipt={msg.vaultReceipt} onReplace={onReplaceVaultReceipt} onRevoke={onRevokeVaultReceipt} />}
      {msg.sdiClarification && <SdiClarificationBox sdi={msg.sdiClarification} />}
    </div>
  );
};
