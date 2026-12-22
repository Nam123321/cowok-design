// @story 04.4
// @implements AC-02 (FSD Layer Bridge: Shared Chat Stream & Composer Primitives in components/)
import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "@/hooks/useTranslation";
import { useSyncedDefaultModel } from "@/hooks/useDoctorProvidersUsage";
import { loadPersistedSettings } from "@/utils/workbench-settings-storage";
import {
  ALLOWED_CHAT_ATTACHMENT_ACCEPT,
  readSelectedChatFiles,
} from "@/features/chat-vault/read-selected-chat-files";
import { registerChatImageSnippets } from "@/features/chat-vault/chat-image-preview-store";
import { AVAILABLE_CHAT_MODELS, ChatStreamItem, type ChatMessage } from "./ChatStreamPrimitives";
import {
  AttachmentChipList,
  COMPOSER_MIN_HEIGHT_PX,
  ComposerFooterBar,
  ComposerTextareaField,
} from "./ChatComposerControls";
import {
  applySlashCommandSelection,
  detectActiveSlashQuery,
  filterSlashCommands,
  SlashCommandPopover,
  useSlashCommandCatalog,
  type SlashCommandItem,
} from "./SlashCommandPopover";
import {
  applyFileMentionSelection,
  detectActiveFileMention,
  FileMentionPopover,
  filterFileMentions,
  formatInlineFileTag,
  useProjectFileMentionCatalog,
  type FileMentionItem,
} from "./FileMentionPopover";
import { insertTokenAtSelection } from "./composer-list-helper";
import {
  clearActiveDraggedCanvasTab,
  extractDroppedCanvasTab,
  isCanvasTabDragEvent,
} from "@/features/flow/components/CompanionTabBar";
import type { DeliverableIntentSelection } from "./NewDeliverableTrigger";
import type { DeliverableKind } from "@/lib/validations/deliverables";

export {
  AVAILABLE_CHAT_MODELS,
  ChatStreamItem,
  type ChatMessage,
  type DeliverableIntentSelection,
};

export interface AgentChatComposerProps {
  projectId?: string;
  inputValue: string;
  onInputChange: (val: string) => void;
  onSend: () => void;
  onQueueSend?: () => void;
  isProcessing?: boolean;
  onStop?: () => void;
  attachmentChips: string[];
  attachmentSnippets?: Record<string, string>;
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
const MAX_FOLDER_FILES = 25;
const MAX_FOLDER_SUMMARY_CHARS = 12_000;
const IGNORED_FOLDER_SEGMENTS = new Set(["node_modules", ".git", "target", "dist", ".next", "build"]);

function filterFolderSelection(selected: File[]): File[] {
  const clean: File[] = [];
  for (const file of selected) {
    if (file.name === ".DS_Store") continue;
    const rel = ((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name).split("/");
    if (rel.some((seg) => IGNORED_FOLDER_SEGMENTS.has(seg))) continue;
    clean.push(file);
    if (clean.length >= MAX_FOLDER_FILES) break;
  }
  return clean;
}

function dispatchSelectedChatFolder(
  selected: File[],
  onAttachFiles?: (names: string[], snippets?: Record<string, string>) => void,
  onPasteBinaryFiles?: (files: File[]) => void
): void {
  const filtered = filterFolderSelection(selected);
  if (filtered.length === 0 || (!onAttachFiles && !onPasteBinaryFiles)) return;
  const firstRel = (filtered[0] as File & { webkitRelativePath?: string }).webkitRelativePath || "";
  const rootName = firstRel.includes("/") ? firstRel.split("/")[0] : "folder";
  const folderChip = `@[Folder: ${rootName}/ (${filtered.length} files)]`;
  void readSelectedChatFiles(filtered).then(({ names, snippets, binaryFiles }) => {
    if (binaryFiles.length > 0) onPasteBinaryFiles?.(binaryFiles);
    const combinedSummary = names
      .map((n) => (snippets[n] ? `--- ${n} ---\n${snippets[n]}` : `- ${n}`))
      .join("\n\n");
    onAttachFiles?.([folderChip], combinedSummary ? { [folderChip]: combinedSummary.slice(0, MAX_FOLDER_SUMMARY_CHARS) } : undefined);
  });
}

function dispatchSelectedChatFiles(
  selected: File[],
  projectId?: string,
  onAttachFiles?: (names: string[], snippets?: Record<string, string>) => void,
  onPasteBinaryFiles?: (files: File[]) => void
): void {
  if (selected.length === 0 || (!onAttachFiles && !onPasteBinaryFiles)) return;
  void readSelectedChatFiles(selected).then(({ names, snippets, binaryFiles }) => {
    registerChatImageSnippets(snippets, projectId);
    if (binaryFiles.length > 0) onPasteBinaryFiles?.(binaryFiles);
    if (names.length > 0) onAttachFiles?.(names, snippets);
  });
}

function useComposerIntentState(
  props: AgentChatComposerProps,
  textareaRef: React.RefObject<HTMLDivElement | null>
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

function resetComposerTextarea(el: HTMLDivElement | null): void {
  if (!el) return;
  el.style.height = `${COMPOSER_MIN_HEIGHT_PX}px`;
  el.style.overflowY = "hidden";
}

function createAttachmentInputHandlers(
  props: Pick<AgentChatComposerProps, "projectId" | "onAttachFiles" | "onPasteBinaryFiles" | "onAttachClick">,
  fileInputRef: React.RefObject<HTMLInputElement | null>,
  folderInputRef: React.RefObject<HTMLInputElement | null>,
  onAttachSmartBatch?: (names: string[], snippets?: Record<string, string>) => void
) {
  const dispatchBatch = (names: string[], snippets?: Record<string, string>) => {
    if (onAttachSmartBatch) onAttachSmartBatch(names, snippets);
    else props.onAttachFiles?.(names, snippets);
  };
  return {
    handleAttachButtonClick: () => (props.onAttachFiles && fileInputRef.current ? fileInputRef.current.click() : props.onAttachClick?.()),
    handleAttachFolderClick: () => (props.onAttachFiles && folderInputRef.current ? folderInputRef.current.click() : props.onAttachClick?.()),
    handleFileInputChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      const selected = e.target.files ? Array.from(e.target.files) : [];
      e.target.value = "";
      dispatchSelectedChatFiles(selected, props.projectId, dispatchBatch, props.onPasteBinaryFiles);
    },
    handleFolderInputChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      const selected = e.target.files ? Array.from(e.target.files) : [];
      e.target.value = "";
      dispatchSelectedChatFolder(selected, dispatchBatch, props.onPasteBinaryFiles);
    },
    handlePasteFiles: (files: File[]) => {
      props.onPasteBinaryFiles?.(files);
      void readSelectedChatFiles(files).then(({ names, snippets }) => {
        registerChatImageSnippets(snippets, props.projectId);
        if (names.length > 0) dispatchBatch(names, snippets);
      });
    },
  };
}

function useComposerActionHandlers(
  props: AgentChatComposerProps,
  textareaRef: React.RefObject<HTMLDivElement | null>,
  fileInputRef: React.RefObject<HTMLInputElement | null>,
  folderInputRef: React.RefObject<HTMLInputElement | null>,
  onAttachSmartBatch?: (names: string[], snippets?: Record<string, string>) => void
) {
  const lastSendAtRef = useRef(0);
  const handleSend = () => {
    const now = Date.now();
    if (now - lastSendAtRef.current < COMPOSER_SEND_DEDUP_MS) return;
    if (props.isProcessing && !props.onQueueSend) return;
    lastSendAtRef.current = now;
    if (props.isProcessing) props.onQueueSend?.();
    else props.onSend();
    resetComposerTextarea(textareaRef.current);
  };
  return { handleSend, ...createAttachmentInputHandlers(props, fileInputRef, folderInputRef, onAttachSmartBatch) };
}

export const AgentChatComposer: React.FC<AgentChatComposerProps> = (props) => {
  const { t } = useTranslation();
  const [selectedModel, setSelectedModel] = useSyncedDefaultModel(EMPTY_MODEL_SELECTION, loadPersistedSettings, AVAILABLE_CHAT_MODELS);
  const textareaRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const isComposingRef = useRef(false);

  useEffect(() => {
    const el = folderInputRef.current;
    if (!el) return;
    el.setAttribute("webkitdirectory", "");
    el.setAttribute("directory", "");
  }, []);

  const { effectiveIntent, handleDeliverableSelect, handleClearIntent } = useComposerIntentState(props, textareaRef);
  const [caretPos, setCaretPos] = useState(props.inputValue.length);
  const latestInputRef = useRef(props.inputValue);
  latestInputRef.current = props.inputValue;
  const latestCaretRef = useRef(caretPos);
  latestCaretRef.current = caretPos;
  const onInputChangeRef = useRef(props.onInputChange);
  onInputChangeRef.current = props.onInputChange;
  const onAttachFilesRef = useRef(props.onAttachFiles);
  onAttachFilesRef.current = props.onAttachFiles;
  const pendingSlashCaretRef = useRef<number | null>(null);

  const attachSmartBatch = (names: string[], snippets?: Record<string, string>) => {
    if (names.length === 0) return;
    const currentInput = latestInputRef.current;
    // Mode 1: empty composer -> attach into chip tray above input
    if (!currentInput.trim()) {
      onAttachFilesRef.current?.(names, snippets);
      return;
    }
    // Mode 2: composer already has text -> insert compact inline tag(s) at caret
    const tags = names
      .map((n) => (n.trim().startsWith("@[Folder:") ? n.trim() : formatInlineFileTag(n)))
      .join(" ");
    const at = Math.max(0, Math.min(latestCaretRef.current, currentInput.length));
    const { nextValue, nextCaret } = insertTokenAtSelection(currentInput, tags, at, at);
    pendingSlashCaretRef.current = nextCaret;
    setCaretPos(nextCaret);
    latestCaretRef.current = nextCaret;
    onInputChangeRef.current(nextValue);
  };

  const actions = useComposerActionHandlers(props, textareaRef, fileInputRef, folderInputRef, attachSmartBatch);
  const [slashDismissedKey, setSlashDismissedKey] = useState<string | null>(null);
  const [slashActiveIdx, setSlashActiveIdx] = useState(0);
  const [mentionDismissedKey, setMentionDismissedKey] = useState<string | null>(null);
  const [mentionActiveIdx, setMentionActiveIdx] = useState(0);
  const [isTabDragOver, setIsTabDragOver] = useState(false);
  const [dropFlash, setDropFlash] = useState(false);

  const slashMatch = detectActiveSlashQuery(props.inputValue, caretPos);
  const slashKey = slashMatch ? `${slashMatch.start}:${slashMatch.query}` : null;
  const isSlashOpen = slashMatch !== null && slashKey !== slashDismissedKey;
  const { commands: allSlashCommands, loading: slashLoading } = useSlashCommandCatalog(
    props.projectId,
    isSlashOpen
  );
  const filteredSlashCommands = isSlashOpen
    ? filterSlashCommands(allSlashCommands, slashMatch.query)
    : [];

  const mentionMatch = !isSlashOpen ? detectActiveFileMention(props.inputValue, caretPos) : null;
  const mentionKey = mentionMatch ? `${mentionMatch.start}:${mentionMatch.query}` : null;
  const isMentionOpen = mentionMatch !== null && mentionKey !== mentionDismissedKey;
  const { files: allProjectFiles, loading: mentionLoading } = useProjectFileMentionCatalog(
    props.projectId,
    isMentionOpen
  );
  const filteredFiles = isMentionOpen
    ? filterFileMentions(allProjectFiles, mentionMatch.query)
    : [];

  useEffect(() => {
    setSlashActiveIdx(0);
  }, [slashKey]);

  useEffect(() => {
    setMentionActiveIdx(0);
  }, [mentionKey]);

  const attachSmartFile = (fileName: string, content?: string, span?: { start: number; end: number; query: string }) => {
    const snippetMap = content ? { [fileName]: content } : undefined;
    const remainingText = span
      ? `${props.inputValue.slice(0, span.start)}${props.inputValue.slice(span.end)}`.trim()
      : props.inputValue.trim();

    // Mode 1: empty composer -> attach into chip tray above input
    if (!remainingText && props.onAttachFiles) {
      props.onAttachFiles([fileName], snippetMap);
      if (span) {
        const nextVal = `${props.inputValue.slice(0, span.start)}${props.inputValue.slice(span.end)}`;
        pendingSlashCaretRef.current = span.start;
        setCaretPos(span.start);
        props.onInputChange(nextVal);
      }
      return;
    }

    // Mode 2: composer has text -> insert compact inline @[File: shortName] at caret
    if (span) {
      const { nextValue, nextCaret } = applyFileMentionSelection(props.inputValue, span, fileName);
      pendingSlashCaretRef.current = nextCaret;
      setCaretPos(nextCaret);
      props.onInputChange(nextValue);
      return;
    }
    const token = formatInlineFileTag(fileName);
    const { nextValue, nextCaret } = insertTokenAtSelection(props.inputValue, token, caretPos, caretPos);
    pendingSlashCaretRef.current = nextCaret;
    setCaretPos(nextCaret);
    props.onInputChange(nextValue);
  };

  const handleSelectSlashCommand = (item: SlashCommandItem) => {
    if (!slashMatch) return;
    const { nextValue, nextCaret } = applySlashCommandSelection(props.inputValue, slashMatch, item.command);
    pendingSlashCaretRef.current = nextCaret;
    setCaretPos(nextCaret);
    setSlashDismissedKey(null);
    props.onInputChange(nextValue);
  };

  const handleSelectMentionFile = (item: FileMentionItem) => {
    if (!mentionMatch) return;
    setMentionDismissedKey(null);
    attachSmartFile(item.fileName, item.content, mentionMatch);
  };

  const handlePopupKeyDown = (e: React.KeyboardEvent<HTMLElement>): boolean => {
    if (isSlashOpen) {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setSlashDismissedKey(slashKey); return true; }
      if (filteredSlashCommands.length === 0) return false;
      if (e.key === "ArrowDown") { e.preventDefault(); setSlashActiveIdx((p) => (p + 1) % filteredSlashCommands.length); return true; }
      if (e.key === "ArrowUp") { e.preventDefault(); setSlashActiveIdx((p) => (p - 1 + filteredSlashCommands.length) % filteredSlashCommands.length); return true; }
      if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
        const picked = filteredSlashCommands[Math.min(slashActiveIdx, filteredSlashCommands.length - 1)];
        if (!picked) return false;
        e.preventDefault();
        handleSelectSlashCommand(picked);
        return true;
      }
      return false;
    }
    if (isMentionOpen) {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setMentionDismissedKey(mentionKey); return true; }
      if (filteredFiles.length === 0) return false;
      if (e.key === "ArrowDown") { e.preventDefault(); setMentionActiveIdx((p) => (p + 1) % filteredFiles.length); return true; }
      if (e.key === "ArrowUp") { e.preventDefault(); setMentionActiveIdx((p) => (p - 1 + filteredFiles.length) % filteredFiles.length); return true; }
      if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
        const picked = filteredFiles[Math.min(mentionActiveIdx, filteredFiles.length - 1)];
        if (!picked) return false;
        e.preventDefault();
        handleSelectMentionFile(picked);
        return true;
      }
    }
    return false;
  };

  const handleCapsuleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (isCanvasTabDragEvent(e.dataTransfer)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      if (!isTabDragOver) setIsTabDragOver(true);
    }
  };

  const handleCapsuleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    const dropped = extractDroppedCanvasTab(e.dataTransfer);
    setIsTabDragOver(false);
    clearActiveDraggedCanvasTab();
    if (!dropped) return;
    e.preventDefault();
    e.stopPropagation();
    attachSmartBatch([dropped.fileName], dropped.content ? { [dropped.fileName]: dropped.content } : undefined);
  };

  const attachSmartBatchRef = useRef(attachSmartBatch);
  attachSmartBatchRef.current = attachSmartBatch;
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onDroppedTab = (ev: Event) => {
      const detail = (ev as CustomEvent<{ targetPrefix?: string; fileName?: string; content?: string }>).detail;
      if (!detail?.fileName) return;
      const myPrefix = props.testIdPrefix || "chat-composer";
      if (detail.targetPrefix && detail.targetPrefix !== myPrefix) return;
      attachSmartBatchRef.current([detail.fileName], detail.content ? { [detail.fileName]: detail.content } : undefined);
      setDropFlash(true);
      window.setTimeout(() => setDropFlash(false), 450);
    };
    window.addEventListener("cowok:attach-dropped-canvas-tab", onDroppedTab);
    return () => window.removeEventListener("cowok:attach-dropped-canvas-tab", onDroppedTab);
  }, [props.testIdPrefix]);

  const isSendDisabled = !props.inputValue.trim() && props.attachmentChips.length === 0;
  const placeholder = props.placeholder || t("chat.composerPlaceholder", "Mô tả màn hình hoặc yêu cầu sửa...");
  const prefix = props.testIdPrefix || "chat-composer";

  return (
    <div data-testid={`${prefix}-wrapper`} style={{ padding: props.compact ? "6px 10px 10px 10px" : "8px 12px 12px 12px", backgroundColor: "var(--bg-canvas)", borderTop: "none" }}>
      <input ref={fileInputRef} type="file" multiple data-testid={`${prefix}-file-input`} accept={ALLOWED_CHAT_ATTACHMENT_ACCEPT} onChange={actions.handleFileInputChange} style={{ display: "none" }} />
      <input ref={folderInputRef} type="file" multiple data-testid={`${prefix}-folder-input`} onChange={actions.handleFolderInputChange} style={{ display: "none" }} />
      <div
        className="chat-composer-capsule"
        data-drag-over={isTabDragOver ? "true" : undefined}
        onDragOver={handleCapsuleDragOver}
        onDragLeave={() => { if (isTabDragOver) setIsTabDragOver(false); }}
        onDrop={handleCapsuleDrop}
        style={{
          position: "relative",
          backgroundColor: isTabDragOver ? "var(--bg-selected)" : "var(--bg-surface)",
          border: isTabDragOver ? "1.5px dashed var(--action-primary)" : "1px solid var(--border-default)",
          borderRadius: "var(--radius-md)",
          padding: "8px 10px",
          boxShadow: dropFlash ? "0 0 0 3px var(--focus-ring), var(--shadow-md)" : "var(--shadow-sm)",
          transition: "box-shadow 220ms ease, border-color 160ms ease, background-color 160ms ease",
          display: "flex",
          flexDirection: "column",
          gap: "6px",
        }}
      >
        {isSlashOpen && (
          <SlashCommandPopover
            prefix={prefix}
            items={filteredSlashCommands}
            activeIndex={Math.min(slashActiveIdx, Math.max(0, filteredSlashCommands.length - 1))}
            loading={slashLoading}
            onSelect={handleSelectSlashCommand}
            onHoverIndex={setSlashActiveIdx}
          />
        )}
        {isMentionOpen && (
          <FileMentionPopover
            prefix={prefix}
            items={filteredFiles}
            activeIndex={Math.min(mentionActiveIdx, Math.max(0, filteredFiles.length - 1))}
            loading={mentionLoading}
            onSelect={handleSelectMentionFile}
            onHoverIndex={setMentionActiveIdx}
          />
        )}
        <AttachmentChipList prefix={prefix} projectId={props.projectId} chips={props.attachmentChips} snippets={props.attachmentSnippets} onRemove={props.onRemoveAttachmentChip} activeDeliverableIntent={effectiveIntent} onClearDeliverableIntent={handleClearIntent} />
        <ComposerTextareaField
          textareaRef={textareaRef} prefix={prefix} projectId={props.projectId} textareaTestId={props.textareaTestId} inputValue={props.inputValue}
          placeholder={placeholder} isComposingRef={isComposingRef} existingChips={props.attachmentChips}
          requestedCaretRef={pendingSlashCaretRef} onInputChange={props.onInputChange}
          onCaretChange={setCaretPos} onSlashKeyDown={handlePopupKeyDown}
          onPasteFiles={actions.handlePasteFiles} onSend={actions.handleSend}
        />
        <ComposerFooterBar
          prefix={prefix} selectedModel={selectedModel} onSelectModel={setSelectedModel} isSendDisabled={isSendDisabled}
          isProcessing={props.isProcessing} onSend={actions.handleSend} onQueueSend={props.onQueueSend ? actions.handleSend : undefined} onStop={props.onStop}
          onAttachClick={actions.handleAttachButtonClick}
          onAttachFilesClick={props.onAttachFiles ? actions.handleAttachButtonClick : undefined}
          onAttachFolderClick={props.onAttachFiles ? actions.handleAttachFolderClick : undefined}
          onOpenSettings={props.onOpenSettings} sendButtonTestId={props.sendButtonTestId} showNewDeliverableTrigger={props.showNewDeliverableTrigger}
          conversationMessageCount={props.conversationMessageCount} activeDeliverableIntent={effectiveIntent} onSelectDeliverableIntent={handleDeliverableSelect}
        />
      </div>
    </div>
  );
};
