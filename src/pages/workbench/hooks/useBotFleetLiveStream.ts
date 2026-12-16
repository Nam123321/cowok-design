// @story 04.4, 11.1
// @implements Wave 2 Live Bot-Fleet SSE Stream Hook & Reducer
import { useEffect, useRef, useState } from "react";
import { apiBotFleet, type BotFleetLiveEvent } from "@/api/bot-fleet";
import { sanitizeBotFleetSessionId } from "@/features/flow/utils/agent-chat-actions";
import type { LiveStreamState, LiveTraceStep } from "../components/ChatLiveActivityBlock";

function mergeUniqueSkills(prev: string[], incoming?: string[]): string[] {
  if (!incoming || incoming.length === 0) return prev;
  const next = new Set(prev);
  for (const sk of incoming) {
    if (sk.trim()) next.add(sk.trim());
  }
  return Array.from(next);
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
        summary: ev.summary || ev.toolName || "",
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
          summary: ev.summary || s.summary,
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
        focusText: ev.focus || prev.focusText,
        activatedSkills,
        steps: [],
        streamingText: "",
      };
    case "focus.updated":
      return {
        ...prev,
        focusText: ev.focus || prev.focusText,
        activatedSkills,
      };
    case "step.tool_start": {
      const nextStep: LiveTraceStep = {
        id: `${ev.executionId}-${ev.toolName || "tool"}-${ev.timestampMs}-${prev.steps.length}`,
        toolName: ev.toolName,
        summary: ev.summary || ev.toolName || "",
        status: "running",
      };
      return {
        ...prev,
        focusText: ev.focus || ev.summary || prev.focusText,
        activatedSkills,
        steps: [...prev.steps, nextStep],
      };
    }
    case "step.tool_end":
      return {
        ...prev,
        focusText: ev.focus || prev.focusText,
        activatedSkills,
        steps: updateStepsOnToolEnd(prev.steps, ev),
      };
    case "text.delta":
      return {
        ...prev,
        activatedSkills,
        streamingText: `${prev.streamingText}${ev.delta ?? ""}`,
      };
    case "turn.completed":
      return {
        ...prev,
        activatedSkills,
        active: false,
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
  const [liveStream, setLiveStream] = useState<LiveStreamState | null>(null);
  const safeSid = sanitizeBotFleetSessionId(activeSessionId);

  useEffect(() => {
    if (!isProcessing) {
      setLiveStream(null);
      return undefined;
    }
    setLiveStream({
      active: true,
      startedAtMs: Date.now(),
      focusText: "",
      activatedSkills: [],
      steps: [],
      streamingText: "",
    });
    const controller = new AbortController();
    void apiBotFleet
      .streamSessionEvents({
        sessionId: safeSid,
        projectId: projectId ?? null,
        signal: controller.signal,
        onEvent: (ev) => {
          if (ev.eventType === "steer.injected" && ev.steerIds?.length) {
            onSteerInjectedRef.current?.(ev.steerIds);
          }
          setLiveStream((prev) =>
            prev
              ? reduceBotFleetStreamEvent(prev, ev)
              : {
                  active: ev.eventType !== "turn.completed",
                  startedAtMs: ev.timestampMs || Date.now(),
                  focusText: ev.focus || "",
                  activatedSkills: ev.activatedSkills ?? [],
                  steps: [],
                  streamingText: ev.delta ?? "",
                }
          );
        },
      })
      .catch(() => {
        /* SSE unavailable when daemon offline or mocked in unit tests */
      });

    return () => {
      controller.abort();
    };
  }, [isProcessing, projectId, safeSid, onSteerInjectedRef]);

  return liveStream;
}
