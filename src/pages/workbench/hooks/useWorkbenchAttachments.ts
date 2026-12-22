// @story 04.1, 04.3, 04.5
// @implements AC-03 (3-Way Contextual Feedback & Attachment Tray)
import { useState, useCallback, useEffect } from "react";
import { formatShortInlineQuoteToken } from "../../../components/workbench/composer-list-helper";
import { StructuredCommentEnvelopeSchema } from "../../../lib/validations/element-comment";
import { registerCommentTarget } from "../../../features/flow/utils/comment-navigation-registry";
import { MIN_SELECTION_LENGTH } from "../constants";

import { DEFAULT_FLOW_PROJECT_ID } from "../constants";

const MAX_COMMENT_CHIP_LEN = 42;
const COMMENT_CHIP_SLICE_LEN = 39;
const TOOLTIP_RIGHT_MARGIN = 140;
const TOOLTIP_MIN_X = 12;
const TOOLTIP_OFFSET_X = 60;
const TOOLTIP_OFFSET_Y = 36;
const TOOLTIP_MIN_Y = 10;

export interface QuoteTooltipState {
  visible: boolean;
  x: number;
  y: number;
  text: string;
}

function resolveQuoteTooltipState(e: MouseEvent): QuoteTooltipState | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) return null;
  const selectedText = selection.toString().trim();
  if (selectedText.length <= MIN_SELECTION_LENGTH) return null;
  const rect = selection.getRangeAt(0).getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  void e;
  return {
    visible: true,
    x: Math.min(window.innerWidth - TOOLTIP_RIGHT_MARGIN, Math.max(TOOLTIP_MIN_X, rect.right - TOOLTIP_OFFSET_X)),
    y: Math.max(TOOLTIP_MIN_Y, rect.top - TOOLTIP_OFFSET_Y),
    text: selectedText,
  };
}

function useWindowQuoteListener(setQuoteTooltip: React.Dispatch<React.SetStateAction<QuoteTooltipState | null>>) {
  useEffect(() => {
    const handleMouseUp = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest(".quote-floating-pill")) return;
      setQuoteTooltip(resolveQuoteTooltipState(e));
    };
    window.addEventListener("mouseup", handleMouseUp);
    return () => window.removeEventListener("mouseup", handleMouseUp);
  }, [setQuoteTooltip]);
}

function focusComposerTextareaDelayed(): void {
  if (typeof window === "undefined") return;
  const isLeftChatShortened =
    typeof document !== "undefined" && Boolean(document.querySelector('[data-testid="chat-collapsed-rail"]'));
  if (isLeftChatShortened) {
    window.setTimeout(() => {
      if (typeof document === "undefined") return;
      const floatingEl = document.querySelector<HTMLTextAreaElement>(
        '[data-testid="floating-chat-composer-textarea"]'
      );
      floatingEl?.focus();
    }, 60);
    return;
  }
  window.dispatchEvent(new CustomEvent("cowok:ensure-chat-open"));
  window.setTimeout(() => {
    if (typeof document === "undefined") return;
    const el = document.querySelector<HTMLTextAreaElement>('[data-testid="chat-composer-textarea"]');
    el?.focus();
  }, 40);
}

function doesProjectScopeMatch(envProjectId?: string, activeProjectId?: string): boolean {
  if (!envProjectId || !activeProjectId) return true;
  if (envProjectId === "default-project" || activeProjectId === "default-project") return true;
  if (envProjectId === DEFAULT_FLOW_PROJECT_ID || activeProjectId === DEFAULT_FLOW_PROJECT_ID) return true;
  return envProjectId === activeProjectId;
}

const EMPTY_CHIPS: string[] = [];
const EMPTY_SNIPPETS: Record<string, string> = {};

export function useWorkbenchAttachments(projectId?: string, sessionId?: string) {
  const scopeKey = `${projectId ?? "standalone"}::${sessionId ?? "default"}`;
  const [chipsByScope, setChipsByScope] = useState<Record<string, string[]>>({});
  const [snippetsByScope, setSnippetsByScope] = useState<Record<string, Record<string, string>>>({});
  const [quoteTooltip, setQuoteTooltip] = useState<QuoteTooltipState | null>(null);
  const attachmentChips = chipsByScope[scopeKey] ?? EMPTY_CHIPS;
  const attachmentSnippets = snippetsByScope[scopeKey] ?? EMPTY_SNIPPETS;

  useEffect(() => {
    setQuoteTooltip(null);
  }, [scopeKey]);

  const setAttachmentChips = useCallback(
    (updater: React.SetStateAction<string[]>) => {
      setChipsByScope((prev) => {
        const cur = prev[scopeKey] ?? EMPTY_CHIPS;
        const nextVal = typeof updater === "function" ? updater(cur) : updater;
        return { ...prev, [scopeKey]: nextVal };
      });
    },
    [scopeKey]
  );

  const setAttachmentSnippets = useCallback(
    (updater: React.SetStateAction<Record<string, string>>) => {
      setSnippetsByScope((prev) => {
        const cur = prev[scopeKey] ?? EMPTY_SNIPPETS;
        const nextVal = typeof updater === "function" ? updater(cur) : updater;
        return { ...prev, [scopeKey]: nextVal };
      });
    },
    [scopeKey]
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onStructuredComment = (ev: Event) => {
      const raw = (ev as CustomEvent<unknown>).detail;
      const parsed = StructuredCommentEnvelopeSchema.safeParse(raw);
      if (!parsed.success) return;
      const env = parsed.data;
      if (!doesProjectScopeMatch(env.projectId, projectId)) return;
      const rawBody = env.commentBody.trim().replace(/\s+/g, " ");
      const shortBody =
        rawBody.length > MAX_COMMENT_CHIP_LEN ? `${rawBody.slice(0, COMMENT_CHIP_SLICE_LEN)}...` : rawBody;
      const shortId = env.commentId.slice(-4);
      const scope =
        env.targetType === "spatial_region" && env.regionRect
          ? `${Math.round(env.regionRect.width)}×${Math.round(env.regionRect.height)}`
          : `#${env.elementFfId}`;
      const chip = `@[Comment ${scope} (${shortId}): "${shortBody}"]`;
      const payload = JSON.stringify({
        kind: "STRUCTURED_COMMENT_ENVELOPE",
        commentId: env.commentId,
        targetType: env.targetType,
        elementFfId: env.elementFfId,
        coveredFfIds: env.coveredFfIds,
        regionRect: env.regionRect,
        slideUid: env.slideUid,
        nodeId: env.nodeId,
        domHash: env.domHash,
        artifactSha256: env.artifactSha256,
        commentBody: env.commentBody,
      });
      setAttachmentChips((prev) => (prev.includes(chip) ? prev : [...prev, chip]));
      setAttachmentSnippets((prev) => ({ ...prev, [chip]: payload }));
      registerCommentTarget({
        commentId: env.commentId,
        projectId: env.projectId ?? projectId,
        nodeId: env.nodeId,
        elementFfId: env.elementFfId,
        regionRect: env.regionRect,
        slideUid: env.slideUid,
        commentBody: env.commentBody,
      });
      focusComposerTextareaDelayed();
    };
    window.addEventListener("cowok:structured-comment", onStructuredComment);
    return () => window.removeEventListener("cowok:structured-comment", onStructuredComment);
  }, [projectId, setAttachmentChips, setAttachmentSnippets]);

  const handleCommentOnNode = useCallback((nodeKeyOrChip: string) => {
    const trimmed = nodeKeyOrChip.trim();
    if (!trimmed) return;
    const chip = trimmed.startsWith("@[") || trimmed.startsWith("[") ? trimmed : `[Node ${trimmed}]`;
    if (typeof window !== "undefined") {
      const isLeftChatShortened =
        typeof document !== "undefined" && Boolean(document.querySelector('[data-testid="chat-collapsed-rail"]'));
      if (!isLeftChatShortened) {
        window.dispatchEvent(new CustomEvent("cowok:ensure-chat-open"));
      }
      window.dispatchEvent(
        new CustomEvent("cowok:insert-composer-token", {
          detail: { token: chip, fullText: chip, kind: "node" },
        })
      );
      focusComposerTextareaDelayed();
    }
  }, []);

  const handleRemoveAttachmentChip = useCallback((chip: string) => {
    setAttachmentChips((prev) => prev.filter((c) => c !== chip));
    setAttachmentSnippets((prev) => {
      if (!(chip in prev)) return prev;
      const next = { ...prev };
      delete next[chip];
      return next;
    });
  }, [setAttachmentChips, setAttachmentSnippets]);

  const handleAddQuoteChip = useCallback((rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed) return;
    const shortToken = formatShortInlineQuoteToken(trimmed);
    if (!shortToken) return;
    setAttachmentSnippets((prev) => ({ ...prev, [shortToken]: trimmed }));
    setQuoteTooltip(null);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("cowok:ensure-chat-open"));
      window.dispatchEvent(
        new CustomEvent("cowok:insert-composer-token", {
          detail: { token: shortToken, fullText: trimmed, kind: "quote" },
        })
      );
    }
  }, [setAttachmentSnippets]);

  const handleAddFileChips = useCallback((fileNames: string[], snippetsByName?: Record<string, string>) => {
    const cleanNames = fileNames.map((n) => n.trim()).filter(Boolean);
    if (cleanNames.length === 0) return;
    setAttachmentChips((prev) => {
      const next = [...prev];
      for (const name of cleanNames) {
        const chip = name.startsWith("@[") ? name : `@[File: ${name}]`;
        if (!next.includes(chip)) next.push(chip);
      }
      return next;
    });
    if (snippetsByName && Object.keys(snippetsByName).length > 0) {
      setAttachmentSnippets((prev) => {
        const next = { ...prev };
        for (const [name, snippet] of Object.entries(snippetsByName)) {
          const chip = name.startsWith("@[") ? name : `@[File: ${name}]`;
          if (snippet) next[chip] = snippet;
        }
        return next;
      });
    }
  }, [setAttachmentChips, setAttachmentSnippets]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onAttachProjectInput = (ev: Event) => {
      const detail = (ev as CustomEvent<{ fileName?: string; relPath?: string; snippet?: string }>).detail;
      if (!detail?.fileName) return;
      const snippets = detail.snippet
        ? { [detail.fileName]: detail.snippet }
        : detail.relPath
          ? { [detail.fileName]: `Path: ${detail.relPath}` }
          : undefined;
      handleAddFileChips([detail.fileName], snippets);
      focusComposerTextareaDelayed();
    };
    window.addEventListener("cowok:attach-project-input", onAttachProjectInput);
    return () => window.removeEventListener("cowok:attach-project-input", onAttachProjectInput);
  }, [handleAddFileChips]);

  const handleClearAttachments = useCallback(() => {
    setAttachmentChips([]);
    setAttachmentSnippets({});
  }, [setAttachmentChips, setAttachmentSnippets]);

  const handleDismissQuote = useCallback(() => setQuoteTooltip(null), []);
  useWindowQuoteListener(setQuoteTooltip);

  return {
    attachmentChips,
    attachmentSnippets,
    quoteTooltip,
    handleCommentOnNode,
    handleRemoveAttachmentChip,
    handleAddQuoteChip,
    handleAddFileChips,
    handleClearAttachments,
    handleDismissQuote,
  };
}
