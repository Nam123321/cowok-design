// @story 04.1, 04.4
// @implements AC-02, AC-04 (Chat Learn Proposal Controller, Deliverable Intent & Element Selection Bridge)
import { useEffect, useState, useSyncExternalStore } from "react";
import type { CowokToastTone } from "../../../components/ui/CowokToast";
import { apiDeliverables } from "../../../api/deliverables";
import { apiPluginCenter } from "../../../api/plugin-center";
import type { DeliverableKind } from "../../../lib/validations/deliverables";
import type { DeliverableIntentSelection } from "./AgentChatComposer";
import type { ChatMessage } from "./AgentChatStream";

const MIN_LEARN_INSIGHT_LEN = 3;
const CARRYOVER_RECENT_COUNT = 3;
const CARRYOVER_TEXT_MAX_CHARS = 180;
const DELIVERABLE_TITLE_MAX_CHARS = 64;
const LEARN_SLASH_CMD_RE = /^\/learn(?:\s+([\s\S]*))?$/i;
const UUID_PROJ_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface LearnToastState {
  tone: CowokToastTone;
  message: string;
}

function parseSlashLearnCommand(rawInput: string): { matched: true; insight: string } | { matched: false } {
  const match = LEARN_SLASH_CMD_RE.exec(rawInput.trim());
  if (!match) return { matched: false };
  return { matched: true, insight: (match[1] ?? "").trim() };
}

async function submitChatLearnProposal(opts: {
  projectId: string;
  insight: string;
  sourceTrigger: "chat_slash_learn" | "chat_cta";
  sourceEvidence?: string;
  t: (key: string, fallback: string, params?: Record<string, string>) => string;
}): Promise<LearnToastState> {
  const res = await apiPluginCenter.proposeLearnFromChat({
    projectId: opts.projectId, insight: opts.insight, sourceTrigger: opts.sourceTrigger, sourceEvidence: opts.sourceEvidence,
  });
  if (res.data.deduplicated) {
    return { tone: "info", message: opts.t("learnPropose.deduplicatedToast", "Similar lesson already proposed ({{cardId}}).", { cardId: res.data.cardId }) };
  }
  return { tone: "success", message: opts.t("learnPropose.proposedToast", "Proposed lesson card {{cardId}} for HUMAN_ONLY review.", { cardId: res.data.cardId }) };
}

async function executeLearnProposalRequest(opts: {
  projectId: string;
  insight: string;
  sourceTrigger: "chat_slash_learn" | "chat_cta";
  sourceEvidence?: string;
  setLearnBusy: (busy: boolean) => void;
  setLearnToast: (toast: LearnToastState) => void;
  t: (key: string, fallback: string, params?: Record<string, string>) => string;
}): Promise<void> {
  if (opts.insight.length < MIN_LEARN_INSIGHT_LEN) {
    opts.setLearnToast({ tone: "warning", message: opts.t("learnPropose.emptyInsightWarning", "Enter at least 3 characters to propose a lesson.") });
    return;
  }
  opts.setLearnBusy(true);
  try {
    opts.setLearnToast(await submitChatLearnProposal({
      projectId: opts.projectId, insight: opts.insight, sourceTrigger: opts.sourceTrigger, sourceEvidence: opts.sourceEvidence, t: opts.t,
    }));
  } catch (err) {
    opts.setLearnToast({ tone: "danger", message: err instanceof Error ? err.message : opts.t("learnPropose.proposeFailed", "Failed to propose lesson.") });
  } finally {
    opts.setLearnBusy(false);
  }
}

export function useChatLearnController(opts: {
  projectId?: string;
  inputValue: string;
  setInputValue: (val: string) => void;
  onBaseSend: () => void;
  t: (key: string, fallback: string, params?: Record<string, string>) => string;
}) {
  const [learnBusy, setLearnBusy] = useState(false);
  const [learnToast, setLearnToast] = useState<LearnToastState | null>(null);
  const resolvedProjectId = opts.projectId?.trim() || "";

  const triggerLearnProposal = (insight: string, sourceTrigger: "chat_slash_learn" | "chat_cta", sourceEvidence?: string) => {
    if (!resolvedProjectId) {
      setLearnToast({ tone: "warning", message: opts.t("learnPropose.missingProjectWarning", "Select or create a project before proposing a lesson.") });
      return Promise.resolve();
    }
    return executeLearnProposalRequest({ projectId: resolvedProjectId, insight, sourceTrigger, sourceEvidence, setLearnBusy, setLearnToast, t: opts.t });
  };

  const handleComposerSend = () => {
    const cmd = parseSlashLearnCommand(opts.inputValue);
    if (!cmd.matched) { opts.onBaseSend(); return; }
    opts.setInputValue("");
    triggerLearnProposal(cmd.insight, "chat_slash_learn", "chat_slash_learn:composer").catch(() => undefined);
  };

  return { learnBusy, learnToast, dismissToast: () => setLearnToast(null), triggerLearnProposal, handleComposerSend };
}

let latestStageElementFfId: string | null = null;
// @transient-algorithm browser UI active-element selection subscriber set
const stageElementListeners = new Set<() => void>();
let stageElementWindowBound = false;

function ensureStageElementEventBridge(): void {
  if (stageElementWindowBound || typeof window === "undefined") return;
  stageElementWindowBound = true;
  window.addEventListener("cowok:active-element-selected", (ev: Event) => {
    const nextId = (ev as CustomEvent<{ ffId?: string }>).detail?.ffId?.trim() || null;
    if (nextId !== latestStageElementFfId) {
      latestStageElementFfId = nextId;
      stageElementListeners.forEach((fn) => fn());
    }
  });
  window.addEventListener("cowok:active-element-cleared", () => {
    if (latestStageElementFfId !== null) {
      latestStageElementFfId = null;
      stageElementListeners.forEach((fn) => fn());
    }
  });
}

function subscribeStageElementFfId(listener: () => void): () => void {
  ensureStageElementEventBridge();
  stageElementListeners.add(listener);
  return () => { stageElementListeners.delete(listener); };
}

function clearGlobalStageElementFfId(): void {
  latestStageElementFfId = null;
  stageElementListeners.forEach((fn) => fn());
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("cowok:active-element-cleared"));
}

export function useStageElementFfIdBridge(
  activeElementFfId: string | null | undefined,
  onClearElementFfId?: () => void
) {
  const syncedFfId = useSyncExternalStore(subscribeStageElementFfId, () => latestStageElementFfId, () => null);
  return {
    resolvedElementFfId: activeElementFfId !== undefined ? activeElementFfId : syncedFfId,
    resolvedClearElementFfId: onClearElementFfId ?? clearGlobalStageElementFfId,
  };
}

function buildCarryoverSummaryText(messages: ChatMessage[]): string {
  const recent = messages.filter((m) => m.id !== "msg-1").slice(-CARRYOVER_RECENT_COUNT);
  if (recent.length === 0) return "";
  return recent.map((m) => `${m.sender === "human" ? "User" : "Agent"}: ${m.text.trim().slice(0, CARRYOVER_TEXT_MAX_CHARS)}`).join("\n");
}

function createDeliverableInCurrentSession(opts: {
  projectId?: string;
  activeSessionId?: string;
  kind: DeliverableKind;
  promptText: string;
}): void {
  if (!opts.projectId || !UUID_PROJ_RE.test(opts.projectId)) return;
  const titleFromPrompt = opts.promptText.trim().slice(0, DELIVERABLE_TITLE_MAX_CHARS) || `${opts.kind.toUpperCase()} Deliverable`;
  void apiDeliverables
    .createDeliverable(opts.projectId, { kind: opts.kind, title: titleFromPrompt, sessionMode: "current_session", sessionId: opts.activeSessionId })
    .then((res) => {
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("cowok:open-deliverable-tab", { detail: { projectId: opts.projectId, capsule: res.capsule } }));
      }
    })
    .catch(() => undefined);
}

export function useDeliverableIntentHandlers(opts: {
  projectId?: string;
  activeSessionId?: string;
  messages: ChatMessage[];
  inputValue: string;
  setInputValue: (val: string) => void;
  onCreateDeliverableSession?: (p: { kind: DeliverableKind; sessionMode: "new_clean" | "new_carryover"; carryoverSummary?: string; draftText?: string }) => void;
  onComposerSend: () => void;
}) {
  const [activeDeliverableIntent, setActiveDeliverableIntent] = useState<DeliverableKind | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onIntentEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<{ sessionId?: string; kind?: DeliverableKind }>).detail;
      if (!detail?.kind) return;
      if (detail.sessionId && opts.activeSessionId && detail.sessionId !== opts.activeSessionId) return;
      setActiveDeliverableIntent(detail.kind);
    };
    window.addEventListener("cowok:deliverable-intent-selected", onIntentEvent);
    return () => window.removeEventListener("cowok:deliverable-intent-selected", onIntentEvent);
  }, [opts.activeSessionId]);

  const handleSelectDeliverableIntent = (selection: DeliverableIntentSelection) => {
    if (selection.sessionMode === "current_session") { setActiveDeliverableIntent(selection.kind); return; }
    const carryoverSummary = selection.sessionMode === "new_carryover" ? buildCarryoverSummaryText(opts.messages) : undefined;
    const draftText = opts.inputValue.trim();
    if (draftText) opts.setInputValue("");
    setActiveDeliverableIntent(null);
    opts.onCreateDeliverableSession?.({ kind: selection.kind, sessionMode: selection.sessionMode, carryoverSummary, draftText });
  };

  const handleSendWithDeliverableIntent = () => {
    if (activeDeliverableIntent) {
      createDeliverableInCurrentSession({ projectId: opts.projectId, activeSessionId: opts.activeSessionId, kind: activeDeliverableIntent, promptText: opts.inputValue });
      setActiveDeliverableIntent(null);
    }
    opts.onComposerSend();
  };

  return { activeDeliverableIntent, setActiveDeliverableIntent, handleSelectDeliverableIntent, handleSendWithDeliverableIntent };
}
