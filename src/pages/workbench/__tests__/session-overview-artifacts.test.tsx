/** @vitest-environment jsdom */
// @story 04.6, 17.9
// @covers Auto-surfacing Agent-generated HTML prototypes & artifacts in Session Overview with dedupe, preview & vault save
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { apiDeliverables } from "@/api/deliverables";
import * as cognitiveStudioApi from "@/api/cognitive-studio";
import { apiHarnessDaemon } from "@/api/harness-daemon";
import { ChatMessageProse } from "@/components/workbench/ChatMessageProse";
import { NonHtmlTabView } from "@/features/flow/components/CompanionNonHtmlTabView";
import { extractSessionChatArtifacts } from "@/features/flow/utils/chat-artifact-extractor";
import { sharedChatStore, toSessionChatKey } from "@/features/flow/store/shared-chat-sync";
import { SessionOverviewPanel } from "@/pages/workbench/components/SessionOverviewPanel";

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const SESSION_ID = "22222222-2222-4222-8222-222222222222";
const HTML_DOC = [
  "<!DOCTYPE html>",
  "<html><head><title>Cowok Video Studio &amp; Shell</title></head>",
  "<body><main><h1>Unified Shell</h1></main><script>alert(1)</script></body></html>",
].join("\n");

describe("Session chat artifact extraction & Overview surfacing", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(cognitiveStudioApi, "getHiddenSpecs").mockResolvedValue({
      ok: true,
      requestId: "r",
      data: { projectId: PROJECT_ID, specs: [] },
    });
    vi.spyOn(apiDeliverables, "listDeliverables").mockResolvedValue({ capsules: [] });
    vi.spyOn(apiHarnessDaemon, "listProjectInputFiles").mockResolvedValue([]);
  });

  it("extracts HTML title with decoded entities and deduplicates identical prototypes across messages", () => {
    const items = extractSessionChatArtifacts([
      { id: "m1", sender: "agent", text: `Here:\n\`\`\`html\n${HTML_DOC}\n\`\`\``, timestamp: "12:00", createdAtMs: 1000 },
      { id: "m2", sender: "agent", text: `Copy:\n\`\`\`html\n${HTML_DOC}\n\`\`\``, timestamp: "12:01", createdAtMs: 2000 },
      { id: "m3", sender: "human", text: `\`\`\`html\n<!DOCTYPE html><html><title>User</title><body>hi</body></html>\n\`\`\``, timestamp: "12:02", createdAtMs: 3000 },
      { id: "m4", sender: "agent", text: "```tool_call\n{\"tool\":\"cowok_project_context\",\"args\":{}}\n```", timestamp: "12:03", createdAtMs: 4000 },
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]!.title).toBe("Cowok Video Studio & Shell");
    expect(items[0]!.fileName).toBe("cowok-video-studio-shell.html");
    expect(items[0]!.kind).toBe("html");
  });

  it("lists HTML artifacts under Deliverables & Artifacts, previews sandboxed without scripts, and saves to project vault", async () => {
    const scopeKey = toSessionChatKey(PROJECT_ID, SESSION_ID);
    sharedChatStore.appendMessage(scopeKey, {
      id: "art-msg-1",
      sender: "agent",
      text: `Prototype ready:\n\`\`\`html\n${HTML_DOC}\n\`\`\``,
      timestamp: "12:05",
      createdAtMs: Date.now(),
    });
    const uploadSpy = vi.spyOn(apiHarnessDaemon, "uploadProjectInputFile").mockResolvedValue({
      fileName: "cowok-video-studio-shell.html",
      relPath: ".cowok-design/inputs/cowok-video-studio-shell.html",
      sizeBytes: HTML_DOC.length,
      sha256: "a".repeat(64),
    });
    const updatedSpy = vi.fn();
    window.addEventListener("cowok:project-inputs-updated", updatedSpy);
    try {
      render(
        <SessionOverviewPanel
          isOpen
          onClose={vi.fn()}
          projectId={PROJECT_ID}
          activeSessionId={SESSION_ID}
          attachmentChips={[]}
        />
      );
      const section = screen.getByTestId("overview-section-deliverables");
      expect(section.textContent).toContain("Cowok Video Studio & Shell");

      const openBtn = section.querySelector('[data-testid^="overview-artifact-open-"]') as HTMLButtonElement;
      fireEvent.click(openBtn);
      const iframe = screen.getByTestId("overview-artifact-preview-iframe") as HTMLIFrameElement;
      expect(iframe.getAttribute("sandbox")).toBe("");
      expect(iframe.getAttribute("srcdoc")).not.toContain("<script>");

      fireEvent.click(screen.getByTestId("overview-artifact-save-detail-btn"));
      await waitFor(() => expect(uploadSpy).toHaveBeenCalledTimes(1));
      expect(uploadSpy.mock.calls[0]![1].fileName).toBe("cowok-video-studio-shell.html");
      expect(updatedSpy).toHaveBeenCalled();
    } finally {
      window.removeEventListener("cowok:project-inputs-updated", updatedSpy);
    }
  });

  it("renders actual HTML content in Canvas tab (never ScreenConfig placeholder) and opens HTML prototypes from ChatMessageProse", () => {
    render(
      <NonHtmlTabView
        activeTab={{
          id: "tab-file-demo-html",
          title: "demo.html",
          iconName: "code",
          format: "code",
          filePath: "demo.html",
          isClosable: true,
          markdownContent: HTML_DOC,
        }}
        inlineCodeText='export const ScreenConfig = { screenId: "SCR-01" };'
      />
    );
    const iframe = screen.getByTestId("canvas-html-preview-iframe") as HTMLIFrameElement;
    expect(iframe.getAttribute("sandbox")).toBe("");
    expect(iframe.getAttribute("srcdoc")).toContain("Unified Shell");
    expect(iframe.getAttribute("srcdoc")).not.toContain("ScreenConfig");
    expect(iframe.getAttribute("srcdoc")).not.toContain("<script>");

    fireEvent.click(screen.getByTestId("canvas-html-mode-source"));
    expect(screen.getByTestId("non-html-code-pre").textContent).toContain("Unified Shell");
    expect(screen.getByTestId("non-html-code-pre").textContent).not.toContain("ScreenConfig");

    const openTabSpy = vi.fn();
    window.addEventListener("cowok:open-canvas-file-tab", openTabSpy);
    try {
      render(<ChatMessageProse text={`Prototype:\n\`\`\`html\n${HTML_DOC}\n\`\`\``} />);
      const btn = screen.getByTestId("chat-html-open-canvas-1");
      fireEvent.click(btn);
      expect(openTabSpy).toHaveBeenCalledTimes(1);
      const detail = (openTabSpy.mock.calls[0]![0] as CustomEvent<{ filePath?: string; markdownContent?: string }>).detail;
      expect(detail.filePath).toBe("cowok-video-studio-shell.html");
      expect(detail.markdownContent).toContain("Unified Shell");
    } finally {
      window.removeEventListener("cowok:open-canvas-file-tab", openTabSpy);
    }
  });

  it("rehydrates HTML tab content from sharedChatStore when persisted tab lacks markdownContent (never ScreenConfig)", () => {
    const scopeKey = toSessionChatKey(PROJECT_ID, SESSION_ID);
    sharedChatStore.appendMessage(scopeKey, {
      id: "rehydrate-msg-1",
      sender: "agent",
      text: `Saved:\n\`\`\`html\n${HTML_DOC}\n\`\`\``,
      timestamp: "12:10",
      createdAtMs: Date.now(),
    });
    render(
      <NonHtmlTabView
        projectId={PROJECT_ID}
        sessionId={SESSION_ID}
        activeTab={{
          id: "tab-file-cowok-video-studio-shell-html",
          title: "cowok-video-studio-shell.html",
          iconName: "code",
          format: "code",
          filePath: "cowok-video-studio-shell.html",
          isClosable: true,
        }}
        inlineCodeText='export const ScreenConfig = { screenId: "SCR-01" };'
      />
    );
    const iframe = screen.getByTestId("canvas-html-preview-iframe") as HTMLIFrameElement;
    expect(iframe.getAttribute("srcdoc")).toContain("Unified Shell");
    expect(iframe.getAttribute("srcdoc")).not.toContain("ScreenConfig");
  });
});
