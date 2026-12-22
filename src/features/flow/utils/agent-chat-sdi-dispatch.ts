// @story 04.1, 04.4, 18.2
// @implements Standalone Bot Fleet & Project SDI Compile dispatch helpers
import { apiBotFleet } from "@/api/bot-fleet";
import { apiChangeProposal } from "@/api/change-proposal";
import { apiSdiEngine } from "@/api/sdi-engine";
import { buildUiChangeProposalInput, notifyProposalsChanged } from "@/features/proposals/utils/proposal-events";
import type { BotFleetExecuteData } from "@/lib/validations/bot-fleet";
import { MAX_PROMPT_LENGTH } from "@/lib/validations/sdi";
import {
  EXECUTION_TIMEOUT_DEFAULT_MINUTES,
  EXECUTION_TIMEOUT_MAX_MINUTES,
  EXECUTION_TIMEOUT_MIN_MINUTES,
} from "@/lib/validations/settings-workspace";
import { loadPersistedSettings } from "@/utils/workbench-settings-storage";
import { sharedChatStore } from "../store/shared-chat-sync";

function resolveConfiguredTimeoutMs(): number {
  const configured = loadPersistedSettings().performancePrefs?.executionTimeoutMinutes;
  const mins =
    typeof configured === "number" && Number.isFinite(configured)
      ? Math.min(EXECUTION_TIMEOUT_MAX_MINUTES, Math.max(EXECUTION_TIMEOUT_MIN_MINUTES, Math.round(configured)))
      : EXECUTION_TIMEOUT_DEFAULT_MINUTES;
  return mins * 60_000;
}
import {
  extractBotFleetReplyText,
  formatBotFleetErrorMessage,
  resolveBotFleetTurnScope,
  resolveForwardScopeId,
  sanitizeBotFleetSessionId,
  UUID_RE,
} from "./agent-chat-prompt";

const PERCENT_SCALE = 100;

export interface SendStandaloneBotFleetParams {
  sessionKey: string;
  activeSid: string;
  prompt: string;
  attachmentIds?: string[];
  capsuleId?: string;
  nodeId?: string;
  portalKey?: string;
  allowDomScopeFallback?: boolean;
  signal?: AbortSignal;
  formatTime: (d: Date | number) => string;
  t: (k: string, f: string) => string;
}

export interface SendSdiCompileParams {
  projectId: string;
  sessionId?: string;
  targetKey: string;
  primaryNodeId?: string;
  capsuleId?: string;
  sourceCommentId?: string;
  attachmentIds?: string[];
  portalKey?: string;
  allowDomScopeFallback?: boolean;
  sentPrompt: string;
  signal?: AbortSignal;
  formatTime: (d: Date | number) => string;
  formatNumber: (n: number) => string;
  t: (k: string, f: string) => string;
}

async function persistBotFleetReply(opts: {
  targetKey: string;
  activeSid: string;
  projectId?: string;
  nodeId?: string;
  data: BotFleetExecuteData;
  replyText: string;
  formatTime: (d: Date | number) => string;
}): Promise<void> {
  const ts = Date.now();
  await sharedChatStore
    .persistAndAppend(
      opts.targetKey,
      opts.activeSid,
      {
        id: `msg-fleet-${opts.data.executionId}`,
        sender: "agent",
        createdAtMs: ts,
        timestamp: opts.formatTime(ts),
        ...(opts.nodeId ? { nodeId: opts.nodeId } : {}),
        text: opts.replyText,
        executionId: opts.data.executionId,
        modelId: opts.data.modelId ?? undefined,
        adapterId: opts.data.adapterId ?? undefined,
        reactTrace: opts.data.reactTrace ?? [],
        skillTrace: opts.data.skillTrace ?? null,
      },
      opts.projectId
    )
    .catch(() => { /* ignore offline vault */ });
}

async function persistBotFleetError(opts: {
  targetKey: string;
  activeSid: string;
  projectId?: string;
  nodeId?: string;
  err: unknown;
  formatTime: (d: Date | number) => string;
  t: (k: string, f: string) => string;
}): Promise<void> {
  const ts = Date.now();
  await sharedChatStore
    .persistAndAppend(
      opts.targetKey,
      opts.activeSid,
      {
        id: `msg-fleet-err-${ts}`,
        sender: "agent",
        createdAtMs: ts,
        timestamp: opts.formatTime(ts),
        ...(opts.nodeId ? { nodeId: opts.nodeId } : {}),
        text: formatBotFleetErrorMessage(opts.err, opts.t),
      },
      opts.projectId
    )
    .catch(() => { /* ignore offline vault */ });
}

export async function sendStandaloneBotFleetTurn(params: SendStandaloneBotFleetParams): Promise<void> {
  const safeSid = sanitizeBotFleetSessionId(params.activeSid);
  const scope = resolveBotFleetTurnScope({
    prompt: params.prompt, portalKey: params.portalKey, capsuleId: params.capsuleId, nodeId: params.nodeId, allowDomFallback: params.allowDomScopeFallback ?? true,
  });
  try {
    const res = await apiBotFleet.execute(
      {
        prompt: scope.prefixedPrompt, sessionId: safeSid,
        timeoutMs: resolveConfiguredTimeoutMs(),
        ...(scope.modelId ? { modelId: scope.modelId } : {}),
        ...(scope.reasoningEffort ? { reasoningEffort: scope.reasoningEffort } : {}),
        ...(params.attachmentIds?.length ? { attachmentIds: params.attachmentIds } : {}),
        ...(scope.portalKey ? { portalKey: scope.portalKey } : {}),
        ...(scope.capsuleId ? { capsuleId: scope.capsuleId } : {}),
        ...(scope.nodeId ? { nodeId: scope.nodeId } : {}),
      },
      { signal: params.signal }
    );
    const replyText = extractBotFleetReplyText(res.data) || params.t("chat.botFleetEmptyResponse", "AI trả về phản hồi trống. Vui lòng thử lại với yêu cầu cụ thể hơn.");
    await persistBotFleetReply({ targetKey: params.sessionKey, activeSid: params.activeSid, nodeId: scope.nodeId, data: res.data, replyText, formatTime: params.formatTime });
  } catch (err) {
    if ((err as Error)?.name === "AbortError" || params.signal?.aborted) return;
    await persistBotFleetError({ targetKey: params.sessionKey, activeSid: params.activeSid, err, formatTime: params.formatTime, t: params.t });
  }
}

function buildCompiledIntentReply(
  intent: { intentType: string; status: string; ambiguityScore: number; clarificationVariants?: Array<{ title: string }>; targetScope: { screenKeys: string[] } },
  formatNumber: (n: number) => string,
  t: (k: string, defVal?: string) => string
): string {
  const ambiguityPct = formatNumber(Math.round(intent.ambiguityScore * PERCENT_SCALE));
  const variants = intent.clarificationVariants?.map((v) => v.title).join(" / ") || t("chat.selectOptionPrompt", "Vui lòng chọn phương án");
  const scopeKeys = intent.targetScope.screenKeys.join(", ") || "project";
  if (intent.status === "clarifying") {
    return `${t("chat.clarifyPrefix", "Cần làm rõ yêu cầu")} (${intent.intentType}, ${t("chat.ambiguityLabel", "ambiguity")} ${ambiguityPct}%): ${variants}`;
  }
  return `${t("chat.compiledIntentPrefix", "Đã biên dịch intent")} ${intent.intentType} (${intent.status}) — ${t("chat.scopeLabel", "phạm vi")}: ${scopeKeys}.`;
}

async function createUiProposalIfUuid(params: SendSdiCompileParams): Promise<void> {
  if (!UUID_RE.test(params.projectId)) return;
  try {
    await apiChangeProposal.createProposal(
      params.projectId,
      buildUiChangeProposalInput({ prompt: params.sentPrompt, nodeId: params.primaryNodeId, sourceCommentId: params.sourceCommentId, screenKey: params.primaryNodeId ? undefined : "BATCH" })
    );
    notifyProposalsChanged(params.projectId);
  } catch (err) {
    if (typeof console !== "undefined") console.warn("[agent-chat-actions] Unable to sync proposal:", err);
  }
}

function dispatchProjectPreviewEvents(projectId: string, sessionId: string, data: BotFleetExecuteData): void {
  if (typeof window === "undefined") return;
  if (data.previewHtml) {
    window.dispatchEvent(new CustomEvent("cowok:chat-preview-html", { detail: { projectId, sessionId, html: data.previewHtml, reactTrace: data.reactTrace ?? [], skillTrace: data.skillTrace ?? null } }));
  }
  if (data.uiEvents?.length) {
    window.dispatchEvent(new CustomEvent("cowok:ui-events", { detail: { projectId, sessionId, uiEvents: data.uiEvents } }));
  }
}

async function tryExecuteProjectBotFleet(params: SendSdiCompileParams): Promise<void> {
  if (!UUID_RE.test(params.projectId)) return;
  const activeSid = params.sessionId || "session-1";
  const scope = resolveBotFleetTurnScope({
    prompt: params.sentPrompt, portalKey: params.portalKey, capsuleId: params.capsuleId, nodeId: params.primaryNodeId, allowDomFallback: params.allowDomScopeFallback ?? true,
  });
  try {
    const res = await apiBotFleet.execute(
      {
        projectId: params.projectId, prompt: scope.prefixedPrompt, sessionId: sanitizeBotFleetSessionId(activeSid),
        timeoutMs: resolveConfiguredTimeoutMs(),
        ...(scope.modelId ? { modelId: scope.modelId } : {}),
        ...(scope.reasoningEffort ? { reasoningEffort: scope.reasoningEffort } : {}),
        ...(params.attachmentIds?.length ? { attachmentIds: params.attachmentIds } : {}),
        ...(scope.portalKey ? { portalKey: scope.portalKey } : {}),
        ...(scope.capsuleId ? { capsuleId: scope.capsuleId } : {}),
        ...(scope.nodeId ? { nodeId: scope.nodeId } : {}),
      },
      { signal: params.signal }
    );
    dispatchProjectPreviewEvents(params.projectId, activeSid, res.data);
    const replyText = extractBotFleetReplyText(res.data);
    if (!replyText) return;
    await persistBotFleetReply({ targetKey: params.targetKey, activeSid, projectId: params.projectId, nodeId: scope.nodeId, data: res.data, replyText, formatTime: params.formatTime });
  } catch (err) {
    if ((err as Error)?.name === "AbortError" || params.signal?.aborted) return;
    if (typeof console !== "undefined") console.warn("[agent-chat-actions] Bot-fleet project execution skipped/failed:", err);
    await persistBotFleetError({ targetKey: params.targetKey, activeSid, projectId: params.projectId, nodeId: scope.nodeId, err, formatTime: params.formatTime, t: params.t });
  }
}

function handleSdiCompileFailure(err: unknown, params: SendSdiCompileParams, resolvedNodeId?: string): boolean {
  if ((err as Error)?.name === "AbortError" || params.signal?.aborted) return true;
  if (!UUID_RE.test(params.projectId)) {
    const now = Date.now();
    const errText = err instanceof Error ? err.message : params.t("chat.daemonConnectError", "Không thể kết nối Rust daemon");
    sharedChatStore.appendMessage(params.targetKey, { id: `msg-err-${now}`, sender: "agent", createdAtMs: now, timestamp: params.formatTime(now), nodeId: resolvedNodeId, text: `${params.t("chat.daemonSyncError", "Lỗi đồng bộ SDI daemon")}: ${errText}` });
    return true;
  }
  if (typeof console !== "undefined") console.warn("[agent-chat-actions] SDI compile warning; continuing to Bot Fleet:", err);
  return false;
}

export async function sendSdiCompile(params: SendSdiCompileParams): Promise<void> {
  const sdiPrompt = params.sentPrompt.trim().slice(0, MAX_PROMPT_LENGTH);
  const resolvedNodeId = resolveForwardScopeId(params.primaryNodeId, "[data-active-node-id]", "data-active-node-id", params.allowDomScopeFallback ?? true);
  let compiledStatus: "clarifying" | "ready" | "executed" | null = null;
  try {
    const intent = await apiSdiEngine.compileIntent(params.projectId, { rawPrompt: sdiPrompt, targetNodeId: resolvedNodeId }, { signal: params.signal });
    if (params.signal?.aborted) return;
    compiledStatus = intent.status;
    if (intent.status === "clarifying" || !UUID_RE.test(params.projectId)) {
      const now = Date.now();
      const sdiClarification = intent.status === "clarifying" && intent.clarificationVariants?.length
        ? { intentId: intent.id, projectId: params.projectId, status: intent.status, ambiguityScore: intent.ambiguityScore, variants: intent.clarificationVariants, selectedVariantId: intent.selectedVariantId ?? undefined }
        : undefined;
      sharedChatStore.appendMessage(params.targetKey, { id: `msg-agent-${intent.id}`, sender: "agent", createdAtMs: now, timestamp: params.formatTime(now), nodeId: resolvedNodeId, text: buildCompiledIntentReply(intent, params.formatNumber, params.t), sdiClarification });
    }
    await createUiProposalIfUuid(params);
  } catch (err) {
    if (handleSdiCompileFailure(err, params, resolvedNodeId)) return;
  }
  if (!params.signal?.aborted && compiledStatus !== "clarifying" && UUID_RE.test(params.projectId)) {
    await tryExecuteProjectBotFleet(params);
  }
}
