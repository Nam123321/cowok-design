// @story 04.1, 05.1, 05.6
// @implements Interactive Markdown Reader/Editor w/ OCC Save, @[Quote] & Inline Agent Comment + Real Asset Image Preview
import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { putHiddenSpec } from "../../../api/cognitive-studio";
import { apiDeliverables } from "../../../api/deliverables";
import { apiHarnessDaemon } from "../../../api/harness-daemon";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { ChatMessageProse } from "../../../components/workbench/ChatMessageProse";
import { useTranslation } from "../../../hooks/useTranslation";
import type { HiddenSpecKey } from "../../../lib/validations/cognitive-studio";
import { normalizeTwoTierSpecKey } from "../../../lib/validations/deliverables";
import { extractSafeImageDataUrl } from "../../chat-vault/safe-image-data-url";
import { sharedChatStore, toSessionChatKey } from "../store/shared-chat-sync";
import {
  extractSessionChatArtifacts,
  stripScriptsForArtifactPreview,
} from "../utils/chat-artifact-extractor";
import type { CanvasTabItem } from "./CompanionCanvasTab";

const FONT_WEIGHT_SEMIBOLD = 600;
const COMMENT_EXCERPT_MAX = 64;

interface MdInlineComment {
  id: string;
  excerpt: string;
  commentBody: string;
}

interface MdSelectionState {
  text: string;
  x: number;
  y: number;
}

function getSafeSelectionInNode(container: HTMLElement | null): MdSelectionState | null {
  if (!container || typeof window === "undefined") return null;
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!container.contains(range.commonAncestorContainer)) return null;
  const text = sel.toString().trim();
  if (text.length < 2) return null;
  const rect = range.getBoundingClientRect();
  return {
    text,
    x: Math.min(window.innerWidth - 260, Math.max(16, rect.left)),
    y: rect.bottom > 0 ? Math.min(window.innerHeight - 120, rect.bottom + 8) : 120,
  };
}

async function persistSpecBindingMarkdown(
  binding: NonNullable<CanvasTabItem["specBinding"]>,
  markdown: string
): Promise<{ nextMarkdown: string; nextRevision: number }> {
  if (binding.tier === 2 && binding.capsuleId) {
    const res = await apiDeliverables.putDeliverableSpec(
      binding.projectId,
      binding.capsuleId,
      normalizeTwoTierSpecKey(binding.specKey).canonicalKey,
      { contentMarkdown: markdown, expectedRevision: binding.revision }
    );
    return { nextMarkdown: res.spec.contentMarkdown, nextRevision: res.spec.revision };
  }
  const res = await putHiddenSpec({
    projectId: binding.projectId,
    specKey: binding.specKey as HiddenSpecKey,
    contentMarkdown: markdown,
    expectedRevision: binding.revision,
  });
  return { nextMarkdown: res.data.contentMarkdown, nextRevision: res.data.revision };
}

const MdCommentThreadList: React.FC<{
  comments: MdInlineComment[];
  onDismiss: (id: string) => void;
}> = ({ comments, onDismiss }) => {
  const { t } = useTranslation();
  if (comments.length === 0) return null;
  return (
    <div
      data-testid="md-comment-thread-list"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "6px",
        paddingTop: "10px",
        borderTop: "1px solid var(--border-subtle)",
      }}
    >
      <div style={{ fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>
        {t("canvas.mdCommentsTitle", "Ghi chú gửi Agent")}
      </div>
      {comments.map((c) => (
        <div
          key={c.id}
          data-testid={`md-comment-item-${c.id}`}
          style={{
            padding: "8px 10px",
            borderRadius: "var(--radius-sm)",
            border: "1px solid var(--border-default)",
            backgroundColor: "var(--bg-canvas)",
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: "8px",
          }}
        >
          <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: "3px" }}>
            <span style={{ fontSize: "10.5px", fontFamily: "var(--font-mono)", color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {`“${c.excerpt}”`}
            </span>
            <span style={{ fontSize: "12px", color: "var(--text-primary)" }}>{c.commentBody}</span>
          </div>
          <button
            type="button"
            onClick={() => onDismiss(c.id)}
            aria-label={t("common.close", "Đóng")}
            style={{ border: "none", background: "transparent", color: "var(--text-muted)", cursor: "pointer", padding: "2px", flexShrink: 0 }}
          >
            <BrandIcon name="x" size={11} color="currentColor" />
          </button>
        </div>
      ))}
    </div>
  );
};

export const NonHtmlTabView: React.FC<{
  activeTab: CanvasTabItem;
  inlineCodeText: string;
  projectId?: string;
  sessionId?: string;
  onUpdateMarkdown?: (nextMarkdown: string, nextRevision?: number) => void;
  onQuoteText?: (text: string) => void;
  onAttachRegionToChat?: (chipLabel: string) => void;
}> = ({
  activeTab,
  inlineCodeText,
  projectId,
  sessionId,
  onUpdateMarkdown,
  onQuoteText,
  onAttachRegionToChat,
}) => {
  const { t } = useTranslation();
  const [isEditingMd, setIsEditingMd] = useState(false);
  const [selectionState, setSelectionState] = useState<MdSelectionState | null>(null);
  const [commentPopoverOpen, setCommentPopoverOpen] = useState(false);
  const [commentDraft, setCommentDraft] = useState("");
  const [commentsByTab, setCommentsByTab] = useState<Record<string, MdInlineComment[]>>({});
  const [savingSpec, setSavingSpec] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [occError, setOccError] = useState<string | null>(null);
  const readerContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const body = activeTab.markdownContent?.trim() ?? "";
    setIsEditingMd(
      activeTab.format === "md" &&
        activeTab.id.startsWith("tab-") &&
        !activeTab.id.startsWith("tab-spec-") &&
        !activeTab.id.startsWith("tab-bp-") &&
        !activeTab.id.startsWith("tab-file-") &&
        body.split("\n").length <= 2
    );
    setSelectionState(null);
    setCommentPopoverOpen(false);
    setCommentDraft("");
    setSaveNotice(null);
    setOccError(null);
  }, [activeTab.id, activeTab.format]);

  if (activeTab.format === "md") {
    const mdBody = activeTab.markdownContent ?? "";
    const tabComments = commentsByTab[activeTab.id] ?? [];

    const handleSaveSpec = async () => {
      if (!activeTab.specBinding || savingSpec) return;
      setSavingSpec(true);
      setOccError(null);
      setSaveNotice(null);
      try {
        const res = await persistSpecBindingMarkdown(activeTab.specBinding, mdBody);
        onUpdateMarkdown?.(res.nextMarkdown, res.nextRevision);
        setSaveNotice(t("canvas.mdSavedNotice", "Đã lưu đặc tả"));
      } catch (err) {
        const msg = err instanceof Error && err.message ? err.message : t("canvas.mdOccConflict", "Không thể lưu đặc tả (kiểm tra xung đột phiên bản).");
        setOccError(msg);
      } finally {
        setSavingSpec(false);
      }
    };

    const handleReaderMouseUp = () => {
      const next = getSafeSelectionInNode(readerContainerRef.current);
      if (next) {
        setSelectionState(next);
      } else if (!commentPopoverOpen) {
        setSelectionState(null);
      }
    };

    const handleSubmitComment = () => {
      const body = commentDraft.trim();
      const excerpt = selectionState?.text.trim() ?? "";
      if (!body || !excerpt) return;
      const shortExcerpt = excerpt.length > COMMENT_EXCERPT_MAX ? `${excerpt.slice(0, COMMENT_EXCERPT_MAX)}...` : excerpt;
      const chip = `@[Comment ${activeTab.title}: "${shortExcerpt}" — "${body}"]`;
      if (onAttachRegionToChat) onAttachRegionToChat(chip);
      else onQuoteText?.(chip);
      const nextItem: MdInlineComment = { id: `cmt-${Date.now()}`, excerpt: shortExcerpt, commentBody: body };
      setCommentsByTab((prev) => ({
        ...prev,
        [activeTab.id]: [...(prev[activeTab.id] ?? []), nextItem],
      }));
      setCommentDraft("");
      setCommentPopoverOpen(false);
      setSelectionState(null);
    };

    return (
      <div
        data-quotable="true"
        style={{
          flex: 1,
          padding: "20px 24px",
          boxSizing: "border-box",
          overflowY: "auto",
          backgroundColor: "var(--bg-surface)",
          color: "var(--text-primary)",
          display: "flex",
          flexDirection: "column",
          gap: "12px",
          position: "relative",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px", flexWrap: "wrap", paddingRight: "110px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
            <h3 style={{ margin: 0, fontSize: "15px", fontWeight: FONT_WEIGHT_SEMIBOLD, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {activeTab.title}
            </h3>
            {activeTab.specBinding && activeTab.specBinding.revision > 0 && (
              <span style={{ fontSize: "10.5px", fontFamily: "var(--font-mono)", padding: "1px 6px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-subtle)", border: "1px solid var(--border-subtle)", color: "var(--text-secondary)" }}>
                {`v${activeTab.specBinding.revision}`}
              </span>
            )}
          </div>
          <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
            {activeTab.specBinding && isEditingMd && (
              <button
                type="button"
                data-testid="md-tab-save-spec-btn"
                disabled={savingSpec}
                onClick={() => { void handleSaveSpec(); }}
                className="cowok-btn cowok-btn-primary"
                style={{ fontSize: "11px", padding: "4px 10px" }}
              >
                {savingSpec ? "..." : t("canvas.mdSaveSpecBtn", "Lưu đặc tả")}
              </button>
            )}
            {onUpdateMarkdown && (
              <button
                type="button"
                data-testid="md-tab-edit-toggle"
                onClick={() => setIsEditingMd((prev) => !prev)}
                className="cowok-btn cowok-btn-secondary"
                style={{ fontSize: "11px", padding: "4px 10px" }}
              >
                {isEditingMd
                  ? t("canvas.mdPreviewQuoteBtn", "Xem & Bôi đen @[Quote]")
                  : t("canvas.mdEditBtn", "Chỉnh sửa nội dung")}
              </button>
            )}
          </div>
        </div>

        {saveNotice && (
          <div data-testid="md-tab-save-notice" style={{ fontSize: "11px", color: "var(--state-success)" }}>
            {saveNotice}
          </div>
        )}
        {occError && (
          <div role="alert" data-testid="md-tab-occ-conflict" style={{ padding: "7px 10px", borderRadius: "var(--radius-xs)", border: "1px solid var(--state-error)", backgroundColor: "var(--bg-elevated)", color: "var(--state-error)", fontSize: "11.5px" }}>
            {occError}
          </div>
        )}

        <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: "12px", lineHeight: "1.5" }}>
          {t("canvas.mdDocQuoteHintPrefix", "Bôi đen đoạn văn bản để trích dẫn")}{" "}
          <code>@[Quote]</code>{" "}
          {t("canvas.mdDocCommentHintSuffix", "hoặc nhận xét trực tiếp cho Agent xử lý.")}
        </p>

        {isEditingMd && onUpdateMarkdown ? (
          <textarea
            data-testid="md-tab-editor"
            value={mdBody}
            onChange={(e) => onUpdateMarkdown(e.target.value)}
            placeholder={t("canvas.mdEditorPlaceholder", "Nhập ghi chú, yêu cầu màn hình hoặc đặc tả Markdown...")}
            style={{
              flex: 1,
              minHeight: "280px",
              padding: "14px",
              borderRadius: "var(--radius-sm)",
              border: "1px solid var(--border-default)",
              backgroundColor: "var(--bg-canvas)",
              color: "var(--text-primary)",
              fontFamily: "var(--font-mono)",
              fontSize: "12px",
              lineHeight: 1.55,
              resize: "vertical",
              boxSizing: "border-box",
            }}
          />
        ) : (
          <div
            ref={readerContainerRef}
            data-testid="blueprint-markdown-content"
            data-quotable="true"
            onMouseUp={handleReaderMouseUp}
            style={{
              padding: "16px 18px",
              borderRadius: "var(--radius-sm)",
              border: "1px solid var(--border-default)",
              backgroundColor: "var(--bg-canvas)",
              color: "var(--text-primary)",
              fontSize: "13px",
              lineHeight: 1.6,
            }}
          >
            {mdBody.trim() ? (
              <ChatMessageProse text={mdBody} />
            ) : (
              <span style={{ color: "var(--text-muted)", fontSize: "12px" }}>
                {t("canvas.mdEmptyHint", "(Tài liệu đang trống — bấm Chỉnh sửa nội dung để ghi chú)")}
              </span>
            )}
          </div>
        )}

        {selectionState && !isEditingMd && (
          <div
            data-testid="md-selection-action-bar"
            style={{
              position: "fixed",
              left: `${selectionState.x}px`,
              top: `${selectionState.y}px`,
              zIndex: 95,
              padding: "5px",
              borderRadius: "var(--radius-sm)",
              border: "1px solid var(--border-focus)",
              backgroundColor: "var(--bg-elevated)",
              boxShadow: "var(--shadow-lg)",
              display: "flex",
              flexDirection: "column",
              gap: "6px",
              maxWidth: "300px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "5px" }}>
              <button
                type="button"
                data-testid="md-selection-quote-btn"
                onClick={() => {
                  onQuoteText?.(selectionState.text);
                  setSelectionState(null);
                }}
                style={{
                  height: "24px",
                  padding: "0 8px",
                  borderRadius: "var(--radius-xs)",
                  border: "1px solid var(--border-default)",
                  backgroundColor: "var(--bg-surface)",
                  color: "var(--text-primary)",
                  fontSize: "11px",
                  fontWeight: FONT_WEIGHT_SEMIBOLD,
                  cursor: "pointer",
                }}
              >
                {t("chat.quoteToChat", "Quote vào Chat")}
              </button>
              <button
                type="button"
                data-testid="md-selection-comment-btn"
                onClick={() => setCommentPopoverOpen(true)}
                style={{
                  height: "24px",
                  padding: "0 8px",
                  borderRadius: "var(--radius-xs)",
                  border: "none",
                  backgroundColor: "var(--action-primary)",
                  color: "var(--action-primary-fg)",
                  fontSize: "11px",
                  fontWeight: FONT_WEIGHT_SEMIBOLD,
                  cursor: "pointer",
                }}
              >
                {t("canvas.mdCommentBtn", "Nhận xét cho Agent")}
              </button>
            </div>
            {commentPopoverOpen && (
              <div data-testid="md-comment-popover" style={{ display: "flex", alignItems: "center", gap: "4px" }}>
                <input
                  type="text"
                  data-testid="md-comment-input"
                  value={commentDraft}
                  onChange={(e) => setCommentDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleSubmitComment();
                    }
                  }}
                  placeholder={t("canvas.mdCommentPlaceholder", "Nhập yêu cầu chỉnh sửa...")}
                  style={{
                    flex: 1,
                    minWidth: "160px",
                    height: "26px",
                    padding: "0 7px",
                    borderRadius: "var(--radius-xs)",
                    border: "1px solid var(--border-default)",
                    backgroundColor: "var(--bg-canvas)",
                    color: "var(--text-primary)",
                    fontSize: "11px",
                  }}
                />
                <button
                  type="button"
                  data-testid="md-comment-submit-btn"
                  onClick={handleSubmitComment}
                  style={{
                    height: "26px",
                    padding: "0 8px",
                    borderRadius: "var(--radius-xs)",
                    border: "none",
                    backgroundColor: "var(--action-primary)",
                    color: "var(--action-primary-fg)",
                    fontSize: "11px",
                    fontWeight: FONT_WEIGHT_SEMIBOLD,
                    cursor: "pointer",
                  }}
                >
                  {t("canvas.mdCommentSubmit", "Gửi")}
                </button>
              </div>
            )}
          </div>
        )}

        <MdCommentThreadList
          comments={tabComments}
          onDismiss={(id) =>
            setCommentsByTab((prev) => ({
              ...prev,
              [activeTab.id]: (prev[activeTab.id] ?? []).filter((item) => item.id !== id),
            }))
          }
        />
      </div>
    );
  }

  if (activeTab.format === "assets") {
    const resolvedAssetUrl =
      extractSafeImageDataUrl(activeTab.assetUrl) ??
      extractSafeImageDataUrl(activeTab.markdownContent) ??
      undefined;
    return (
      <div
        style={{
          flex: 1,
          padding: "24px",
          boxSizing: "border-box",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "var(--bg-canvas)",
          color: "var(--text-primary)",
          gap: "12px",
          overflow: "auto",
        }}
      >
        <div style={{ fontSize: "12px", fontFamily: "var(--font-mono)", color: "var(--text-muted)" }}>
          {activeTab.filePath || activeTab.title}
        </div>
        {resolvedAssetUrl ? (
          <img
            data-testid="canvas-asset-image-preview"
            src={resolvedAssetUrl}
            alt={activeTab.title}
            style={{
              maxWidth: "100%",
              maxHeight: "72vh",
              objectFit: "contain",
              borderRadius: "var(--radius-md)",
              border: "1px solid var(--border-default)",
              backgroundColor: "var(--bg-surface)",
              boxShadow: "var(--shadow-sm)",
            }}
          />
        ) : (
          <div
            style={{
              padding: "24px",
              borderRadius: "var(--radius-md)",
              border: "1px solid var(--border-default)",
              backgroundColor: "var(--bg-surface)",
            }}
          >
            <code>
              [{t("canvas.assetPreviewPrefix", "Asset Preview")}: {activeTab.title}]
            </code>
          </div>
        )}
      </div>
    );
  }

  return (
    <CodeOrHtmlCanvasTabView
      activeTab={activeTab}
      inlineCodeText={inlineCodeText}
      projectId={projectId}
      sessionId={sessionId}
    />
  );
};

const UUID_RE_LOCAL = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function matchArtifactByFileName(
  messages: ReturnType<typeof sharedChatStore.getMessages>,
  fileName: string
): string | null {
  const target = fileName.trim().toLowerCase();
  if (!target) return null;
  const artifacts = extractSessionChatArtifacts(messages);
  const exact = artifacts.find((a) => a.fileName.toLowerCase() === target);
  if (exact) return exact.content;
  const targetStem = target.replace(/\.html?$/i, "").replace(/[^a-z0-9]/g, "");
  if (targetStem.length >= 8) {
    const prefixMatch = artifacts.find((a) => {
      const stem = a.fileName.replace(/\.html?$/i, "").replace(/[^a-z0-9]/g, "").toLowerCase();
      return stem.startsWith(targetStem) || targetStem.startsWith(stem);
    });
    if (prefixMatch) return prefixMatch.content;
  }
  return null;
}

const CodeOrHtmlCanvasTabView: React.FC<{
  activeTab: CanvasTabItem;
  inlineCodeText: string;
  projectId?: string;
  sessionId?: string;
}> = ({ activeTab, inlineCodeText, projectId, sessionId }) => {
  const { t } = useTranslation();
  const label = activeTab.filePath || activeTab.title;
  const isFileTab = activeTab.id.startsWith("tab-file-") || /\.html?$/i.test(label);
  const chatSnap = useSyncExternalStore(
    sharedChatStore.subscribe,
    sharedChatStore.getSnapshot,
    sharedChatStore.getSnapshot
  );
  const [rehydratedContent, setRehydratedContent] = useState<string>("");
  const [rehydrating, setRehydrating] = useState(false);

  useEffect(() => {
    setRehydratedContent("");
    if (!isFileTab || activeTab.markdownContent?.trim()) {
      setRehydrating(false);
      return undefined;
    }
    const sessionKey = toSessionChatKey(projectId, sessionId);
    const fromChat = matchArtifactByFileName(sharedChatStore.getMessages(sessionKey), label);
    if (fromChat) {
      setRehydratedContent(fromChat);
      setRehydrating(false);
      return undefined;
    }
    if (!projectId || !UUID_RE_LOCAL.test(projectId)) {
      setRehydrating(false);
      return undefined;
    }
    let cancelled = false;
    setRehydrating(true);
    void apiHarnessDaemon
      .readProjectInputFile(projectId, label)
      .then((res) => {
        if (!cancelled && res.contentText) setRehydratedContent(res.contentText);
      })
      .catch(() => {
        // Leave empty if file is not stored in vault
      })
      .finally(() => {
        if (!cancelled) setRehydrating(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab.id, activeTab.markdownContent, chatSnap.version, isFileTab, label, projectId, sessionId]);

  const content = activeTab.markdownContent || rehydratedContent || (isFileTab ? "" : inlineCodeText || "");
  const isHtmlDoc =
    /\.html?$/i.test(label) ||
    /^\s*(?:<!doctype\s+html|<html\b)/i.test(content);
  const [viewMode, setViewMode] = useState<"preview" | "source">(isHtmlDoc ? "preview" : "source");

  useEffect(() => {
    setViewMode(isHtmlDoc ? "preview" : "source");
  }, [activeTab.id, isHtmlDoc]);

  const pillStyle = (active: boolean): React.CSSProperties => ({
    height: "24px",
    padding: "0 10px",
    borderRadius: "var(--radius-pill)",
    border: active ? "1px solid var(--action-primary)" : "1px solid var(--border-default)",
    backgroundColor: active ? "var(--bg-selected)" : "var(--bg-surface)",
    color: active ? "var(--action-primary)" : "var(--text-secondary)",
    fontSize: "11px",
    fontWeight: FONT_WEIGHT_SEMIBOLD,
    cursor: "pointer",
  });

  if (isHtmlDoc) {
    return (
      <div
        data-testid="canvas-html-doc-view"
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          minHeight: 0,
          backgroundColor: "var(--bg-canvas)",
          color: "var(--text-primary)",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "8px",
            padding: "8px 54px 8px 12px",
            borderBottom: "1px solid var(--border-subtle)",
            backgroundColor: "var(--bg-elevated)",
            flexShrink: 0,
          }}
        >
          <span
            title={label}
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: "11px",
              color: "var(--text-muted)",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              minWidth: 0,
            }}
          >
            {label}
          </span>
          <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
            <button
              type="button"
              data-testid="canvas-html-mode-preview"
              onClick={() => setViewMode("preview")}
              style={pillStyle(viewMode === "preview")}
            >
              {t("overview.artifactPreviewTab", "Xem trước")}
            </button>
            <button
              type="button"
              data-testid="canvas-html-mode-source"
              onClick={() => setViewMode("source")}
              style={pillStyle(viewMode === "source")}
            >
              {t("overview.artifactSourceTab", "Mã nguồn")}
            </button>
          </div>
        </div>
        {!content ? (
          <div
            data-testid="canvas-html-empty-state"
            style={{
              flex: 1,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "24px",
              fontSize: "12px",
              color: "var(--text-muted)",
            }}
          >
            {rehydrating ? "..." : t("overview.emptyDeliverables", "Chưa có ấn phẩm riêng")}
          </div>
        ) : viewMode === "preview" ? (
          <iframe
            title={activeTab.title}
            data-testid="canvas-html-preview-iframe"
            sandbox=""
            srcDoc={stripScriptsForArtifactPreview(content)}
            style={{
              flex: 1,
              width: "100%",
              minHeight: 0,
              border: "none",
              backgroundColor: "var(--bg-canvas)",
            }}
          />
        ) : (
          <div style={{ flex: 1, minHeight: 0, padding: "16px 20px", overflowY: "auto", boxSizing: "border-box" }}>
            <pre
              data-testid="non-html-code-pre"
              style={{
                margin: 0,
                fontFamily: "var(--font-mono)",
                fontSize: "12px",
                lineHeight: "1.55",
                overflowX: "auto",
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
              }}
            >
              {content}
            </pre>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      style={{
        flex: 1,
        padding: "20px",
        boxSizing: "border-box",
        backgroundColor: "var(--bg-canvas)",
        color: "var(--text-primary)",
        fontFamily: "var(--font-mono)",
        fontSize: "12px",
        overflowY: "auto",
      }}
    >
      <div style={{ color: "var(--text-muted)", marginBottom: "8px" }}>// {label}</div>
      <pre
        data-testid="non-html-code-pre"
        style={{
          margin: 0,
          lineHeight: "1.55",
          overflowX: "auto",
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
        }}
      >
        {content}
      </pre>
    </div>
  );
};
