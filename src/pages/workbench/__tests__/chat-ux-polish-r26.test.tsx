// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { extractHumanMessageAttachments } from "@/components/workbench/chat-message-attachments";
import {
  formatShortInlineQuoteToken,
  handleComposerListKeyDown,
  insertTokenAtSelection,
} from "@/components/workbench/composer-list-helper";
import { ChatMessageProse } from "@/components/workbench/ChatMessageProse";
import { AgentChatComposer, ChatStreamItem } from "@/components/workbench/ChatPrimitivesBridge";
import { extractClipboardFiles } from "@/components/workbench/ChatComposerControls";
import { getChatImagePreview, registerChatImagePreview } from "@/features/chat-vault/chat-image-preview-store";
import { IMAGE_DATA_URL_SNIPPET_PREFIX } from "@/features/chat-vault/read-selected-chat-files";
import { composePromptWithAttachments } from "@/features/flow/utils/agent-chat-actions";
import { AgentChatStream } from "@/pages/workbench/components/AgentChatStream";
import { useWorkbenchAttachments } from "@/pages/workbench/hooks/useWorkbenchAttachments";
import { reduceBotFleetStreamEvent } from "@/pages/workbench/hooks/useBotFleetLiveStream";

describe("Chat UX Polish R26 (Items 1–7)", () => {
  beforeEach(() => {
    window.localStorage.setItem("cowok.locale", "vi");
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("Item 1: separates @[File: ...] and @[Folder: ...] into a chip strip above the user bubble", () => {
    const raw =
      "Hãy phân tích video studio giúp tôi.\n@[File: chatops-ai-video-studio-blueprint.md], @[Folder: Brand-guideline/ (4 files)]";
    const parsed = extractHumanMessageAttachments(raw);
    expect(parsed.attachments.map((a) => `${a.kind}:${a.label}`)).toEqual([
      "file:chatops-ai-video-studio-blueprint.md",
      "folder:Brand-guideline/ (4 files)",
    ]);
    expect(parsed.cleanBody).toBe("Hãy phân tích video studio giúp tôi.");

    const openListener = vi.fn();
    window.addEventListener("cowok:open-canvas-file-tab", openListener);
    try {
      render(
        <ChatStreamItem
          msg={{
            id: "msg-h-att",
            sender: "human",
            text: raw,
            timestamp: "10:00",
          }}
        />
      );
      const strip = screen.getByTestId("chat-human-attachments-row");
      const bubble = screen.getByTestId("chat-human-bubble");
      expect(strip).toBeTruthy();
      expect(bubble.textContent).toContain("Hãy phân tích video studio giúp tôi.");
      expect(bubble.textContent).not.toContain("@[File:");
      expect(bubble.textContent).not.toContain("@[Folder:");
      expect(Boolean(strip.compareDocumentPosition(bubble) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

      const chips = screen.getAllByTestId("chat-human-attachment-chip");
      expect(chips).toHaveLength(2);
      fireEvent.click(chips[0]);
      expect(openListener).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("cowok:open-canvas-file-tab", openListener);
    }
  });

  it("Item 2: inserts shortened inline @[Quote: ...] at composer cursor while keeping full text in compiledPrompt", () => {
    const longQuote = "khung chat và giọng nói tiếng Việt đa ngôn ngữ rất dài để rút gọn";
    const shortToken = formatShortInlineQuoteToken(longQuote);
    expect(shortToken.startsWith('@[Quote: "khung chat')).toBe(true);
    expect(shortToken.length).toBeLessThanOrEqual('@[Quote: ""]'.length + 22);

    const inserted = insertTokenAtSelection("Hãy sửa phần sau:", shortToken, 8, 8);
    expect(inserted.nextValue).toContain(`Hãy sửa ${shortToken} phần sau:`);

    const Harness: React.FC = () => {
      const [val, setVal] = React.useState("Chỉnh ");
      const att = useWorkbenchAttachments("proj-1", "sess-1");
      return (
        <div>
          <button type="button" data-testid="trigger-quote" onClick={() => att.handleAddQuoteChip(longQuote)}>
            Quote
          </button>
          <div data-testid="tray-count">{att.attachmentChips.length}</div>
          <div data-testid="compiled-probe">
            {composePromptWithAttachments(val, att.attachmentChips, att.attachmentSnippets).compiledPrompt}
          </div>
          <AgentChatComposer
            inputValue={val}
            onInputChange={setVal}
            onSend={vi.fn()}
            attachmentChips={att.attachmentChips}
            attachmentSnippets={att.attachmentSnippets}
          />
        </div>
      );
    };

    render(<Harness />);
    const ta = screen.getByTestId("chat-composer-textarea") as HTMLDivElement;
    ta.focus();
    const r = document.createRange();
    r.setStart(ta.firstChild!, 6);
    r.collapse(true);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(r);
    fireEvent.click(ta);
    fireEvent.click(screen.getByTestId("trigger-quote"));

    expect(screen.getByTestId("tray-count").textContent).toBe("0");
    expect(ta.getAttribute("data-serialized-value")).toContain(shortToken);
    expect(ta.contains(screen.getByTestId("chat-composer-quote-pill-0"))).toBe(true);
    expect(screen.getByTestId("compiled-probe").textContent).toContain(longQuote);
  });

  it("Item 3: handles Space auto-indent after 1., Shift+Enter next number 2., empty exit, and Enter send", () => {
    const spaceRes = handleComposerListKeyDown({
      value: "1.",
      selectionStart: 2,
      selectionEnd: 2,
      key: " ",
      shiftKey: false,
    });
    expect(spaceRes).toEqual({ nextValue: "  1. ", nextCaret: 5 });

    const shiftEnterRes = handleComposerListKeyDown({
      value: "  1. Giọng nói đa ngôn ngữ",
      selectionStart: 26,
      selectionEnd: 26,
      key: "Enter",
      shiftKey: true,
    });
    expect(shiftEnterRes).toEqual({
      nextValue: "  1. Giọng nói đa ngôn ngữ\n  2. ",
      nextCaret: 32,
    });

    const exitEmptyRes = handleComposerListKeyDown({
      value: "  1. A\n  2. ",
      selectionStart: 12,
      selectionEnd: 12,
      key: "Enter",
      shiftKey: true,
    });
    expect(exitEmptyRes).toEqual({ nextValue: "  1. A\n", nextCaret: 7 });

    const onSend = vi.fn();
    const onInputChange = vi.fn();
    render(
      <AgentChatComposer
        inputValue="  1. Mục 1"
        onInputChange={onInputChange}
        onSend={onSend}
        attachmentChips={[]}
      />
    );
    const ta = screen.getByTestId("chat-composer-textarea") as HTMLDivElement;
    const r = document.createRange();
    r.setStart(ta.firstChild!, "  1. Mục 1".length);
    r.collapse(true);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(r);
    fireEvent.keyDown(ta, { key: "Enter", shiftKey: true });
    expect(onInputChange).toHaveBeenCalledWith("  1. Mục 1\n  2. ");
    expect(onSend).not.toHaveBeenCalled();

    fireEvent.keyDown(ta, { key: "Enter", shiftKey: false });
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("Item 4: pins stream scroll when growing to 168px and performs zero height writes once at 168px max-height", () => {
    const { rerender } = render(
      <aside className="workbench-chat-panel">
        <div className="chat-message-stream" data-testid="test-stream-sibling" />
        <AgentChatComposer inputValue="a" onInputChange={vi.fn()} onSend={vi.fn()} attachmentChips={[]} />
      </aside>
    );
    const ta = screen.getByTestId("chat-composer-textarea") as HTMLTextAreaElement;
    const stream = screen.getByTestId("test-stream-sibling");
    Object.defineProperty(stream, "scrollHeight", { configurable: true, get: () => 1200 });
    Object.defineProperty(stream, "clientHeight", { configurable: true, get: () => 400 });
    stream.scrollTop = 795;

    const assignedHeights: string[] = [];
    let currentHeight = "22px";
    Object.defineProperty(ta.style, "height", {
      configurable: true,
      get: () => currentHeight,
      set: (v: string) => {
        assignedHeights.push(v);
        currentHeight = v;
      },
    });
    Object.defineProperty(ta, "scrollHeight", { configurable: true, get: () => 240 });

    rerender(
      <aside className="workbench-chat-panel">
        <div className="chat-message-stream" data-testid="test-stream-sibling" />
        <AgentChatComposer
          inputValue={"Very long text\n".repeat(14)}
          onInputChange={vi.fn()}
          onSend={vi.fn()}
          attachmentChips={[]}
        />
      </aside>
    );
    expect(assignedHeights).toEqual(["168px"]);
    expect(assignedHeights).not.toContain("0px");
    expect(stream.scrollTop).toBe(1200);

    // Further typing once already at 168px max-height must emit zero height writes
    assignedHeights.length = 0;
    rerender(
      <aside className="workbench-chat-panel">
        <div className="chat-message-stream" data-testid="test-stream-sibling" />
        <AgentChatComposer
          inputValue={"Very long text\n".repeat(16)}
          onInputChange={vi.fn()}
          onSend={vi.fn()}
          attachmentChips={[]}
        />
      </aside>
    );
    expect(assignedHeights).toEqual([]);
  });

  it("Item 5: expands/collapses long user bubbles on bubble click or See less, anchors scroll, and shows hover icon actions", () => {
    const longBody = Array.from({ length: 12 }, (_, i) => `${i + 1}. Dòng nội dung dài chi tiết yêu cầu số ${i + 1} cho dự án studio.`).join("\n");
    const { container } = render(
      <div className="chat-message-stream" data-testid="test-human-scroll-host">
        <ChatStreamItem
          msg={{
            id: "msg-long-u",
            sender: "human",
            text: longBody,
            timestamp: "10:05",
          }}
          onRecallMessage={vi.fn()}
        />
      </div>
    );
    const streamHost = screen.getByTestId("test-human-scroll-host");
    streamHost.scrollTop = 500;
    streamHost.getBoundingClientRect = () => ({ top: 100, bottom: 500, left: 0, right: 400, width: 400, height: 400, x: 0, y: 100, toJSON: () => ({}) });
    const msgWrapper = container.querySelector('[data-chat-msg-id="msg-long-u"]') as HTMLElement;
    msgWrapper.getBoundingClientRect = () => ({ top: -180, bottom: 420, left: 0, right: 400, width: 400, height: 600, x: 0, y: -180, toJSON: () => ({}) });

    const bubble = screen.getByTestId("chat-human-bubble");
    const body = screen.getByTestId("chat-human-bubble-body-msg-long-u");
    const toggle = screen.getByTestId("chat-human-expand-toggle-msg-long-u");
    expect(body.style.maxHeight).toBe("180px");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toContain("Xem thêm");

    // Hover reveals icon-only actions with tooltips (no text labels)
    const actionsStrip = screen.getByTestId("chat-human-actions-msg-long-u");
    expect(actionsStrip.getAttribute("data-visible")).toBe("false");
    fireEvent.mouseEnter(msgWrapper);
    expect(actionsStrip.getAttribute("data-visible")).toBe("true");
    const recallBtn = screen.getByTestId("chat-recall-msg-btn-msg-long-u");
    expect(recallBtn.getAttribute("title")).toBe("Thu hồi để sửa");
    expect(recallBtn.textContent).toBe("");

    // Clicking directly on bubble expands it
    fireEvent.click(bubble);
    expect(body.style.maxHeight).toBe("");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.textContent).toContain("Thu gọn");

    // Clicking See less collapses reliably and anchors scrollTop calmly in view
    fireEvent.click(toggle);
    expect(body.style.maxHeight).toBe("180px");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(streamHost.scrollTop).toBe(208);
  });

  it("Item 6: collapses legacy raw tool JSON dumps in ChatMessageProse and humanizes live stream focus labels", () => {
    const rawFallbackMsg = [
      "Tôi đã thực thi đồng bộ công cụ workspace cho dự án:",
      '- **cowok_project_context**: {"nodeCount":117,"projectId":"1564be97-175c-40e6-b08d-9cf606dc9d51"}',
      '- **cowok_userflow_graph**: {"code":"INVALID_PORTAL_KEY","message":"Invalid portalKey"}',
      "",
      "Hãy cho tôi biết bước tiếp theo bạn muốn triển khai chi tiết nhé.",
    ].join("\n");

    render(<ChatMessageProse text={rawFallbackMsg} />);
    const drawer = screen.getByTestId("chat-tech-details-card");
    const prose = screen.getByTestId("chat-message-prose");
    expect(drawer).toBeTruthy();
    expect(prose.textContent).not.toContain("INVALID_PORTAL_KEY");
    expect(prose.textContent).toContain("Tôi đã hoàn tất kiểm tra và đồng bộ dữ liệu không gian làm việc cho dự án.");

    const nextLive = reduceBotFleetStreamEvent(
      { active: true, startedAtMs: 1, focusText: "", activatedSkills: [], steps: [], streamingText: "" },
      {
        projectId: "proj-1",
        eventType: "step.tool_start",
        executionId: "ex-1",
        sessionId: "s-1",
        toolName: "cowok_project_context",
        focus: "Đang chạy cowok_project_context...",
        summary: "Đang chạy cowok_project_context...",
        timestampMs: 2,
      }
    );
    expect(nextLive.focusText).toBe("Đang đọc ngữ cảnh dự án...");
    expect(nextLive.focusText).not.toContain("cowok_project_context");
  });

  it("Item 7: auto-hides floating nav dock at rest, reveals on user scroll/wheel, and hides again after idle timeout", () => {
    vi.useFakeTimers();
    render(
      <AgentChatStream
        messages={[
          { id: "msg-1", sender: "agent", text: "Hi", timestamp: "10:00" },
          { id: "msg-h1", sender: "human", text: "Prompt", timestamp: "10:01" },
        ]}
        showScrollBottom={true}
        onScrollMessages={vi.fn()}
        onScrollToBottom={vi.fn()}
        messagesEndRef={React.createRef<HTMLDivElement>()}
      />
    );

    expect(screen.queryByTestId("chat-floating-nav-dock")).toBeNull();
    const stream = screen.getByTestId("chat-message-stream");
    fireEvent.scroll(stream);
    expect(screen.getByTestId("chat-floating-nav-dock")).toBeTruthy();

    // Keep open while hovered
    fireEvent.mouseEnter(screen.getByTestId("chat-floating-nav-dock"));
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.getByTestId("chat-floating-nav-dock")).toBeTruthy();

    // Leave + wait for short timer (<1s) -> auto-hides promptly
    fireEvent.mouseLeave(screen.getByTestId("chat-floating-nav-dock"));
    fireEvent.scroll(stream);
    act(() => {
      vi.advanceTimersByTime(950);
    });
    expect(screen.queryByTestId("chat-floating-nav-dock")).toBeNull();
  });

  it("Item 8: renders image thumbnail preview on pasted clipboard image in Composer and above sent Human bubble", () => {
    const sampleDataUrl = "data:image/png;base64,iVBORw0KGgo=";
    const chip = "@[File: pasted-shot.png]";
    const snippets = { [chip]: `${IMAGE_DATA_URL_SNIPPET_PREFIX}${sampleDataUrl}` };
    registerChatImagePreview("pasted-shot.png", sampleDataUrl, "proj-img-1");

    const onPasteBinaryFiles = vi.fn();
    render(
      <div>
        <AgentChatComposer
          projectId="proj-img-1"
          inputValue=""
          onInputChange={vi.fn()}
          onSend={vi.fn()}
          attachmentChips={[chip]}
          attachmentSnippets={snippets}
          onPasteBinaryFiles={onPasteBinaryFiles}
        />
        <ChatStreamItem
          projectId="proj-img-1"
          msg={{
            id: "m-img-1",
            sender: "human",
            text: `Kiểm tra layout\n${chip}`,
            timestamp: "10:00",
            createdAtMs: Date.now(),
          }}
        />
      </div>
    );

    const composerImg = screen.getByTestId("chat-composer-image-preview-0") as HTMLImageElement;
    expect(composerImg.src).toBe(sampleDataUrl);
    const streamImg = screen.getByTestId("chat-human-attachment-image") as HTMLImageElement;
    expect(streamImg.src).toBe(sampleDataUrl);

    // Pasting via clipboardData.items (empty files array) is also captured
    const ta = screen.getByTestId("chat-composer-textarea");
    const pngFile = new File(["png"], "screen.png", { type: "image/png" });
    fireEvent.paste(ta, {
      clipboardData: {
        files: [],
        items: [{ kind: "file", getAsFile: () => pngFile }],
      },
    });
    expect(onPasteBinaryFiles).toHaveBeenCalledTimes(1);
    expect(onPasteBinaryFiles.mock.calls[0]![0][0].name).toBe("screen.png");
  });

  it("Item 9: renders clickable node chips in ChatMessageProse that jump to DAG and HTML", () => {
    const onFocusNode = vi.fn();
    const dagEvents: Array<{ nodeId?: string; targetZoom?: number }> = [];
    const onFocusEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<{ nodeId?: string; targetZoom?: number }>).detail;
      if (detail?.nodeId) dagEvents.push(detail);
    };
    window.addEventListener("cowok:focus-dag-node", onFocusEvent);
    try {
      const { rerender } = render(
        <ChatMessageProse
          text="Đang xử lý `ws-brand-kit`, và `ws-rbac-policy-modal` cho portal `studio-workspace`."
          availableNodes={[
            { id: "node-brand-1", screenKey: "ws-brand-kit", title: "Brand Kit" },
            { id: "node-rbac-2", screenKey: "ws-rbac-policy-modal", title: "RBAC Policy" },
          ]}
          onFocusNode={onFocusNode}
        />
      );

      const brandBtn = screen.getByTestId("chat-node-link-ws-brand-kit");
      fireEvent.click(brandBtn);
      expect(onFocusNode).toHaveBeenCalledWith("node-brand-1");
      expect(dagEvents).toEqual([]);

      rerender(
        <ChatMessageProse
          text="Mở trực tiếp `ws-rbac-policy-modal`."
          availableNodes={[
            { id: "node-brand-1", screenKey: "ws-brand-kit", title: "Brand Kit" },
            { id: "node-rbac-2", screenKey: "ws-rbac-policy-modal", title: "RBAC Policy" },
          ]}
        />
      );
      const rbacBtn = screen.getByTestId("chat-node-link-ws-rbac-policy-modal");
      fireEvent.click(rbacBtn);
      expect(dagEvents).toEqual([{ nodeId: "node-rbac-2", targetZoom: 1 }]);
    } finally {
      window.removeEventListener("cowok:focus-dag-node", onFocusEvent);
    }
  });

  it("isolates chat image preview cache per project and normalizes/deduplicates clipboard files", () => {
    const dataA = "data:image/png;base64,AAAA";
    registerChatImagePreview("screenshot.png", dataA, "proj-a");
    expect(getChatImagePreview("screenshot.png", "proj-a")).toBe(dataA);
    expect(getChatImagePreview("screenshot.png", "proj-b")).toBeNull();

    const dupShot = new File(["a"], "screenshot.png", { type: "image/png" });
    const blobImg = new File(["b"], "blob", { type: "image/webp" });
    const svgBad = new File(["<svg/>"], "bad.svg", { type: "image/svg+xml" });
    const out = extractClipboardFiles(
      {
        files: [dupShot, blobImg, svgBad] as unknown as FileList,
        items: [] as unknown as DataTransferItemList,
      } as DataTransfer,
      ["@[File: screenshot.png]"]
    );
    expect(out).toHaveLength(2);
    expect(out[0]!.name).toMatch(/^screenshot-\d+-1\.png$/);
    expect(out[1]!.name).toMatch(/^pasted-image-\d+-2\.webp$/);
  });

  it("Item 10: preserves sequential 1/2/3 across intervening bullets, renders 2.1/2.2/2.3 under section 2, and renders inline code inside bold", () => {
    const interruptedMd = [
      "1. **Cổng `public-portal`:**",
      "- Wireframe HTML: 11/11.",
      "1. **Cổng `admin-portal`:**",
      "- Trong phiên: 0 node.",
      "1. **Nhóm `default`:**",
      "- Còn 16 màn hình.",
    ].join("\n");

    const { container, rerender } = render(<ChatMessageProse text={interruptedMd} />);
    const olValues = Array.from(container.querySelectorAll("ol")).map((ol) => Number(ol.getAttribute("start") || "1"));
    expect(olValues).toEqual([1, 2, 3]);
    expect(container.textContent).not.toContain("`");
    expect(container.querySelectorAll("strong code").length).toBe(3);

    const nestedMd = [
      "### 2. Các cổng khác cần đối chiếu",
      "1. **Cổng `public-portal`:**",
      "- Wireframe HTML: 11/11.",
      "1. **Cổng `admin-portal`:**",
      "- Node DAG: 0.",
      "1. **Nhóm `default`:**",
      "- Legacy screens: 16.",
    ].join("\n");
    rerender(<ChatMessageProse text={nestedMd} />);
    const hierLabels = Array.from(container.querySelectorAll('[data-testid="chat-prose-hier-item"] > span:first-child')).map((s) => s.textContent);
    expect(hierLabels).toEqual(["2.1", "2.2", "2.3"]);

    // Narrative paragraph resets activeSectionNum so subsequent list starts at 1, 2 cleanly, and blank-separated lists reset to 1, 2
    const resetMd = [
      "### 2. Phần cũ",
      "1. Mục A",
      "",
      "Đoạn văn chuyển sang phần mới.",
      "",
      "1. Việc một",
      "2. Việc hai",
      "",
      "1. Việc ba",
      "2. Việc bốn",
    ].join("\n");
    rerender(<ChatMessageProse text={resetMd} />);
    const resetOls = Array.from(container.querySelectorAll("ol > li")).map((li) => li.getAttribute("value"));
    expect(resetOls).toEqual(["1", "2", "1", "2"]);
  });
});
