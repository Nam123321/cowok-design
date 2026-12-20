// @story 04.1, 04.4, 18.2
// @implements Conversation turn fork & SDI clarification variant resolution helpers
import { apiHarnessDaemon } from "@/api/harness-daemon";
import { apiSdiEngine } from "@/api/sdi-engine";
import { apiVersionSnapshot } from "@/api/version-snapshot";
import { notifyProposalsChanged } from "@/features/proposals/utils/proposal-events";
import { emitSessionForked, sharedChatStore } from "../store/shared-chat-sync";
import { UUID_RE } from "./agent-chat-prompt";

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
