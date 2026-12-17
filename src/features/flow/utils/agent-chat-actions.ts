// @story 04.1, 04.4, 06.4
// @implements AC-02, AC-04 (Shared Conversation Actions, Prompt Composition & Branch Fork without FSD upward deps)
import { apiBotFleet, BotFleetApiError } from "@/api/bot-fleet";
import { apiChangeProposal } from "@/api/change-proposal";
import { apiHarnessDaemon } from "@/api/harness-daemon";
import { MAX_PROMPT_LENGTH } from "@/lib/validations/sdi";
import { apiSdiEngine } from "@/api/sdi-engine";
import { apiVersionSnapshot } from "@/api/version-snapshot";
import { buildUiChangeProposalInput, notifyProposalsChanged } from "@/features/proposals/utils/proposal-events";
import { loadPersistedSettings } from "@/utils/workbench-settings-storage";
import { emitSessionForked, sharedChatStore } from "../store/shared-chat-sync";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BOT_FLEET_SESSION_ID_LEN = 128;

export function sanitizeBotFleetSessionId(raw?: string): string {
  const cleaned = (raw || "")
    .trim()
    .replace(/[^A-Za-z0-9._-]/g, "-")
    .replace(/\.\.+/g, "-")
    .slice(0, MAX_BOT_FLEET_SESSION_ID_LEN);
  return cleaned || "session-1";
}

export function extractBotFleetReplyText(data: {
  normalizedContent: string;
  extractedJson?: unknown | null;
}): string {
  const text = data.normalizedContent.trim();
  if (text) return text;
  if (data.extractedJson !== null && data.extractedJson !== undefined) {
    return typeof data.extractedJson === "string"
      ? data.extractedJson.trim()
      : JSON.stringify(data.extractedJson, null, 2);
  }
  return "";
}

export function formatBotFleetErrorMessage(
  err: unknown,
  t: (k: string, f: string) => string
): string {
  const code =
    err instanceof BotFleetApiError
      ? err.code
      : typeof (err as { code?: unknown } | null)?.code === "string"
        ? String((err as { code: string }).code)
        : "";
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
  const hint = t(
    "chat.botFleetCheckSettings",
    "Vui lòng kiểm tra daemon cục bộ hoặc cấu hình API Key / CLI trong Cài đặt (Settings)."
  );
  return detail ? `${prefix}: ${detail}. ${hint}` : `${prefix}. ${hint}`;
}

export interface SendStandaloneBotFleetParams {
  sessionKey: string;
  activeSid: string;
  prompt: string;
  signal?: AbortSignal;
  formatTime: (d: Date | number) => string;
  t: (k: string, f: string) => string;
}

const VALID_EFFORTS = new Set([
  "auto",
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
]);

function readSelectedBotFleetPrefs(): {
  modelId?: string;
  reasoningEffort?: "auto" | "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
} {
  const persisted = loadPersistedSettings();
  const rawModel = (persisted.defaultModel || "").trim();
  const modelId = rawModel && rawModel !== "cowok-swarm" ? rawModel : undefined;
  const rawEff = (persisted.reasoningEffort || "").trim().toLowerCase();
  const reasoningEffort =
    rawEff && rawEff !== "auto" && VALID_EFFORTS.has(rawEff)
      ? (rawEff as "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra")
      : undefined;
  return { modelId, reasoningEffort };
}

function readActiveCognitiveStageDirective(): string {
  if (typeof document === "undefined") return "";
  const stageEl = document.querySelector("[data-stage-skin]");
  const skin = stageEl?.getAttribute("data-stage-skin");
  if (skin === "sketch-paper") {
    return "[COGNITIVE_STAGE: 1_SKETCH_PAPER — Prioritize Information Architecture, userflow, layout structure, and clean monochrome wireframe clarity first; defer final brand palette polish until user confirms Stage 2.]\n\n";
  }
  return "";
}

export async function sendStandaloneBotFleetTurn(
  params: SendStandaloneBotFleetParams
): Promise<void> {
  const safeSid = sanitizeBotFleetSessionId(params.activeSid);
  const { modelId, reasoningEffort } = readSelectedBotFleetPrefs();
  const stagePrefix = readActiveCognitiveStageDirective();
  try {
    const res = await apiBotFleet.execute(
      {
        prompt: `${stagePrefix}${params.prompt}`,
        sessionId: safeSid,
        ...(modelId ? { modelId } : {}),
        ...(reasoningEffort ? { reasoningEffort } : {}),
      },
      { signal: params.signal }
    );
    const ts = Date.now();
    const replyText =
      extractBotFleetReplyText(res.data) ||
      params.t(
        "chat.botFleetEmptyResponse",
        "AI trả về phản hồi trống. Vui lòng thử lại với yêu cầu cụ thể hơn."
      );
    await sharedChatStore
      .persistAndAppend(
        params.sessionKey,
        params.activeSid,
        {
          id: `msg-fleet-${res.data.executionId}`,
          sender: "agent",
          text: replyText,
          timestamp: params.formatTime(ts),
          createdAtMs: ts,
        },
        undefined
      )
      .catch(() => {
        /* ignore persistence failure when vault is offline */
      });
  } catch (err) {
    if ((err as Error)?.name === "AbortError" || params.signal?.aborted) {
      return;
    }
    const ts = Date.now();
    await sharedChatStore
      .persistAndAppend(
        params.sessionKey,
        params.activeSid,
        {
          id: `msg-fleet-err-${ts}`,
          sender: "agent",
          text: formatBotFleetErrorMessage(err, params.t),
          timestamp: params.formatTime(ts),
          createdAtMs: ts,
        },
        undefined
      )
      .catch(() => {
        /* ignore persistence failure when vault is offline */
      });
  }
}

function buildCompiledIntentReply(
  intent: {
    intentType: string;
    status: string;
    ambiguityScore: number;
    clarificationVariants?: Array<{ title: string }>;
    targetScope: { screenKeys: string[] };
  },
  formatNumber: (n: number) => string,
  t: (k: string, defVal?: string) => string
): string {
  const ambiguityPct = formatNumber(Math.round(intent.ambiguityScore * 100));
  const variants = intent.clarificationVariants?.map((v) => v.title).join(" / ") || t("chat.selectOptionPrompt", "Vui lòng chọn phương án");
  const scopeKeys = intent.targetScope.screenKeys.join(", ") || "project";
  if (intent.status === "clarifying") {
    return `${t("chat.clarifyPrefix", "Cần làm rõ yêu cầu")} (${intent.intentType}, ${t("chat.ambiguityLabel", "ambiguity")} ${ambiguityPct}%): ${variants}`;
  }
  return `${t("chat.compiledIntentPrefix", "Đã biên dịch intent")} ${intent.intentType} (${intent.status}) — ${t("chat.scopeLabel", "phạm vi")}: ${scopeKeys}.`;
}

export interface SendSdiCompileParams {
  projectId: string;
  sessionId?: string;
  targetKey: string;
  primaryNodeId?: string;
  sourceCommentId?: string;
  sentPrompt: string;
  signal?: AbortSignal;
  formatTime: (d: Date | number) => string;
  formatNumber: (n: number) => string;
  t: (k: string, f: string) => string;
}

async function createUiProposalIfUuid(params: SendSdiCompileParams): Promise<void> {
  if (!UUID_RE.test(params.projectId)) return;
  try {
    await apiChangeProposal.createProposal(
      params.projectId,
      buildUiChangeProposalInput({
        prompt: params.sentPrompt,
        nodeId: params.primaryNodeId,
        sourceCommentId: params.sourceCommentId,
        screenKey: params.primaryNodeId ? undefined : "BATCH",
      })
    );
    notifyProposalsChanged(params.projectId);
  } catch (err) {
    if (typeof console !== "undefined") {
      console.warn("[agent-chat-actions] Unable to sync proposal:", err);
    }
  }
}

async function tryExecuteProjectBotFleet(params: SendSdiCompileParams): Promise<void> {
  if (!UUID_RE.test(params.projectId)) return;
  const activeSid = params.sessionId || "session-1";
  const { modelId, reasoningEffort } = readSelectedBotFleetPrefs();
  const stagePrefix = readActiveCognitiveStageDirective();
  try {
    const res = await apiBotFleet.execute(
      {
        projectId: params.projectId,
        prompt: `${stagePrefix}${params.sentPrompt}`,
        sessionId: sanitizeBotFleetSessionId(activeSid),
        ...(modelId ? { modelId } : {}),
        ...(reasoningEffort ? { reasoningEffort } : {}),
      },
      { signal: params.signal }
    );
    const replyText = extractBotFleetReplyText(res.data);
    if (res.data.previewHtml && typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("cowok:chat-preview-html", {
          detail: {
            projectId: params.projectId,
            sessionId: activeSid,
            html: res.data.previewHtml,
            reactTrace: res.data.reactTrace ?? [],
            skillTrace: res.data.skillTrace ?? null,
          },
        })
      );
    }
    if (res.data.uiEvents?.length && typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("cowok:ui-events", {
          detail: {
            projectId: params.projectId,
            sessionId: activeSid,
            uiEvents: res.data.uiEvents,
          },
        })
      );
    }
    if (!replyText) return;
    const ts = Date.now();
    await sharedChatStore
      .persistAndAppend(
        params.targetKey,
        activeSid,
        {
          id: `msg-fleet-${res.data.executionId}`,
          sender: "agent",
          createdAtMs: ts,
          timestamp: params.formatTime(ts),
          nodeId: params.primaryNodeId,
          text: replyText,
          executionId: res.data.executionId,
          modelId: res.data.modelId ?? null,
          adapterId: res.data.adapterId ?? null,
          reactTrace: res.data.reactTrace ?? [],
          skillTrace: res.data.skillTrace ?? null,
        },
        params.projectId
      )
      .catch(() => {
        /* ignore persistence failure when vault is offline */
      });
  } catch (err) {
    if ((err as Error)?.name === "AbortError" || params.signal?.aborted) {
      return;
    }
    if (typeof console !== "undefined") {
      console.warn("[agent-chat-actions] Bot-fleet project execution skipped/failed:", err);
    }
    const ts = Date.now();
    await sharedChatStore
      .persistAndAppend(
        params.targetKey,
        activeSid,
        {
          id: `msg-fleet-err-${ts}`,
          sender: "agent",
          createdAtMs: ts,
          timestamp: params.formatTime(ts),
          nodeId: params.primaryNodeId,
          text: formatBotFleetErrorMessage(err, params.t),
        },
        params.projectId
      )
      .catch(() => {
        /* ignore persistence failure when vault is offline */
      });
  }
}

export async function sendSdiCompile(params: SendSdiCompileParams): Promise<void> {
  const sdiPrompt = params.sentPrompt.trim().slice(0, MAX_PROMPT_LENGTH);
  let compiledStatus: "clarifying" | "ready" | "executed" | null = null;
  try {
    const intent = await apiSdiEngine.compileIntent(
      params.projectId,
      { rawPrompt: sdiPrompt, targetNodeId: params.primaryNodeId },
      { signal: params.signal }
    );
    if (params.signal?.aborted) return;
    compiledStatus = intent.status;
    const now = Date.now();
    const sdiClarification =
      intent.status === "clarifying" && intent.clarificationVariants?.length
        ? {
            intentId: intent.id,
            projectId: params.projectId,
            status: intent.status,
            ambiguityScore: intent.ambiguityScore,
            variants: intent.clarificationVariants,
            selectedVariantId: intent.selectedVariantId ?? undefined,
          }
        : undefined;
    if (intent.status === "clarifying" || !UUID_RE.test(params.projectId)) {
      sharedChatStore.appendMessage(params.targetKey, {
        id: `msg-agent-${intent.id}`,
        sender: "agent",
        createdAtMs: now,
        timestamp: params.formatTime(now),
        nodeId: params.primaryNodeId,
        text: buildCompiledIntentReply(intent, params.formatNumber, params.t),
        sdiClarification,
      });
    }
    await createUiProposalIfUuid(params);
  } catch (err) {
    if ((err as Error)?.name === "AbortError" || params.signal?.aborted) {
      return;
    }
    if (!UUID_RE.test(params.projectId)) {
      const now = Date.now();
      const errText = err instanceof Error ? err.message : params.t("chat.daemonConnectError", "Không thể kết nối Rust daemon");
      sharedChatStore.appendMessage(params.targetKey, {
        id: `msg-err-${now}`,
        sender: "agent",
        createdAtMs: now,
        timestamp: params.formatTime(now),
        nodeId: params.primaryNodeId,
        text: `${params.t("chat.daemonSyncError", "Lỗi đồng bộ SDI daemon")}: ${errText}`,
      });
      return;
    }
    if (typeof console !== "undefined") {
      console.warn("[agent-chat-actions] SDI compile warning; continuing to Bot Fleet:", err);
    }
  }
  if (params.signal?.aborted) return;
  if (compiledStatus !== "clarifying" && UUID_RE.test(params.projectId)) {
    await tryExecuteProjectBotFleet(params);
  }
}

function joinPromptParts(primary: string, secondary: string, separator: string, fallback: string): string {
  if (primary && secondary) return `${primary}${separator}${secondary}`;
  return primary || secondary || fallback;
}

export function extractSourceCommentId(
  attachmentChips: string[],
  attachmentSnippets?: Record<string, string>
): string | undefined {
  for (const chip of attachmentChips) {
    const raw = attachmentSnippets?.[chip];
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as { kind?: string; commentId?: string };
      if (parsed.kind === "STRUCTURED_COMMENT_ENVELOPE" && typeof parsed.commentId === "string" && parsed.commentId.trim()) {
        return parsed.commentId.trim();
      }
    } catch {
      /* ignore non-JSON attachment snippets */
    }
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
      if (!snip || snip.startsWith("__COWOK_IMAGE_DATA_URL__:")) return "";
      return `${chip}\n${snip}`;
    })
    .filter(Boolean);
  const inlineQuoteBlocks = Object.entries(attachmentSnippets ?? {})
    .filter(([key, snip]) => {
      if (!key.startsWith("@[Quote:") || chipSet.has(key)) return false;
      return Boolean(snip && trimmed.includes(key));
    })
    .map(([key, snip]) => `${key}\n${snip}`);
  const snippetBlocks = [...chipSnippetBlocks, ...inlineQuoteBlocks];
  const displayMessage = joinPromptParts(trimmed, chipsSummary, "\n", fallbackText || "");
  const attachmentPayload = snippetBlocks.length > 0 ? snippetBlocks.join("\n\n") : chipsSummary;
  const compiledPrompt = joinPromptParts(trimmed, attachmentPayload, "\n\n", fallbackText || "");
  return { displayMessage, compiledPrompt };
}

function notifyForkFailure(err: unknown): void {
  if (typeof window === "undefined") return;
  const detailMsg = err instanceof Error && err.message ? err.message : "Unable to fork conversation in daemon SQLite.";
  window.dispatchEvent(new CustomEvent("cowok:session-fork-error", { detail: { message: detailMsg } }));
}

async function forkRemoteProjectConversation(opts: {
  pid: string;
  sourceSessionId: string;
  sourceTitle?: string;
  entryKind?: "fe-dag" | "presentation";
  messageId: string;
}): Promise<void> {
  const turns = await apiVersionSnapshot.listTurnSnapshots(opts.pid);
  const matched = turns.find((tr) => tr.sessionId === opts.sourceSessionId && tr.messageId === opts.messageId);
  if (matched) {
    const res = await apiVersionSnapshot.forkSessionFromTurn(opts.pid, matched.id, { includeNodeScope: true });
    emitSessionForked({
      projectId: opts.pid, sourceSessionId: opts.sourceSessionId, forkedSessionId: res.forkedSessionId,
      entryKind: opts.entryKind, cutoffMessageId: opts.messageId, detachedNodeIds: res.detachedNodeIds, copiedMessagesCount: res.copiedMessagesCount,
    });
    return;
  }
  const fallbackTitle = opts.sourceTitle?.trim() ? `${opts.sourceTitle.trim()} (Fork)` : "Branched Session (Fork)";
  const created = await apiHarnessDaemon.createSession(opts.pid, { title: fallbackTitle, entry_kind: opts.entryKind ?? "fe-dag" });
  emitSessionForked({
    projectId: opts.pid, sourceSessionId: opts.sourceSessionId, forkedSessionId: created.id,
    forkedTitle: created.title, entryKind: created.entry_kind ?? opts.entryKind, cutoffMessageId: opts.messageId,
  });
}

export async function forkConversationFromMessage(params: {
  projectId?: string;
  sourceSessionId?: string;
  sourceTitle?: string;
  entryKind?: "fe-dag" | "presentation";
  messageId: string;
}): Promise<void> {
  const sourceSessionId = params.sourceSessionId || "session-1";
  const pid = params.projectId;
  if (pid && UUID_RE.test(pid)) {
    try {
      await forkRemoteProjectConversation({ pid, sourceSessionId, sourceTitle: params.sourceTitle, entryKind: params.entryKind, messageId: params.messageId });
    } catch (err) {
      notifyForkFailure(err);
    }
    return;
  }
  const localForkId = typeof crypto?.randomUUID === "function" ? crypto.randomUUID() : `session-fork-${Date.now()}`;
  emitSessionForked({ projectId: pid, sourceSessionId, forkedSessionId: localForkId, entryKind: params.entryKind, cutoffMessageId: params.messageId });
}

export async function selectSdiClarificationVariant(opts: {
  sessionKey: string;
  intentId: string;
  pid: string;
  variantId: string;
  formatTime: (ts: number) => string;
  t: (k: string, defVal?: string) => string;
}): Promise<void> {
  const { sessionKey, intentId, pid, variantId, formatTime, t } = opts;
  try {
    const updated = await apiSdiEngine.selectClarification(pid, { intentId, selectedVariantId: variantId });
    sharedChatStore.resolveSdiClarification(sessionKey, intentId, variantId, updated.status === "executed" ? "executed" : "ready");
    const picked = updated.clarificationVariants?.find((v) => v.id === variantId)?.title || variantId;
    const ts = Date.now();
    sharedChatStore.appendMessage(sessionKey, {
      id: `clarified-${intentId}-${variantId}`,
      sender: "agent",
      text: `${t("sdi.variantConfirmedPrefix", "Đã chọn phương án")} "${picked}" — ${t("sdi.variantUnlockedSuffix", "intent đã sẵn sàng (ready) và mở khóa thực thi.")}`,
      timestamp: formatTime(ts),
      createdAtMs: ts,
    });
    notifyProposalsChanged(pid);
  } catch (err) {
    const ts = Date.now();
    const errText = err instanceof Error ? err.message : t("chat.daemonConnectError", "Không thể kết nối Rust daemon");
    sharedChatStore.appendMessage(sessionKey, {
      id: `clarify-err-${ts}`,
      sender: "agent",
      text: `${t("chat.daemonSyncError", "Lỗi đồng bộ SDI daemon")}: ${errText}`,
      timestamp: formatTime(ts),
      createdAtMs: ts,
    });
  }
}
