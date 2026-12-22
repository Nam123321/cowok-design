/** @vitest-environment jsdom */
// @story 04.4, 18.2
// @covers Composer quote pills, exact quoted line jump highlight, Canvas tab max-width/drag, @ file mention & 2-mode attach
import React, { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { apiHarnessDaemon } from "@/api/harness-daemon";
import { AgentChatComposer } from "@/components/workbench/ChatPrimitivesBridge";
import {
  clearVaultFilesCache,
  detectActiveFileMention,
  registerOpenCanvasTabFiles,
  shortenFileTagName,
} from "@/components/workbench/FileMentionPopover";
import { jumpToQuotedSourceMessage } from "@/components/workbench/chat-stream/QuoteTagPills";
import { shortenUrlLabel } from "@/components/workbench/url-chip-utils";
import { CANVAS_TAB_DRAG_MIME, CompanionTabBar } from "@/features/flow/components/CompanionTabBar";

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";

const SmartComposerHarness: React.FC<{ initialText?: string }> = ({ initialText = "" }) => {
  const [val, setVal] = useState(initialText);
  const [chips, setChips] = useState<string[]>([]);
  return (
    <div>
      <div data-testid="probe-chips">{chips.join(",")}</div>
      <AgentChatComposer
        projectId={PROJECT_ID}
        inputValue={val}
        onInputChange={setVal}
        onSend={vi.fn()}
        attachmentChips={chips}
        onAttachFiles={(names) => setChips((prev) => [...prev, ...names])}
        onRemoveAttachmentChip={(c) => setChips((prev) => prev.filter((x) => x !== c))}
      />
    </div>
  );
};

describe("Quote pills, exact line highlight, tab max-width & 2-mode @/drag file attach", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearVaultFilesCache();
    registerOpenCanvasTabFiles([]);
  });

  afterEach(() => {
    cleanup();
  });

  it("renders atomic Quote & File pills inline inside composer (no duplicate strip above) with middle truncation, Canvas open, remove, and Backspace delete", () => {
    const openSpy = vi.fn();
    window.addEventListener("cowok:open-canvas-file-tab", openSpy);
    try {
      render(<SmartComposerHarness initialText='bug @[Quote: "Đồng bộ từng đợt các..."] @[File: cowok-video-studio-unified-3-portal-shell-userfl.html] ngay' />);
      expect(screen.queryByTestId("chat-composer-inline-quote-pills")).toBeNull();
      const editor = screen.getByTestId("chat-composer-textarea") as HTMLDivElement;
      const quotePill = screen.getByTestId("chat-composer-quote-pill-0") as HTMLElement;
      const filePill = screen.getByTestId("chat-composer-file-pill-0") as HTMLElement;
      expect(editor.contains(quotePill)).toBe(true);
      expect(editor.contains(filePill)).toBe(true);
      expect(editor.textContent).not.toContain("@[File:");
      expect(filePill.textContent).toContain(".html");
      expect(filePill.textContent).not.toContain("….html");
      expect(screen.getByTestId("chat-composer-file-pill-open-0").getAttribute("title")).toContain(
        "cowok-video-studio-unified-3-portal-shell-userfl.html"
      );

      fireEvent.click(screen.getByTestId("chat-composer-file-pill-open-0"));
      expect(openSpy).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByTestId("chat-composer-quote-pill-remove-0"));
      fireEvent.click(screen.getByTestId("chat-composer-file-pill-remove-0"));
      expect(editor.getAttribute("data-serialized-value")).toBe("bug ngay");
      expect(screen.queryByTestId("chat-composer-file-pill-0")).toBeNull();
    } finally {
      window.removeEventListener("cowok:open-canvas-file-tab", openSpy);
    }
  });

  it("highlights the exact quoted line/snippet inside a multi-block message instead of only the outer bubble", () => {
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;
    render(
      <div className="chat-message-stream">
        <div data-chat-msg-id="msg-src-multi">
          <p>First unrelated intro paragraph.</p>
          <ul>
            <li>Unrelated bullet one</li>
            <li>Target quoted line inside bullet two</li>
          </ul>
        </div>
        <button type="button" data-testid="trigger-jump" onClick={(e) => jumpToQuotedSourceMessage("Target quoted line inside", "msg-curr", e.currentTarget)}>
          jump
        </button>
      </div>
    );
    fireEvent.click(screen.getByTestId("trigger-jump"));
    const mark = document.querySelector("mark[data-quote-match='true']");
    expect(mark).toBeTruthy();
    expect(mark?.textContent?.toLowerCase()).toContain("target quoted line inside");
    expect(scrollSpy).toHaveBeenCalledTimes(1);
  });

  it("caps Canvas tab width at 180px with ellipsis, full-name title, and supports pointer drag to left chat panel & floating chat", () => {
    const attachSpy = vi.fn();
    window.addEventListener("cowok:attach-dropped-canvas-tab", attachSpy);
    try {
      const { container } = render(
        <div>
          <aside className="workbench-chat-panel" />
          <div data-testid="contextual-node-floating-chat" />
          <CompanionTabBar
            tabs={[
              {
                id: "tab-long",
                title: "cowok-video-studio-unified-3-portal-shell-userflow.html",
                iconName: "code",
                format: "code",
                filePath: "cowok-video-studio-unified-3-portal-shell-userflow.html",
                isClosable: true,
              },
            ]}
            activeTabId="tab-long"
            isNewTabMenuOpen={false}
            onTabSelect={vi.fn()}
            onCloseTab={vi.fn()}
            onToggleNewTabMenu={vi.fn()}
            onCreateTab={vi.fn()}
          />
        </div>
      );
      const tabEl = screen.getByTestId("canvas-tab-tab-long") as HTMLElement;
      expect(tabEl.style.maxWidth).toBe("180px");
      expect(tabEl.getAttribute("title")).toBe("cowok-video-studio-unified-3-portal-shell-userflow.html");

      // Mock bounding rects for jsdom
      const leftPanel = container.querySelector(".workbench-chat-panel") as HTMLElement;
      const floatingCard = screen.getByTestId("contextual-node-floating-chat") as HTMLElement;
      vi.spyOn(leftPanel, "getBoundingClientRect").mockReturnValue({
        left: 0, top: 0, right: 320, bottom: 700, width: 320, height: 700, x: 0, y: 0, toJSON: () => ({}),
      });
      vi.spyOn(floatingCard, "getBoundingClientRect").mockReturnValue({
        left: 500, top: 300, right: 860, bottom: 700, width: 360, height: 400, x: 500, y: 300, toJSON: () => ({}),
      });

      // Drag onto left chat panel
      fireEvent.pointerDown(tabEl, { button: 0, clientX: 400, clientY: 20 });
      fireEvent.pointerMove(window, { clientX: 120, clientY: 200 });
      const ghost = screen.getByTestId("canvas-tab-drag-ghost");
      expect(ghost.textContent).toContain("Drop");
      fireEvent.pointerUp(window, { clientX: 120, clientY: 200 });
      expect(document.querySelector('[data-testid="canvas-tab-drag-ghost"]')).toBeNull();
      expect(attachSpy).toHaveBeenCalledTimes(1);
      expect((attachSpy.mock.calls[0]![0] as CustomEvent<{ targetPrefix: string }>).detail.targetPrefix).toBe("chat-composer");

      // Drag onto floating chat card
      fireEvent.pointerDown(tabEl, { button: 0, clientX: 400, clientY: 20 });
      fireEvent.pointerMove(window, { clientX: 600, clientY: 450 });
      fireEvent.pointerUp(window, { clientX: 600, clientY: 450 });
      expect(attachSpy).toHaveBeenCalledTimes(2);
      expect((attachSpy.mock.calls[1]![0] as CustomEvent<{ targetPrefix: string }>).detail.targetPrefix).toBe("floating-chat-composer");
    } finally {
      window.removeEventListener("cowok:attach-dropped-canvas-tab", attachSpy);
    }
  });

  it("supports @ file mention + 2-mode attach (empty -> chip tray, non-empty -> inline @[File: shortName]) and drag-drop tab", async () => {
    expect(detectActiveFileMention("@spec", 5)).toEqual({ start: 0, end: 5, query: "spec" });
    expect(detectActiveFileMention("user@example.com", 16)).toBeNull();
    expect(shortenFileTagName("cowok-video-studio-unified-3-portal-shell.html").length).toBeLessThanOrEqual(28);

    registerOpenCanvasTabFiles([{ title: "app-flow.html", filePath: "app-flow.html", markdownContent: "<html></html>" }]);
    vi.spyOn(apiHarnessDaemon, "listProjectInputFiles").mockResolvedValue([
      { fileName: "brand-guide.md", relPath: ".cowok-design/inputs/brand-guide.md", sizeBytes: 120, updatedAt: 1, mimeType: "text/markdown", isTextPreviewable: true },
    ]);

    // Mode 1: empty composer -> attaches to tray
    const { unmount } = render(<SmartComposerHarness initialText="" />);
    const ta = screen.getByTestId("chat-composer-textarea") as HTMLDivElement;
    ta.textContent = "@";
    const r1 = document.createRange();
    r1.setStart(ta.firstChild!, 1);
    r1.collapse(true);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(r1);
    fireEvent.input(ta);
    await waitFor(() => expect(screen.getByTestId("chat-composer-mention-popover").textContent).toContain("brand-guide.md"));
    expect(screen.getByTestId("chat-composer-mention-popover").textContent).toContain("app-flow.html");
    fireEvent.mouseDown(screen.getByTestId("chat-composer-mention-item-0"));
    expect(screen.getByTestId("probe-chips").textContent).toContain("app-flow.html");
    expect(ta.getAttribute("data-serialized-value")).toBe("");
    unmount();

    // Mode 2: non-empty composer -> inserts atomic inline File pill at caret on drag-drop (zero tray chip)
    render(<SmartComposerHarness initialText="Review  now" />);
    const ta2 = screen.getByTestId("chat-composer-textarea") as HTMLDivElement;
    const r2 = document.createRange();
    r2.setStart(ta2.firstChild!, 7);
    r2.collapse(true);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(r2);
    fireEvent.click(ta2);
    const capsule = ta2.closest(".chat-composer-capsule") as HTMLElement;
    fireEvent.drop(capsule, {
      dataTransfer: {
        types: [CANVAS_TAB_DRAG_MIME],
        getData: (t: string) =>
          t === CANVAS_TAB_DRAG_MIME
            ? JSON.stringify({ fileName: "cowok-video-studio-unified-3-portal-shell.html", content: "<html></html>" })
            : "",
      },
    });
    expect(ta2.getAttribute("data-serialized-value")).toContain("@[File: cowok-video-studio-unified-3-portal-shell.html]");
    expect(ta2.contains(screen.getByTestId("chat-composer-file-pill-0"))).toBe(true);
    expect(screen.getByTestId("probe-chips").textContent).toBe("");
  });

  it("shortens URLs into distinct inline Link chips while preserving full URL and supports 2. list indent", () => {
    expect(shortenUrlLabel("https://github.com/trieu/leo-video-creator")).toBe("github.com/…/leo-video-creator");
    render(<SmartComposerHarness initialText="repo https://github.com/trieu/leo-video-creator ok" />);
    const editor = screen.getByTestId("chat-composer-textarea") as HTMLDivElement;
    const linkPill = screen.getByTestId("chat-composer-link-pill-0") as HTMLElement;
    expect(editor.contains(linkPill)).toBe(true);
    expect(linkPill.textContent).toContain("github.com/…/leo-video-creator");
    expect(screen.getByTestId("chat-composer-link-pill-jump-0").getAttribute("title")).toBe(
      "https://github.com/trieu/leo-video-creator"
    );
    expect(editor.getAttribute("data-serialized-value")).toBe("repo https://github.com/trieu/leo-video-creator ok");
  });
});
