// @story 04.4, 11.1
// @implements Wave 2 Live Bot-Fleet SSE Stream Hook & Reducer
import { useEffect, useRef, useState } from "react";
import { apiBotFleet, type BotFleetLiveEvent } from "@/api/bot-fleet";
import { sanitizeBotFleetSessionId } from "@/features/flow/utils/agent-chat-actions";
import type { LiveStreamState, LiveTraceStep } from "../components/ChatLiveActivityBlock";

const TOOL_FRIENDLY_LABELS: Record<string, string> = {
  cowok_project_context: "Đang đọc ngữ cảnh dự án...",
  cowok_userflow_graph: "Đang đồng bộ luồng người dùng...",
  cowok_screen_studio: "Đang cập nhật giao diện màn hình...",
  cowok_export_and_specs: "Đang lưu & đồng bộ đặc tả dự án...",
  cowok_write_spec: "Đang ghi đặc tả dự án...",
  cowok_spec_store: "Đang cập nhật đặc tả dự án...",
  cowok_discover: "Đang tra cứu công cụ & kỹ năng thiết kế...",
  cowok_brand_tokens: "Đang đồng bộ hệ thống màu & nhận diện...",
  cowok_design_systems: "Đang tra cứu thư viện Design System...",
};

function humanizeLiveFocusText(rawFocus?: string, toolName?: string): string | undefined {
  if (toolName && TOOL_FRIENDLY_LABELS[toolName]) {
    return TOOL_FRIENDLY_LABELS[toolName];
  }
  const trimmed = (rawFocus || "").trim();
  if (!trimmed) return undefined;
  const rawMatch = /(cowok_[a-z0-9_]+|de-[a-z0-9-]+)/i.exec(trimmed);
  if (rawMatch) {
    const mapped = TOOL_FRIENDLY_LABELS[rawMatch[1].toLowerCase()];
    return mapped || "Đang đồng bộ dữ liệu thiết kế...";
  }
  return trimmed;
}

function mergeUniqueSkills(prev: string[], incoming?: string[]): string[] {
  if (!incoming || incoming.length === 0) return prev;
  const next = new Set(prev);
  for (const sk of incoming) {
    if (sk.trim()) next.add(sk.trim());
  }
  return Array.from(next);
}

function isRawJsonLike(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.startsWith("{") || trimmed.startsWith("[");
}

function sanitizeStreamStepSummary(rawSummary?: string, toolName?: string, fallback?: string): string {
  const trimmed = (rawSummary || "").trim();
  if (trimmed && !isRawJsonLike(trimmed)) {
    return humanizeLiveFocusText(trimmed, toolName) || trimmed;
  }
  const cleanFallback = (fallback || "").trim();
  if (cleanFallback && !isRawJsonLike(cleanFallback)) {
    return cleanFallback;
  }
  return humanizeLiveFocusText(undefined, toolName) || "";
}

function updateStepsOnToolEnd(steps: LiveTraceStep[], ev: BotFleetLiveEvent): LiveTraceStep[] {
  const idx = [...steps].reverse().findIndex(
    (s) => s.status === "running" && (!ev.toolName || s.toolName === ev.toolName)
  );
  if (idx === -1) {
    return [
      ...steps,
      {
        id: `${ev.executionId}-end-${ev.timestampMs}-${steps.length}`,
        toolName: ev.toolName,
        summary: sanitizeStreamStepSummary(ev.summary, ev.toolName) || ev.toolName || "",
        status: "done",
        durationMs: ev.durationMs,
      },
    ];
  }
  const targetIdx = steps.length - 1 - idx;
  return steps.map((s, i) =>
    i === targetIdx
      ? {
          ...s,
          status: "done",
          summary: sanitizeStreamStepSummary(ev.summary, ev.toolName, s.summary),
          durationMs: ev.durationMs ?? s.durationMs,
        }
      : s
  );
}

export function reduceBotFleetStreamEvent(
  prev: LiveStreamState,
  ev: BotFleetLiveEvent
): LiveStreamState {
  const activatedSkills = mergeUniqueSkills(prev.activatedSkills, ev.activatedSkills);
  switch (ev.eventType) {
    case "turn.started":
      return {
        active: true,
        startedAtMs: prev.startedAtMs || ev.timestampMs || Date.now(),
        focusText: humanizeLiveFocusText(ev.focus, ev.toolName) || prev.focusText,
        activatedSkills,
        steps: [],
        streamingText: "",
        pendingPermissionCard: null,
      };
    case "focus.updated":
      return {
        ...prev,
        focusText: humanizeLiveFocusText(ev.focus, ev.toolName) || prev.focusText,
        activatedSkills,
      };
    case "step.tool_start": {
      const cleanSummary = sanitizeStreamStepSummary(ev.summary, ev.toolName, "Đang xử lý...");
      const nextStep: LiveTraceStep = {
        id: `${ev.executionId}-${ev.toolName || "tool"}-${ev.timestampMs}-${prev.steps.length}`,
        toolName: ev.toolName,
        summary: cleanSummary,
        status: "running",
      };
      return {
        ...prev,
        focusText: humanizeLiveFocusText(ev.focus || ev.summary, ev.toolName) || prev.focusText,
        activatedSkills,
        steps: [...prev.steps, nextStep],
      };
    }
    case "step.tool_end":
      return {
        ...prev,
        focusText: humanizeLiveFocusText(ev.focus, ev.toolName) || prev.focusText,
        activatedSkills,
        steps: updateStepsOnToolEnd(prev.steps, ev),
      };
    case "text.delta":
      return {
        ...prev,
        activatedSkills,
        streamingText: `${prev.streamingText}${ev.delta ?? ""}`,
      };
    case "permission.requested":
      return {
        ...prev,
        activatedSkills,
        pendingPermissionCard: ev.permissionCard ?? prev.pendingPermissionCard ?? null,
      };
    case "turn.completed":
      return {
        ...prev,
        activatedSkills,
        active: false,
        pendingPermissionCard: null,
      };
    default:
      return prev;
  }
}

export function useBotFleetLiveStream(params: {
  isProcessing: boolean;
  projectId?: string;
  activeSessionId?: string;
  onSteerInjectedRef: React.MutableRefObject<((steerIds: string[]) => void) | null>;
}): LiveStreamState | null {
  const { isProcessing, projectId, activeSessionId, onSteerInjectedRef } = params;
  const [streamByScope, setStreamByScope] = useState<Record<string, LiveStreamState>>({});
  const safeSid = sanitizeBotFleetSessionId(activeSessionId);
  const streamScope = `${projectId ?? ""}::${safeSid}`;

  useEffect(() => {
    if (!isProcessing) {
      setStreamByScope((prev) => {
        if (!(streamScope in prev)) return prev;
        const next = { ...prev };
        delete next[streamScope];
        return next;
      });
      return undefined;
    }
    setStreamByScope((prev) =>
      prev[streamScope]
        ? prev
        : {
            ...prev,
            [streamScope]: {
              active: true,
              startedAtMs: Date.now(),
              focusText: "",
              activatedSkills: [],
              steps: [],
              streamingText: "",
            },
          }
    );
    const controller = new AbortController();
    void apiBotFleet
      .streamSessionEvents({
        sessionId: safeSid,
        projectId: projectId ?? null,
        signal: controller.signal,
        onEvent: (ev) => {
          if (controller.signal.aborted) return;
          if (ev.eventType === "steer.injected" && ev.steerIds?.length) {
            onSteerInjectedRef.current?.(ev.steerIds);
          }
          setStreamByScope((prev) => {
            const existing = prev[streamScope];
            const nextState = existing
              ? reduceBotFleetStreamEvent(existing, ev)
              : {
                  active: ev.eventType !== "turn.completed",
                  startedAtMs: ev.timestampMs || Date.now(),
                  focusText: humanizeLiveFocusText(ev.focus, ev.toolName) || "",
                  activatedSkills: ev.activatedSkills ?? [],
                  steps: [],
                  streamingText: ev.delta ?? "",
                };
            return { ...prev, [streamScope]: nextState };
          });
        },
      })
      .catch(() => {
        /* SSE unavailable when daemon offline or mocked in unit tests */
      });

    return () => {
      controller.abort();
    };
  }, [isProcessing, projectId, safeSid, streamScope, onSteerInjectedRef]);

  return isProcessing ? (streamByScope[streamScope] ?? null) : null;
}
