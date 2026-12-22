// @vitest-environment jsdom
// @story 18.1
// @implements AC-03, AC-04, AC-09 (Frontend Recall Rewind + Cancel, Clickable Semantic @[Quote] Pills, Attachment Preservation & attachmentIds Passthrough)
import { render, fireEvent, screen, act, waitFor, cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiBotFleet } from "@/api/bot-fleet";
import { apiChatVault } from "@/api/chat-vault";
import { ChatStreamItem, type ChatMessage } from "@/components/workbench/ChatStreamPrimitives";
import {
  registerChatAttachmentId,
  getChatAttachmentIdsForChips,
  persistPastedChatFiles,
} from "@/features/chat-vault/chat-image-preview-store";
import { sharedChatStore } from "@/features/flow/store/shared-chat-sync";
import {
  composePromptWithAttachments,
  extractBotFleetReplyText,
  sendStandaloneBotFleetTurn,
} from "@/features/flow/utils/agent-chat-actions";
import {
  recallConversationMessage,
  stopActiveConversationTurn,
} from "@/pages/workbench/hooks/agent-chat-conversation-helpers";

describe("Story 18.1 Wave 1 continuity UX", () => {
  beforeEach(() => {
    sharedChatStore.clearAll();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("wires Recall end-to-end: cancels active execution, calls rewind API, deletes trailing turns, and restores composer prompt", async () => {
    const scopeKey = "proj-18-1::sess-r1";
    sharedChatStore.appendMessagesBatch(scopeKey, [
      { id: "msg-1", sender: "agent", text: "Welcome", timestamp: "09:00", createdAtMs: 1000 },
      { id: "msg-u1", sender: "human", text: "First prompt", timestamp: "09:01", createdAtMs: 2000 },
      { id: "msg-a1", sender: "agent", text: "First reply", timestamp: "09:02", createdAtMs: 3000 },
      { id: "msg-u2", sender: "human", text: "Second broken prompt", timestamp: "09:03", createdAtMs: 4000 },
      { id: "msg-a2", sender: "agent", text: "Trailing reply", timestamp: "09:04", createdAtMs: 5000 },
    ]);

    const cancelSpy = vi.spyOn(apiBotFleet, "cancelExecution").mockResolvedValue({
      ok: true,
      data: { cancelled: true, sessionId: "sess-r1", executionId: "exec-1", killedPgid: 1234 },
      requestId: "req-1",
    });
    const rewindSpy = vi.spyOn(apiChatVault, "rewindSession").mockResolvedValue({
      sessionId: "sess-r1",
      projectId: "proj-18-1",
      activeBranchEpoch: 2,
      deletedMessageCount: 2,
      supersededTurnCount: 2,
      recalledPrompt: "Second broken prompt (canonical)",
    });

    const controller = new AbortController();
    const abortRef = { current: new Map([[scopeKey, controller]]) };
    const stoppedRef = { current: new Map<string, boolean>() };
    const setProcessing = vi.fn();
    const setInputValue = vi.fn();
    const setVaultErr = vi.fn();

    await recallConversationMessage({
      message: { id: "msg-u2", text: "Second broken prompt" },
      sessionKey: scopeKey,
      activeSid: "sess-r1",
      projectId: "proj-18-1",
      abortBySessionRef: abortRef,
      stoppedManuallyBySessionRef: stoppedRef,
      setSessionProcessing: setProcessing,
      setInputValue,
      setChatVaultError: setVaultErr,
      t: (_k, f) => f,
      formatTime: () => "09:05",
    });

    expect(controller.signal.aborted).toBe(true);
    expect(cancelSpy).toHaveBeenCalledWith({ sessionId: "sess-r1", projectId: "proj-18-1" });
    expect(rewindSpy).toHaveBeenCalledWith("sess-r1", { targetMessageId: "msg-u2" });
    expect(setInputValue).toHaveBeenCalledWith("Second broken prompt (canonical)");
    expect(sharedChatStore.getMessages(scopeKey).map((m) => m.id)).toEqual([
      "msg-1",
      "msg-u1",
      "msg-a1",
    ]);
  });

  it("wires Stop button to cooperative backend /bot-fleet/cancel", () => {
    const cancelSpy = vi.spyOn(apiBotFleet, "cancelExecution").mockResolvedValue({
      ok: true,
      data: { cancelled: true, sessionId: "sess-stop", executionId: "exec-9", killedPgid: null },
      requestId: "req-stop",
    });
    const scopeKey = "standalone::sess-stop";
    const controller = new AbortController();
    const abortRef = { current: new Map([[scopeKey, controller]]) };
    stopActiveConversationTurn({
      abortBySessionRef: abortRef,
      setSessionProcessing: vi.fn(),
      sessionKey: scopeKey,
      activeSid: "sess-stop",
      t: (_k, f) => f,
      formatTime: () => "09:10",
    });
    expect(controller.signal.aborted).toBe(true);
    expect(cancelSpy).toHaveBeenCalledWith({ sessionId: "sess-stop", projectId: null });
  });

  it("renders @[Quote: ...] as a compact clickable semantic pill (<= 28 chars) that jumps & highlights the source message without toggling bubble expand", () => {
    const sourceMsg: ChatMessage = {
      id: "msg-src-1",
      sender: "agent",
      text: "Kiến trúc 3 Portal đã chốt gồm public-portal và studio-workspace.",
      timestamp: "09:00",
      createdAtMs: 1000,
    };
    const longQuote = "Kiến trúc 3 Portal đã chốt gồm public-portal và studio-workspace";
    const humanMsg: ChatMessage = {
      id: "msg-human-quote",
      sender: "human",
      text: `@[Quote: "${longQuote}"] Hãy kiểm tra lại luồng này giúp tôi.`,
      timestamp: "09:01",
      createdAtMs: 2000,
    };

    render(
      <div className="chat-message-stream">
        <ChatStreamItem msg={sourceMsg} />
        <ChatStreamItem msg={humanMsg} />
      </div>
    );

    const pill = screen.getByTestId("chat-quote-pill-0");
    expect(pill.textContent?.length).toBeLessThanOrEqual(28);
    expect(pill.getAttribute("title")).toContain(longQuote);

    const srcEl = document.querySelector<HTMLElement>('[data-chat-msg-id="msg-src-1"]')!;
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;

    act(() => {
      fireEvent.click(pill);
    });

    expect(scrollSpy).toHaveBeenCalledWith({ behavior: "smooth", block: "center" });
    expect(srcEl.querySelector("mark[data-quote-match='true']")).toBeTruthy();
    expect(srcEl.getAttribute("data-quote-highlighted")).toBe("true");
  });

  it("strips inline Markdown from @[Quote] pill labels and matches rendered source text with truncated prefixes", () => {
    const sourceMsg: ChatMessage = {
      id: "msg-src-md",
      sender: "agent",
      text: "**Đợt 2 — Dựng mới `client-review-portal`** (11 node cr-*).",
      timestamp: "09:00",
      createdAtMs: 1000,
    };
    const humanMsg: ChatMessage = {
      id: "msg-human-md-quote",
      sender: "human",
      text: '1. @[Quote: "*Đợt 2 — Dựng mới `cl…"] Hãy kiểm tra lại spec.',
      timestamp: "09:01",
      createdAtMs: 2000,
    };

    render(
      <div className="chat-message-stream">
        <ChatStreamItem msg={sourceMsg} />
        <ChatStreamItem msg={humanMsg} />
      </div>
    );

    const pill = screen.getByTestId("chat-quote-pill-0");
    expect(pill.textContent).not.toContain("*");
    expect(pill.textContent).not.toContain("`");
    expect(pill.textContent).toContain("Đợt 2 — Dựng mới");

    const srcEl = document.querySelector<HTMLElement>('[data-chat-msg-id="msg-src-md"]')!;
    srcEl.scrollIntoView = vi.fn();

    act(() => {
      fireEvent.click(pill);
    });

    expect(srcEl.getAttribute("data-quote-highlighted")).toBe("true");
  });

  it("preserves image + .md chips together and forwards CAS attachmentIds & nonVisionAttachmentWarning", async () => {
    const { compiledPrompt } = composePromptWithAttachments(
      "Review both attachments",
      ["@[File: wireframe.png]", "@[File: spec.md]"],
      {
        "@[File: wireframe.png]": "__COWOK_IMAGE_DATA_URL__:data:image/png;base64,AAA",
        "@[File: spec.md]": "# Architecture Spec\nThree portals",
      }
    );
    expect(compiledPrompt).toContain("@[File: wireframe.png]");
    expect(compiledPrompt).toContain("# Architecture Spec");

    vi.spyOn(apiChatVault, "uploadAttachment").mockResolvedValue({
      id: "att-vision-1",
      blobSha256: "a".repeat(64),
      sessionId: "sess-att",
      projectId: null,
      filename: "shot.png",
      fileExt: "png",
      mimeType: "image/png",
      byteSize: 64,
      storageRelpath: ".cowok-design/cas/" + "a".repeat(64),
      createdAt: Date.now(),
      replayed: false,
    });
    const fakeFile = new File(["png"], "shot.png", { type: "image/png" });
    persistPastedChatFiles({ files: [fakeFile], sessionId: "sess-att" });
    await waitFor(() => {
      expect(getChatAttachmentIdsForChips(["@[File: shot.png]"], undefined, "sess-att")).toEqual(["att-vision-1"]);
    });
    expect(getChatAttachmentIdsForChips(["@[File: shot.png]"], undefined, "sess-other")).toEqual([]);

    registerChatAttachmentId("board.png", "att-vision-2", "proj-v", "sess-a");
    expect(getChatAttachmentIdsForChips(["@[File: board.png]"], "proj-v", "sess-a")).toEqual(["att-vision-2"]);
    expect(getChatAttachmentIdsForChips(["@[File: board.png]"], "proj-v", "sess-b")).toEqual([]);

    const warnText = extractBotFleetReplyText({
      normalizedContent: "Please switch to Vision model.",
      nonVisionAttachmentWarning: "Local-only non-vision model cannot inspect board.png",
    });
    expect(warnText).toContain("Local-only non-vision model cannot inspect board.png");

    const execSpy = vi.spyOn(apiBotFleet, "execute").mockResolvedValue({
      ok: true,
      data: {
        executionId: "exec-att",
        mode: "byok",
        adapterId: null,
        providerId: "claude",
        modelId: "claude-sonnet-4-6",
        normalizedContent: "Inspected wireframe.",
        extractedJson: null,
        ansiSequencesStripped: 0,
        jsonBlocksExtracted: 0,
        svgViewboxesInjected: 0,
        cooldownApplied: false,
        failoverProviders: [],
        pgidReaped: false,
        timedOut: false,
        durationMs: 120,
        executedAt: Date.now(),
        nonVisionAttachmentWarning: null,
      },
      requestId: "req-att",
    });
    vi.spyOn(sharedChatStore, "persistAndAppend").mockResolvedValue(undefined as never);

    await sendStandaloneBotFleetTurn({
      sessionKey: "standalone::sess-att",
      activeSid: "sess-att",
      prompt: "Analyze screenshot",
      attachmentIds: ["att-vision-2"],
      portalKey: "studio-workspace",
      formatTime: () => "09:15",
      t: (_k, f) => f,
    });
    expect(execSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: "sess-att",
        attachmentIds: ["att-vision-2"],
        portalKey: "studio-workspace",
      }),
      expect.anything()
    );
  });
});
