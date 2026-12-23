// @story 04.4, 18.2
// @implements Action & trace UI subcomponents extracted from ChatStreamPrimitives
import React from "react";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { useFormatter } from "@/hooks/useFormatter";
import { useTranslation } from "@/hooks/useTranslation";
import {
  groupReactTraceByRound,
  ReactRoundGroupBadge,
} from "@/components/workbench/ChatStreamPrimitives";
import {
  COPY_TOAST_RESET_MS,
  DS_PILL_ICON_SIZE,
  FORK_ICON_SIZE,
  TRACE_ICON_SIZE,
  WEIGHT_SEMIBOLD,
  shouldShowDesignSystemCta,
  type ChatMessage,
  type SdiClarificationCardData,
} from "./chatStreamTypes";

const SMALL_ICON_PX = 12;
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

export const DesignSystemDiscoveryPill: React.FC<{ msg: ChatMessage }> = ({ msg }) => {
  const { t } = useTranslation();
  if (!shouldShowDesignSystemCta(msg)) return null;
  const label = t("designSystems.chatCtaPill", "✦ Khám phá Thư viện 376 Design System");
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

export const ForkFromTurnButton: React.FC<{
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
      style={HUMAN_ACTION_BTN_STYLE}
    >
      <BrandIcon name="git-branch" size={FORK_ICON_SIZE} color="currentColor" />
    </button>
  );
};

export const SdiClarificationBox: React.FC<{ sdi: SdiClarificationCardData }> = ({ sdi }) => {
  const { t } = useTranslation();
  if (!sdi.variants.length) return null;
  const picked = sdi.variants.find((v) => v.id === sdi.selectedVariantId);
  const resolved = sdi.status === "ready" || sdi.status === "executed";
  const boxStyle: React.CSSProperties = {
    marginTop: "6px",
    padding: "5px 9px",
    borderRadius: "var(--radius-sm)",
    backgroundColor: "var(--bg-subtle)",
    border: `1px solid ${resolved ? "var(--border-subtle)" : "var(--border-default)"}`,
    display: "inline-flex",
    alignItems: "center",
    gap: "6px",
    fontSize: "11px",
    color: "var(--text-secondary)",
  };
  return (
    <div data-testid={resolved ? "sdi-clarification-receipt" : "sdi-clarification-card"} style={boxStyle}>
      <BrandIcon name={resolved ? "check" : "help"} size={SMALL_ICON_PX} color={resolved ? "var(--state-success)" : "var(--action-primary)"} />
      {resolved ? (
        <span>
          {`${t("sdi.clarificationResolved", "Đã chọn hướng thiết kế:")} `}
          <strong style={{ color: "var(--text-primary)", fontWeight: WEIGHT_SEMIBOLD }}>
            {picked?.title ?? sdi.selectedVariantId ?? ""}
          </strong>
        </span>
      ) : (
        <span>{t("chat.hitlWaitingBelow", "Đang chờ bạn chọn phương án ở khay bên dưới...")}</span>
      )}
    </div>
  );
};

export const AgentTraceSummaryRow: React.FC<{
  msgId: string;
  reactTrace?: ChatMessage["reactTrace"];
  skillTrace?: ChatMessage["skillTrace"];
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
        style={{ border: "none", background: "transparent", padding: "2px 0", display: "inline-flex", alignItems: "center", gap: "5px", fontSize: "11px", color: "var(--text-muted)", cursor: "pointer" }}
      >
        <span>{`${stepLabel} · ${skillLabel}`}</span>
        <BrandIcon name={expanded ? "chevron-down" : "chevron-right"} size={TRACE_ICON_SIZE} color="currentColor" />
      </button>
      {expanded && (
        <div
          data-testid={`chat-trace-details-${msgId}`}
          style={{ marginTop: "4px", padding: "6px 9px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-subtle)", display: "flex", flexDirection: "column", gap: "5px", fontSize: "11px" }}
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
          {steps.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
              {groupReactTraceByRound(steps).map((group) => (
                <ReactRoundGroupBadge key={`round-${group.round}`} group={group} />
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

export const BookmarkMessageButton: React.FC<{
  msgId: string;
  isBookmarked: boolean;
  onToggleBookmark?: (messageId: string) => void;
}> = ({ msgId, isBookmarked, onToggleBookmark }) => {
  const { t } = useTranslation();
  if (!onToggleBookmark || msgId === "msg-1") return null;
  const label = isBookmarked ? t("chat.bookmarkRemove", "Bỏ đánh dấu") : t("chat.bookmarkAdd", "Đánh dấu tin nhắn");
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
      style={{ ...HUMAN_ACTION_BTN_STYLE, color: isBookmarked ? "var(--action-primary)" : "var(--text-muted)" }}
    >
      <BrandIcon name={isBookmarked ? "bookmark-filled" : "bookmark"} size={FORK_ICON_SIZE} color="currentColor" />
    </button>
  );
};

export const HumanBubbleActionStrip: React.FC<{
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
      if (copyTimerRef.current !== null && typeof window !== "undefined") window.clearTimeout(copyTimerRef.current);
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
        }, COPY_TOAST_RESET_MS);
      }
    }).catch(() => {});
  };

  const recallLabel = t("chat.recallPrompt", "Thu hồi để sửa");
  const copyLabel = copied ? t("chat.copiedPrompt", "Đã chép") : t("chat.copyPrompt", "Sao chép");
  return (
    <div
      data-testid={`chat-human-actions-${msg.id}`}
      data-visible={visible ? "true" : "false"}
      style={{ display: "inline-flex", alignItems: "center", gap: "2px", opacity: visible ? 1 : 0, pointerEvents: visible ? "auto" : "none", transition: "opacity 120ms ease" }}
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
        style={{ ...HUMAN_ACTION_BTN_STYLE, color: copied ? "var(--state-success)" : "var(--text-muted)" }}
      >
        <BrandIcon name={copied ? "check" : "copy"} size={FORK_ICON_SIZE} color="currentColor" />
      </button>
    </div>
  );
};
