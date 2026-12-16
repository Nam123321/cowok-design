// @story 04.4, 11.1
// @implements Wave 2 Minimalist Queue Tray for Mid-Run Follow-Up Instructions
import React from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type { QueuedChatTurn } from "../hooks/useChatTurnQueue";

const QUEUE_ACTION_BTN_STYLE: React.CSSProperties = {
  width: "22px",
  height: "22px",
  padding: 0,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  borderRadius: "var(--radius-xs)",
  border: "1px solid transparent",
  backgroundColor: "transparent",
  color: "var(--text-secondary)",
  cursor: "pointer",
  flexShrink: 0,
};

export const ChatQueueTray: React.FC<{
  items: QueuedChatTurn[];
  onEdit: (id: string) => void;
  onRunNow: (id: string) => void;
  onRemove: (id: string) => void;
}> = ({ items, onEdit, onRunNow, onRemove }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });

  if (items.length === 0) return null;

  const heading = t("chat.queueHeading", "Đang xếp hàng ({{n}})").replace(
    "{{n}}",
    formatNumber(items.length)
  );
  const editLabel = t("chat.queueEditBtn", "Chỉnh sửa");
  const runNowLabel = t("chat.queueRunNowBtn", "Dừng & chạy ngay");
  const removeLabel = t("chat.queueRemoveBtn", "Xóa khỏi hàng đợi");

  return (
    <div
      data-testid="chat-queue-tray"
      style={{
        margin: "0 12px 2px",
        padding: "6px 8px",
        borderRadius: "var(--radius-md)",
        border: "1px solid var(--border-default)",
        backgroundColor: "var(--bg-surface)",
        display: "flex",
        flexDirection: "column",
        gap: "4px",
      }}
    >
      <div
        style={{
          fontSize: "10.5px",
          fontWeight: 600,
          color: "var(--text-muted)",
          padding: "0 2px",
        }}
      >
        {heading}
      </div>
      {items.map((item) => {
        const preview =
          item.text.trim() || item.attachmentChips.join(", ");
        return (
          <div
            key={item.id}
            data-testid={`chat-queue-item-${item.id}`}
            style={{
              display: "flex",
              alignItems: "center",
              gap: "6px",
              padding: "4px 6px",
              borderRadius: "var(--radius-sm)",
              backgroundColor: "var(--bg-subtle)",
              border: "1px solid var(--border-subtle)",
              minWidth: 0,
            }}
          >
            <span
              style={{
                flex: 1,
                minWidth: 0,
                fontSize: "11.5px",
                color: "var(--text-primary)",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
              title={preview}
            >
              {preview}
            </span>
            <button
              type="button"
              data-testid={`chat-queue-edit-${item.id}`}
              title={editLabel}
              aria-label={editLabel}
              onClick={() => onEdit(item.id)}
              style={QUEUE_ACTION_BTN_STYLE}
            >
              <BrandIcon name="edit" size={11} color="currentColor" />
            </button>
            <button
              type="button"
              data-testid={`chat-queue-run-now-${item.id}`}
              title={runNowLabel}
              aria-label={runNowLabel}
              onClick={() => onRunNow(item.id)}
              style={{ ...QUEUE_ACTION_BTN_STYLE, color: "var(--action-primary)" }}
            >
              <BrandIcon name="play" size={11} color="currentColor" />
            </button>
            <button
              type="button"
              data-testid={`chat-queue-remove-${item.id}`}
              title={removeLabel}
              aria-label={removeLabel}
              onClick={() => onRemove(item.id)}
              style={QUEUE_ACTION_BTN_STYLE}
            >
              <BrandIcon name="x" size={11} color="currentColor" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
