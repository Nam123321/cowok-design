// @story 04.4, 04.6
// @implements Clean Separation of Attached File/Folder Chips Above Human Chat Bubbles

export interface ParsedChatAttachment {
  kind: "file" | "folder";
  label: string;
  rawToken: string;
}

const ATTACHMENT_TOKEN_RE = /@\[(File|Folder):\s*([^\]]+)\]/g;

/**
 * Extracts `@[File: ...]` and `@[Folder: ...]` tokens from a human chat message
 * so the UI can render them in a dedicated chip strip above the text bubble
 * while preserving inline quotes, structured comments, and prose intact.
 */
export function extractHumanMessageAttachments(rawText: string): {
  attachments: ParsedChatAttachment[];
  cleanBody: string;
} {
  const attachments: ParsedChatAttachment[] = [];
  const seen = new Set<string>();

  for (const match of rawText.matchAll(ATTACHMENT_TOKEN_RE)) {
    const rawToken = match[0];
    const kind = match[1].toLowerCase() === "folder" ? "folder" : "file";
    const label = match[2].trim();
    if (!label || seen.has(rawToken)) continue;
    seen.add(rawToken);
    attachments.push({ kind, label, rawToken });
  }

  if (attachments.length === 0) {
    return { attachments, cleanBody: rawText };
  }

  const strippedLines = rawText
    .replace(ATTACHMENT_TOKEN_RE, "")
    .split("\n")
    .map((line) =>
      line
        .replace(/(\s*,\s*){2,}/g, ", ")
        .replace(/^\s*,\s*/, "")
        .replace(/\s*,\s*$/, "")
        .trimEnd()
    );

  // Drop empty lines that only contained attachment tokens at the start/end of the message
  while (strippedLines.length > 0 && strippedLines[0].trim() === "") {
    strippedLines.shift();
  }
  while (strippedLines.length > 0 && strippedLines[strippedLines.length - 1].trim() === "") {
    strippedLines.pop();
  }

  const collapsedLines: string[] = [];
  let prevBlank = false;
  for (const line of strippedLines) {
    const isBlank = line.trim() === "";
    if (isBlank && prevBlank) continue;
    collapsedLines.push(line);
    prevBlank = isBlank;
  }

  return {
    attachments,
    cleanBody: collapsedLines.join("\n").trim(),
  };
}
