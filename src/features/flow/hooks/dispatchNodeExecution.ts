// @story 04.4, 11.1
// @implements AC-01, AC-02, AC-03 (Daemon Enqueue, Real Bot-Fleet BYOS/BYOK Execution, Lifecycle SSE Stream & CAS Dispatch)
import React from "react";
import { apiBotFleet } from "@/api/bot-fleet";
import { apiChangeProposal } from "@/api/change-proposal";
import { apiFlowExecution } from "@/api/flow-execution";
import { apiSdiEngine } from "@/api/sdi-engine";
import {
  buildUiChangeProposalInput,
  notifyProposalsChanged,
} from "@/features/proposals/utils/proposal-events";
import type { BotFleetExecuteData } from "@/lib/validations/bot-fleet";
import { loadPersistedSettings } from "@/utils/workbench-settings-storage";
import { formatBotFleetErrorMessage } from "../utils/agent-chat-actions";
import { WorkbenchNode } from "../store/flow-workbench-store";
import { globalKeyedParallelCoordinator } from "../store/keyed-parallel-coordinator";
import { sharedChatStore, toSessionChatKey } from "../store/shared-chat-sync";
import { useKeyedParallelCoordinator } from "./useKeyedParallelCoordinator";
import type { FloatingChatMessage } from "./useFloatingChatSync";

type TranslateFn = (key: string, fallback: string) => string;

interface ActiveSseListener {
  controller: AbortController;
  sessionId: string;
  onAppendMsg?: (msg: FloatingChatMessage) => void;
  t: TranslateFn;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERCENT_SCALE = 100;
const ISO_TIME_START = 11;
const ISO_TIME_END = 16;
const BOT_FLEET_DEFAULT_TIMEOUT_MS = 180_000;
const VALID_EFFORTS = new Set(["auto", "none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"]);
// @transient-algorithm ephemeral SSE stream AbortController transport handles
const activeStreams = new Map<string, ActiveSseListener>();

function formatJsonSsePayload(
  raw: string,
  kind: string,
  t: TranslateFn
): string {
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    const tag = String(obj.event || obj.type || kind);
    if (tag === "github_pr_attempt") {
      if (obj.ok) {
        return t("chat.sseGithubPrSuccess", "Created GitHub Pull Request ({{branch}}).").replace(
          "{{branch}}",
          String(obj.branch || "feature")
        );
      }
      const reason = String(obj.error || t("chat.sseGithubPrMissingConfig", "Git remote/token configuration required"));
      return t("chat.sseGithubPrFallback", "Unable to create GitHub PR directly ({{reason}}) — download offline ZIP instead.").replace("{{reason}}", reason);
    }
    if (tag === "revert_tx_journal" || tag === "snapshot_revert") {
      return t("chat.sseSnapshotReverted", "Safely reverted snapshot in SQLite and workspace files.");
    }
    if (obj.summary || obj.message) return String(obj.summary || obj.message);
    return t("chat.sseEventCompleted", "Event {{event}} completed.").replace("{{event}}", tag);
  } catch {
    return raw;
  }
}

function formatSseEventContent(
  eventKind: string,
  payloadText: string,
  t: TranslateFn = (_k, fallback) => fallback
): string | null {
  const kind = eventKind.trim().toLowerCase();
  const raw = payloadText.trim();
  if (!raw || kind === "enqueued" || kind === "heartbeat") return null;
  if (kind === "proposal_ready") {
    return t("chat.sseProposalReady", "ChangeProposal synthesized. Open the Proposals drawer to inspect and apply.");
  }
  if (raw.startsWith("{") && raw.endsWith("}")) {
    return formatJsonSsePayload(raw, kind, t);
  }
  return raw;
}

export interface DispatchExecutionParams {
  projectId: string;
  sessionId: string;
  primaryNode: WorkbenchNode | null;
  selectedNodeIds: string[];
  prompt: string;
  capsuleId?: string;
  portalKey?: string;
  attachmentIds?: string[];
  sourceCommentId?: string;
  signal?: AbortSignal;
  coordinator: ReturnType<typeof useKeyedParallelCoordinator>;
  streamAbortRef?: React.MutableRefObject<AbortController | null>;
  onAppendMsg: (msg: FloatingChatMessage) => void;
  t: (key: string, fallback: string) => string;
  formatNumber: (value: number) => string;
}

export async function syncCoordinatorFromDaemon(
  projectId: string,
  coordinator?: Pick<ReturnType<typeof useKeyedParallelCoordinator>, "syncFromDaemon">
): Promise<void> {
  if (!UUID_RE.test(projectId)) return;
  try {
    if (coordinator) await coordinator.syncFromDaemon(projectId);
    else {
      const res = await apiFlowExecution.listNodeSessions(projectId);
      globalKeyedParallelCoordinator.reconcileFromDaemon(res.jobs, apiFlowExecution.getLastProjectSeq(projectId), { projectId });
    }
    sharedChatStore.bumpSubSessionsVersion();
  } catch { /* ignore when daemon offline */ }
}

export function ensureProjectSseStream(opts: {
  projectId: string;
  sessionId: string;
  streamAbortRef?: React.MutableRefObject<AbortController | null>;
  onAppendMsg?: (msg: FloatingChatMessage) => void;
  t?: TranslateFn;
}): void {
  const { projectId, sessionId, streamAbortRef, onAppendMsg } = opts;
  const t: TranslateFn = opts.t ?? ((_k, fallback) => fallback);
  if (!UUID_RE.test(projectId)) return;
  const streamKey = `${projectId}::${sessionId || "session-1"}`;
  const existing = activeStreams.get(streamKey);
  if (existing && !existing.controller.signal.aborted) {
    existing.sessionId = sessionId;
    existing.onAppendMsg = onAppendMsg;
    existing.t = t;
    if (streamAbortRef) streamAbortRef.current = existing.controller;
    return;
  }
  const controller = new AbortController();
  const listener: ActiveSseListener = { controller, sessionId, onAppendMsg, t };
  activeStreams.set(streamKey, listener);
  if (streamAbortRef) streamAbortRef.current = controller;

  void apiFlowExecution.streamJobEvents(projectId, {
    signal: controller.signal,
    onEvents: (events) => {
      const latestSeq = events.reduce((m, ev) => Math.max(m, ev.projectSeq ?? ev.seqNo ?? 0), 0);
      if (latestSeq > 0) globalKeyedParallelCoordinator.updateProjectSeq(latestSeq);
      for (const ev of events) {
        if (!ev.payloadText) continue;
        const formatted = formatSseEventContent(ev.eventKind, ev.payloadText, listener.t);
        if (!formatted) continue;
        const msg: FloatingChatMessage = {
          id: `sse-${ev.id}`, nodeId: ev.nodeId, role: "assistant",
          content: formatted, timestamp: Date.now(), projectSeq: ev.projectSeq ?? ev.seqNo,
        };
        if (listener.onAppendMsg) listener.onAppendMsg(msg);
        else sharedChatStore.appendMessage(toSessionChatKey(projectId, listener.sessionId), {
          id: msg.id, sender: "agent", text: msg.content, timestamp: new Date(msg.timestamp).toISOString().slice(ISO_TIME_START, ISO_TIME_END),
          createdAtMs: msg.timestamp, nodeId: ev.nodeId, jobId: ev.jobId, projectSeq: msg.projectSeq,
        });
      }
      if (events.some((ev) => ev.jobStatus)) {
        syncCoordinatorFromDaemon(projectId).catch(() => undefined);
      }
    },
  }).catch(() => { /* stream aborted or offline */ }).finally(() => {
    if (activeStreams.get(streamKey) === listener) activeStreams.delete(streamKey);
  });
}

async function synthesizeProposalAndCompleteJobs(
  params: DispatchExecutionParams,
  jobs: Awaited<ReturnType<typeof apiFlowExecution.enqueueJobs>>["jobs"],
  intentType: string
): Promise<void> {
  try {
    await apiChangeProposal.createProposal(
      params.projectId,
      buildUiChangeProposalInput({
        prompt: params.prompt,
        nodeId: params.primaryNode?.id,
        nodeIds: params.selectedNodeIds,
        sourceCommentId: params.sourceCommentId,
        screenKey: (params.primaryNode as { screenKey?: string } | null)?.screenKey || null,
      })
    );
    notifyProposalsChanged(params.projectId);
  } catch {
    params.onAppendMsg({
      id: `prop-warn-${Date.now()}`,
      nodeId: params.primaryNode?.id || "unknown",
      role: "assistant",
      content: params.t("chat.proposalCompileWarning", "Unable to synthesize ChangeProposal right now; please inspect inputs."),
      timestamp: Date.now(),
    });
    await syncCoordinatorFromDaemon(params.projectId, params.coordinator);
    return;
  }
  for (const job of jobs) {
    if (job.status !== "RUNNING") continue;
    try {
      await apiFlowExecution.postJobEvent(params.projectId, {
        jobId: job.id,
        nodeId: job.nodeId,
        sessionId: params.sessionId,
        eventKind: "proposal_ready",
        payloadText: `Synthesized ChangeProposal for ${intentType}`,
        jobStatus: "COMPLETED",
        expectedFencingToken: job.fencingToken,
      });
    } catch {
      /* ignore fencing mismatch if externally modified */
    }
  }
  await syncCoordinatorFromDaemon(params.projectId, params.coordinator);
}

function buildBotFleetContent(exec: BotFleetExecuteData, t: TranslateFn): string {
  const engine = exec.adapterId || exec.providerId || exec.mode;
  const header = t("chat.botFleetExecutedPrefix", "Thực thi qua {{engine}} ({{ms}}ms)")
    .replace("{{engine}}", engine)
    .replace("{{ms}}", String(exec.durationMs));
  const fullReply = exec.normalizedContent.trim();
  return [header, fullReply].filter(Boolean).join("\n");
}

async function tryExecuteBotFleetPrompt(
  params: DispatchExecutionParams
): Promise<string | null> {
  const persisted = loadPersistedSettings();
  const rawModel = (persisted.defaultModel || "").trim();
  const modelId = rawModel && rawModel !== "cowok-swarm" ? rawModel : undefined;
  const rawEff = (persisted.reasoningEffort || "").trim().toLowerCase();
  const reasoningEffort = rawEff && rawEff !== "auto" && VALID_EFFORTS.has(rawEff) ? rawEff : undefined;
  try {
    const execOptions = params.signal ? { signal: params.signal } : undefined;
    const res = await apiBotFleet.executePrompt(
      {
        projectId: params.projectId,
        sessionId: params.sessionId,
        nodeId: params.primaryNode?.id,
        ...(params.capsuleId ? { capsuleId: params.capsuleId } : {}),
        ...(params.portalKey ? { portalKey: params.portalKey } : {}),
        ...(params.attachmentIds?.length ? { attachmentIds: params.attachmentIds } : {}),
        mode: "auto",
        prompt: params.prompt,
        ...(modelId ? { modelId } : {}),
        ...(reasoningEffort ? { reasoningEffort: reasoningEffort as never } : {}),
        timeoutMs: BOT_FLEET_DEFAULT_TIMEOUT_MS,
      },
      ...(execOptions ? [execOptions] : [])
    );
    if (res.data.previewHtml && typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("cowok:chat-preview-html", {
          detail: {
            projectId: params.projectId,
            sessionId: params.sessionId,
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
            sessionId: params.sessionId,
            uiEvents: res.data.uiEvents,
          },
        })
      );
    }
    params.onAppendMsg({
      id: `fleet-${res.data.executionId}`,
      nodeId: params.primaryNode?.id || "unknown",
      role: "assistant",
      content: buildBotFleetContent(res.data, params.t),
      timestamp: Date.now(),
    });
    if (res.data.timedOut) {
      return params.prompt;
    }
    return [params.prompt, res.data.normalizedContent].filter(Boolean).join("\n\n");
  } catch (err) {
    if ((err as Error)?.name === "AbortError" || params.signal?.aborted) {
      return null;
    }
    params.onAppendMsg({
      id: `fleet-err-${Date.now()}`,
      nodeId: params.primaryNode?.id || "unknown",
      role: "assistant",
      content: formatBotFleetErrorMessage(err, params.t),
      timestamp: Date.now(),
    });
    return null;
  }
}

async function runEnqueueAndCompile(params: DispatchExecutionParams): Promise<void> {
  const enq = await apiFlowExecution.enqueueJobs(params.projectId, {
    sessionId: params.sessionId,
    nodeIds: params.selectedNodeIds,
    prompt: params.prompt,
    mode: params.selectedNodeIds.length > 1 ? "parallel" : "queue",
  });
  globalKeyedParallelCoordinator.reconcileFromDaemon(enq.jobs, apiFlowExecution.getLastProjectSeq(params.projectId));
  sharedChatStore.bumpSubSessionsVersion();

  if (params.signal?.aborted) return;
  const compileOptions = params.signal ? { signal: params.signal } : undefined;
  const intent = await apiSdiEngine.compileIntent(
    params.projectId,
    { rawPrompt: params.prompt, targetNodeId: params.primaryNode?.id },
    ...(compileOptions ? [compileOptions] : [])
  );
  if (params.signal?.aborted) return;
  const clarifyPct = params.formatNumber(Math.round(intent.ambiguityScore * PERCENT_SCALE));
  const summary = intent.status === "clarifying"
    ? `${params.t("chat.clarifyPrefix", "Cần làm rõ")} (${clarifyPct}%): ${intent.clarificationVariants?.map((v) => v.title).join(" | ") || intent.intentType}`
    : `${params.t("floatingChat.compiledIntent", "Đã biên dịch intent")} (${intent.intentType}) · ${params.t("chat.intentStatusLabel", "Status")}: ${intent.status}`;
  const sdiClarification = intent.status === "clarifying" && intent.clarificationVariants?.length
    ? {
        intentId: intent.id,
        projectId: params.projectId,
        status: intent.status,
        ambiguityScore: intent.ambiguityScore,
        variants: intent.clarificationVariants,
        selectedVariantId: intent.selectedVariantId ?? undefined,
      }
    : undefined;
  params.onAppendMsg({ id: `resp-${intent.id}`, nodeId: params.primaryNode?.id || "unknown", role: "assistant", content: summary, timestamp: Date.now(), sdiClarification });

  const proposalPrompt = await tryExecuteBotFleetPrompt(params);
  if (params.signal?.aborted) return;
  if (proposalPrompt !== null) {
    await synthesizeProposalAndCompleteJobs({ ...params, prompt: proposalPrompt }, enq.jobs, intent.intentType);
  } else {
    await syncCoordinatorFromDaemon(params.projectId, params.coordinator);
  }
}

export async function dispatchNodeExecutionToDaemon(params: DispatchExecutionParams) {
  if (!UUID_RE.test(params.projectId)) {
    const localJobs = params.selectedNodeIds.map((nid) =>
      params.coordinator.enqueueJob({ projectId: params.projectId, sessionId: params.sessionId, nodeId: nid, prompt: params.prompt })
    );
    localJobs.forEach((j) => params.coordinator.failJob(j.id, "NON_UUID_PROJECT"));
    return;
  }

  ensureProjectSseStream({
    projectId: params.projectId,
    sessionId: params.sessionId,
    streamAbortRef: params.streamAbortRef,
    onAppendMsg: params.onAppendMsg,
    t: params.t,
  });
  try {
    await runEnqueueAndCompile(params);
  } catch (err) {
    if ((err as Error)?.name === "AbortError" || params.signal?.aborted) {
      return;
    }
    const msg = err instanceof Error ? err.message : params.t("floatingChat.daemonRequestFailed", "Yêu cầu Daemon thất bại");
    params.onAppendMsg({ id: `err-${Date.now()}`, nodeId: params.primaryNode?.id || "unknown", role: "assistant", content: `${params.t("floatingChat.daemonSyncError", "Không thể đồng bộ với Rust daemon")}: ${msg}`, timestamp: Date.now() });
    await syncCoordinatorFromDaemon(params.projectId, params.coordinator);
  }
}

export function dispatchSteerToDaemon(params: {
  projectId: string;
  jobId: string;
  nodeId: string;
  fence: number;
  instruction: string;
  coordinator: ReturnType<typeof useKeyedParallelCoordinator>;
  appendMsg: (m: FloatingChatMessage) => void;
  errorPrefix: string;
}): void {
  if (!UUID_RE.test(params.projectId)) return;
  void apiFlowExecution
    .steerJob(params.projectId, { jobId: params.jobId, expectedFencingToken: params.fence, instruction: params.instruction, pgidReapRequested: true })
    .then((dto) => {
      globalKeyedParallelCoordinator.reconcileSingleJob(dto, apiFlowExecution.getLastProjectSeq(params.projectId));
      params.coordinator.steerJob(dto.id, params.instruction, dto.fencingToken);
      sharedChatStore.bumpSubSessionsVersion();
    })
    .catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : "steer_failed";
      const prefix = msg.includes("409") || msg.includes("STALE_FENCING_TOKEN") ? "409 STALE_FENCING_TOKEN" : params.errorPrefix;
      params.appendMsg({ id: `steer-err-${Date.now()}`, nodeId: params.nodeId, role: "assistant", content: `${prefix}: ${msg}`, timestamp: Date.now() });
      syncCoordinatorFromDaemon(params.projectId, params.coordinator).catch(() => undefined);
    });
}

export function dispatchTransitionToDaemon(params: {
  projectId: string;
  kind: "pause" | "resume" | "cancel";
  jobId: string;
  fence: number;
  coordinator: Pick<ReturnType<typeof useKeyedParallelCoordinator>, "pauseJob" | "resumeJob" | "cancelJob" | "syncFromDaemon">;
  onErrorMsg?: (msg: string) => void;
}): void {
  const { projectId, kind, jobId, fence, coordinator, onErrorMsg } = params;
  if (!UUID_RE.test(projectId)) {
    const localOps = {
      pause: () => coordinator.pauseJob(jobId),
      resume: () => coordinator.resumeJob(jobId),
      cancel: () => coordinator.cancelJob(jobId),
    };
    localOps[kind]();
    return;
  }
  const transitions = {
    pause: () => apiFlowExecution.pauseJob(projectId, { jobId, expectedFencingToken: fence }),
    resume: () => apiFlowExecution.resumeJob(projectId, { jobId, expectedFencingToken: fence }),
    cancel: () => apiFlowExecution.cancelJob(projectId, { jobId, expectedFencingToken: fence }),
  };
  const call = transitions[kind]();

  call
    .then((dto) => {
      globalKeyedParallelCoordinator.reconcileSingleJob(dto, apiFlowExecution.getLastProjectSeq(projectId));
      if (kind === "cancel") {
        syncCoordinatorFromDaemon(projectId, coordinator).catch(() => undefined);
      } else {
        sharedChatStore.bumpSubSessionsVersion();
      }
    })
    .catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : `${kind}_failed`;
      onErrorMsg?.(msg);
      syncCoordinatorFromDaemon(projectId, coordinator).catch(() => undefined);
    });
}
