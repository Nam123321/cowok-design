// @story 04.4
// @implements Inline Shortened Quote Insertion & Auto-Numbered/Bulleted List Continuation

const SHORT_QUOTE_MAX_CHARS = 22;
const SHORT_QUOTE_PREFIX_CHARS = 21;
const LIST_INDENT_SPACES = "  ";

/**
 * Formats selected text into a concise inline `@[Quote: "..."]` token (~22 chars)
 * so it sits inline in the composer without bloating the input box.
 */
export function formatShortInlineQuoteToken(rawText: string): string {
  const collapsed = rawText.trim().replace(/\s+/g, " ");
  if (!collapsed) return "";
  const shortened =
    collapsed.length > SHORT_QUOTE_MAX_CHARS
      ? `${collapsed.slice(0, SHORT_QUOTE_PREFIX_CHARS).trimEnd()}…`
      : collapsed;
  return `@[Quote: "${shortened}"]`;
}

/**
 * Inserts an inline token at `[start, end]` inside `value` with clean surrounding
 * spacing and returns the updated text plus the caret index right after the token.
 */
export function insertTokenAtSelection(
  value: string,
  token: string,
  start: number,
  end: number
): { nextValue: string; nextCaret: number } {
  const safeStart = Math.max(0, Math.min(start, value.length));
  const safeEnd = Math.max(safeStart, Math.min(end, value.length));
  const before = value.slice(0, safeStart);
  const after = value.slice(safeEnd);

  const needsLeadingSpace = before.length > 0 && !/\s$/.test(before);
  const needsTrailingSpace = after.length === 0 || !/^\s/.test(after);
  const inserted = `${needsLeadingSpace ? " " : ""}${token}${needsTrailingSpace ? " " : ""}`;
  const nextValue = `${before}${inserted}${after}`;
  const nextCaret = before.length + inserted.length;
  return { nextValue, nextCaret };
}

/**
 * Handles list auto-indent on `Space`, next-item continuation on `Shift+Enter`,
 * and whole-prefix deletion on `Backspace` for ordered (`1. `) and bulleted (`- `) lists.
 * Returns `null` when default browser handling should run.
 */
export function handleComposerListKeyDown(opts: {
  value: string;
  selectionStart: number;
  selectionEnd: number;
  key: string;
  shiftKey: boolean;
}): { nextValue: string; nextCaret: number } | null {
  const { value, selectionStart, selectionEnd, key, shiftKey } = opts;
  const lineStart = value.lastIndexOf("\n", Math.max(0, selectionStart - 1)) + 1;
  const lineBeforeCursor = value.slice(lineStart, selectionStart);

  if (key === " " && !shiftKey && selectionStart === selectionEnd) {
    const startNumMatch = /^(\d+)\.$/.exec(lineBeforeCursor);
    if (startNumMatch) {
      const replacement = `${LIST_INDENT_SPACES}${startNumMatch[1]}. `;
      const nextValue = `${value.slice(0, lineStart)}${replacement}${value.slice(selectionEnd)}`;
      return { nextValue, nextCaret: lineStart + replacement.length };
    }
    const startBulletMatch = /^([-*])$/.exec(lineBeforeCursor);
    if (startBulletMatch) {
      const replacement = `${LIST_INDENT_SPACES}${startBulletMatch[1]} `;
      const nextValue = `${value.slice(0, lineStart)}${replacement}${value.slice(selectionEnd)}`;
      return { nextValue, nextCaret: lineStart + replacement.length };
    }
    return null;
  }

  if (key === "Enter" && shiftKey) {
    const emptyOrdered = /^(\s*)(\d+)\.\s*$/.exec(lineBeforeCursor);
    if (emptyOrdered && selectionStart === selectionEnd) {
      const nextValue = `${value.slice(0, lineStart)}${value.slice(selectionEnd)}`;
      return { nextValue, nextCaret: lineStart };
    }
    const emptyBullet = /^(\s*)([-*])\s*$/.exec(lineBeforeCursor);
    if (emptyBullet && selectionStart === selectionEnd) {
      const nextValue = `${value.slice(0, lineStart)}${value.slice(selectionEnd)}`;
      return { nextValue, nextCaret: lineStart };
    }
    const orderedItem = /^(\s*)(\d+)\.\s+(.+)$/.exec(lineBeforeCursor);
    if (orderedItem) {
      const [, indent, numStr] = orderedItem;
      const insertion = `\n${indent}${Number(numStr) + 1}. `;
      const nextValue = `${value.slice(0, selectionStart)}${insertion}${value.slice(selectionEnd)}`;
      return { nextValue, nextCaret: selectionStart + insertion.length };
    }
    const bulletItem = /^(\s*)([-*])\s+(.+)$/.exec(lineBeforeCursor);
    if (bulletItem) {
      const [, indent, bullet] = bulletItem;
      const insertion = `\n${indent}${bullet} `;
      const nextValue = `${value.slice(0, selectionStart)}${insertion}${value.slice(selectionEnd)}`;
      return { nextValue, nextCaret: selectionStart + insertion.length };
    }
    return null;
  }

  if (key === "Backspace" && !shiftKey && selectionStart === selectionEnd) {
    const lineEndIdx = value.indexOf("\n", selectionStart);
    const restOfLine = value.slice(selectionStart, lineEndIdx === -1 ? value.length : lineEndIdx);
    if (restOfLine.trim() !== "") return null;
    const emptyPrefix = /^(\s*(?:\d+\.|[-*])\s)$/.exec(lineBeforeCursor);
    if (emptyPrefix) {
      const nextValue = `${value.slice(0, lineStart)}${value.slice(selectionStart)}`;
      return { nextValue, nextCaret: lineStart };
    }
  }

  return null;
}
