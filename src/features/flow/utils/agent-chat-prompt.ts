// @story 04.1, 04.4, 18.2
// @implements Prompt composition, error formatting & active scope resolution helpers for Agent Chat
import { BotFleetApiError } from "@/api/bot-fleet";
import { loadPersistedSettings } from "@/utils/workbench-settings-storage";

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BOT_FLEET_SESSION_ID_LEN = 128;
const JSON_INDENT_SPACES = 2;
const VALID_EFFORTS = new Set(["auto", "none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"]);

export type BotFleetEffort = "auto" | "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
export type StrictBotFleetEffort = Exclude<BotFleetEffort, "auto">;

export interface ResolvedBotFleetTurnScope {
  portalKey?: string;
  capsuleId?: string;
  nodeId?: string;
  modelId?: string;
  reasoningEffort?: BotFleetEffort;
  prefixedPrompt: string;
}

export function sanitizeBotFleetSessionId(raw?: string): string {
  const cleaned = (raw || "").trim().replace(/[^A-Za-z0-9._-]/g, "-").replace(/\.\.+/g, "-").slice(0, MAX_BOT_FLEET_SESSION_ID_LEN);
  return cleaned || "session-1";
}

function serializeExtractedJson(extractedJson: unknown): string {
  if (extractedJson === null || extractedJson === undefined) return "";
  if (typeof extractedJson === "string") return extractedJson.trim();
  return JSON.stringify(extractedJson, null, JSON_INDENT_SPACES);
}

export function extractBotFleetReplyText(data: {
  normalizedContent: string;
  extractedJson?: unknown | null;
  nonVisionAttachmentWarning?: string | null;
}): string {
  const text = data.normalizedContent.trim();
  const base = text || serializeExtractedJson(data.extractedJson);
  const warn = data.nonVisionAttachmentWarning?.trim();
  if (warn && (!base || !base.includes(warn))) {
    return base ? `⚠️ ${warn}\n\n${base}` : `⚠️ ${warn}`;
  }
  return base;
}

function extractBotFleetErrorCode(err: unknown): string {
  if (err instanceof BotFleetApiError) return err.code;
  const candidate = err as { code?: unknown } | null;
  return typeof candidate?.code === "string" ? candidate.code : "";
}

export function formatBotFleetErrorMessage(err: unknown, t: (k: string, f: string) => string): string {
  const code = extractBotFleetErrorCode(err);
  const detail = err instanceof Error && err.message ? err.message : "";
  const lowerDetail = detail.toLowerCase();
  if (
    code === "NO_PROVIDER_CONFIGURED" ||
    code === "ALL_PROVIDERS_COOLDOWN" ||
    lowerDetail.includes("no_provider_configured") ||
    lowerDetail.includes("no provider")
  ) {
    return t(
      "chat.botFleetNoProvider",
      "Chưa có AI provider sẵn sàng (API Key hoặc CLI Agent). Vui lòng mở Cài đặt (Settings) để cấu hình Gemini/OpenAI/Claude API Key hoặc kết nối CLI cục bộ rồi thử lại."
    );
  }
  const prefix = t("chat.botFleetExecError", "Không thể kết nối AI Engine (Bot Fleet)");
  const hint = t("chat.botFleetCheckSettings", "Vui lòng kiểm tra daemon cục bộ hoặc cấu hình API Key / CLI trong Cài đặt (Settings).");
  return detail ? `${prefix}: ${detail}. ${hint}` : `${prefix}. ${hint}`;
}

export function readSelectedBotFleetPrefs(): { modelId?: string; reasoningEffort?: BotFleetEffort } {
  const persisted = loadPersistedSettings();
  const rawModel = (persisted.defaultModel || "").trim();
  const modelId = rawModel && rawModel !== "cowok-swarm" ? rawModel : undefined;
  const rawEff = (persisted.reasoningEffort || "").trim().toLowerCase();
  const reasoningEffort = rawEff && rawEff !== "auto" && VALID_EFFORTS.has(rawEff) ? (rawEff as StrictBotFleetEffort) : undefined;
  return { modelId, reasoningEffort };
}

function readDomAttributeDirective(selector: string, attrName: string): string | undefined {
  if (typeof document === "undefined") return undefined;
  const val = document.querySelector(selector)?.getAttribute(attrName)?.trim();
  return val || undefined;
}

export function resolveForwardPortalKey(explicitPortalKey?: string, allowDomFallback = true): string | undefined {
  const explicit = explicitPortalKey?.trim();
  const domPortal = allowDomFallback ? readDomAttributeDirective("[data-active-portal-key]", "data-active-portal-key") : undefined;
  if (explicit && explicit !== "default" && explicit !== "all") return explicit;
  if (domPortal && domPortal !== "default" && domPortal !== "all") return domPortal;
  if (explicit && explicit !== "all") return explicit;
  if (domPortal && domPortal !== "all") return domPortal;
  return undefined;
}

export function resolveForwardScopeId(
  explicitId: string | undefined,
  selector: string,
  attrName: string,
  allowDomFallback = true
): string | undefined {
  const explicit = explicitId?.trim();
  if (explicit) return explicit;
  return allowDomFallback ? readDomAttributeDirective(selector, attrName) : undefined;
}

export function resolveBotFleetTurnScope(opts: {
  prompt: string;
  portalKey?: string;
  capsuleId?: string;
  nodeId?: string;
  allowDomFallback: boolean;
}): ResolvedBotFleetTurnScope {
  const { modelId, reasoningEffort } = readSelectedBotFleetPrefs();
  const skin = typeof document !== "undefined" ? document.querySelector("[data-stage-skin]")?.getAttribute("data-stage-skin") : null;
  const stagePrefix =
    skin === "sketch-paper"
      ? "[COGNITIVE_STAGE: 1_SKETCH_PAPER — Prioritize Information Architecture, userflow, layout structure, and clean monochrome wireframe clarity first; defer final brand palette polish until user confirms Stage 2.]\n\n"
      : "";
  return {
    modelId,
    reasoningEffort,
    portalKey: resolveForwardPortalKey(opts.portalKey, opts.allowDomFallback),
    capsuleId: resolveForwardScopeId(opts.capsuleId, "[data-active-capsule-id]", "data-active-capsule-id", opts.allowDomFallback),
    nodeId: resolveForwardScopeId(opts.nodeId, "[data-active-node-id]", "data-active-node-id", opts.allowDomFallback),
    prefixedPrompt: `${stagePrefix}${opts.prompt}`,
  };
}

export function extractSourceCommentId(attachmentChips: string[], attachmentSnippets?: Record<string, string>): string | undefined {
  for (const chip of attachmentChips) {
    const raw = attachmentSnippets?.[chip];
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as { kind?: string; commentId?: string };
      if (parsed.kind === "STRUCTURED_COMMENT_ENVELOPE" && typeof parsed.commentId === "string" && parsed.commentId.trim()) {
        return parsed.commentId.trim();
      }
    } catch { /* ignore non-JSON attachment snippets */ }
  }
  return undefined;
}

export function composePromptWithAttachments(
  inputValue: string,
  attachmentChips: string[],
  attachmentSnippets?: Record<string, string>,
  fallbackText?: string
): { displayMessage: string; compiledPrompt: string } {
  const trimmed = inputValue.trim();
  const chipsSummary = attachmentChips.join(", ");
  const chipSet = new Set(attachmentChips);
  const chipSnippetBlocks = attachmentChips
    .map((chip) => {
      const snip = attachmentSnippets?.[chip];
      return !snip || snip.startsWith("__COWOK_IMAGE_DATA_URL__:") ? "" : `${chip}\n${snip}`;
    })
    .filter(Boolean);
  const chipsWithoutTextSnippet = attachmentChips.filter((chip) => {
    const snip = attachmentSnippets?.[chip];
    return !snip || snip.startsWith("__COWOK_IMAGE_DATA_URL__:");
  });
  const inlineQuoteBlocks = Object.entries(attachmentSnippets ?? {})
    .filter(([key, snip]) => key.startsWith("@[Quote:") && !chipSet.has(key) && Boolean(snip && trimmed.includes(key)))
    .map(([key, snip]) => `${key}\n${snip}`);
  const snippetBlocks = [...chipSnippetBlocks, ...inlineQuoteBlocks];
  if (snippetBlocks.length > 0 && chipsWithoutTextSnippet.length > 0) snippetBlocks.unshift(chipsWithoutTextSnippet.join(", "));
  const displayMessage = trimmed && chipsSummary ? `${trimmed}\n${chipsSummary}` : trimmed || chipsSummary || fallbackText || "";
  const attachmentPayload = snippetBlocks.length > 0 ? snippetBlocks.join("\n\n") : chipsSummary;
  const compiledPrompt = trimmed && attachmentPayload ? `${trimmed}\n\n${attachmentPayload}` : trimmed || attachmentPayload || fallbackText || "";
  return { displayMessage, compiledPrompt };
}
