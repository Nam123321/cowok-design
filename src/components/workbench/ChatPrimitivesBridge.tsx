// @story 04.4
// @implements AC-02 (FSD Layer Bridge: Shared Chat Stream & Composer Primitives in components/)
import React, { useRef, useState } from "react";
import { useTranslation } from "@/hooks/useTranslation";
import { useSyncedDefaultModel } from "@/hooks/useDoctorProvidersUsage";
import { loadPersistedSettings } from "@/utils/workbench-settings-storage";
import {
  ALLOWED_CHAT_ATTACHMENT_ACCEPT,
  readSelectedChatFiles,
} from "@/features/chat-vault/read-selected-chat-files";
import { AVAILABLE_CHAT_MODELS, ChatStreamItem, type ChatMessage } from "./ChatStreamPrimitives";
import {
  AttachmentChipList,
  COMPOSER_MIN_HEIGHT_PX,
  ComposerFooterBar,
  ComposerTextareaField,
} from "./ChatComposerControls";
import type { DeliverableIntentSelection } from "./NewDeliverableTrigger";
import type { DeliverableKind } from "@/lib/validations/deliverables";

export {
  AVAILABLE_CHAT_MODELS,
  ChatStreamItem,
  type ChatMessage,
  type DeliverableIntentSelection,
};

export interface AgentChatComposerProps {
  inputValue: string;
  onInputChange: (val: string) => void;
  onSend: () => void;
  isProcessing?: boolean;
  onStop?: () => void;
  attachmentChips: string[];
  onRemoveAttachmentChip?: (chip: string) => void;
  onAttachClick?: () => void;
  onAttachFiles?: (fileNames: string[], snippetsByName?: Record<string, string>) => void;
  onPasteBinaryFiles?: (files: File[]) => void;
  onOpenSettings?: (tab?: "general" | "models" | "mcp" | "automations") => void;
  placeholder?: string;
  testIdPrefix?: string;
  textareaTestId?: string;
  sendButtonTestId?: string;
  compact?: boolean;
  conversationMessageCount?: number;
  activeDeliverableIntent?: DeliverableKind | null;
  onSelectDeliverableIntent?: (selection: DeliverableIntentSelection) => void;
  onClearDeliverableIntent?: () => void;
  showNewDeliverableTrigger?: boolean;
}

const COMPOSER_SEND_DEDUP_MS = 250;
const EMPTY_MODEL_SELECTION = { id: "", label: "" };

function dispatchSelectedChatFiles(
  selected: File[],
  onAttachFiles?: (names: string[], snippets?: Record<string, string>) => void,
  onPasteBinaryFiles?: (files: File[]) => void
): void {
  if (selected.length === 0 || (!onAttachFiles && !onPasteBinaryFiles)) return;
  void readSelectedChatFiles(selected).then(({ names, snippets, binaryFiles }) => {
    if (binaryFiles.length > 0) onPasteBinaryFiles?.(binaryFiles);
    if (names.length > 0) onAttachFiles?.(names, snippets);
  });
}

function useComposerIntentState(
  props: AgentChatComposerProps,
  textareaRef: React.RefObject<HTMLTextAreaElement | null>
) {
  const [uncontrolledIntent, setUncontrolledIntent] = useState<DeliverableKind | null>(null);
  const effectiveIntent =
    props.activeDeliverableIntent !== undefined ? props.activeDeliverableIntent : uncontrolledIntent;

  const handleDeliverableSelect = (selection: DeliverableIntentSelection) => {
    if (selection.sessionMode === "current_session" && props.activeDeliverableIntent === undefined) {
      setUncontrolledIntent(selection.kind);
    }
    props.onSelectDeliverableIntent?.(selection);
    if (selection.sessionMode === "current_session") {
      textareaRef.current?.focus();
    }
  };
  const handleClearIntent = () => {
    if (props.activeDeliverableIntent === undefined) setUncontrolledIntent(null);
    props.onClearDeliverableIntent?.();
  };
  return { effectiveIntent, handleDeliverableSelect, handleClearIntent };
}

function useComposerActionHandlers(
  props: AgentChatComposerProps,
  textareaRef: React.RefObject<HTMLTextAreaElement | null>,
  fileInputRef: React.RefObject<HTMLInputElement | null>
) {
  const lastSendAtRef = useRef(0);
  const handleSend = () => {
    if (props.isProcessing) return;
    const now = Date.now();
    if (now - lastSendAtRef.current < COMPOSER_SEND_DEDUP_MS) return;
    lastSendAtRef.current = now;
    props.onSend();
    if (textareaRef.current) textareaRef.current.style.height = `${COMPOSER_MIN_HEIGHT_PX}px`;
  };
  const handleAttachButtonClick = () => {
    if (props.onAttachFiles && fileInputRef.current) fileInputRef.current.click();
    else props.onAttachClick?.();
  };
  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    dispatchSelectedChatFiles(selected, props.onAttachFiles, props.onPasteBinaryFiles);
  };
  const handlePasteFiles = (files: File[]) => {
    props.onPasteBinaryFiles?.(files);
    void readSelectedChatFiles(files).then(({ names, snippets }) => props.onAttachFiles?.(names, snippets));
  };
  return { handleSend, handleAttachButtonClick, handleFileInputChange, handlePasteFiles };
}

export const AgentChatComposer: React.FC<AgentChatComposerProps> = (props) => {
  const { t } = useTranslation();
  const [selectedModel, setSelectedModel] = useSyncedDefaultModel(EMPTY_MODEL_SELECTION, loadPersistedSettings, AVAILABLE_CHAT_MODELS);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isComposingRef = useRef(false);
  const { effectiveIntent, handleDeliverableSelect, handleClearIntent } = useComposerIntentState(props, textareaRef);
  const actions = useComposerActionHandlers(props, textareaRef, fileInputRef);
  const isSendDisabled = !props.inputValue.trim() && props.attachmentChips.length === 0;
  const placeholder = props.placeholder || t("chat.composerPlaceholder", "Mô tả màn hình hoặc yêu cầu sửa...");
  const prefix = props.testIdPrefix || "chat-composer";

  return (
    <div data-testid={`${prefix}-wrapper`} style={{ padding: props.compact ? "6px 10px 10px 10px" : "8px 12px 12px 12px", backgroundColor: "var(--bg-canvas)", borderTop: "none" }}>
      <input ref={fileInputRef} type="file" multiple data-testid={`${prefix}-file-input`} accept={ALLOWED_CHAT_ATTACHMENT_ACCEPT} onChange={actions.handleFileInputChange} style={{ display: "none" }} />
      <div className="chat-composer-capsule" style={{ backgroundColor: "var(--bg-surface)", border: "1px solid var(--border-default)", borderRadius: "var(--radius-md)", padding: "8px 10px", boxShadow: "var(--shadow-sm)", display: "flex", flexDirection: "column", gap: "6px" }}>
        <AttachmentChipList prefix={prefix} chips={props.attachmentChips} onRemove={props.onRemoveAttachmentChip} activeDeliverableIntent={effectiveIntent} onClearDeliverableIntent={handleClearIntent} />
        <ComposerTextareaField
          textareaRef={textareaRef} prefix={prefix} textareaTestId={props.textareaTestId} inputValue={props.inputValue}
          placeholder={placeholder} isComposingRef={isComposingRef} onInputChange={props.onInputChange}
          onPasteFiles={actions.handlePasteFiles} onSend={actions.handleSend}
        />
        <ComposerFooterBar
          prefix={prefix} selectedModel={selectedModel} onSelectModel={setSelectedModel} isSendDisabled={isSendDisabled}
          isProcessing={props.isProcessing} onSend={actions.handleSend} onStop={props.onStop} onAttachClick={actions.handleAttachButtonClick}
          onOpenSettings={props.onOpenSettings} sendButtonTestId={props.sendButtonTestId} showNewDeliverableTrigger={props.showNewDeliverableTrigger}
          conversationMessageCount={props.conversationMessageCount} activeDeliverableIntent={effectiveIntent} onSelectDeliverableIntent={handleDeliverableSelect}
        />
      </div>
    </div>
  );
};
