// @story 19.2
// @implements Inline JIT ask_user & Permission Card (Pure Vanilla CSS tokens, SIM-19.2-01..03)
import React, { useEffect, useState } from "react";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { useTranslation } from "@/hooks/useTranslation";
import type {
  JitPermissionCard as JitPermissionCardData,
  PermissionDecisionKind,
} from "@/lib/validations/bot-fleet";

export type JitPermissionCardStatus = "pending" | "submitting" | "resolved" | "cancelled";

export interface JitPermissionDecisionSubmission {
  requestId: string;
  sessionId: string;
  decision: PermissionDecisionKind;
  customAnswer?: string;
}

export interface JitPermissionCardProps {
  card: JitPermissionCardData;
  status?: JitPermissionCardStatus;
  resolvedDecision?: PermissionDecisionKind;
  resolvedCustomAnswer?: string;
  errorMessage?: string | null;
  onDecision: (submission: JitPermissionDecisionSubmission) => Promise<void> | void;
}

export interface MaskedTargetPreview {
  masked: string;
  hasHiddenPart: boolean;
  domainLabel: string | null;
}

const ICON_SIZE_HEADER = 14;
const ICON_SIZE_ACTION = 13;
const MIN_TAP_HEIGHT_PX = 36;

export function maskTargetPreviewUrl(raw: string): MaskedTargetPreview {
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    return { masked: raw, hasHiddenPart: false, domainLabel: null };
  }
  try {
    const parsed = new URL(trimmed);
    const base = `${parsed.origin}${parsed.pathname}`;
    if (parsed.search.length > 0) {
      return {
        masked: `${base}?•••`,
        hasHiddenPart: true,
        domainLabel: parsed.host || null,
      };
    }
    if (parsed.hash.length > 0) {
      return {
        masked: `${base}#•••`,
        hasHiddenPart: true,
        domainLabel: parsed.host || null,
      };
    }
    return { masked: base, hasHiddenPart: false, domainLabel: parsed.host || null };
  } catch {
    return { masked: raw, hasHiddenPart: false, domainLabel: null };
  }
}

const BUTTON_BASE_STYLE: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: "6px",
  minHeight: `${MIN_TAP_HEIGHT_PX}px`,
  padding: "6px 12px",
  borderRadius: "var(--radius-sm)",
  fontSize: "12px",
  fontWeight: 600,
  cursor: "pointer",
  transition: "background-color 120ms ease, border-color 120ms ease, opacity 120ms ease",
  boxSizing: "border-box",
};

const SPINNER_STYLE: React.CSSProperties = {
  width: "12px",
  height: "12px",
  borderRadius: "50%",
  border: "2px solid currentColor",
  borderTopColor: "transparent",
  display: "inline-block",
  animation: "cowok-jit-spin 0.75s linear infinite",
};

function formatDecisionLabel(
  decision: PermissionDecisionKind,
  customAnswer: string | undefined,
  t: (key: string, fallback?: string) => string
): string {
  if (decision === "approve_once") {
    return t("chat.jitPermission.resolvedApproved", "Approved once");
  }
  if (decision === "deny") {
    return t("chat.jitPermission.resolvedDenied", "Denied");
  }
  const summary = customAnswer?.trim();
  const prefix = t("chat.jitPermission.resolvedCustom", "Answered");
  return summary ? `${prefix}: ${summary}` : prefix;
}

export const JitPermissionCard: React.FC<JitPermissionCardProps> = ({
  card,
  status: controlledStatus,
  resolvedDecision: controlledDecision,
  resolvedCustomAnswer: controlledCustomAnswer,
  errorMessage: controlledError,
  onDecision,
}) => {
  const { t } = useTranslation();
  const [localStatus, setLocalStatus] = useState<JitPermissionCardStatus>("pending");
  const [localDecision, setLocalDecision] = useState<PermissionDecisionKind | undefined>(undefined);
  const [localCustomAnswer, setLocalCustomAnswer] = useState<string | undefined>(undefined);
  const [localError, setLocalError] = useState<string | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [customDraft, setCustomDraft] = useState("");
  const [targetRevealed, setTargetRevealed] = useState(false);

  useEffect(() => {
    setLocalStatus("pending");
    setLocalDecision(undefined);
    setLocalCustomAnswer(undefined);
    setLocalError(null);
    setCustomOpen(false);
    setCustomDraft("");
    setTargetRevealed(false);
  }, [card.requestId]);

  const effectiveStatus: JitPermissionCardStatus = controlledStatus ?? localStatus;
  const effectiveDecision = controlledDecision ?? localDecision;
  const effectiveCustomAnswer = controlledCustomAnswer ?? localCustomAnswer;
  const effectiveError = controlledError !== undefined ? controlledError : localError;
  const isSubmitting = effectiveStatus === "submitting";
  const isPermission = card.kind === "permission";

  const submitDecision = async (decision: PermissionDecisionKind, customAnswer?: string) => {
    if (effectiveStatus !== "pending") return;
    const trimmedAnswer = customAnswer?.trim();
    if (decision === "custom" && !trimmedAnswer) return;

    setLocalError(null);
    setLocalStatus("submitting");
    setLocalDecision(decision);
    setLocalCustomAnswer(trimmedAnswer);

    try {
      await onDecision({
        requestId: card.requestId,
        sessionId: card.sessionId,
        decision,
        ...(trimmedAnswer ? { customAnswer: trimmedAnswer } : {}),
      });
      setLocalStatus("resolved");
    } catch (err) {
      setLocalStatus("pending");
      const msg =
        err instanceof Error && err.message.trim()
          ? err.message
          : t("chat.jitPermission.submitError", "Could not send your response. Please try again.");
      setLocalError(msg);
    }
  };

  if (effectiveStatus === "cancelled") {
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="jit-permission-cancelled"
        data-request-id={card.requestId}
        style={{
          margin: "0 12px 6px",
          padding: "8px 10px",
          borderRadius: "var(--radius-sm)",
          border: "1px solid var(--border-subtle)",
          backgroundColor: "var(--bg-subtle)",
          color: "var(--text-muted)",
          fontSize: "11.5px",
          display: "flex",
          alignItems: "center",
          gap: "6px",
        }}
      >
        <BrandIcon name="close" size={ICON_SIZE_ACTION} color="var(--text-muted)" />
        <span>
          {t("chat.jitPermission.cancelledNotice", "Request cancelled")} · {card.title}
        </span>
      </div>
    );
  }

  if (effectiveStatus === "resolved" && effectiveDecision) {
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="jit-permission-receipt"
        data-request-id={card.requestId}
        data-decision={effectiveDecision}
        style={{
          margin: "0 12px 6px",
          padding: "7px 10px",
          borderRadius: "var(--radius-sm)",
          border: "1px solid var(--border-subtle)",
          backgroundColor: "var(--bg-subtle)",
          color: "var(--text-secondary)",
          fontSize: "11.5px",
          display: "flex",
          alignItems: "center",
          gap: "6px",
          minWidth: 0,
        }}
      >
        <BrandIcon
          name={effectiveDecision === "deny" ? "close" : "check"}
          size={ICON_SIZE_ACTION}
          color={effectiveDecision === "deny" ? "var(--text-muted)" : "var(--state-success)"}
        />
        <span style={{ fontWeight: 600, color: "var(--text-primary)", flexShrink: 0 }}>
          {card.title}:
        </span>
        <span
          style={{
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            minWidth: 0,
          }}
        >
          {formatDecisionLabel(effectiveDecision, effectiveCustomAnswer, t)}
        </span>
      </div>
    );
  }

  const targetInfo = card.targetPreview ? maskTargetPreviewUrl(card.targetPreview) : null;
  const displayedTarget =
    targetInfo && !targetRevealed ? targetInfo.masked : (card.targetPreview ?? "");

  return (
    <div
      role="region"
      aria-live="polite"
      aria-busy={isSubmitting}
      aria-label={card.title}
      data-testid="jit-permission-card"
      data-request-id={card.requestId}
      data-status={effectiveStatus}
      style={{
        margin: "0 12px 6px",
        padding: "11px 12px",
        borderRadius: "var(--radius-md)",
        border: "1px solid var(--border-focus)",
        backgroundColor: "var(--bg-surface)",
        boxShadow: "var(--shadow-sm)",
        display: "flex",
        flexDirection: "column",
        gap: "8px",
        boxSizing: "border-box",
      }}
    >
      <style>
        {"@keyframes cowok-jit-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }"}
      </style>

      <div style={{ display: "flex", alignItems: "flex-start", gap: "8px", minWidth: 0 }}>
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: "24px",
            height: "24px",
            borderRadius: "var(--radius-sm)",
            backgroundColor: "var(--bg-selected)",
            color: "var(--action-primary)",
            flexShrink: 0,
          }}
        >
          <BrandIcon
            name={isPermission ? "shield" : "help"}
            size={ICON_SIZE_HEADER}
            color="currentColor"
          />
        </span>
        <div style={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: 0, flex: 1 }}>
          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "6px" }}>
            <span style={{ fontSize: "12.5px", fontWeight: 600, color: "var(--text-primary)" }}>
              {card.title}
            </span>
            {targetInfo?.domainLabel && (
              <span
                data-testid="jit-permission-domain-pill"
                style={{
                  fontSize: "10.5px",
                  fontFamily: "var(--font-mono)",
                  padding: "1px 6px",
                  borderRadius: "var(--radius-pill)",
                  backgroundColor: "var(--bg-subtle)",
                  border: "1px solid var(--border-subtle)",
                  color: "var(--text-secondary)",
                }}
              >
                {targetInfo.domainLabel}
              </span>
            )}
          </div>
          <p
            style={{
              margin: 0,
              fontSize: "12px",
              lineHeight: 1.45,
              color: "var(--text-secondary)",
            }}
          >
            {card.prompt}
          </p>
        </div>
      </div>

      {card.targetPreview && targetInfo && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: "6px",
            padding: "6px 8px",
            borderRadius: "var(--radius-sm)",
            backgroundColor: "var(--bg-subtle)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          <code
            data-testid="jit-permission-target-preview"
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: "11px",
              color: "var(--text-secondary)",
              wordBreak: "break-all",
              flex: 1,
              minWidth: 0,
            }}
          >
            {displayedTarget}
          </code>
          {targetInfo.hasHiddenPart && (
            <button
              type="button"
              data-testid="jit-permission-reveal-btn"
              onClick={() => setTargetRevealed((prev) => !prev)}
              disabled={isSubmitting}
              aria-pressed={targetRevealed}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "4px",
                padding: "3px 7px",
                borderRadius: "var(--radius-xs)",
                border: "1px solid var(--border-default)",
                backgroundColor: "var(--bg-surface)",
                color: "var(--text-secondary)",
                fontSize: "10.5px",
                fontWeight: 600,
                cursor: isSubmitting ? "not-allowed" : "pointer",
                flexShrink: 0,
              }}
            >
              <BrandIcon name={targetRevealed ? "eye-off" : "eye"} size={11} color="currentColor" />
              <span>
                {targetRevealed
                  ? t("chat.jitPermission.hideParams", "Hide")
                  : t("chat.jitPermission.revealParams", "Reveal")}
              </span>
            </button>
          )}
        </div>
      )}

      {card.options.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
          {card.options.map((opt, idx) => (
            <button
              key={`${opt}-${idx}`}
              type="button"
              data-testid={`jit-permission-option-${idx}`}
              disabled={isSubmitting}
              onClick={() => void submitDecision("custom", opt)}
              style={{
                ...BUTTON_BASE_STYLE,
                border: "1px solid var(--border-default)",
                backgroundColor: "var(--bg-subtle)",
                color: "var(--text-primary)",
                opacity: isSubmitting ? 0.6 : 1,
                cursor: isSubmitting ? "not-allowed" : "pointer",
              }}
            >
              {opt}
            </button>
          ))}
        </div>
      )}

      <div
        data-testid="jit-permission-actions"
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: "6px",
        }}
      >
        <button
          type="button"
          data-testid="jit-permission-approve-btn"
          disabled={isSubmitting}
          onClick={() => void submitDecision("approve_once")}
          style={{
            ...BUTTON_BASE_STYLE,
            border: "1px solid var(--action-primary)",
            backgroundColor: "var(--action-primary)",
            color: "var(--action-primary-fg)",
            opacity: isSubmitting ? 0.65 : 1,
            cursor: isSubmitting ? "not-allowed" : "pointer",
          }}
        >
          {isSubmitting ? (
            <span aria-hidden="true" data-testid="jit-permission-spinner" style={SPINNER_STYLE} />
          ) : (
            <BrandIcon name="check" size={ICON_SIZE_ACTION} color="currentColor" />
          )}
          <span>{t("chat.jitPermission.approveOnce", "Approve Once")}</span>
        </button>

        <button
          type="button"
          data-testid="jit-permission-deny-btn"
          disabled={isSubmitting}
          onClick={() => void submitDecision("deny")}
          style={{
            ...BUTTON_BASE_STYLE,
            border: "1px solid var(--border-default)",
            backgroundColor: "var(--bg-surface)",
            color: "var(--text-primary)",
            opacity: isSubmitting ? 0.65 : 1,
            cursor: isSubmitting ? "not-allowed" : "pointer",
          }}
        >
          <BrandIcon name="close" size={ICON_SIZE_ACTION} color="currentColor" />
          <span>{t("chat.jitPermission.deny", "Deny")}</span>
        </button>

        <button
          type="button"
          data-testid="jit-permission-custom-toggle-btn"
          disabled={isSubmitting}
          aria-expanded={customOpen}
          onClick={() => setCustomOpen((prev) => !prev)}
          style={{
            ...BUTTON_BASE_STYLE,
            border: "1px solid var(--border-subtle)",
            backgroundColor: customOpen ? "var(--bg-selected)" : "transparent",
            color: "var(--text-secondary)",
            opacity: isSubmitting ? 0.65 : 1,
            cursor: isSubmitting ? "not-allowed" : "pointer",
          }}
        >
          <BrandIcon name="edit" size={ICON_SIZE_ACTION} color="currentColor" />
          <span>{t("chat.jitPermission.customAnswer", "Custom Answer")}</span>
        </button>
      </div>

      {customOpen && (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: "6px",
          }}
        >
          <input
            type="text"
            data-testid="jit-permission-custom-input"
            value={customDraft}
            disabled={isSubmitting}
            autoFocus
            placeholder={t("chat.jitPermission.customPlaceholder", "Type your instruction...")}
            onChange={(e) => setCustomDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                setCustomOpen(false);
                setLocalError(null);
              } else if (e.key === "Enter") {
                e.preventDefault();
                if (customDraft.trim().length > 0 && !isSubmitting) {
                  void submitDecision("custom", customDraft);
                }
              }
            }}
            style={{
              flex: "1 1 160px",
              minWidth: 0,
              minHeight: `${MIN_TAP_HEIGHT_PX}px`,
              padding: "0 10px",
              borderRadius: "var(--radius-sm)",
              border: "1px solid var(--border-default)",
              backgroundColor: "var(--bg-canvas)",
              color: "var(--text-primary)",
              fontSize: "12px",
              boxSizing: "border-box",
            }}
          />
          <button
            type="button"
            data-testid="jit-permission-custom-submit-btn"
            disabled={isSubmitting || customDraft.trim().length === 0}
            onClick={() => void submitDecision("custom", customDraft)}
            style={{
              ...BUTTON_BASE_STYLE,
              border: "1px solid var(--action-primary)",
              backgroundColor:
                customDraft.trim().length > 0 && !isSubmitting
                  ? "var(--action-primary)"
                  : "var(--bg-subtle)",
              color:
                customDraft.trim().length > 0 && !isSubmitting
                  ? "var(--action-primary-fg)"
                  : "var(--text-muted)",
              cursor:
                customDraft.trim().length > 0 && !isSubmitting ? "pointer" : "not-allowed",
            }}
          >
            <BrandIcon name="send" size={ICON_SIZE_ACTION} color="currentColor" />
            <span>{t("chat.jitPermission.submitCustom", "Send")}</span>
          </button>
        </div>
      )}

      {effectiveError && (
        <div
          role="alert"
          data-testid="jit-permission-error"
          style={{
            fontSize: "11px",
            color: "var(--state-danger)",
            lineHeight: 1.4,
          }}
        >
          {effectiveError}
        </div>
      )}
    </div>
  );
};
