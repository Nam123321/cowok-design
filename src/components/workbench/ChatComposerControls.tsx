// @story 04.4
// @implements AC-02 (FSD Layer Bridge: Shared Chat Composer Sub-Components)
import React, { useState } from "react";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { useTranslation } from "@/hooks/useTranslation";
import { savePersistedSettings } from "@/utils/workbench-settings-storage";
import { ModelPickerQuotaPopover } from "./ModelPickerQuotaPopover";
import {
  DeliverableIntentChip,
  NewDeliverableTrigger,
  type DeliverableIntentSelection,
} from "./NewDeliverableTrigger";
import type { DeliverableKind } from "@/lib/validations/deliverables";

export const COMPOSER_MIN_HEIGHT_PX = 22;
const COMPOSER_MAX_HEIGHT_PX = 144;
const ICON_PLUS_SIZE = 13;
const ICON_SEND_SIZE = 12;
const STROKE_DEFAULT = 1.85;
const IME_COMPOSITION_KEYCODE = 229;

const TEXTAREA_STYLE: React.CSSProperties = {
  width: "100%",
  minHeight: `${COMPOSER_MIN_HEIGHT_PX}px`,
  maxHeight: `${COMPOSER_MAX_HEIGHT_PX}px`,
  border: "none",
  background: "transparent",
  outline: "none",
  resize: "none",
  overflowY: "auto",
  fontSize: "12.5px",
  fontFamily: "var(--font-sans)",
  color: "var(--text-primary)",
  lineHeight: "22px",
  boxSizing: "border-box",
};

function syncTextareaHeight(el: HTMLTextAreaElement | null): void {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${Math.min(Math.max(el.scrollHeight, COMPOSER_MIN_HEIGHT_PX), COMPOSER_MAX_HEIGHT_PX)}px`;
}

export const AttachmentChipList: React.FC<{
  prefix: string;
  chips: string[];
  onRemove?: (chip: string) => void;
  activeDeliverableIntent?: DeliverableKind | null;
  onClearDeliverableIntent?: () => void;
}> = ({ prefix, chips, onRemove, activeDeliverableIntent, onClearDeliverableIntent }) => {
  const { t } = useTranslation();
  if (chips.length === 0 && !activeDeliverableIntent) return null;
  const trayId = prefix === "chat-composer" ? "chatAttachmentTray" : `${prefix}-attachment-tray`;
  return (
    <div id={trayId} style={{ display: "flex", gap: "5px", flexWrap: "wrap", paddingBottom: "4px" }}>
      {activeDeliverableIntent && onClearDeliverableIntent && (
        <DeliverableIntentChip kind={activeDeliverableIntent} onDismiss={onClearDeliverableIntent} />
      )}
      {chips.map((chip, idx) => (
        <span key={idx} data-testid={`attachment-chip-${idx}`} className="cowok-badge cowok-badge-mono" style={{ fontSize: "10px", padding: "2px 7px", borderRadius: "var(--radius-pill)", display: "inline-flex", alignItems: "center", gap: "5px", backgroundColor: "var(--bg-subtle)", border: "1px solid var(--border-subtle)", color: "var(--text-primary)" }}>
          <span>{chip}</span>
          {onRemove && (
            <button type="button" onClick={() => onRemove(chip)} aria-label={t("workbench.deleteItem", "Xóa")} style={{ border: "none", background: "transparent", cursor: "pointer", padding: 0, fontSize: "11px", lineHeight: 1, color: "var(--text-muted)" }}>×</button>
          )}
        </span>
      ))}
    </div>
  );
};

function getSendButtonPalette(isProcessing: boolean, showStop: boolean, effectiveDisabled: boolean) {
  if (showStop) {
    return { backgroundColor: "var(--state-danger)", color: "var(--action-primary-fg)", border: "none" };
  }
  if (isProcessing) {
    return { backgroundColor: "var(--bg-selected)", color: "var(--action-primary)", border: "1px solid var(--border-focus)" };
  }
  if (effectiveDisabled) {
    return { backgroundColor: "var(--bg-subtle)", color: "var(--text-muted)", border: "none" };
  }
  return { backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", border: "none" };
}

const ComposerSendButtonContent: React.FC<{ isProcessing: boolean; showStop: boolean }> = ({ isProcessing, showStop }) => {
  if (!isProcessing) return <BrandIcon name="send" size={ICON_SEND_SIZE} strokeWidth={STROKE_DEFAULT} color="currentColor" />;
  if (showStop) {
    return <span data-testid="chat-composer-stop-icon" style={{ width: "10px", height: "10px", borderRadius: "2.5px", backgroundColor: "currentColor", display: "block" }} />;
  }
  return <span data-testid="chat-composer-processing-spinner" style={{ width: "13px", height: "13px", borderRadius: "50%", border: "2px solid currentColor", borderTopColor: "transparent", display: "block", animation: "cowok-spin 0.8s linear infinite" }} />;
};

const ComposerSendButton: React.FC<{
  isProcessing: boolean;
  isSendDisabled: boolean;
  sendButtonTestId: string;
  onSend: () => void;
  onStop?: () => void;
}> = ({ isProcessing, isSendDisabled, sendButtonTestId, onSend, onStop }) => {
  const { t } = useTranslation();
  const [isStopHovered, setIsStopHovered] = useState(false);
  const effectiveDisabled = !isProcessing && isSendDisabled;
  const showStop = isProcessing && isStopHovered;
  const sendLabel = t("chat.sendPrompt", "Gửi chỉ thị (Enter)");
  const stopLabel = t("chat.stopGenerating", "Dừng phản hồi");
  const processingLabel = t("chat.processingPrompt", "Agent đang xử lý... (Di chuột để dừng)");
  const palette = getSendButtonPalette(isProcessing, showStop, effectiveDisabled);
  const titleText = isProcessing ? (showStop ? stopLabel : processingLabel) : sendLabel;

  return (
    <button
      type="button"
      onClick={() => (isProcessing ? onStop?.() : onSend())}
      onMouseEnter={() => { if (isProcessing) setIsStopHovered(true); }}
      onMouseLeave={() => setIsStopHovered(false)}
      onFocus={() => { if (isProcessing) setIsStopHovered(true); }}
      onBlur={() => setIsStopHovered(false)}
      disabled={effectiveDisabled}
      title={titleText}
      aria-label={isProcessing ? stopLabel : sendLabel}
      data-testid={sendButtonTestId}
      data-state={isProcessing ? "processing" : "idle"}
      className="cowok-btn-primary"
      style={{
        width: "28px", height: "28px", minWidth: "28px", padding: 0, flexShrink: 0,
        display: "flex", alignItems: "center", justifyContent: "center", borderRadius: "50%",
        cursor: effectiveDisabled ? "not-allowed" : "pointer", transition: "all var(--duration-fast)",
        ...palette,
      }}
    >
      <ComposerSendButtonContent isProcessing={isProcessing} showStop={showStop} />
    </button>
  );
};

export const ComposerFooterBar: React.FC<{
  prefix: string;
  selectedModel: { id: string; label: string };
  onSelectModel: (model: { id: string; label: string }) => void;
  isSendDisabled: boolean;
  isProcessing?: boolean;
  onSend: () => void;
  onStop?: () => void;
  onAttachClick?: () => void;
  onOpenSettings?: (tab?: "general" | "models" | "mcp" | "automations") => void;
  sendButtonTestId?: string;
  showNewDeliverableTrigger?: boolean;
  conversationMessageCount?: number;
  activeDeliverableIntent?: DeliverableKind | null;
  onSelectDeliverableIntent?: (selection: DeliverableIntentSelection) => void;
}> = (p) => {
  const { t } = useTranslation();
  const attachLabel = t("chat.attachContext", "Đính kèm tệp hoặc vùng chọn");
  const attachTestId = p.prefix === "chat-composer" ? "chat-composer-attach-btn" : `${p.prefix}-attach-btn`;
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingTop: "2px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "6px", position: "relative" }}>
        <button type="button" data-testid={attachTestId} onClick={p.onAttachClick} title={attachLabel} aria-label={attachLabel} className="cowok-btn-ghost" style={{ width: "24px", height: "24px", padding: 0, display: "flex", alignItems: "center", justifyContent: "center", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-subtle)", color: "var(--text-secondary)", cursor: "pointer" }}>
          <BrandIcon name="plus" size={ICON_PLUS_SIZE} strokeWidth={STROKE_DEFAULT} color="currentColor" />
        </button>
        {(p.showNewDeliverableTrigger ?? true) && (
          <NewDeliverableTrigger
            conversationMessageCount={p.conversationMessageCount ?? 0}
            activeIntent={p.activeDeliverableIntent ?? null}
            onSelect={p.onSelectDeliverableIntent ?? (() => undefined)}
          />
        )}
        <ModelPickerQuotaPopover
          selectedModel={p.selectedModel}
          onSelectModel={(next) => { p.onSelectModel(next); savePersistedSettings({ defaultModel: next.id }); }}
          onOpenSettings={p.onOpenSettings}
        />
      </div>
      <ComposerSendButton
        isProcessing={Boolean(p.isProcessing)}
        isSendDisabled={p.isSendDisabled}
        sendButtonTestId={p.sendButtonTestId ?? "chat-composer-send-btn"}
        onSend={p.onSend}
        onStop={p.onStop}
      />
    </div>
  );
};

export function ComposerTextareaField(opts: {
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  prefix: string;
  textareaTestId?: string;
  inputValue: string;
  placeholder: string;
  isComposingRef: React.MutableRefObject<boolean>;
  onInputChange: (val: string) => void;
  onPasteFiles?: (files: File[]) => void;
  onSend: () => void;
}) {
  const { textareaRef, prefix, textareaTestId, inputValue, placeholder, isComposingRef, onInputChange, onPasteFiles, onSend } = opts;
  const inputFfId = prefix === "chat-composer" ? "chat-composer-input" : `${prefix}-input`;
  return (
    <textarea
      ref={textareaRef}
      data-ff-id={inputFfId}
      data-testid={textareaTestId ?? `${prefix}-textarea`}
      value={inputValue}
      onCompositionStart={() => { isComposingRef.current = true; }}
      onCompositionEnd={() => { isComposingRef.current = false; }}
      onChange={(e) => { onInputChange(e.target.value); syncTextareaHeight(e.currentTarget); }}
      onPaste={(e) => {
        const files = Array.from(e.clipboardData?.files || []);
        if (files.length === 0) return;
        e.preventDefault();
        onPasteFiles?.(files);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || e.shiftKey) return;
        if (e.nativeEvent.isComposing || e.keyCode === IME_COMPOSITION_KEYCODE || isComposingRef.current || e.repeat) return;
        e.preventDefault();
        onSend();
      }}
      placeholder={placeholder}
      rows={1}
      style={TEXTAREA_STYLE}
    />
  );
}
