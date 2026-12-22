// @story 04.6, 17.9
// @implements Extract and deduplicate Agent-generated HTML5 prototypes and standalone artifacts from chat history
import type { SharedChatMessage } from "../store/shared-chat-sync";

export interface SessionChatArtifact {
  id: string;
  messageId: string;
  createdAtMs: number;
  kind: "html" | "svg" | "mermaid" | "markdown" | "code";
  lang: string;
  title: string;
  fileName: string;
  sizeBytes: number;
  content: string;
  contentHash: string;
  mimeType: string;
}

const FENCE_RE = /```([A-Za-z0-9_-]*)\n?([\s\S]*?)```/g;
const HTML_TITLE_RE = /<title[^>]*>([\s\S]*?)<\/title>/i;
const MIN_NON_HTML_ARTIFACT_CHARS = 120;
const MAX_TITLE_CHARS = 64;
const MAX_SLUG_CHARS = 48;

const HTML_ENTITY_MAP: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&mdash;": "—",
  "&ndash;": "–",
  "&nbsp;": " ",
};

function decodeBasicEntities(raw: string): string {
  return raw.replace(/&(?:amp|lt|gt|quot|#39|apos|mdash|ndash|nbsp);/gi, (m) => {
    return HTML_ENTITY_MAP[m.toLowerCase()] ?? m;
  });
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(text).length;
  return text.length;
}

function toSafeSlug(rawTitle: string, fallback: string): string {
  const normalized = rawTitle
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG_CHARS)
    .replace(/-+$/g, "");
  return normalized || fallback;
}

function extractHtmlTitle(body: string): string | null {
  const match = HTML_TITLE_RE.exec(body);
  if (!match) return null;
  const cleaned = decodeBasicEntities(match[1] ?? "").replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  return cleaned.length > MAX_TITLE_CHARS
    ? `${cleaned.slice(0, MAX_TITLE_CHARS - 1).trimEnd()}…`
    : cleaned;
}

function classifyFenceArtifact(
  rawLang: string,
  body: string
): { kind: SessionChatArtifact["kind"]; ext: string; mimeType: string } | null {
  const lang = rawLang.trim().toLowerCase();
  if (lang === "tool_call" || lang === "tool_result" || lang === "tool_observation") {
    return null;
  }
  const lowerBody = body.slice(0, 600).toLowerCase();
  const isHtml =
    lang === "html" ||
    lang === "htm" ||
    lowerBody.includes("<!doctype html") ||
    (lowerBody.includes("<html") && lowerBody.includes("</html>".slice(0, 5)));
  if (isHtml && body.length >= 60) {
    return { kind: "html", ext: "html", mimeType: "text/html" };
  }
  if (lang === "svg" && body.includes("<svg") && body.length >= MIN_NON_HTML_ARTIFACT_CHARS) {
    return { kind: "svg", ext: "svg", mimeType: "image/svg+xml" };
  }
  if ((lang === "mermaid" || lang === "mmd") && body.length >= MIN_NON_HTML_ARTIFACT_CHARS) {
    return { kind: "mermaid", ext: "mmd", mimeType: "text/plain" };
  }
  if ((lang === "md" || lang === "markdown") && body.length >= MIN_NON_HTML_ARTIFACT_CHARS) {
    return { kind: "markdown", ext: "md", mimeType: "text/markdown" };
  }
  return null;
}

export function extractSessionChatArtifacts(
  messages: ReadonlyArray<SharedChatMessage>
): SessionChatArtifact[] {
  const seenHashes = new Set<string>();
  const usedFileNames = new Set<string>();
  const artifacts: SessionChatArtifact[] = [];

  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (!msg || msg.sender !== "agent" || !msg.text.includes("```")) continue;
    FENCE_RE.lastIndex = 0;
    let match: RegExpExecArray | null = FENCE_RE.exec(msg.text);
    let blockIdx = 0;
    while (match !== null) {
      const lang = (match[1] ?? "").trim().toLowerCase();
      const body = (match[2] ?? "").trim();
      const classified = classifyFenceArtifact(lang, body);
      if (classified && body) {
        const contentHash = fnv1aHex(body);
        if (!seenHashes.has(contentHash)) {
          seenHashes.add(contentHash);
          const htmlTitle = classified.kind === "html" ? extractHtmlTitle(body) : null;
          const shortHash = contentHash.slice(0, 6);
          const title =
            htmlTitle ??
            (classified.kind === "html"
              ? `HTML5 Prototype (${shortHash})`
              : `${classified.ext.toUpperCase()} Artifact (${shortHash})`);
          const baseSlug = toSafeSlug(title, `${classified.kind}-${shortHash}`);
          let fileName = `${baseSlug}.${classified.ext}`;
          if (usedFileNames.has(fileName)) {
            fileName = `${baseSlug}-${shortHash}.${classified.ext}`;
          }
          usedFileNames.add(fileName);
          artifacts.push({
            id: `chat-art-${contentHash}-${blockIdx}`,
            messageId: msg.id,
            createdAtMs: msg.createdAtMs,
            kind: classified.kind,
            lang: lang || classified.ext,
            title,
            fileName,
            sizeBytes: utf8ByteLength(body),
            content: body,
            contentHash,
            mimeType: classified.mimeType,
          });
        }
      }
      blockIdx += 1;
      match = FENCE_RE.exec(msg.text);
    }
  }
  return artifacts;
}

export function stripScriptsForArtifactPreview(html: string): string {
  return html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
}

export function encodeUtf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}
