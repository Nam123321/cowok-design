// @vitest-environment jsdom
// @story 19.2
// @implements Unit tests for JitPermissionCard, URL masking, round-group badge, Zod schema & AgentChatPanel integration
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  JitPermissionCard,
  maskTargetPreviewUrl,
} from "../../src/components/workbench/JitPermissionCard";
import {
  groupReactTraceByRound,
  ReactRoundGroupBadge,
} from "../../src/components/workbench/ChatStreamPrimitives";
import { AgentTraceSummaryRow } from "../../src/components/workbench/chat-stream/ChatStreamActions";
import { setGlobalLocale } from "../../src/hooks/useTranslation";
import {
  BotFleetPermissionDecisionRequestSchema,
  type JitPermissionCard as JitPermissionCardData,
} from "../../src/lib/validations/bot-fleet";
import { BotFleetLiveEventSchema } from "../../src/api/bot-fleet";
import { reduceBotFleetStreamEvent } from "../../src/pages/workbench/hooks/useBotFleetLiveStream";
import { AgentChatPanel } from "../../src/pages/workbench/components/AgentChatPanel";

const BASE_CARD: JitPermissionCardData = {
  requestId: "req-19-2-001",
  sessionId: "session-alpha",
  kind: "permission",
  title: "Allow external research",
  prompt: "Can I fetch release notes from this external URL once?",
  toolName: "cowok_web_research",
  targetPreview: "https://api.example.com/v1/notes?api_key=super-secret#section-2",
  options: [],
  createdAtMs: 1_735_000_000_000,
};

describe("STORY-19.2 JitPermissionCard & Parallel Round Helpers", () => {
  beforeEach(() => {
    setGlobalLocale("en-US");
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("masks URL query and fragment params and toggles Reveal/Hide", () => {
    const info = maskTargetPreviewUrl(BASE_CARD.targetPreview!);
    expect(info.hasHiddenPart).toBe(true);
    expect(info.domainLabel).toBe("api.example.com");
    expect(info.masked).toBe("https://api.example.com/v1/notes?•••");

    const fragOnly = maskTargetPreviewUrl("https://docs.example.com/guide#token=abc");
    expect(fragOnly.masked).toBe("https://docs.example.com/guide#•••");
    expect(fragOnly.hasHiddenPart).toBe(true);

    const onDecision = vi.fn().mockResolvedValue(undefined);
    render(<JitPermissionCard card={BASE_CARD} onDecision={onDecision} />);

    expect(screen.getByTestId("jit-permission-domain-pill").textContent).toBe("api.example.com");
    expect(screen.getByTestId("jit-permission-target-preview").textContent).toBe(
      "https://api.example.com/v1/notes?•••"
    );

    const revealBtn = screen.getByTestId("jit-permission-reveal-btn");
    fireEvent.click(revealBtn);
    expect(screen.getByTestId("jit-permission-target-preview").textContent).toBe(
      BASE_CARD.targetPreview
    );
    expect(revealBtn.textContent).toContain("Hide");

    fireEvent.click(revealBtn);
    expect(screen.getByTestId("jit-permission-target-preview").textContent).toBe(
      "https://api.example.com/v1/notes?•••"
    );
  });

  it("transitions Approve Once through pending -> submitting -> resolved and locks double-submit", async () => {
    let resolvePromise!: () => void;
    const onDecision = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolvePromise = resolve;
        })
    );

    render(<JitPermissionCard card={BASE_CARD} onDecision={onDecision} />);

    const approveBtn = screen.getByTestId("jit-permission-approve-btn") as HTMLButtonElement;
    const denyBtn = screen.getByTestId("jit-permission-deny-btn") as HTMLButtonElement;

    // Narrow drawer wrapping & >=36px tap targets (SIM-19.2-01)
    expect(screen.getByTestId("jit-permission-actions").style.flexWrap).toBe("wrap");
    expect(approveBtn.style.minHeight).toBe("36px");
    expect(denyBtn.style.minHeight).toBe("36px");

    fireEvent.click(approveBtn);
    expect(onDecision).toHaveBeenCalledTimes(1);
    expect(onDecision).toHaveBeenCalledWith({
      requestId: BASE_CARD.requestId,
      sessionId: BASE_CARD.sessionId,
      decision: "approve_once",
    });

    // Submitting locks buttons and displays spinner (SIM-19.2-02)
    expect(approveBtn.disabled).toBe(true);
    expect(denyBtn.disabled).toBe(true);
    expect(screen.getByTestId("jit-permission-spinner")).toBeTruthy();

    fireEvent.click(approveBtn);
    fireEvent.click(denyBtn);
    expect(onDecision).toHaveBeenCalledTimes(1);

    resolvePromise();
    await waitFor(() => {
      expect(screen.getByTestId("jit-permission-receipt")).toBeTruthy();
    });
    expect(screen.getByTestId("jit-permission-receipt").textContent).toContain("Approved once");
  });

  it("supports Deny and collapses to a compact receipt", async () => {
    const onDecision = vi.fn().mockResolvedValue(undefined);
    render(<JitPermissionCard card={BASE_CARD} onDecision={onDecision} />);

    fireEvent.click(screen.getByTestId("jit-permission-deny-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("jit-permission-receipt")).toBeTruthy();
    });
    expect(onDecision).toHaveBeenCalledWith({
      requestId: BASE_CARD.requestId,
      sessionId: BASE_CARD.sessionId,
      decision: "deny",
    });
    expect(screen.getByTestId("jit-permission-receipt").getAttribute("data-decision")).toBe("deny");
    expect(screen.getByTestId("jit-permission-receipt").textContent).toContain("Denied");
  });

  it("handles Custom Answer keyboard bindings: Enter submits non-empty, Esc collapses", async () => {
    const onDecision = vi.fn().mockResolvedValue(undefined);
    render(<JitPermissionCard card={BASE_CARD} onDecision={onDecision} />);

    fireEvent.click(screen.getByTestId("jit-permission-custom-toggle-btn"));
    const input = screen.getByTestId("jit-permission-custom-input") as HTMLInputElement;

    // Empty Enter must not submit
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onDecision).not.toHaveBeenCalled();

    // Esc collapses input
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByTestId("jit-permission-custom-input")).toBeNull();

    // Re-open, type, and submit via Enter
    fireEvent.click(screen.getByTestId("jit-permission-custom-toggle-btn"));
    const reopened = screen.getByTestId("jit-permission-custom-input") as HTMLInputElement;
    fireEvent.change(reopened, { target: { value: "  Use cached summary instead  " } });
    fireEvent.keyDown(reopened, { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByTestId("jit-permission-receipt")).toBeTruthy();
    });
    expect(onDecision).toHaveBeenCalledWith({
      requestId: BASE_CARD.requestId,
      sessionId: BASE_CARD.sessionId,
      decision: "custom",
      customAnswer: "Use cached summary instead",
    });
    expect(screen.getByTestId("jit-permission-receipt").textContent).toContain(
      "Use cached summary instead"
    );
  });

  it("renders clarification options and submits clicked option as custom answer", async () => {
    const clarificationCard: JitPermissionCardData = {
      ...BASE_CARD,
      requestId: "req-clarify-1",
      kind: "clarification",
      title: "Choose auth model",
      prompt: "Which login flow should we draft?",
      targetPreview: null,
      options: ["Magic link", "OAuth + SSO"],
    };
    const onDecision = vi.fn().mockResolvedValue(undefined);
    render(<JitPermissionCard card={clarificationCard} onDecision={onDecision} />);

    fireEvent.click(screen.getByTestId("jit-permission-option-1"));
    await waitFor(() => {
      expect(screen.getByTestId("jit-permission-receipt")).toBeTruthy();
    });
    expect(onDecision).toHaveBeenCalledWith({
      requestId: "req-clarify-1",
      sessionId: clarificationCard.sessionId,
      decision: "custom",
      customAnswer: "OAuth + SSO",
    });
  });

  it("renders muted read-only notice when cancelled and recovers on submission error", async () => {
    const onDecision = vi.fn().mockRejectedValueOnce(new Error("Network offline"));
    const { rerender } = render(<JitPermissionCard card={BASE_CARD} onDecision={onDecision} />);

    fireEvent.click(screen.getByTestId("jit-permission-approve-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("jit-permission-error").textContent).toContain("Network offline");
    });
    expect((screen.getByTestId("jit-permission-approve-btn") as HTMLButtonElement).disabled).toBe(
      false
    );

    rerender(<JitPermissionCard card={BASE_CARD} status="cancelled" onDecision={onDecision} />);
    expect(screen.getByTestId("jit-permission-cancelled").textContent).toContain(
      "Request cancelled"
    );
    expect(screen.queryByTestId("jit-permission-approve-btn")).toBeNull();
  });

  it("validates BotFleetPermissionDecisionRequestSchema strictly", () => {
    expect(
      BotFleetPermissionDecisionRequestSchema.safeParse({
        requestId: "r1",
        sessionId: "s1",
        decision: "approve_once",
      }).success
    ).toBe(true);

    expect(
      BotFleetPermissionDecisionRequestSchema.safeParse({
        requestId: "r1",
        sessionId: "s1",
        decision: "custom",
        customAnswer: "   ",
      }).success
    ).toBe(false);

    expect(
      BotFleetPermissionDecisionRequestSchema.safeParse({
        requestId: "r1",
        sessionId: "s1",
        decision: "custom",
        customAnswer: "Option A",
      }).success
    ).toBe(true);
  });

  it("groups parallel ReAct trace steps into round badges", () => {
    const groups = groupReactTraceByRound([
      { step: 1, phase: "thought", summary: "Plan read fan-out", durationMs: 50 },
      { step: 2, phase: "action", toolName: "read_a", summary: "A", durationMs: 100 },
      { step: 3, phase: "action", toolName: "read_b", summary: "B", durationMs: 120 },
      { step: 4, phase: "observation", summary: "Both done", durationMs: 10 },
      { step: 5, phase: "thought", summary: "Write result", durationMs: 40 },
      { step: 6, phase: "action", toolName: "write_c", summary: "C", durationMs: 200 },
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0].parallelCount).toBe(2);
    expect(groups[0].durationMs).toBe(280);
    expect(groups[1].parallelCount).toBe(1);
    expect(groups[1].durationMs).toBe(240);

    render(<ReactRoundGroupBadge group={groups[0]} />);
    expect(screen.getByTestId("react-round-badge-1").getAttribute("data-parallel")).toBe("true");
    expect(screen.getByTestId("react-round-badge-1").textContent).toContain("R1 · 2× parallel · 280ms");

    cleanup();
    render(
      <AgentTraceSummaryRow
        msgId="msg-19-2"
        reactTrace={[
          { step: 1, phase: "thought", summary: "Plan", durationMs: 20 },
          { step: 2, phase: "action", toolName: "read_a", summary: "A", durationMs: 30 },
          { step: 3, phase: "action", toolName: "read_b", summary: "B", durationMs: 40 },
        ]}
      />
    );
    fireEvent.click(screen.getByTestId("chat-trace-summary-msg-19-2"));
    expect(screen.getByTestId("react-round-badge-1").textContent).toContain("R1 · 2× parallel · 90ms");
  });

  it("renders optional pendingPermissionCard cleanly inside AgentChatPanel", () => {
    const onPermissionDecision = vi.fn().mockResolvedValue(undefined);
    render(
      <AgentChatPanel
        activeSessionId="session-alpha"
        isShortened={false}
        onToggleShorten={vi.fn()}
        width={360}
        pendingPermissionCard={BASE_CARD}
        onPermissionDecision={onPermissionDecision}
      />
    );
    expect(screen.getByTestId("jit-permission-card")).toBeTruthy();
    expect(screen.getByTestId("jit-permission-domain-pill").textContent).toBe("api.example.com");
  });

  it("preserves permissionCard in BotFleetLiveEventSchema and reduces permission.requested events", () => {
    const parsed = BotFleetLiveEventSchema.parse({
      eventType: "permission.requested",
      executionId: "exec-1",
      sessionId: "session-alpha",
      projectId: "proj-1",
      toolName: "cowok_ask_user",
      permissionCard: BASE_CARD,
      timestampMs: Date.now(),
    });
    expect(parsed.permissionCard?.requestId).toBe(BASE_CARD.requestId);

    const active = reduceBotFleetStreamEvent(
      {
        active: true,
        startedAtMs: 1,
        focusText: "",
        activatedSkills: [],
        steps: [],
        streamingText: "",
      },
      parsed
    );
    expect(active.pendingPermissionCard?.requestId).toBe(BASE_CARD.requestId);

    const cleared = reduceBotFleetStreamEvent(active, {
      eventType: "turn.completed",
      executionId: "exec-1",
      sessionId: "session-alpha",
      projectId: "proj-1",
      timestampMs: Date.now(),
    });
    expect(cleared.pendingPermissionCard).toBeNull();
  });
});
