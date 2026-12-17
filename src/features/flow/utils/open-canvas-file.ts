// @story 04.6, 05.6
// @implements Unified Helper to Open Attached Files, Specs, and Images Directly in Canvas Tabs
import { IMAGE_DATA_URL_SNIPPET_PREFIX } from "../../chat-vault/read-selected-chat-files";
import { extractSafeImageDataUrl } from "../../chat-vault/safe-image-data-url";
import type { CanvasTabSpecBinding } from "../components/companionCanvasTypes";
import type { OpenCanvasFileTabDetail } from "../hooks/useCompanionTabNavigation";

const IMAGE_ASSET_EXT_RE = /\.(png|jpe?g|webp|gif)$/i;
const CODE_PREVIEW_EXT_RE = /\.(tsx?|jsx?|json|css|html?|ya?ml|sql|rs|py)$/i;

export function extractAttachmentFilename(chipOrName: string): string {
  const m = /^@\[File:\s*([\s\S]+?)\]$/.exec(chipOrName.trim());
  return (m ? m[1] : chipOrName).trim();
}

export function resolveCanvasTabParamsForFile(
  fileName: string,
  snippet?: string
): Pick<OpenCanvasFileTabDetail, "tabId" | "title" | "format" | "filePath" | "markdownContent" | "assetUrl"> {
  const cleanName = extractAttachmentFilename(fileName) || "document.md";
  const safeId = cleanName.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 64);
  const raw = snippet ?? "";

  if (IMAGE_ASSET_EXT_RE.test(cleanName) || raw.startsWith(IMAGE_DATA_URL_SNIPPET_PREFIX)) {
    const assetUrl = extractSafeImageDataUrl(raw) ?? undefined;
    return {
      tabId: `tab-file-${safeId}`,
      title: cleanName,
      format: "assets",
      filePath: cleanName,
      ...(assetUrl ? { assetUrl } : {}),
    };
  }

  if (CODE_PREVIEW_EXT_RE.test(cleanName)) {
    return {
      tabId: `tab-file-${safeId}`,
      title: cleanName,
      format: "code",
      filePath: cleanName,
      markdownContent: raw || `// ${cleanName}`,
    };
  }

  return {
    tabId: `tab-file-${safeId}`,
    title: cleanName,
    format: "md",
    filePath: cleanName,
    markdownContent: raw,
  };
}

export function dispatchOpenCanvasFileTab(detail: OpenCanvasFileTabDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<OpenCanvasFileTabDetail>("cowok:open-canvas-file-tab", { detail }));
}

export function dispatchOpenSpecInCanvas(opts: {
  projectId: string;
  tier: 1 | 2;
  specKey: string;
  title: string;
  markdownContent: string;
  revision: number;
  capsuleId?: string;
}): void {
  const specBinding: CanvasTabSpecBinding = {
    projectId: opts.projectId,
    tier: opts.tier,
    specKey: opts.specKey,
    ...(opts.capsuleId ? { capsuleId: opts.capsuleId } : {}),
    revision: opts.revision,
  };
  const suffix = opts.capsuleId ? `${opts.capsuleId.slice(0, 8)}-${opts.specKey}` : opts.specKey;
  dispatchOpenCanvasFileTab({
    projectId: opts.projectId,
    tabId: `tab-spec-${suffix.replace(/[^a-zA-Z0-9_-]/g, "-")}`,
    title: opts.title,
    format: "md",
    filePath: opts.title,
    markdownContent: opts.markdownContent,
    specBinding,
  });
}
