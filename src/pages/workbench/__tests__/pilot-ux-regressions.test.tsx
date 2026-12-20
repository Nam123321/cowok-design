// @vitest-environment jsdom
import React from "react";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DecisionModeSelector } from "../../../features/chat-vault/DecisionEngineSubPanels";
import { OnboardingStepsContent } from "../components/OnboardingStepsContent";
import { CHAT_MIN_WIDTH } from "../constants";
import { AgentChatStream } from "../components/AgentChatStream";
import { AgentChatComposer } from "../../../components/workbench/ChatPrimitivesBridge";
import { ChatQueueTray } from "../components/ChatQueueTray";
import { ChatHitlQuestionTray, extractActiveHitlQuestion } from "../components/ChatHitlQuestionTray";
import { AgentChatHeader, LeftChatScopeChips } from "../components/AgentChatPanelRail";
import { DagRadarMinimap } from "../../../features/flow/components/DagRadarMinimap";
import { DagSvgEdges } from "../../../features/flow/components/DagSvgEdges";
import { extractFixturePreviewHtml, resolveAvailableSubStates } from "../../../features/flow/hooks/usePreviewFixtureHtml";
import { formatRelativeChatTime } from "../../../utils/formatRelativeChatTime";
import { dispatchNodeExecutionToDaemon } from "../../../features/flow/hooks/dispatchNodeExecution";
import { apiBotFleet } from "../../../api/bot-fleet";
import { apiChangeProposal } from "../../../api/change-proposal";
import { apiFlowExecution } from "../../../api/flow-execution";
import { apiSdiEngine } from "../../../api/sdi-engine";
import { useChatBookmarks } from "../hooks/useChatBookmarks";
import { useWorkbenchSplitter } from "../hooks/useWorkbenchSplitter";
import { LaunchpadPrdPanel } from "../../../features/flow/components/LaunchpadPanels";
import { applyLaunchpadMaterialToProject } from "../../../features/flow/utils/companion-canvas-actions";
import { apiHarnessDaemon } from "../../../api/harness-daemon";
import { WorkbenchTopNav } from "../components/WorkbenchTopNav";
import { SessionOverviewPanel } from "../components/SessionOverviewPanel";
import { SpecHierarchyTree } from "../../../features/brand-studio/SpecHierarchyTree";
import * as cognitiveStudioApi from "../../../api/cognitive-studio";
import { apiDeliverables } from "../../../api/deliverables";
import { sharedChatStore } from "../../../features/flow/store/shared-chat-sync";
import { CompanionTabBar } from "../../../features/flow/components/CompanionTabBar";
import { NonHtmlTabView } from "../../../features/flow/components/CompanionNonHtmlTabView";
import { DEFAULT_TABS } from "../../../features/flow/components/companion-canvas-data";
import { useWorkbenchAttachments } from "../hooks/useWorkbenchAttachments";
import { ViewportSwitcherControl } from "../../../features/flow/components/HtmlPreviewSlideControls";
import { SubStateSwitcher } from "../../../features/flow/components/ToolbarStateControls";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Pilot UX & Dogfooding Regressions", () => {
  it("shows equal peer availability badges in Decision Engine without #1/#2 default ordering", () => {
    render(
      <DecisionModeSelector
        compact={false}
        selectedOption="local_only"
        typesafeAvailable={false}
        googleAvailable={true}
        onChooseLocalOnly={vi.fn()}
        onChooseModel={vi.fn()}
      />
    );

    const text = document.body.textContent ?? "";
    expect(text).not.toContain("Mặc định #1");
    expect(text).not.toContain("Mặc định #2");
    expect(screen.getByTestId("decision-model-typesafe-btn").textContent).toContain("Cần khóa API");
    expect(screen.getByTestId("decision-model-google-btn").textContent).toContain("Sẵn sàng");
  });

  it("renders Onboarding Step 4 real asset counts (23 Lessons / 24 Skills) separated from opt-in addons", () => {
    render(
      <OnboardingStepsContent
        currentStep={4}
        loadingDoctor={false}
        cliItems={[]}
        selectedCli=""
        onSelectCli={vi.fn()}
        onRefreshDoctor={vi.fn()}
        workspaceMode="sandboxed"
        onChangeWorkspaceMode={vi.fn()}
        storageMode="vault_0600"
        onChangeStorageMode={vi.fn()}
        permissionLevel="auto_sandbox"
        onChangePermissionLevel={vi.fn()}
        selectedOptionalPacks={["react-three-fiber-3d", "auto-install-host-mcp"]}
        onToggleOptionalPack={vi.fn()}
      />
    );

    const eco = screen.getByTestId("onboarding-optional-ecosystem-repos");
    expect(eco.textContent).toContain("23 Lessons");
    expect(eco.textContent).toContain("24 Skills");
    expect(eco.textContent).toContain("301 Awesome-RE");
    expect(eco.textContent).toContain("Sân khấu 3D React Three Fiber");
    expect(eco.textContent).toContain("pmndrs/react-three-fiber");
  });

  it("enforces CHAT_MIN_WIDTH >= 340 and centers the floating minimalist scroll-bottom dock", () => {
    expect(CHAT_MIN_WIDTH).toBeGreaterThanOrEqual(340);
    render(
      <AgentChatStream
        messages={[]}
        showScrollBottom={true}
        onScrollMessages={vi.fn()}
        onScrollToBottom={vi.fn()}
        messagesEndRef={React.createRef<HTMLDivElement>()}
      />
    );
    expect(screen.queryByTestId("chat-floating-nav-dock")).toBeNull();
    fireEvent.scroll(screen.getByTestId("chat-message-stream"));
    const dock = screen.getByTestId("chat-floating-nav-dock");
    expect(dock.style.position).toBe("absolute");
    expect(dock.style.left).toBe("50%");
    expect(dock.style.transform).toBe("translateX(-50%)");
    expect(dock.style.bottom).toBe("12px");
    expect(dock.style.right).toBe("");
    const btn = screen.getByTestId("chat-scroll-bottom-btn");
    expect(dock.contains(btn)).toBe(true);
  });

  it("supports per-message chat bookmarks, roll-to-bookmark navigation, and quick bookmark removal", () => {
    window.localStorage.removeItem("cowok.chatBookmarks.v1");
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;

    const sampleMessages = [
      { id: "msg-1", sender: "agent" as const, text: "Chào bạn", timestamp: "10:00" },
      { id: "msg-h1", sender: "human" as const, text: "Hãy thiết kế trang chủ", timestamp: "10:01" },
      { id: "msg-a1", sender: "agent" as const, text: "Kiến trúc thông tin & Luồng người dùng", timestamp: "10:02" },
    ];

    const Harness: React.FC = () => {
      const bm = useChatBookmarks("proj::sess-bm", sampleMessages);
      return (
        <AgentChatStream
          messages={sampleMessages}
          showScrollBottom={true}
          onScrollMessages={vi.fn()}
          onScrollToBottom={vi.fn()}
          messagesEndRef={React.createRef<HTMLDivElement>()}
          bookmarkedIds={bm.bookmarkedIds}
          orderedBookmarks={bm.orderedBookmarks}
          activeBookmarkId={bm.activeBookmarkId}
          highlightedMessageId={bm.highlightedMessageId}
          onToggleBookmark={bm.toggleBookmark}
          onRemoveBookmark={bm.removeBookmark}
          onClearAllBookmarks={bm.clearAllBookmarks}
          onJumpToBookmark={bm.jumpToBookmark}
          onJumpPrevBookmark={bm.jumpPrevBookmark}
          onJumpNextBookmark={bm.jumpNextBookmark}
        />
      );
    };

    render(<Harness />);
    expect(screen.queryByTestId("chat-bookmark-msg-btn-msg-1")).toBeNull();
    fireEvent.click(screen.getByTestId("chat-bookmark-msg-btn-msg-h1"));
    fireEvent.click(screen.getByTestId("chat-bookmark-msg-btn-msg-a1"));

    expect(screen.getByTestId("chat-bookmark-nav-dock")).toBeTruthy();
    expect(screen.getByTestId("chat-bookmark-manager-btn").textContent).toContain("2");
    expect(JSON.parse(window.localStorage.getItem("cowok.chatBookmarks.v1") || "{}")["proj::sess-bm"]).toEqual([
      "msg-h1",
      "msg-a1",
    ]);

    fireEvent.click(screen.getByTestId("chat-bookmark-prev-btn"));
    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("chat-bookmark-manager-btn").textContent).toContain("2/2");

    fireEvent.click(screen.getByTestId("chat-bookmark-prev-btn"));
    expect(scrollIntoViewMock).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("chat-bookmark-manager-btn").textContent).toContain("1/2");

    fireEvent.click(screen.getByTestId("chat-bookmark-manager-btn"));
    const popover = screen.getByTestId("chat-bookmark-popover");
    expect(popover).toBeTruthy();

    fireEvent.click(screen.getByTestId("chat-bookmark-remove-msg-h1"));
    expect(screen.getByTestId("chat-bookmark-manager-btn").textContent).toContain("1");

    fireEvent.click(screen.getByTestId("chat-bookmark-clear-all-btn"));
    expect(screen.queryByTestId("chat-bookmark-nav-dock")).toBeNull();
    expect(screen.getByTestId("chat-scroll-bottom-btn")).toBeTruthy();
  });

  it("resizes chat panel smoothly by drag delta and commits final width on mouseup", () => {
    const SplitterHarness: React.FC = () => {
      const splitter = useWorkbenchSplitter(360, false);
      return (
        <div>
          <aside className="workbench-chat-panel" style={{ width: `${splitter.chatWidth}px` }} />
          <div
            data-testid="test-splitter"
            data-dragging={splitter.isDraggingSplitter ? "true" : "false"}
            onMouseDown={splitter.handleSplitterMouseDown}
          />
          <span data-testid="committed-width">{splitter.chatWidth}</span>
        </div>
      );
    };

    const rafSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
    const cafSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    render(<SplitterHarness />);
    const divider = screen.getByTestId("test-splitter");
    fireEvent.mouseDown(divider, { clientX: 600 });
    expect(divider.getAttribute("data-dragging")).toBe("true");

    fireEvent.mouseMove(window, { clientX: 660 });
    const chatPanel = document.querySelector(".workbench-chat-panel") as HTMLElement;
    expect(chatPanel.style.width).toBe("420px");

    fireEvent.mouseUp(window);
    expect(divider.getAttribute("data-dragging")).toBe("false");
    expect(screen.getByTestId("committed-width").textContent).toBe("420");
    rafSpy.mockRestore();
    cafSpy.mockRestore();
  });

  it("removes API Key header button, supports human bubble Recall/Copy + relative time, and avoids swallowing bot-fleet failures", async () => {
    render(<AgentChatHeader onToggleShorten={vi.fn()} />);
    expect(screen.queryByTestId("toggle-vault-onboarding-btn")).toBeNull();

    const nowMs = new Date(2026, 11, 14, 15, 30, 0).getTime();
    const tMock = (k: string, fb: string) => fb;
    expect(formatRelativeChatTime(nowMs - 20_000, "15:29", "vi", tMock, nowMs)).toBe("Vừa xong");
    expect(formatRelativeChatTime(nowMs - 15 * 60_000, "15:15", "vi", tMock, nowMs)).toBe("15 phút trước");
    expect(formatRelativeChatTime(nowMs - 2 * 60 * 60_000, "13:30", "vi", tMock, nowMs)).toBe("2 giờ trước");
    const yesterday = formatRelativeChatTime(nowMs - 24 * 60 * 60_000, "15:30", "vi", tMock, nowMs);
    expect(yesterday).toContain("13");

    const onRecall = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(
      <AgentChatStream
        messages={[
          { id: "msg-h2", sender: "human", text: "Prompt gốc cần sửa", timestamp: "15:20", createdAtMs: nowMs - 10 * 60_000 },
        ]}
        showScrollBottom={false}
        onScrollMessages={vi.fn()}
        onScrollToBottom={vi.fn()}
        onRecallMessage={onRecall}
        messagesEndRef={React.createRef<HTMLDivElement>()}
      />
    );
    expect(screen.getByTestId("chat-msg-time-msg-h2").textContent).toBeTruthy();
    const strip = screen.getByTestId("chat-human-actions-msg-h2");
    expect(strip.getAttribute("data-visible")).toBe("false");
    fireEvent.mouseEnter(screen.getByTestId("chat-human-bubble"));
    expect(strip.getAttribute("data-visible")).toBe("true");
    const copyBtn = screen.getByTestId("chat-copy-msg-btn-msg-h2");
    const recallBtn = screen.getByTestId("chat-recall-msg-btn-msg-h2");
    expect(copyBtn.getAttribute("title")).toBeTruthy();
    expect(recallBtn.getAttribute("title")).toBeTruthy();
    expect(copyBtn.textContent).toBe("");
    fireEvent.click(copyBtn);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Prompt gốc cần sửa"));
    fireEvent.click(recallBtn);
    expect(onRecall).toHaveBeenCalledTimes(1);

    vi.spyOn(apiFlowExecution, "streamJobEvents").mockImplementation(() => Promise.resolve());
    vi.spyOn(apiFlowExecution, "enqueueJobs").mockResolvedValue({ jobs: [{ id: "j1", nodeId: "n1", status: "RUNNING", fencingToken: 1 }] } as never);
    vi.spyOn(apiSdiEngine, "compileIntent").mockResolvedValue({ id: "i1", intentType: "create_screen", status: "ready", ambiguityScore: 0.1 } as never);
    vi.spyOn(apiFlowExecution, "listNodeSessions").mockResolvedValue({ jobs: [], sessions: [] } as never);
    vi.spyOn(apiBotFleet, "executePrompt").mockRejectedValue(new Error("timeout_180s"));
    const propSpy = vi.spyOn(apiChangeProposal, "createProposal");
    const appended: Array<{ content: string }> = [];
    await dispatchNodeExecutionToDaemon({
      projectId: "11111111-1111-4111-8111-111111111111",
      sessionId: "sess-1",
      primaryNode: { id: "n1", screenKey: "studio", title: "Studio", posX: 0, posY: 0, version: 1, status: "synced" },
      selectedNodeIds: ["n1"],
      prompt: "Phân tích lại",
      coordinator: { syncFromDaemon: vi.fn().mockResolvedValue(undefined) } as never,
      onAppendMsg: (m) => appended.push({ content: m.content }),
      t: (_k, fb) => fb,
      formatNumber: (n) => String(n),
    });
    expect(propSpy).not.toHaveBeenCalled();
    expect(appended.some((m) => m.content.includes("timeout_180s"))).toBe(true);
  });

  it("supports multi-file attachment, removal, and saves files into .cowok-design/inputs/ without dumping doc text to chat", async () => {
    const onSelectFile = vi.fn();
    render(
      <LaunchpadPrdPanel
        projectId="11111111-1111-4111-8111-111111111111"
        prdFileName={null}
        onSelectFile={onSelectFile}
      />
    );

    const fileInput = screen.getByTestId("launchpad-prd-file-input") as HTMLInputElement;
    expect(fileInput.multiple).toBe(true);

    const f1 = new File(["# PRD v1\nVery long doc body"], "prd-v1.md", { type: "text/markdown" });
    const f2 = new File(["screen,route\nHome,/"], "flows.csv", { type: "text/csv" });
    fireEvent.change(fileInput, { target: { files: [f1, f2] } });

    await waitFor(() => expect(screen.getByTestId("launchpad-attached-files-list")).toBeTruthy());
    expect(screen.getByTestId("launchpad-attached-file-0").textContent).toContain("prd-v1.md");
    expect(screen.getByTestId("launchpad-attached-file-1").textContent).toContain("flows.csv");

    fireEvent.click(screen.getByTestId("launchpad-remove-file-0"));
    expect(screen.queryByText("prd-v1.md")).toBeNull();
    expect(screen.getByTestId("launchpad-attached-file-0").textContent).toContain("flows.csv");

    const uploadSpy = vi
      .spyOn(apiHarnessDaemon, "uploadProjectInputFile")
      .mockResolvedValue({
        fileName: "flows.csv",
        relPath: ".cowok-design/inputs/flows.csv",
        sizeBytes: 22,
        sha256: "abc",
      });
    const importFolderSpy = vi
      .spyOn(apiHarnessDaemon, "importProjectInputFolder")
      .mockResolvedValue({
        folderName: "proj",
        imported: [{ fileName: "brand.md", relPath: ".cowok-design/inputs/brand.md", sizeBytes: 12, sha256: "def" }],
        skippedCount: 0,
      });
    const updateSpy = vi
      .spyOn(apiHarnessDaemon, "updateProject")
      .mockResolvedValue({} as never);
    const receipts: string[] = [];
    const updatedEvents: number[] = [];
    const receiptListener = (ev: Event) => {
      receipts.push((ev as CustomEvent<{ text: string }>).detail.text);
    };
    const updatedListener = (ev: Event) => {
      updatedEvents.push((ev as CustomEvent<{ count: number }>).detail.count);
    };
    window.addEventListener("cowok:chat-receipt", receiptListener);
    window.addEventListener("cowok:project-inputs-updated", updatedListener);
    try {
      await applyLaunchpadMaterialToProject(
        "11111111-1111-4111-8111-111111111111",
        "fe-dag",
        "prd",
        { localFolderPath: "/tmp/proj", attachedFiles: [f2], prdText: "" }
      );
      expect(uploadSpy).toHaveBeenCalledTimes(1);
      expect(importFolderSpy).toHaveBeenCalledWith("11111111-1111-4111-8111-111111111111", { folderPath: "/tmp/proj" });
      expect(updateSpy).toHaveBeenCalledTimes(1);
      expect(receipts).toHaveLength(0);
      expect(updatedEvents[0]).toBe(2);
    } finally {
      window.removeEventListener("cowok:chat-receipt", receiptListener);
      window.removeEventListener("cowok:project-inputs-updated", updatedListener);
    }
  });

  it("omits duplicate macOS traffic-light dots in WorkbenchTopNav and uses minimalist white hairlines in Night tokens", () => {
    render(<WorkbenchTopNav projectName="Test 123" />);
    expect(document.querySelector(".window-traffic-lights")).toBeNull();

    const css = fs.readFileSync(path.resolve(process.cwd(), "src/styles/tokens.css"), "utf-8");
    const nightStart = css.indexOf('html[data-theme="night"]');
    expect(nightStart).toBeGreaterThan(-1);
    const nightBlock = css.slice(nightStart, nightStart + 1800);
    expect(nightBlock).toContain("--border-default: rgba(255, 255, 255, 0.14)");
    expect(nightBlock).toContain("--border-strong: rgba(255, 255, 255, 0.24)");
    expect(nightBlock).toContain("--border-subtle: rgba(255, 255, 255, 0.08)");
    expect(nightBlock).not.toContain("--border-default: rgba(255, 154, 47");
  });

  it("renders CompanionTabBar + menu cleanly without hardcoded demo names and supports custom tab title + md editing", () => {
    const onCreateTab = vi.fn();
    render(
      <CompanionTabBar
        tabs={DEFAULT_TABS}
        activeTabId={DEFAULT_TABS[0]!.id}
        isNewTabMenuOpen={true}
        onToggleNewTabMenu={vi.fn()}
        onTabSelect={vi.fn()}
        onCloseTab={vi.fn()}
        onCreateTab={onCreateTab}
      />
    );
    const menu = screen.getByTestId("new-tab-popover-menu");
    expect(menu.style.position).toBe("fixed");
    expect(menu.textContent).not.toContain("multi-sig-wallet.html");
    expect(menu.textContent).not.toContain("series-a-pitch.html");

    const nameInput = screen.getByTestId("new-tab-name-input") as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: "checkout-flow" } });
    fireEvent.click(screen.getByTestId("new-tab-item-md"));
    expect(onCreateTab).toHaveBeenCalledWith("md", "checkout-flow");

    const onUpdateMd = vi.fn();
    render(
      <NonHtmlTabView
        activeTab={{
          id: "tab-custom-1",
          title: "checkout-flow.md",
          iconName: "wiki",
          format: "md",
          isClosable: true,
          markdownContent: "# checkout-flow.md\n\n",
        }}
        inlineCodeText=""
        onUpdateMarkdown={onUpdateMd}
      />
    );
    const editor = screen.getByTestId("md-tab-editor") as HTMLTextAreaElement;
    fireEvent.change(editor, { target: { value: "# Updated note" } });
    expect(onUpdateMd).toHaveBeenCalledWith("# Updated note");
  });

  it("Wave 2: renders full-width ChatLiveActivityBlock & collapsible AgentTraceSummaryRow without bubble wrap", () => {
    const endRef = React.createRef<HTMLDivElement>();
    render(
      <AgentChatStream
        messages={[
          {
            id: "msg-agent-trace",
            sender: "agent",
            text: "Đã dựng Userflow 4 nhóm chức năng.",
            timestamp: "10:00",
            createdAtMs: Date.now(),
            skillTrace: {
              catalogSha256: "sha256-cat",
              zone1PrefixSha256: "sha256-z1",
              totalCatalogSkills: 10,
              activatedSkills: [
                { skillId: "map-userflow", bucket: "Primary", score: 0.95, matchedTerms: ["userflow"], tier2Loaded: true, tier3RefsLoaded: 0 },
              ],
              tier2LoadedCount: 1,
              tier3RefCount: 0,
              historyTurns: 1,
              compactionApplied: false,
              promptMode: "autonomous",
            },
            reactTrace: [{ step: 1, phase: "action", toolName: "cowok_userflow_graph", summary: "4 feature groups", durationMs: 42 }],
          },
        ]}
        liveStream={{
          active: true,
          startedAtMs: Date.now() - 2000,
          focusText: "Đang tạo khung Sketch...",
          activatedSkills: ["sketch-monochrome"],
          steps: [{ id: "st-1", toolName: "cowok_screen_studio", summary: "batch_upsert_screens", status: "running" }],
          streamingText: "Đang đồng bộ 4 màn hình...",
        }}
        showScrollBottom={false}
        onScrollMessages={vi.fn()}
        onScrollToBottom={vi.fn()}
        messagesEndRef={endRef}
      />
    );
    const agentEl = screen.getByText("Đã dựng Userflow 4 nhóm chức năng.").closest(".chat-agent-prose") as HTMLElement;
    expect(agentEl.style.width).toBe("100%");
    const traceBtn = screen.getByTestId("chat-trace-summary-msg-agent-trace");
    expect(screen.queryByTestId("chat-trace-details-msg-agent-trace")).toBeNull();
    fireEvent.click(traceBtn);
    expect(screen.getByTestId("chat-trace-details-msg-agent-trace").textContent).toContain("map-userflow");
    const liveBlock = screen.getByTestId("chat-live-activity-block");
    expect(liveBlock.style.width).toBe("100%");
    expect(liveBlock.textContent).toContain("Đang tạo khung Sketch...");
    expect(screen.getByTestId("chat-live-streaming-prose").textContent).toContain("Đang đồng bộ 4 màn hình...");
  });

  it("Wave 2: supports mid-run follow-up queuing side-by-side with Stop and ChatQueueTray actions", () => {
    const onStop = vi.fn();
    const onQueueSend = vi.fn();
    const onEdit = vi.fn();
    const onRunNow = vi.fn();
    const onRemove = vi.fn();
    render(
      <>
        <ChatQueueTray
          items={[
            {
              id: "steer-1",
              sessionKey: "proj::s1",
              text: "Tách riêng Settings khỏi Flow",
              attachmentChips: [],
              createdAtMs: Date.now(),
            },
          ]}
          onEdit={onEdit}
          onRunNow={onRunNow}
          onRemove={onRemove}
        />
        <AgentChatComposer
          inputValue="Thêm tab Preset Audio"
          onInputChange={vi.fn()}
          onSend={vi.fn()}
          onQueueSend={onQueueSend}
          isProcessing={true}
          onStop={onStop}
          attachmentChips={[]}
        />
      </>
    );
    const stopBtn = screen.getByTestId("chat-composer-stop-btn");
    const queueSendBtn = screen.getByTestId("chat-composer-send-btn");
    expect(queueSendBtn.getAttribute("data-state")).toBe("queue");
    fireEvent.click(queueSendBtn);
    expect(onQueueSend).toHaveBeenCalledTimes(1);
    fireEvent.click(stopBtn);
    expect(onStop).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("chat-queue-edit-steer-1"));
    expect(onEdit).toHaveBeenCalledWith("steer-1");
    fireEvent.click(screen.getByTestId("chat-queue-run-now-steer-1"));
    expect(onRunNow).toHaveBeenCalledWith("steer-1");
    fireEvent.click(screen.getByTestId("chat-queue-remove-steer-1"));
    expect(onRemove).toHaveBeenCalledWith("steer-1");
  });

  it("Wave 2: renders Hybrid 2-state ChatHitlQuestionTray above input and 1-line receipt once resolved", () => {
    const clarifyingMsg = {
      id: "msg-clarify-1",
      sender: "agent" as const,
      text: "Chọn bố cục timeline ưu tiên?",
      timestamp: "10:05",
      createdAtMs: Date.now(),
      sdiClarification: {
        intentId: "intent-1",
        projectId: "proj-1",
        status: "clarifying" as const,
        ambiguityScore: 0.4,
        variants: [
          { id: "v1", title: "Split 35/65 Timeline", description: "Compact inspector + wide storyboard" },
          { id: "v2", title: "Full-width Node Graph", description: "Maximize node graph" },
        ],
      },
    };
    const question = extractActiveHitlQuestion([clarifyingMsg]);
    expect(question).not.toBeNull();
    const onConfirmOption = vi.fn();
    const onConfirmCustom = vi.fn();

    const { rerender } = render(
      <>
        <AgentChatStream
          messages={[clarifyingMsg]}
          showScrollBottom={false}
          onScrollMessages={vi.fn()}
          onScrollToBottom={vi.fn()}
          messagesEndRef={React.createRef<HTMLDivElement>()}
        />
        <ChatHitlQuestionTray question={question} onConfirmOption={onConfirmOption} onConfirmCustom={onConfirmCustom} />
      </>
    );

    expect(screen.getByTestId("chat-hitl-question-tray")).toBeTruthy();
    fireEvent.click(screen.getByTestId("chat-hitl-pause-btn"));
    expect(screen.queryByTestId("chat-hitl-question-tray")).toBeNull();
    fireEvent.click(screen.getByTestId("chat-hitl-resume-btn"));
    expect(screen.getByTestId("chat-hitl-question-tray")).toBeTruthy();

    fireEvent.click(screen.getByTestId("chat-hitl-option-v1"));
    fireEvent.click(screen.getByTestId("chat-hitl-confirm-btn"));
    expect(onConfirmOption).toHaveBeenCalledWith(question, ["v1"]);

    const resolvedMsg = {
      ...clarifyingMsg,
      sdiClarification: {
        ...clarifyingMsg.sdiClarification,
        status: "ready" as const,
        selectedVariantId: "v1",
      },
    };
    rerender(
      <>
        <AgentChatStream
          messages={[resolvedMsg]}
          showScrollBottom={false}
          onScrollMessages={vi.fn()}
          onScrollToBottom={vi.fn()}
          messagesEndRef={React.createRef<HTMLDivElement>()}
        />
        <ChatHitlQuestionTray question={extractActiveHitlQuestion([resolvedMsg])} onConfirmOption={onConfirmOption} />
      </>
    );
    expect(screen.queryByTestId("chat-hitl-question-tray")).toBeNull();
    expect(screen.getByTestId("sdi-clarification-receipt").textContent).toContain("Split 35/65 Timeline");
  });

  it("Wave 3: renders SessionOverviewPanel with 4-state specs (zero v0), deliverable folders, inputs, skills & canvas jumps", async () => {
    const projectId = "11111111-1111-4111-8111-111111111111";
    const sessionId = "session-w3";
    sharedChatStore.appendMessage(`${projectId}::${sessionId}`, {
      id: "w3-msg-1",
      sender: "agent",
      text: "Đã đọc @[File: mvp-prd.md]",
      timestamp: "10:15",
      createdAtMs: Date.now(),
      skillTrace: {
        catalogSha256: "cat",
        zone1PrefixSha256: "z1",
        totalCatalogSkills: 10,
        activatedSkills: [
          { skillId: "map-userflow", bucket: "Primary", score: 0.9, matchedTerms: ["flow"], tier2Loaded: true, tier3RefsLoaded: 0 },
        ],
        tier2LoadedCount: 1,
        tier3RefCount: 0,
        historyTurns: 1,
        compactionApplied: false,
        promptMode: "autonomous",
      },
      reactTrace: [{ step: 1, phase: "action", toolName: "cowok_userflow_graph", summary: "grouped", durationMs: 25 }],
    });

    vi.spyOn(cognitiveStudioApi, "getHiddenSpecs").mockResolvedValue({
      ok: true,
      requestId: "req-1",
      data: {
        projectId,
        specs: [
          {
            specKey: "01_PRODUCT_BRIEF",
            title: "PROJECT_CONTEXT",
            revision: 1,
            contentSha256: "sha1",
            contentMarkdown: "# Product\n[CONFIRMED] FlowOps Video Studio",
            updatedAt: 1000,
          },
          {
            specKey: "02_BRAND_IDENTITY",
            title: "BRAND_IDENTITY",
            revision: 0,
            contentSha256: "sha0",
            contentMarkdown: "Active Page Sketches Analyzed: 0\nTournament Explorations Recorded: 0\nstarter_fallback=true",
            updatedAt: 0,
          },
        ],
      },
    });
    vi.spyOn(apiDeliverables, "listDeliverables").mockResolvedValue({
      capsules: [
        {
          id: "cap-1",
          tenantId: "t1",
          projectId,
          kind: "app",
          slug: "flowops-app",
          title: "FlowOps App",
          audience: "",
          goal: "",
          htmlRelpath: "flowops.html",
          blueprintRelpath: "BLUEPRINT.md",
          artifactManifestRelpath: "",
          revision: 1,
          createdAt: 1000,
          updatedAt: 1000,
          sourceAttachmentIds: [],
        },
      ],
    });
    vi.spyOn(apiDeliverables, "getDeliverableSpec").mockResolvedValue({
      spec: {
        capsuleId: "cap-1",
        specKey: "BLUEPRINT",
        revision: 1,
        contentSha256: "bp1",
        contentMarkdown: "# Blueprint\nMain timeline",
        updatedAt: 1000,
      },
    });

    const onToggleOverview = vi.fn();
    render(
      <WorkbenchTopNav
        projectId={projectId}
        projectName="FlowOps"
        isSessionOverviewOpen={false}
        onToggleSessionOverview={onToggleOverview}
      />
    );
    fireEvent.click(screen.getByTestId("nav-session-overview-btn"));
    expect(onToggleOverview).toHaveBeenCalledTimes(1);

    const openedTabs: Array<{ tabId: string; format: string; title: string }> = [];
    const onOpenTab = (ev: Event) => openedTabs.push((ev as CustomEvent<{ tabId: string; format: string; title: string }>).detail);
    window.addEventListener("cowok:open-canvas-file-tab", onOpenTab);
    try {
      const onClose = vi.fn();
      render(
        <SessionOverviewPanel
          isOpen={true}
          onClose={onClose}
          projectId={projectId}
          activeSessionId={sessionId}
          attachmentChips={["@[File: mvp-prd.md]"]}
          attachmentSnippets={{ "@[File: mvp-prd.md]": "# PRD" }}
          activeTournamentRunCount={1}
        />
      );
      await waitFor(() => {
        expect(screen.getByTestId("overview-deliverable-flowops-app")).toBeTruthy();
        expect(screen.getByTestId("overview-spec-folder-flowops-app")).toBeTruthy();
      });
      const panelEl = screen.getByTestId("session-overview-panel");
      expect(panelEl.textContent).not.toMatch(/\bv0\b/);
      expect(panelEl.textContent).toContain("map-userflow");
      expect(panelEl.textContent).toContain("cowok_userflow_graph");
      fireEvent.click(screen.getByTestId("overview-spec-tier1-PROJECT_CONTEXT"));
      expect(screen.getByTestId("session-overview-detail-pane")).toBeTruthy();
      expect(screen.getByTestId("hidden-spec-friendly-view")).toBeTruthy();
      fireEvent.click(screen.getByTestId("overview-detail-open-canvas-btn"));
      expect(openedTabs.some((t) => t.format === "md" && t.title === "PROJECT_CONTEXT.md")).toBe(true);
      expect(onClose).toHaveBeenCalled();

      render(
        <SpecHierarchyTree
          specs={[
            {
              specKey: "01_PRODUCT_BRIEF",
              title: "PROJECT_CONTEXT",
              revision: 1,
              contentSha256: "s",
              contentMarkdown: "[CONFIRMED] Ready",
              updatedAt: 10,
            },
          ]}
          capsules={[]}
          selectedTier1Key="01_PRODUCT_BRIEF"
          onSelectTier1Spec={vi.fn()}
          onSelectTier2Spec={vi.fn()}
        />
      );
      expect(screen.getByTestId("spec-hierarchy-tree").textContent).not.toMatch(/\bv0\b/);
    } finally {
      window.removeEventListener("cowok:open-canvas-file-tab", onOpenTab);
    }
  });

  it("Wave 3: supports interactive .md Canvas Reader, @[Quote], direct comment to Agent, OCC save & real image asset preview", async () => {
    const projectId = "11111111-1111-4111-8111-111111111111";
    const putSpy = vi.spyOn(cognitiveStudioApi, "putHiddenSpec").mockResolvedValue({
      ok: true,
      requestId: "req-save",
      data: {
        specKey: "01_PRODUCT_BRIEF",
        title: "PROJECT_CONTEXT",
        revision: 2,
        contentSha256: "sha2",
        contentMarkdown: "# Updated FlowOps Spec",
        updatedAt: 2000,
      },
    });
    const onQuoteText = vi.fn();
    const onAttachComment = vi.fn();
    const onUpdateMd = vi.fn();

    const { rerender } = render(
      <NonHtmlTabView
        activeTab={{
          id: "tab-spec-PROJECT_CONTEXT",
          title: "PROJECT_CONTEXT.md",
          iconName: "wiki",
          format: "md",
          isClosable: true,
          markdownContent: "# Heading FlowOps\nTimeline 35/65 interactive preview.",
          specBinding: { projectId, tier: 1, specKey: "01_PRODUCT_BRIEF", revision: 1 },
        }}
        inlineCodeText=""
        onUpdateMarkdown={onUpdateMd}
        onQuoteText={onQuoteText}
        onAttachRegionToChat={onAttachComment}
      />
    );

    const reader = screen.getByTestId("blueprint-markdown-content");
    expect(reader.innerHTML).toContain("Heading FlowOps");

    const rectMock = { left: 40, top: 80, right: 180, bottom: 100, width: 140, height: 20 } as DOMRect;
    vi.spyOn(window, "getSelection").mockReturnValue({
      isCollapsed: false,
      rangeCount: 1,
      toString: () => "Timeline 35/65 interactive",
      getRangeAt: () => ({ commonAncestorContainer: reader, getBoundingClientRect: () => rectMock }),
    } as unknown as Selection);
    fireEvent.mouseUp(reader);
    expect(screen.getByTestId("md-selection-action-bar")).toBeTruthy();

    fireEvent.click(screen.getByTestId("md-selection-comment-btn"));
    fireEvent.change(screen.getByTestId("md-comment-input"), { target: { value: "Giữ tỷ lệ 35/65 cố định" } });
    fireEvent.click(screen.getByTestId("md-comment-submit-btn"));
    expect(onAttachComment).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("md-comment-thread-list").textContent).toContain("Giữ tỷ lệ 35/65 cố định");

    fireEvent.click(screen.getByTestId("md-tab-edit-toggle"));
    fireEvent.change(screen.getByTestId("md-tab-editor"), { target: { value: "# Updated FlowOps Spec" } });
    fireEvent.click(screen.getByTestId("md-tab-save-spec-btn"));
    await waitFor(() => expect(putSpy).toHaveBeenCalledTimes(1));
    expect(onUpdateMd).toHaveBeenCalledWith("# Updated FlowOps Spec", 2);

    rerender(
      <NonHtmlTabView
        activeTab={{
          id: "tab-file-hero-png",
          title: "hero.png",
          iconName: "sparkles",
          format: "assets",
          isClosable: true,
          assetUrl: "data:image/png;base64,iVBORw0KGgo=",
        }}
        inlineCodeText=""
      />
    );
    const img = screen.getByTestId("canvas-asset-image-preview") as HTMLImageElement;
    expect(img.src).toContain("data:image/png;base64,");
  });

  it("Pilot R24 (#1, #2, #3/#4, #5, #6): auto-expands composer, attaches structured comment across project fallback, manages vault inputs, compacts viewport without clipping, and cleans BATCH/empty header bars", async () => {
    // #1 Auto-grow textarea up to maxHeight 168px on value updates
    const { rerender: rerenderComposer } = render(
      <AgentChatComposer
        inputValue=""
        onInputChange={vi.fn()}
        onSend={vi.fn()}
        attachmentChips={[]}
      />
    );
    const ta = screen.getByTestId("chat-composer-textarea") as HTMLTextAreaElement;
    Object.defineProperty(ta, "scrollHeight", { configurable: true, get: () => 96 });
    rerenderComposer(
      <AgentChatComposer
        inputValue={"Line 1\nLine 2\nLine 3\nLine 4"}
        onInputChange={vi.fn()}
        onSend={vi.fn()}
        attachmentChips={[]}
      />
    );
    expect(ta.style.height).toBe("96px");
    expect(ta.style.overflowY).toBe("hidden");

    // #2 Structured comment attaches reliably even across default-project vs resolved UUID
    const AttachmentProbe: React.FC = () => {
      const { attachmentChips } = useWorkbenchAttachments("default-project");
      return <div data-testid="probe-comment-chips">{attachmentChips.join(",")}</div>;
    };
    render(<AttachmentProbe />);
    window.dispatchEvent(
      new CustomEvent("cowok:structured-comment", {
        detail: {
          commentId: "local-comment-9999",
          projectId: "11111111-1111-4111-8111-111111111111",
          targetType: "html_element",
          elementFfId: "btn-hero",
          domHash: "abc123",
          artifactSha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
          commentBody: "Chỉnh padding nút hero",
        },
      })
    );
    await waitFor(() => {
      expect(screen.getByTestId("probe-comment-chips").textContent).toContain("@[Comment #btn-hero (9999):");
    });

    // #4 TopNav Pill + SessionOverviewPanel real stored inputs list & delete
    const projectId = "11111111-1111-4111-8111-111111111111";
    vi.spyOn(apiHarnessDaemon, "listProjectInputFiles").mockResolvedValue([
      { fileName: "brand-kit.md", relPath: ".cowok-design/inputs/brand-kit.md", sizeBytes: 2048, updatedAt: 1000, mimeType: "text/markdown", isTextPreviewable: true },
    ]);
    const deleteSpy = vi.spyOn(apiHarnessDaemon, "deleteProjectInputFile").mockResolvedValue();
    vi.spyOn(cognitiveStudioApi, "getHiddenSpecs").mockResolvedValue({ ok: true, requestId: "r", data: { projectId, specs: [] } });
    vi.spyOn(apiDeliverables, "listDeliverables").mockResolvedValue({ capsules: [] });
    render(<WorkbenchTopNav projectId={projectId} projectName="FlowOps" overviewCount={2} onToggleSessionOverview={vi.fn()} />);
    expect(screen.getByTestId("nav-session-overview-btn").textContent).toContain("Tệp & Đặc tả");
    expect(screen.getByTestId("nav-session-overview-count").textContent).toBe("2");

    render(<SessionOverviewPanel isOpen={true} onClose={vi.fn()} projectId={projectId} attachmentChips={[]} />);
    await waitFor(() => expect(screen.getByTestId("overview-vault-file-brand-kit.md")).toBeTruthy());
    fireEvent.click(screen.getByTestId("overview-vault-delete-brand-kit.md"));
    await waitFor(() => expect(deleteSpy).toHaveBeenCalledWith(projectId, "brand-kit.md"));

    // #5 ViewportSwitcherControl icon-only mode + non-shrinking SubStateSwitcher
    render(
      <>
        <ViewportSwitcherControl activePreset="desktop-1440" isCompact isIconOnly onSetViewportPreset={vi.fn()} />
        <SubStateSwitcher activeSubState="DEFAULT" isCompact onSelectSubState={vi.fn()} />
      </>
    );
    expect(screen.getByTestId("viewport-preset-dropdown").textContent).not.toContain("Desktop");
    const substateWrap = screen.getByTestId("fixture-substate-switcher") as HTMLElement;
    expect(substateWrap.style.flexShrink).toBe("0");

    // #6 AgentChatHeader omits BATCH & empty Suggestions/Proposals bar when count=0, and surfaces compact badge when count > 0
    const { rerender: rerenderHeader } = render(
      <AgentChatHeader
        onToggleShorten={vi.fn()}
        proposalControls={{
          proposalsCount: 0,
          isDesignerTalkOpen: false,
          isDrawerOpen: false,
          onToggleDesignerTalk: vi.fn(),
          onToggleDrawer: vi.fn(),
        }}
      />
    );
    expect(screen.queryByTestId("canvas-active-scope-pill")).toBeNull();
    expect(screen.queryByTestId("toggle-designer-talk-btn")).toBeNull();
    expect(screen.queryByTestId("toggle-change-proposal-drawer-btn")).toBeNull();

    rerenderHeader(
      <AgentChatHeader
        onToggleShorten={vi.fn()}
        proposalControls={{
          proposalsCount: 3,
          isDesignerTalkOpen: false,
          isDrawerOpen: false,
          onToggleDesignerTalk: vi.fn(),
          onToggleDrawer: vi.fn(),
        }}
      />
    );
    expect(screen.getByTestId("toggle-change-proposal-drawer-btn").textContent).toContain("3");
  });

  it("Pilot R25: extracts real fixture HTML, filters modal EMPTY substate, hides single-node chat scope bar & renders clean 9-locale DAG labels", () => {
    const html = extractFixturePreviewHtml(
      { DEFAULT: JSON.stringify({ html: '<section><h1 data-ff-id="hero-title">FlowOps Studio</h1></section>' }) },
      "DEFAULT"
    );
    expect(html).toContain("FlowOps Studio");
    expect(extractFixturePreviewHtml({ ERROR: '{"substate":"ERROR"}' }, "ERROR")).toBeUndefined();

    expect(resolveAvailableSubStates({ nodeType: "modal", fixturesByVariant: {}, activeSubState: "DEFAULT" })).toEqual([
      "DEFAULT",
      "LOADING",
      "ERROR",
    ]);
    expect(resolveAvailableSubStates({ nodeType: "screen", fixturesByVariant: {}, activeSubState: "DEFAULT" })).toEqual([
      "DEFAULT",
      "EMPTY",
      "LOADING",
      "ERROR",
    ]);

    const { rerender } = render(
      <LeftChatScopeChips
        selectedNodes={[{ id: "n1", screenKey: "hero-studio", title: "Hero Studio" }]}
      />
    );
    expect(screen.queryByTestId("left-chat-scope-chips")).toBeNull();

    rerender(
      <LeftChatScopeChips
        selectedNodes={[
          { id: "n1", screenKey: "hero-studio", title: "Hero Studio" },
          { id: "n2", screenKey: "export-modal", title: "Export" },
        ]}
      />
    );
    expect(screen.getByTestId("left-chat-scope-chips")).toBeTruthy();

    render(
      <>
        <svg>
          <DagSvgEdges
            nodes={[{ id: "n1", screenKey: "hero-studio", title: "Hero", nodeType: "screen", posX: 0, posY: 0, version: 1, status: "synced", activeSubState: "DEFAULT" }]}
            transitions={[]}
            clusters={[{ id: "cluster-main", title: "__cluster_main__", color: "var(--action-primary)", nodeIds: ["n1"], collapsed: false }]}
            selectedNodeId={null}
            selectedTransitionId={null}
            onSelectTransition={vi.fn()}
            wiringSource={null}
            wiringCurrentPos={null}
            nodeWidth={220}
            nodeHeight={96}
          />
        </svg>
        <DagRadarMinimap
          nodes={[{ id: "n1", screenKey: "hero-studio", title: "Hero", nodeType: "screen", posX: 0, posY: 0, version: 1, status: "synced", activeSubState: "DEFAULT" }]}
          viewport={{ panX: 0, panY: 0, zoom: 1 }}
        />
      </>
    );
    expect(document.body.textContent).toContain("Luồng chính");
    expect(document.body.textContent).not.toContain("Main Flow");
    expect(document.body.textContent).not.toContain("BẢN ĐỒ RADAR");
    expect(document.body.textContent).not.toContain("Nút (Nodes)");
  });

  it("Master-Detail SessionOverviewPanel loads full .md content via readProjectInputFile, supports Edit & opens in Canvas", async () => {
    const projectId = "22222222-2222-4222-8222-222222222222";
    vi.spyOn(cognitiveStudioApi, "getHiddenSpecs").mockResolvedValue({
      ok: true,
      requestId: "req-md-detail",
      data: { projectId, specs: [] },
    });
    vi.spyOn(apiDeliverables, "listDeliverables").mockResolvedValue({ capsules: [] });
    vi.spyOn(apiHarnessDaemon, "listProjectInputFiles").mockResolvedValue([]);
    const readSpy = vi.spyOn(apiHarnessDaemon, "readProjectInputFile").mockResolvedValue({
      fileName: "mvp-prd-flowops-studio-v2.md",
      relPath: ".cowok-design/inputs/mvp-prd-flowops-studio-v2.md",
      sizeBytes: 58,
      mimeType: "text/markdown",
      isTextPreviewable: true,
      contentText: "# FlowOps Video PRD\nRealtime storyboard timeline pipeline.",
    });

    const openedTabs: Array<{ tabId: string; format: string; title: string; markdownContent?: string }> = [];
    const onOpenTab = (ev: Event) => openedTabs.push((ev as CustomEvent<{ tabId: string; format: string; title: string; markdownContent?: string }>).detail);
    window.addEventListener("cowok:open-canvas-file-tab", onOpenTab);
    try {
      const onClose = vi.fn();
      render(
        <SessionOverviewPanel
          isOpen={true}
          onClose={onClose}
          projectId={projectId}
          attachmentChips={["@[File: mvp-prd-flowops-studio-v2.md]"]}
          attachmentSnippets={{}}
        />
      );

      fireEvent.click(screen.getByTestId("overview-attached-mvp-prd-flowops-studio-v2.md"));
      await waitFor(() => expect(readSpy).toHaveBeenCalledWith(projectId, "mvp-prd-flowops-studio-v2.md"));
      await waitFor(() => {
        expect(screen.getByTestId("session-overview-detail-pane").textContent).toContain("Realtime storyboard timeline pipeline.");
      });

      fireEvent.click(screen.getByTestId("overview-detail-mode-edit"));
      const editor = screen.getByTestId("overview-input-markdown-editor") as HTMLTextAreaElement;
      expect(editor.value).toContain("Realtime storyboard timeline pipeline.");

      fireEvent.click(screen.getByTestId("overview-detail-open-canvas-btn"));
      expect(openedTabs.some((t) => t.title === "mvp-prd-flowops-studio-v2.md" && t.markdownContent?.includes("Realtime storyboard timeline pipeline."))).toBe(true);
      expect(onClose).toHaveBeenCalled();
    } finally {
      window.removeEventListener("cowok:open-canvas-file-tab", onOpenTab);
    }
  });

  it("SessionOverviewPanel Save Spec persists edited DESIGN_TOKENS.md via putHiddenSpec, bumps rev 18 -> 19 & renders confirmation badge", async () => {
    const projectId = "33333333-3333-4333-8333-333333333333";
    vi.spyOn(cognitiveStudioApi, "getHiddenSpecs").mockResolvedValue({
      ok: true,
      requestId: "req-spec-save-load",
      data: {
        projectId,
        specs: [
          {
            specKey: "04_DESIGN_TOKENS",
            title: "DESIGN_TOKENS",
            revision: 18,
            contentSha256: "sha18",
            contentMarkdown: "# 04 · Design Tokens & Contrast\n- `--action-primary`: `#0054BD`",
            updatedAt: 1800,
          },
        ],
      },
    });
    const putSpy = vi.spyOn(cognitiveStudioApi, "putHiddenSpec").mockResolvedValue({
      ok: true,
      requestId: "req-spec-save-put",
      data: {
        specKey: "04_DESIGN_TOKENS",
        title: "DESIGN_TOKENS",
        revision: 19,
        contentSha256: "sha19",
        contentMarkdown: "# 04 · Design Tokens & Contrast\n- `--action-primary`: `#004499`",
        updatedAt: 1900,
      },
    });
    vi.spyOn(apiDeliverables, "listDeliverables").mockResolvedValue({ capsules: [] });
    vi.spyOn(apiHarnessDaemon, "listProjectInputFiles").mockResolvedValue([]);

    render(
      <SessionOverviewPanel
        isOpen={true}
        onClose={vi.fn()}
        projectId={projectId}
        attachmentChips={[]}
      />
    );

    await waitFor(() => expect(screen.getByTestId("overview-spec-tier1-DESIGN_TOKENS")).toBeTruthy());
    fireEvent.click(screen.getByTestId("overview-spec-tier1-DESIGN_TOKENS"));
    fireEvent.click(screen.getByTestId("overview-detail-mode-edit"));

    const editor = screen.getByTestId("hidden-spec-markdown-editor") as HTMLTextAreaElement;
    fireEvent.change(editor, {
      target: { value: "# 04 · Design Tokens & Contrast\n- `--action-primary`: `#004499`" },
    });
    fireEvent.click(screen.getByTestId("save-hidden-spec-btn"));

    await waitFor(() =>
      expect(putSpy).toHaveBeenCalledWith({
        projectId,
        specKey: "04_DESIGN_TOKENS",
        contentMarkdown: "# 04 · Design Tokens & Contrast\n- `--action-primary`: `#004499`",
        expectedRevision: 18,
      })
    );
    await waitFor(() => expect(screen.getByTestId("spec-save-success-badge")).toBeTruthy());
    expect(screen.getByTestId("overview-detail-spec-rev").textContent).toContain("19");
  });
});
