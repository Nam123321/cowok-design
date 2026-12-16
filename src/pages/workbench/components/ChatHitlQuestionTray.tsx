// @story 04.4, 16.2
// @implements Wave 2 Hybrid 2-State Docked HITL Question Tray above Chat Input
import React, { useEffect, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useTranslation } from "../../../hooks/useTranslation";
import type { ChatMessage, SdiClarificationCardData } from "../../../components/workbench/ChatStreamPrimitives";

export interface HitlQuestionOption {
  id: string;
  title: string;
  description?: string;
  recommended?: boolean;
}

export interface HitlQuestionData {
  id: string;
  sourceKind: "sdi" | "agent";
  intentId?: string;
  projectId?: string;
  prompt: string;
  multiSelect?: boolean;
  options: HitlQuestionOption[];
}

export function extractActiveHitlQuestion(
  messages: ChatMessage[]
): HitlQuestionData | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const sdi: SdiClarificationCardData | undefined = messages[i]?.sdiClarification;
    if (sdi && sdi.status === "clarifying" && sdi.variants.length > 0) {
      return {
        id: sdi.intentId,
        sourceKind: "sdi",
        intentId: sdi.intentId,
        projectId: sdi.projectId,
        prompt: messages[i].text,
        multiSelect: false,
        options: sdi.variants.map((v, idx) => ({
          id: v.id,
          title: v.title,
          description: v.description,
          recommended:
            idx === 0 ||
            /^\((recommended|khuyến nghị|gợi ý)\)/i.test(v.title.trim()),
        })),
      };
    }
  }
  return null;
}

export const ChatHitlQuestionTray: React.FC<{
  question: HitlQuestionData | null;
  onConfirmOption?: (question: HitlQuestionData, selectedIds: string[]) => void;
  onConfirmCustom?: (question: HitlQuestionData, customText: string, selectedIds: string[]) => void;
}> = ({ question, onConfirmOption, onConfirmCustom }) => {
  const { t } = useTranslation();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [customText, setCustomText] = useState("");
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    setSelectedIds([]);
    setCustomText("");
    setPaused(false);
  }, [question?.id]);

  if (!question) return null;

  const pauseLabel = t("chat.hitlPauseToInspect", "Xem Canvas trước");
  const resumeLabel = t("chat.hitlResumeQuestion", "Tiếp tục trả lời câu hỏi");
  const confirmLabel = t("chat.hitlConfirmBtn", "Xác nhận lựa chọn");
  const customPlaceholder = t("chat.hitlCustomPlaceholder", "Hoặc nhập phương án khác...");
  const recommendedBadge = t("chat.hitlRecommended", "Gợi ý");

  if (paused) {
    return (
      <div style={{ margin: "0 12px 4px", display: "flex", justifyContent: "flex-start" }}>
        <button
          type="button"
          data-testid="chat-hitl-resume-btn"
          onClick={() => setPaused(false)}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "6px",
            padding: "5px 10px",
            borderRadius: "var(--radius-pill)",
            border: "1px solid var(--border-focus)",
            backgroundColor: "var(--bg-selected)",
            color: "var(--text-primary)",
            fontSize: "11px",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          <BrandIcon name="help" size={12} color="var(--action-primary)" />
          <span>{resumeLabel}</span>
        </button>
      </div>
    );
  }

  const toggleOption = (optId: string) => {
    if (question.multiSelect) {
      setSelectedIds((prev) =>
        prev.includes(optId) ? prev.filter((id) => id !== optId) : [...prev, optId]
      );
      return;
    }
    setSelectedIds((prev) => (prev[0] === optId ? [] : [optId]));
  };

  const canConfirm = selectedIds.length > 0 || customText.trim().length > 0;

  const handleConfirm = () => {
    if (!canConfirm) return;
    const trimmedCustom = customText.trim();
    if (trimmedCustom) {
      onConfirmCustom?.(question, trimmedCustom, selectedIds);
    } else {
      onConfirmOption?.(question, selectedIds);
    }
  };

  return (
    <div
      data-testid="chat-hitl-question-tray"
      style={{
        margin: "0 12px 4px",
        padding: "10px 11px",
        borderRadius: "var(--radius-md)",
        border: "1px solid var(--border-focus)",
        backgroundColor: "var(--bg-surface)",
        boxShadow: "var(--shadow-sm)",
        display: "flex",
        flexDirection: "column",
        gap: "7px",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "5px",
            fontSize: "11px",
            fontWeight: 600,
            color: "var(--text-primary)",
            minWidth: 0,
          }}
        >
          <BrandIcon name="help" size={12} color="var(--action-primary)" />
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {question.prompt}
          </span>
        </div>
        <button
          type="button"
          data-testid="chat-hitl-pause-btn"
          onClick={() => setPaused(true)}
          style={{
            border: "none",
            background: "transparent",
            padding: "2px 4px",
            fontSize: "10.5px",
            fontWeight: 600,
            color: "var(--text-muted)",
            cursor: "pointer",
            flexShrink: 0,
          }}
        >
          {pauseLabel}
        </button>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
        {question.options.map((opt) => {
          const isSelected = selectedIds.includes(opt.id);
          return (
            <button
              key={opt.id}
              type="button"
              data-testid={`chat-hitl-option-${opt.id}`}
              aria-pressed={isSelected}
              onClick={() => toggleOption(opt.id)}
              style={{
                textAlign: "left",
                padding: "6px 8px",
                borderRadius: "var(--radius-sm)",
                border: `1px solid ${isSelected ? "var(--action-primary)" : "var(--border-subtle)"}`,
                backgroundColor: isSelected ? "var(--bg-selected)" : "var(--bg-subtle)",
                color: "var(--text-primary)",
                cursor: "pointer",
                display: "flex",
                flexDirection: "column",
                gap: "2px",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
                <span style={{ fontSize: "11.5px", fontWeight: 600, color: "var(--text-primary)" }}>
                  {opt.title}
                </span>
                {opt.recommended && (
                  <span
                    style={{
                      fontSize: "9.5px",
                      fontWeight: 600,
                      padding: "1px 6px",
                      borderRadius: "var(--radius-pill)",
                      backgroundColor: "var(--bg-surface)",
                      border: "1px solid var(--border-default)",
                      color: "var(--action-primary)",
                      flexShrink: 0,
                    }}
                  >
                    {recommendedBadge}
                  </span>
                )}
              </div>
              {opt.description && (
                <span style={{ fontSize: "10.5px", color: "var(--text-secondary)", lineHeight: 1.4 }}>
                  {opt.description}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
        <input
          type="text"
          data-testid="chat-hitl-custom-input"
          value={customText}
          onChange={(e) => setCustomText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && canConfirm) {
              e.preventDefault();
              handleConfirm();
            }
          }}
          placeholder={customPlaceholder}
          style={{
            flex: 1,
            minWidth: 0,
            height: "28px",
            padding: "0 8px",
            borderRadius: "var(--radius-sm)",
            border: "1px solid var(--border-default)",
            backgroundColor: "var(--bg-canvas)",
            color: "var(--text-primary)",
            fontSize: "11px",
            outline: "none",
          }}
        />
        <button
          type="button"
          data-testid="chat-hitl-confirm-btn"
          disabled={!canConfirm}
          onClick={handleConfirm}
          style={{
            height: "28px",
            padding: "0 10px",
            borderRadius: "var(--radius-sm)",
            border: "none",
            backgroundColor: canConfirm ? "var(--action-primary)" : "var(--bg-subtle)",
            color: canConfirm ? "var(--action-primary-fg)" : "var(--text-muted)",
            fontSize: "11px",
            fontWeight: 600,
            cursor: canConfirm ? "pointer" : "not-allowed",
            flexShrink: 0,
          }}
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  );
};
