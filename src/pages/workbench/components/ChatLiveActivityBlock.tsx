// @story 04.4, 11.1
import React, { useEffect, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { ChatMessageProse } from "../../../components/workbench/ChatMessageProse";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type { JitPermissionCard } from "../../../lib/validations/bot-fleet";

export interface LiveTraceStep {
  id: string;
  toolName?: string;
  summary: string;
  status: "running" | "done" | "error";
  durationMs?: number;
}

export interface LiveStreamState {
  active: boolean;
  startedAtMs: number;
  focusText: string;
  activatedSkills: string[];
  steps: LiveTraceStep[];
  streamingText: string;
  pendingPermissionCard?: JitPermissionCard | null;
}

const MS_PER_SECOND = 1000;
const TICK_INTERVAL_MS = 1000;
const WEIGHT_SEMIBOLD = 600;

export const ChatLiveActivityBlock: React.FC<{
  liveStream?: LiveStreamState | null;
}> = ({ liveStream }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const [expanded, setExpanded] = useState(true);
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!liveStream?.active) {
      setElapsedSec(0);
      return undefined;
    }
    const update = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - liveStream.startedAtMs) / MS_PER_SECOND)));
    };
    update();
    const timer = setInterval(update, TICK_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [liveStream?.active, liveStream?.startedAtMs]);

  if (!liveStream?.active) return null;

  const hasDetails = liveStream.activatedSkills.length > 0 || liveStream.steps.length > 0;
  const focusLabel = liveStream.focusText || t("chat.streamingDefaultFocus", "Agent đang phân tích và xử lý...");

  return (
    <div
      data-testid="chat-live-activity-block"
      style={{
        alignSelf: "stretch",
        width: "100%",
        padding: "4px 6px",
        boxSizing: "border-box",
        color: "var(--text-primary)",
        fontSize: "13px",
        lineHeight: 1.6,
        display: "flex",
        flexDirection: "column",
        gap: "6px",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
        <span
          aria-hidden="true"
          style={{
            width: "7px",
            height: "7px",
            borderRadius: "50%",
            backgroundColor: "var(--action-primary)",
            flexShrink: 0,
            boxShadow: "0 0 0 3px var(--bg-selected)",
          }}
        />
        <span style={{ fontSize: "12px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)", flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {focusLabel}
        </span>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: "10.5px", color: "var(--text-muted)", flexShrink: 0 }}>
          {`${formatNumber(elapsedSec)}s`}
        </span>
        {hasDetails && (
          <button
            type="button"
            data-testid="chat-live-activity-toggle"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            style={{ border: "none", background: "transparent", padding: "2px", color: "var(--text-muted)", cursor: "pointer", display: "inline-flex", alignItems: "center" }}
          >
            <BrandIcon name={expanded ? "chevron-down" : "chevron-right"} size={11} color="currentColor" />
          </button>
        )}
      </div>

      {expanded && hasDetails && (
        <div
          data-testid="chat-live-activity-steps"
          style={{
            padding: "6px 9px",
            borderRadius: "var(--radius-sm)",
            border: "1px solid var(--border-subtle)",
            backgroundColor: "var(--bg-subtle)",
            display: "flex",
            flexDirection: "column",
            gap: "5px",
            fontSize: "11px",
          }}
        >
          {liveStream.activatedSkills.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
              {liveStream.activatedSkills.map((sk) => (
                <span key={sk} style={{ padding: "1px 6px", borderRadius: "var(--radius-pill)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: "var(--text-secondary)", fontFamily: "var(--font-mono)", fontSize: "10px" }}>
                  {sk}
                </span>
              ))}
            </div>
          )}
          {liveStream.steps.map((step) => (
            <div key={step.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", color: "var(--text-secondary)" }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "5px", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                <BrandIcon
                  name={step.status === "done" ? "check" : "sparkles"}
                  size={10}
                  color={step.status === "done" ? "var(--state-success)" : "var(--action-primary)"}
                />
                {step.toolName && <code style={{ fontFamily: "var(--font-mono)", fontSize: "10px", color: "var(--text-primary)" }}>{step.toolName}</code>}
                <span>{step.summary}</span>
              </span>
              {step.durationMs !== undefined && (
                <span style={{ fontFamily: "var(--font-mono)", fontSize: "10px", color: "var(--text-muted)", flexShrink: 0 }}>
                  {`${formatNumber(step.durationMs)}ms`}
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {liveStream.streamingText.trim().length > 0 && (
        <div data-testid="chat-live-streaming-prose" style={{ paddingLeft: "2px", width: "100%" }}>
          <ChatMessageProse text={liveStream.streamingText} />
        </div>
      )}
    </div>
  );
};
