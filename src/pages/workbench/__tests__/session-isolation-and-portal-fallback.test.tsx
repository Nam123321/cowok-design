// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, cleanup, renderHook, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  compileIntent: vi.fn(),
  botFleetExecute: vi.fn(),
  streamSessionEvents: vi.fn(
    async (_params: {
      sessionId: string;
      onEvent: (ev: {
        eventType: string;
        executionId: string;
        sessionId: string;
        projectId: string;
        delta?: string;
        timestampMs: number;
      }) => void;
    }) => undefined
  ),
  enqueueSteer: vi.fn(async () => ({ queuedCount: 1 })),
  removeSteer: vi.fn(async () => ({ removed: true })),
  getDecisionConfig: vi.fn(async () => ({
    data: {
      decisionMode: "local_only",
      selectedDecisionModel: "typesafe_jev",
    },
  })),
  getMessages: vi.fn(async () => ({ messages: [] })),
  appendMessage: vi.fn(async () => ({})),
  listNodeSessions: vi.fn(async () => ({ sessions: [], jobs: [] })),
  getSnapshot: vi.fn(),
  hydrateScreenOccHistory: vi.fn(async () => ({
    data: {
      astRevision: 1,
      currentArtifactSha256: "0".repeat(64),
      patches: [],
      htmlSnapshot: "",
    },
  })),
  getClarifySession: vi.fn(async () => ({ data: { session: null } })),
  sessionManagerState: {
    projects: [] as Array<{ id: string; name: string }>,
    sessions: [] as Array<{ id: string; title: string; projectId?: string; updatedAt: string }>,
    activeSessionId: "",
    activeProjectId: "",
  },
}));

vi.mock("@/api/sdi-engine", () => ({
  apiSdiEngine: {
    compileIntent: mocks.compileIntent,
    selectClarification: vi.fn(),
  },
}));

vi.mock("@/api/bot-fleet", () => ({
  BotFleetApiError: class BotFleetApiError extends Error {
    code = "REQUEST_FAILED";
  },
  apiBotFleet: {
    execute: mocks.botFleetExecute,
    streamSessionEvents: mocks.streamSessionEvents,
    enqueueSteer: mocks.enqueueSteer,
    removeSteer: mocks.removeSteer,
  },
}));

vi.mock("@/api/decision", () => ({
  apiDecision: {
    getDecisionConfig: mocks.getDecisionConfig,
    updateDecisionConfig: vi.fn(),
  },
}));

vi.mock("@/api/chat-vault", () => ({
  apiChatVault: {
    getMessages: mocks.getMessages,
    appendMessage: mocks.appendMessage,
    ingestVaultSecret: vi.fn(),
    replaceVaultReceipt: vi.fn(),
    revokeVaultReceipt: vi.fn(),
  },
}));

vi.mock("@/api/flow-execution", () => ({
  apiFlowExecution: {
    listNodeSessions: mocks.listNodeSessions,
    getLastProjectSeq: vi.fn(() => 0),
  },
}));

vi.mock("../../../api/flow-workbench", () => ({
  apiFlowWorkbench: {
    getSnapshot: mocks.getSnapshot,
  },
}));

vi.mock("../hooks/useWorkbenchSessionSettings", () => ({
  useWorkbenchSettings: () => ({}),
  useWorkbenchProjectsAndSessions: () => mocks.sessionManagerState,
}));

vi.mock("../../../lib/sketch-polish-occ-store", async () => {
  const actual = await vi.importActual<typeof import("../../../lib/sketch-polish-occ-store")>(
    "../../../lib/sketch-polish-occ-store"
  );
  return {
    ...actual,
    hydrateScreenOccHistory: mocks.hydrateScreenOccHistory,
  };
});

vi.mock("@/api/change-proposal", () => ({
  apiChangeProposal: {
    createProposal: vi.fn(async () => ({})),
  },
}));

vi.mock("../../../api/sketch-polish", async () => {
  const actual = await vi.importActual<typeof import("../../../api/sketch-polish")>(
    "../../../api/sketch-polish"
  );
  return {
    ...actual,
    getClarifySession: mocks.getClarifySession,
  };
});

import { useAgentChatConversation } from "../hooks/useAgentChatConversation";
import { dispatchConversationTurn } from "../hooks/agent-chat-conversation-helpers";
import { useBotFleetLiveStream } from "../hooks/useBotFleetLiveStream";
import { useChatTurnQueue } from "../hooks/useChatTurnQueue";
import { useWorkbenchShellState } from "../hooks/useWorkbenchShellState";
import { DagPortalSwitcherBar } from "@/features/flow/components/DagPortalSwitcherBar";
import { useSketchPolishController } from "@/features/sketch-polish/useSketchPolishController";
import { DualPaneHtmlStage } from "@/features/flow/components/CompanionDualPaneStage";
import { useDualPaneViewportState } from "@/features/flow/hooks/useCompanionCanvasState";
import type { CanvasTabItem } from "@/features/flow/components/companionCanvasTypes";
import type { WorkbenchNode, WorkbenchTransition } from "@/features/flow/store/flow-workbench-store";

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const EMPTY_NODES: WorkbenchNode[] = [];
const EMPTY_TRANSITIONS: WorkbenchTransition[] = [];

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function DualPaneStageTestHarness(props: {
  projectId: string;
  sessionId: string;
  onSetCustomHtml: (targetKey: string, html: string) => void;
}) {
  const activeTab: CanvasTabItem = React.useMemo(
    () => ({
      id: "tab-userflow",
      title: "app-flow.html",
      iconName: "globe",
      format: "dag",
      defaultLens: "userflow",
    }),
    []
  );
  const vp = useDualPaneViewportState(activeTab, props.sessionId);
  const wrappedVp = React.useMemo(
    () => ({
      ...vp,
      setCustomHtmlForTarget: (key: string, html: string) => {
        props.onSetCustomHtml(key, html);
        vp.setCustomHtmlForTarget(key, html);
      },
    }),
    [props.onSetCustomHtml, vp]
  );
  const splitContainerRef = React.useRef<HTMLDivElement | null>(null);

  return (
    <DualPaneHtmlStage
      projectId={props.projectId}
      sessionId={props.sessionId}
      activeTab={activeTab}
      vp={wrappedVp}
      splitContainerRef={splitContainerRef}
      selectedNodeId="node-1"
      nodes={[
        {
          id: "node-1",
          screenKey: "SCR-01",
          title: "Home",
          posX: 0,
          posY: 0,
          version: 1,
          status: "synced",
        },
      ]}
      isLaunchpadOpen={false}
      onOpenLaunchpad={() => {}}
      onCloseLaunchpad={() => {}}
      isSampleDataOpen={false}
      onOpenSampleData={() => {}}
      onCloseSampleData={() => {}}
      isWalkthroughActive={false}
      onToggleWalkthrough={() => {}}
      isDesignerTalkOpen={false}
      onCloseDesignerTalk={() => {}}
      isProposalDrawerOpen={false}
      isModalOpen={false}
      activeProposal={null}
      onDecideTradeoff={async () => {}}
      onGuardedSubStateSelect={() => {}}
      onGuardedModeSelect={() => {}}
      historicalPreviewTurn={null}
    >
      <div />
    </DualPaneHtmlStage>
  );
}

describe("Session isolation and portal fallback regressions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", vi.fn());
    mocks.getSnapshot.mockReset();
    mocks.compileIntent.mockReset();
    mocks.hydrateScreenOccHistory.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("Case 1: isolates isProcessing and abort controllers per sessionKey", async () => {
    const deferredA = createDeferred<{
      id: string;
      intentType: string;
      status: "clarifying";
      ambiguityScore: number;
      clarificationVariants: [];
      targetScope: { screenKeys: string[] };
    }>();
    const deferredB = createDeferred<{
      id: string;
      intentType: string;
      status: "clarifying";
      ambiguityScore: number;
      clarificationVariants: [];
      targetScope: { screenKeys: string[] };
    }>();

    const signalsByPrompt = new Map<string, AbortSignal>();
    mocks.compileIntent.mockImplementation(
      (_projectId: string, input: { rawPrompt: string }, options?: { signal?: AbortSignal }) => {
        if (options?.signal) {
          signalsByPrompt.set(input.rawPrompt, options.signal);
        }
        return input.rawPrompt.includes("Session A") ? deferredA.promise : deferredB.promise;
      }
    );

    const { result, rerender } = renderHook(
      ({ sessionId }: { sessionId: string }) =>
        useAgentChatConversation({
          projectId: PROJECT_ID,
          activeSessionId: sessionId,
          attachmentChips: [],
        }),
      { initialProps: { sessionId: "session-iso-a" } }
    );

    act(() => {
      result.current.setInputValue("Build Session A");
    });
    act(() => {
      result.current.handleSend();
    });

    expect(result.current.isProcessing).toBe(true);
    const signalA = signalsByPrompt.get("Build Session A");
    expect(signalA).toBeDefined();
    expect(signalA?.aborted).toBe(false);

    rerender({ sessionId: "session-iso-b" });
    expect(result.current.isProcessing).toBe(false);

    act(() => {
      result.current.setInputValue("Build Session B");
    });
    act(() => {
      result.current.handleSend();
    });
    expect(result.current.isProcessing).toBe(true);
    const signalB = signalsByPrompt.get("Build Session B");
    expect(signalB).toBeDefined();
    expect(signalB?.aborted).toBe(false);

    act(() => {
      result.current.handleStop();
    });
    expect(result.current.isProcessing).toBe(false);
    expect(signalB?.aborted).toBe(true);
    expect(signalA?.aborted).toBe(false);

    rerender({ sessionId: "session-iso-a" });
    expect(result.current.isProcessing).toBe(true);

    deferredA.resolve({
      id: "intent-a",
      intentType: "SCREEN_CREATE",
      status: "clarifying",
      ambiguityScore: 0.2,
      clarificationVariants: [],
      targetScope: { screenKeys: ["SCR-01"] },
    });
    deferredB.resolve({
      id: "intent-b",
      intentType: "SCREEN_CREATE",
      status: "clarifying",
      ambiguityScore: 0.2,
      clarificationVariants: [],
      targetScope: { screenKeys: ["SCR-02"] },
    });

    await waitFor(() => {
      expect(result.current.isProcessing).toBe(false);
    });
  });

  it("Case 2: clears activePortal on activeSessionId switch so getSnapshot receives undefined", async () => {
    mocks.sessionManagerState = {
      projects: [{ id: PROJECT_ID, name: "Project 1" }],
      sessions: [
        { id: "session-a", title: "Session A", projectId: PROJECT_ID, updatedAt: "now" },
        { id: "session-b", title: "Session B", projectId: PROJECT_ID, updatedAt: "now" },
      ],
      activeSessionId: "session-a",
      activeProjectId: PROJECT_ID,
    };

    mocks.getSnapshot.mockResolvedValue({
      graphId: "graph-1",
      portalKey: "studio-workspace",
      availablePortals: [
        {
          portalKey: "studio-workspace",
          title: "Studio",
          graphId: "graph-1",
          nodeCount: 27,
        },
      ],
      graphVersion: 1,
      layoutVersion: 1,
      revision: 1,
      nodes: [],
      transitions: [],
    });

    const { result, rerender } = renderHook(() =>
      useWorkbenchShellState(EMPTY_NODES, EMPTY_TRANSITIONS, PROJECT_ID)
    );

    await waitFor(() => {
      expect(result.current.isFlowHydrated).toBe(true);
    });
    expect(mocks.getSnapshot).toHaveBeenCalledWith(PROJECT_ID, undefined, "session-a");

    mocks.getSnapshot.mockClear();
    mocks.sessionManagerState = {
      ...mocks.sessionManagerState,
      activeSessionId: "session-b",
    };

    rerender();

    await waitFor(() => {
      expect(mocks.getSnapshot).toHaveBeenCalledWith(PROJECT_ID, undefined, "session-b");
    });
    expect(mocks.getSnapshot).not.toHaveBeenCalledWith(PROJECT_ID, "default", "session-b");
  });

  it("Case 3: DagPortalSwitcherBar renders when a single available portal mismatches activePortalKey", () => {
    const onSelectPortal = vi.fn();
    render(
      <DagPortalSwitcherBar
        activePortalKey="default"
        availablePortals={[
          { portalKey: "studio-workspace", title: "Studio", graphId: "g1", nodeCount: 27 },
        ]}
        onSelectPortal={onSelectPortal}
      />
    );

    expect(screen.getByTestId("dag-portal-switcher-bar")).toBeTruthy();
    const portalTab = screen.getByTestId("portal-tab-studio-workspace");
    expect(portalTab.textContent).toContain("Studio");
    expect(portalTab.textContent).toContain("27");
    fireEvent.click(portalTab);
    expect(onSelectPortal).toHaveBeenCalledWith("studio-workspace");

    cleanup();

    render(
      <DagPortalSwitcherBar
        activePortalKey="studio-workspace"
        availablePortals={[
          { portalKey: "studio-workspace", title: "Studio", graphId: "g1", nodeCount: 27 },
        ]}
      />
    );
    expect(screen.getByTestId("dag-portal-switcher-bar")).toBeTruthy();
    expect(screen.getByTestId("portal-tab-studio-workspace")).toBeTruthy();
    expect(screen.queryByTestId("portal-tab-all")).toBeNull();

    cleanup();

    render(<DagPortalSwitcherBar activePortalKey="default" availablePortals={[]} />);
    expect(screen.queryByTestId("dag-portal-switcher-bar")).toBeNull();
  });

  it("Case 4: skips sketch-polish hydration when hasActiveScreen=false and ignores mismatched sessionId preview events", async () => {
    const { rerender } = renderHook(
      ({ hasActiveScreen, screenId }: { hasActiveScreen: boolean; screenId: string }) =>
        useSketchPolishController({
          projectId: PROJECT_ID,
          sessionId: "session-a",
          screenId,
          hasActiveScreen,
          locale: "en",
        }),
      { initialProps: { hasActiveScreen: false, screenId: "default" } }
    );

    expect(mocks.hydrateScreenOccHistory).not.toHaveBeenCalled();

    rerender({ hasActiveScreen: true, screenId: "SCR-01" });
    await waitFor(() => {
      expect(mocks.hydrateScreenOccHistory).toHaveBeenCalledWith(PROJECT_ID, "SCR-01", undefined);
    });

    const onSetCustomHtml = vi.fn();
    render(
      <DualPaneStageTestHarness
        projectId={PROJECT_ID}
        sessionId="session-a"
        onSetCustomHtml={onSetCustomHtml}
      />
    );

    act(() => {
      window.dispatchEvent(
        new CustomEvent("cowok:chat-preview-html", {
          detail: {
            projectId: PROJECT_ID,
            sessionId: "session-b",
            html: "<div data-testid='mismatched'>Session B HTML</div>",
          },
        })
      );
    });
    expect(onSetCustomHtml).not.toHaveBeenCalled();

    act(() => {
      window.dispatchEvent(
        new CustomEvent("cowok:chat-preview-html", {
          detail: {
            projectId: PROJECT_ID,
            sessionId: "session-a",
            html: "<div data-testid='matched'>Session A HTML</div>",
          },
        })
      );
    });
    expect(onSetCustomHtml).toHaveBeenCalledWith(
      expect.any(String),
      "<div data-testid='matched'>Session A HTML</div>"
    );
  });

  it("Case 5: isolates useChatTurnQueue across sessions so switching A -> B does not drain B and finishing A drains A", () => {
    const stoppedManuallyRef = { current: false };
    const stoppedManuallyBySessionRef = { current: new Map<string, boolean>() };
    const onDispatchExplicitTurn = vi.fn();
    const setInputValue = vi.fn();
    const onStopActiveTurn = vi.fn();

    const { result, rerender } = renderHook(
      ({
        sessionKey,
        activeSessionId,
        isProcessing,
        processingBySession,
      }: {
        sessionKey: string;
        activeSessionId: string;
        isProcessing: boolean;
        processingBySession: Record<string, boolean>;
      }) =>
        useChatTurnQueue({
          sessionKey,
          projectId: PROJECT_ID,
          activeSessionId,
          isProcessing,
          processingBySession,
          stoppedManuallyRef,
          stoppedManuallyBySessionRef,
          setInputValue,
          onStopActiveTurn,
          onDispatchExplicitTurn,
          formatTime: () => "10:00",
          t: (_k, f) => f,
        }),
      {
        initialProps: {
          sessionKey: `${PROJECT_ID}::session-a`,
          activeSessionId: "session-a",
          isProcessing: true,
          processingBySession: { [`${PROJECT_ID}::session-a`]: true },
        },
      }
    );

    act(() => {
      result.current.enqueueTurn({ text: "Follow-up A", attachmentChips: [] });
    });
    expect(result.current.queuedTurns).toHaveLength(1);

    rerender({
      sessionKey: `${PROJECT_ID}::session-b`,
      activeSessionId: "session-b",
      isProcessing: false,
      processingBySession: {
        [`${PROJECT_ID}::session-a`]: true,
        [`${PROJECT_ID}::session-b`]: false,
      },
    });
    expect(result.current.queuedTurns).toHaveLength(0);
    expect(onDispatchExplicitTurn).not.toHaveBeenCalled();

    rerender({
      sessionKey: `${PROJECT_ID}::session-b`,
      activeSessionId: "session-b",
      isProcessing: false,
      processingBySession: {
        [`${PROJECT_ID}::session-a`]: false,
        [`${PROJECT_ID}::session-b`]: false,
      },
    });
    expect(onDispatchExplicitTurn).toHaveBeenCalledTimes(1);
    expect(onDispatchExplicitTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "Follow-up A",
        targetSessionKey: `${PROJECT_ID}::session-a`,
        targetSessionId: "session-a",
      })
    );
  });

  it("Case 6: prevents 1-frame bleed in useBotFleetLiveStream on session switch and restores buffered trace", async () => {
    const onSteerInjectedRef = { current: null };
    let emittedA = false;
    mocks.streamSessionEvents.mockImplementation(
      async (params: {
        sessionId: string;
        onEvent: (ev: {
          eventType: string;
          executionId: string;
          sessionId: string;
          projectId: string;
          delta?: string;
          timestampMs: number;
        }) => void;
      }) => {
        if (params.sessionId === "session-a" && !emittedA) {
          emittedA = true;
          params.onEvent({
            eventType: "text.delta",
            executionId: "exec-a",
            sessionId: "session-a",
            projectId: PROJECT_ID,
            delta: "Streaming A",
            timestampMs: 1000,
          });
        }
      }
    );

    const { result, rerender } = renderHook(
      ({ isProcessing, activeSessionId }: { isProcessing: boolean; activeSessionId: string }) =>
        useBotFleetLiveStream({
          isProcessing,
          projectId: PROJECT_ID,
          activeSessionId,
          onSteerInjectedRef,
        }),
      { initialProps: { isProcessing: true, activeSessionId: "session-a" } }
    );

    await waitFor(() => {
      expect(result.current?.streamingText).toBe("Streaming A");
    });

    rerender({ isProcessing: false, activeSessionId: "session-b" });
    expect(result.current).toBeNull();

    rerender({ isProcessing: true, activeSessionId: "session-a" });
    expect(result.current?.streamingText).toBe("Streaming A");
  });

  it("Case 7: resets activeSubState, highlightedRegionId, and isCmsDrawerOpen on session switch in useDualPaneViewportState", () => {
    const activeTab: CanvasTabItem = {
      id: "tab-userflow",
      title: "app-flow.html",
      iconName: "globe",
      format: "dag",
      defaultLens: "userflow",
    };
    const { result, rerender } = renderHook(
      ({ sessionKey }: { sessionKey: string }) => useDualPaneViewportState(activeTab, sessionKey),
      { initialProps: { sessionKey: `${PROJECT_ID}::session-a` } }
    );

    act(() => {
      result.current.setActiveSubState("ERROR");
      result.current.setHighlightedRegionId("region-hero");
      result.current.setIsCmsDrawerOpen(true);
    });
    expect(result.current.activeSubState).toBe("ERROR");
    expect(result.current.highlightedRegionId).toBe("region-hero");
    expect(result.current.isCmsDrawerOpen).toBe(true);

    rerender({ sessionKey: `${PROJECT_ID}::session-b` });
    expect(result.current.activeSubState).toBe("DEFAULT");
    expect(result.current.highlightedRegionId).toBe("");
    expect(result.current.isCmsDrawerOpen).toBe(false);
  });

  it("Case 8: clears canUndo and syncError in useSketchPolishController when switching to an empty DAG", async () => {
    mocks.hydrateScreenOccHistory.mockRejectedValueOnce(new Error("hydrate_boom"));

    const { result, rerender } = renderHook(
      ({ sessionId, hasActiveScreen, screenId }: { sessionId: string; hasActiveScreen: boolean; screenId: string }) =>
        useSketchPolishController({
          projectId: PROJECT_ID,
          sessionId,
          screenId,
          hasActiveScreen,
          locale: "en",
        }),
      { initialProps: { sessionId: "session-a", hasActiveScreen: true, screenId: "SCR-01" } }
    );

    await waitFor(() => {
      expect(result.current.syncError).toBe("hydrate_boom");
    });

    act(() => {
      result.current.handleSelectChip("denser-layout");
    });
    expect(result.current.canUndo).toBe(true);

    mocks.getClarifySession.mockClear();
    rerender({ sessionId: "session-b", hasActiveScreen: false, screenId: "default" });

    expect(result.current.canUndo).toBe(false);
    expect(result.current.syncError).toBeNull();
    expect(mocks.getClarifySession).not.toHaveBeenCalled();
  });

  it("Case 9: routes cross-project queued background turn to targetProjectId and ignores active project's selectedNodes", async () => {
    const PROJECT_A = "11111111-1111-4111-8111-111111111111";
    const PROJECT_B = "22222222-2222-4222-8222-222222222222";
    mocks.compileIntent.mockResolvedValue({
      id: "intent-a1",
      status: "ready",
      intentType: "design_edit",
      ambiguityScore: 0.1,
    });
    const onDispatchExplicitTurn = vi.fn();

    const { result, rerender } = renderHook(
      (props: {
        projectId: string;
        activeSessionId: string;
        isProcessing: boolean;
        processingBySession: Record<string, boolean>;
      }) =>
        useChatTurnQueue({
          sessionKey: `${props.projectId}::${props.activeSessionId}`,
          projectId: props.projectId,
          activeSessionId: props.activeSessionId,
          isProcessing: props.isProcessing,
          processingBySession: props.processingBySession,
          stoppedManuallyRef: { current: false },
          setInputValue: vi.fn(),
          onStopActiveTurn: vi.fn(),
          formatTime: (ms) => String(ms),
          t: (_k, f) => f,
          onDispatchExplicitTurn,
        }),
      {
        initialProps: {
          projectId: PROJECT_A,
          activeSessionId: "sess-a",
          isProcessing: true,
          processingBySession: { [`${PROJECT_A}::sess-a`]: true },
        },
      }
    );

    await act(async () => {
      result.current.enqueueTurn({ text: "Continue A in background", attachmentChips: [] });
    });

    // User switches to Project B / sess-b while Project A / sess-a is still running
    rerender({
      projectId: PROJECT_B,
      activeSessionId: "sess-b",
      isProcessing: false,
      processingBySession: { [`${PROJECT_A}::sess-a`]: true, [`${PROJECT_B}::sess-b`]: false },
    });

    // Project A finishes in the background while user stays on Project B
    rerender({
      projectId: PROJECT_B,
      activeSessionId: "sess-b",
      isProcessing: false,
      processingBySession: { [`${PROJECT_A}::sess-a`]: false, [`${PROJECT_B}::sess-b`]: false },
    });

    expect(onDispatchExplicitTurn).toHaveBeenCalledTimes(1);
    const overrideArg = onDispatchExplicitTurn.mock.calls[0]![0];
    expect(overrideArg).toEqual(
      expect.objectContaining({
        targetSessionKey: `${PROJECT_A}::sess-a`,
        targetSessionId: "sess-a",
        targetProjectId: PROJECT_A,
      })
    );

    // Feed that override into dispatchConversationTurn while conv points to Project B with selectedNodes from B
    const abortBySessionRef = { current: new Map<string, AbortController>() };
    const setSessionProcessing = vi.fn();
    mocks.compileIntent.mockClear();

    act(() => {
      dispatchConversationTurn({
        sessionKey: `${PROJECT_B}::sess-b`,
        inputValue: "",
        conv: {
          projectId: PROJECT_B,
          activeSessionId: "sess-b",
          selectedNodes: [
            { id: "node-b1", projectId: PROJECT_B, screenKey: "b1", title: "B1", x: 0, y: 0, isPopup: false } as unknown as WorkbenchNode,
            { id: "node-b2", projectId: PROJECT_B, screenKey: "b2", title: "B2", x: 0, y: 0, isPopup: false } as unknown as WorkbenchNode,
          ],
          attachmentChips: [],
        },
        lastSendBySessionRef: { current: new Map() },
        clearInput: vi.fn(),
        enterpriseLocalOnlyLock: false,
        setChatVaultError: vi.fn(),
        abortBySessionRef,
        setSessionProcessing,
        coordinator: {} as never,
        t: (_k, f) => f,
        formatTime: (ms) => String(ms),
        formatNumber: String,
        overrideTurn: overrideArg,
      });
    });

    await waitFor(() => {
      expect(mocks.compileIntent).toHaveBeenCalledWith(
        PROJECT_A,
        expect.objectContaining({ rawPrompt: expect.stringContaining("Continue A in background") }),
        expect.anything()
      );
    });
  });
});
