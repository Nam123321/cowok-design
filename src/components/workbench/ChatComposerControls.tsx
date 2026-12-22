// @story 04.4
// @implements AC-02 (FSD Layer Bridge: Shared Chat Composer Sub-Components)
import React, { useEffect, useRef, useState } from "react";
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
import type { CommentRegionRect } from "@/lib/validations/element-comment";
import {
  dispatchNavigateToComment,
  parseCommentChipMeta,
  requestCommentRouteByShortId,
} from "@/features/flow/utils/comment-navigation-registry";
import {
  dispatchOpenCanvasFileTab,
  extractAttachmentFilename,
  resolveCanvasTabParamsForFile,
} from "@/features/flow/utils/open-canvas-file";
import {
  resolveOpenCanvasTabContent,
  shortenFileTagName,
} from "./FileMentionPopover";
import { useChatImagePreviewUrl } from "@/features/chat-vault/chat-image-preview-store";
import { RichInlineComposerField } from "./RichInlineComposerField";

export const COMPOSER_MIN_HEIGHT_PX = 22;
const ICON_PLUS_SIZE = 13;
const ICON_SEND_SIZE = 12;
const ATTACH_MENU_Z_INDEX = 70;
const ATTACH_OPTION_ICON_SIZE = 13;
const STROKE_DEFAULT = 1.85;

const AttachmentChipEntry: React.FC<{
  idx: number;
  chip: string;
  snippet?: string;
  projectId?: string;
  onRemove?: (chip: string) => void;
}> = ({ idx, chip, snippet, projectId, onRemove }) => {
  const { t } = useTranslation();
  const isFileChip = chip.trim().startsWith("@[File:");
  const isNodeChip = chip.trim().startsWith("[Node ");
  const commentMeta = parseCommentChipMeta(chip);
  const isCommentChip = commentMeta !== null;
  const rawFileName = isFileChip ? extractAttachmentFilename(chip) : "";
  const shortFileLabel = isFileChip ? shortenFileTagName(rawFileName) : chip;
  const imageUrl = useChatImagePreviewUrl(chip, snippet, projectId);
  const resolvedParams = resolveCanvasTabParamsForFile(chip, snippet);
  const handleOpenChip = () => {
    if (isFileChip) {
      const matched = resolveOpenCanvasTabContent(rawFileName);
      const targetName = matched?.fileName || rawFileName;
      const targetContent = snippet ?? matched?.content;
      const params = resolveCanvasTabParamsForFile(targetName, targetContent);
      dispatchOpenCanvasFileTab({
        ...params,
        ...(projectId ? { projectId } : {}),
        ...(imageUrl ? { assetUrl: imageUrl } : {}),
      });
      return;
    }
    if (commentMeta) {
      if (snippet) {
        try {
          const parsed = JSON.parse(snippet) as {
            nodeId?: string;
            commentId?: string;
            elementFfId?: string;
            regionRect?: CommentRegionRect;
          };
          if (parsed.nodeId) {
            dispatchNavigateToComment({
              nodeId: parsed.nodeId,
              commentId: parsed.commentId,
              shortId: commentMeta.shortId,
              elementFfId: parsed.elementFfId,
              regionRect: parsed.regionRect,
            });
            return;
          }
        } catch {
          // Fallback to registry/lookup below
        }
      }
      requestCommentRouteByShortId({
        shortId: commentMeta.shortId,
        projectId,
        excerpt: commentMeta.excerpt,
      });
    }
  };

  if (isFileChip && imageUrl) {
    return (
      <span
        data-testid={`attachment-chip-${idx}`}
        style={{
          position: "relative",
          display: "inline-flex",
          alignItems: "center",
          gap: "6px",
          padding: "3px 7px 3px 3px",
          borderRadius: "var(--radius-sm)",
          backgroundColor: "var(--bg-subtle)",
          border: "1px solid var(--border-default)",
          color: "var(--text-primary)",
          maxWidth: "180px",
        }}
      >
        <button
          type="button"
          data-testid={`attachment-chip-open-${idx}`}
          title={t("overview.openFileInCanvas", "Mở tệp trên Canvas")}
          onClick={handleOpenChip}
          style={{ border: "none", background: "transparent", padding: 0, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: "6px", minWidth: 0, color: "inherit" }}
        >
          <img
            src={imageUrl}
            alt={resolvedParams.title}
            data-testid={`chat-composer-image-preview-${idx}`}
            style={{ width: "36px", height: "36px", objectFit: "cover", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", flexShrink: 0 }}
          />
          <span style={{ fontSize: "10.5px", fontFamily: "var(--font-mono)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {resolvedParams.title}
          </span>
        </button>
        {onRemove && (
          <button type="button" onClick={() => onRemove(chip)} aria-label={t("workbench.deleteItem", "Xóa")} style={{ border: "none", background: "transparent", cursor: "pointer", padding: "0 2px", fontSize: "12px", lineHeight: 1, color: "var(--text-muted)", flexShrink: 0 }}>×</button>
        )}
      </span>
    );
  }

  const chipPalette = isFileChip
    ? { bg: "var(--state-info-soft)", border: "var(--state-info)", iconColor: "var(--state-info)" }
    : isNodeChip
      ? { bg: "var(--agent-soft)", border: "var(--agent-border)", iconColor: "var(--agent-accent)" }
      : { bg: "var(--bg-subtle)", border: "var(--border-subtle)", iconColor: "var(--text-secondary)" };

  return (
    <span
      data-testid={`attachment-chip-${idx}`}
      className="cowok-badge cowok-badge-mono"
      style={{
        fontSize: "10.5px",
        padding: "2px 7px",
        maxWidth: "220px",
        borderRadius: "var(--radius-pill)",
        display: "inline-flex",
        alignItems: "center",
        gap: "5px",
        backgroundColor: chipPalette.bg,
        border: `1px solid ${chipPalette.border}`,
        color: "var(--text-primary)",
        overflow: "hidden",
        whiteSpace: "nowrap",
      }}
    >
      {isFileChip || isCommentChip ? (
        <button
          type="button"
          data-testid={`attachment-chip-open-${idx}`}
          title={
            isFileChip
              ? `${t("overview.openFileInCanvas", "Mở tệp trên Canvas")}: ${rawFileName}`
              : t("chat.commentJumpTitle", "Đi tới màn hình và bình luận")
          }
          onClick={handleOpenChip}
          style={{
            border: "none",
            background: "transparent",
            padding: 0,
            cursor: "pointer",
            fontFamily: "inherit",
            fontSize: "inherit",
            color: "var(--text-primary)",
            display: "inline-flex",
            alignItems: "center",
            gap: "4px",
            minWidth: 0,
            overflow: "hidden",
          }}
        >
          <BrandIcon
            name={isFileChip ? "file" : "message-square"}
            size={11}
            color={chipPalette.iconColor}
            style={{ flexShrink: 0 }}
          />
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {isFileChip ? shortFileLabel : chip}
          </span>
        </button>
      ) : (
        <span style={{ display: "inline-flex", alignItems: "center", gap: "4px", minWidth: 0, overflow: "hidden" }}>
          {isNodeChip && <BrandIcon name="crosshair" size={11} color={chipPalette.iconColor} style={{ flexShrink: 0 }} />}
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{chip}</span>
        </span>
      )}
      {onRemove && (
        <button type="button" onClick={() => onRemove(chip)} aria-label={t("workbench.deleteItem", "Xóa")} style={{ border: "none", background: "transparent", cursor: "pointer", padding: 0, fontSize: "11px", lineHeight: 1, color: "var(--text-muted)", flexShrink: 0 }}>×</button>
      )}
    </span>
  );
};

export const AttachmentChipList: React.FC<{
  prefix: string;
  projectId?: string;
  chips: string[];
  snippets?: Record<string, string>;
  onRemove?: (chip: string) => void;
  activeDeliverableIntent?: DeliverableKind | null;
  onClearDeliverableIntent?: () => void;
}> = ({ prefix, projectId, chips, snippets, onRemove, activeDeliverableIntent, onClearDeliverableIntent }) => {
  if (chips.length === 0 && !activeDeliverableIntent) return null;
  const trayId = prefix === "chat-composer" ? "chatAttachmentTray" : `${prefix}-attachment-tray`;
  return (
    <div id={trayId} style={{ display: "flex", gap: "5px", flexWrap: "wrap", alignItems: "center", paddingBottom: "4px" }}>
      {activeDeliverableIntent && onClearDeliverableIntent && (
        <DeliverableIntentChip kind={activeDeliverableIntent} onDismiss={onClearDeliverableIntent} />
      )}
      {chips.map((chip, idx) => (
        <AttachmentChipEntry
          key={`${chip}-${idx}`}
          idx={idx}
          chip={chip}
          snippet={snippets?.[chip]}
          projectId={projectId}
          onRemove={onRemove}
        />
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

const QueueOrStopSendGroup: React.FC<{
  stopLabel: string;
  queueLabel: string;
  sendButtonTestId: string;
  onStop?: () => void;
  onQueueSend?: () => void;
}> = ({ stopLabel, queueLabel, sendButtonTestId, onStop, onQueueSend }) => (
  <div style={{ display: "inline-flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
    <button
      type="button"
      onClick={() => onStop?.()}
      title={stopLabel}
      aria-label={stopLabel}
      data-testid="chat-composer-stop-btn"
      style={{
        width: "28px", height: "28px", minWidth: "28px", padding: 0, flexShrink: 0,
        display: "flex", alignItems: "center", justifyContent: "center", borderRadius: "50%",
        cursor: "pointer", transition: "all var(--duration-fast)",
        backgroundColor: "var(--bg-subtle)", color: "var(--state-danger)", border: "1px solid var(--border-default)",
      }}
    >
      <span data-testid="chat-composer-stop-icon" style={{ width: "9px", height: "9px", borderRadius: "2px", backgroundColor: "currentColor", display: "block" }} />
    </button>
    <button
      type="button"
      onClick={() => onQueueSend?.()}
      title={queueLabel}
      aria-label={queueLabel}
      data-testid={sendButtonTestId}
      data-state="queue"
      className="cowok-btn-primary"
      style={{
        width: "28px", height: "28px", minWidth: "28px", padding: 0, flexShrink: 0,
        display: "flex", alignItems: "center", justifyContent: "center", borderRadius: "50%",
        cursor: "pointer", transition: "all var(--duration-fast)",
        backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", border: "none",
      }}
    >
      <BrandIcon name="send" size={ICON_SEND_SIZE} strokeWidth={STROKE_DEFAULT} color="currentColor" />
    </button>
  </div>
);

const ComposerSendButton: React.FC<{
  isProcessing: boolean;
  isSendDisabled: boolean;
  sendButtonTestId: string;
  onSend: () => void;
  onQueueSend?: () => void;
  onStop?: () => void;
}> = ({ isProcessing, isSendDisabled, sendButtonTestId, onSend, onQueueSend, onStop }) => {
  const { t } = useTranslation();
  const [isStopHovered, setIsStopHovered] = useState(false);
  const sendLabel = t("chat.sendPrompt", "Gửi chỉ thị (Enter)");
  const queueLabel = t("chat.queueSendTooltip", "Xếp hàng gửi tiếp (Enter)");
  const stopLabel = t("chat.stopGenerating", "Dừng phản hồi");
  const processingLabel = t("chat.processingPrompt", "Agent đang xử lý... (Di chuột để dừng)");

  if (isProcessing && !isSendDisabled && Boolean(onQueueSend)) {
    return (
      <QueueOrStopSendGroup
        stopLabel={stopLabel}
        queueLabel={queueLabel}
        sendButtonTestId={sendButtonTestId}
        onStop={onStop}
        onQueueSend={onQueueSend}
      />
    );
  }

  const effectiveDisabled = !isProcessing && isSendDisabled;
  const showStop = isProcessing && isStopHovered;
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

const ATTACH_MENU_STYLE: React.CSSProperties = {
  position: "absolute",
  bottom: "calc(100% + 6px)",
  left: 0,
  minWidth: "126px",
  padding: "4px",
  borderRadius: "var(--radius-sm)",
  border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-elevated)",
  boxShadow: "var(--shadow-lg)",
  display: "flex",
  flexDirection: "column",
  gap: "2px",
  zIndex: ATTACH_MENU_Z_INDEX,
};

const ATTACH_MENU_ITEM_STYLE: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "8px",
  padding: "6px 8px",
  borderRadius: "var(--radius-xs)",
  border: "none",
  backgroundColor: "transparent",
  color: "var(--text-primary)",
  fontSize: "11.5px",
  fontWeight: 500,
  cursor: "pointer",
  textAlign: "left",
};

function useAttachMenuDismiss(
  open: boolean,
  wrapRef: React.RefObject<HTMLDivElement | null>,
  onClose: () => void
): void {
  useEffect(() => {
    if (!open) return undefined;
    const onMouseDown = (ev: MouseEvent) => { if (!wrapRef.current?.contains(ev.target as Node)) onClose(); };
    const onKeyDown = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.stopPropagation(); onClose(); } };
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => { document.removeEventListener("mousedown", onMouseDown); document.removeEventListener("keydown", onKeyDown, true); };
  }, [open, wrapRef, onClose]);
}

const AttachMenuDropdown: React.FC<{
  prefix: string;
  onAttachFiles?: () => void;
  onAttachFolder?: () => void;
  onClose: () => void;
}> = ({ prefix, onAttachFiles, onAttachFolder, onClose }) => {
  const { t } = useTranslation();
  return (
    <div role="menu" data-testid={`${prefix}-attach-menu`} style={ATTACH_MENU_STYLE}>
      <button type="button" role="menuitem" data-testid={`${prefix}-attach-files-option`} onClick={() => { onClose(); onAttachFiles?.(); }} style={ATTACH_MENU_ITEM_STYLE}>
        <BrandIcon name="file" size={ATTACH_OPTION_ICON_SIZE} color="var(--text-secondary)" />
        <span>{t("chat.attachFilesOption", "Tệp")}</span>
      </button>
      <button type="button" role="menuitem" data-testid={`${prefix}-attach-folder-option`} onClick={() => { onClose(); onAttachFolder?.(); }} style={ATTACH_MENU_ITEM_STYLE}>
        <BrandIcon name="folder" size={ATTACH_OPTION_ICON_SIZE} color="var(--text-secondary)" />
        <span>{t("chat.attachFolderOption", "Thư mục")}</span>
      </button>
    </div>
  );
};

const AttachContextMenuTrigger: React.FC<{
  prefix: string;
  attachTestId: string;
  attachLabel: string;
  onAttachFilesClick?: () => void;
  onAttachFolderClick?: () => void;
  onFallbackAttachClick?: () => void;
}> = (p) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  useAttachMenuDismiss(open, wrapRef, () => setOpen(false));
  const handleMainClick = () => {
    if (p.onAttachFilesClick && p.onAttachFolderClick) { setOpen((prev) => !prev); return; }
    p.onFallbackAttachClick?.();
  };
  return (
    <div ref={wrapRef} style={{ position: "relative", display: "inline-flex" }}>
      <button
        type="button" data-testid={p.attachTestId} aria-expanded={p.onAttachFilesClick && p.onAttachFolderClick ? open : undefined}
        onClick={handleMainClick} title={p.attachLabel} aria-label={p.attachLabel} className="cowok-btn-ghost"
        style={{
          width: "24px", height: "24px", padding: 0, display: "flex", alignItems: "center", justifyContent: "center",
          borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)",
          backgroundColor: open ? "var(--bg-selected)" : "var(--bg-subtle)", color: "var(--text-secondary)", cursor: "pointer",
        }}
      >
        <BrandIcon name="plus" size={ICON_PLUS_SIZE} strokeWidth={STROKE_DEFAULT} color="currentColor" />
      </button>
      {open && <AttachMenuDropdown prefix={p.prefix} onAttachFiles={p.onAttachFilesClick} onAttachFolder={p.onAttachFolderClick} onClose={() => setOpen(false)} />}
    </div>
  );
};

export const ComposerFooterBar: React.FC<{
  prefix: string;
  selectedModel: { id: string; label: string };
  onSelectModel: (model: { id: string; label: string }) => void;
  isSendDisabled: boolean;
  isProcessing?: boolean;
  onSend: () => void;
  onQueueSend?: () => void;
  onStop?: () => void;
  onAttachClick?: () => void;
  onAttachFilesClick?: () => void;
  onAttachFolderClick?: () => void;
  onOpenSettings?: (tab?: "general" | "models" | "mcp" | "automations") => void;
  sendButtonTestId?: string;
  showNewDeliverableTrigger?: boolean;
  conversationMessageCount?: number;
  activeDeliverableIntent?: DeliverableKind | null;
  onSelectDeliverableIntent?: (selection: DeliverableIntentSelection) => void;
}> = (p) => {
  const { t } = useTranslation();
  const attachLabel = t("chat.attachContext", "Đính kèm tệp hoặc thư mục");
  const attachTestId = p.prefix === "chat-composer" ? "chat-composer-attach-btn" : `${p.prefix}-attach-btn`;
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", paddingTop: "2px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "6px", position: "relative", minWidth: 0, flex: 1 }}>
        <AttachContextMenuTrigger
          prefix={p.prefix}
          attachTestId={attachTestId}
          attachLabel={attachLabel}
          onAttachFilesClick={p.onAttachFilesClick}
          onAttachFolderClick={p.onAttachFolderClick}
          onFallbackAttachClick={p.onAttachClick}
        />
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
        onQueueSend={p.onQueueSend}
        onStop={p.onStop}
      />
    </div>
  );
};

export function extractClipboardFiles(clipboardData: DataTransfer | null | undefined, existingChips?: readonly string[]): File[] {
  if (!clipboardData) return [];
  const raw: File[] = [];
  const seen = new Set<string>();
  const pushUnique = (f: File | null | undefined) => {
    if (!f) return;
    const key = `${f.name}::${f.size}::${f.type}`;
    if (seen.has(key)) return;
    seen.add(key);
    raw.push(f);
  };
  Array.from(clipboardData.files || []).forEach(pushUnique);
  Array.from(clipboardData.items || []).forEach((item) => {
    if (item.kind === "file") pushUnique(item.getAsFile());
  });
  if (raw.length === 0) return [];
  const RASTER_MIME_EXT_MAP: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
  };
  const takenNames = new Set(
    (existingChips || []).map((c) => {
      const m = /^@\[File:\s*([\s\S]+?)\]$/.exec(c.trim());
      return (m ? m[1] : c).trim().toLowerCase();
    })
  );
  const stamp = Date.now();
  return raw
    .map((f, idx): File | null => {
      const mime = (f.type || "").toLowerCase();
      if (mime === "image/svg+xml" || /\.svg$/i.test(f.name || "")) return null;
      const trimmedName = (f.name || "").trim();
      const isUnnamedOrBlob = !trimmedName || trimmedName.toLowerCase() === "blob";
      if (isUnnamedOrBlob) {
        const ext = RASTER_MIME_EXT_MAP[mime] ?? (mime.startsWith("image/") ? "png" : "bin");
        const nextName = `pasted-image-${stamp}-${idx + 1}.${ext}`;
        takenNames.add(nextName.toLowerCase());
        return new File([f], nextName, { type: f.type || "image/png", lastModified: f.lastModified });
      }
      if (takenNames.has(trimmedName.toLowerCase())) {
        const dotIdx = trimmedName.lastIndexOf(".");
        const stem = dotIdx > 0 ? trimmedName.slice(0, dotIdx) : trimmedName;
        const ext = dotIdx > 0 ? trimmedName.slice(dotIdx + 1) : RASTER_MIME_EXT_MAP[mime] || "";
        const nextName = ext ? `${stem}-${stamp}-${idx + 1}.${ext}` : `${stem}-${stamp}-${idx + 1}`;
        takenNames.add(nextName.toLowerCase());
        return new File([f], nextName, { type: f.type || "application/octet-stream", lastModified: f.lastModified });
      }
      takenNames.add(trimmedName.toLowerCase());
      return f;
    })
    .filter((f): f is File => f !== null);
}

export function ComposerTextareaField(opts: {
  textareaRef: React.RefObject<HTMLDivElement | null>;
  prefix: string;
  projectId?: string;
  textareaTestId?: string;
  inputValue: string;
  placeholder: string;
  isComposingRef: React.MutableRefObject<boolean>;
  existingChips?: readonly string[];
  requestedCaretRef?: React.MutableRefObject<number | null>;
  onInputChange: (val: string) => void;
  onCaretChange?: (caret: number) => void;
  onSlashKeyDown?: (e: React.KeyboardEvent<HTMLElement>) => boolean;
  onPasteFiles?: (files: File[]) => void;
  onSend: () => void;
}) {
  return (
    <RichInlineComposerField
      editorRef={opts.textareaRef}
      prefix={opts.prefix}
      projectId={opts.projectId}
      textareaTestId={opts.textareaTestId}
      inputValue={opts.inputValue}
      placeholder={opts.placeholder}
      isComposingRef={opts.isComposingRef}
      existingChips={opts.existingChips}
      requestedCaretRef={opts.requestedCaretRef}
      onInputChange={opts.onInputChange}
      onCaretChange={opts.onCaretChange}
      onSlashKeyDown={opts.onSlashKeyDown}
      onPasteFiles={opts.onPasteFiles}
      extractPasteFiles={extractClipboardFiles}
      onSend={opts.onSend}
    />
  );
}
