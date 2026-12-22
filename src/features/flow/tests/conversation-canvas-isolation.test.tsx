// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiChangeProposal } from "../../../api/change-proposal";
import { apiDeliverables } from "../../../api/deliverables";
import { apiWorkbenchPersistence } from "../../../api/workbench-persistence";
import { useWorkbenchAttachments } from "../../../pages/workbench/hooks/useWorkbenchAttachments";
import { useNodeProposalController } from "../../proposals/hooks/useNodeProposalController";
import { useTabNavigationState } from "../hooks/useCompanionTabNavigation";

const PROJECT_UUID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("Conversation-scoped Canvas Isolation", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("isolates canvas tabs across sessions in the same project and uses session_canvas_tabs for standalone chats", async () => {
    const sess1Tabs = [
      { id: "tab-userflow", title: "app-flow.html", iconName: "globe", format: "dag" as const, filePath: "src/pages/app-flow.html", isClosable: true },
      { id: "tab-md-s1", title: "SPEC-S1.md", iconName: "wiki", format: "md" as const, filePath: "SPEC-S1.md", isClosable: true },
    ];
    const standaloneTabs = [
      { id: "tab-userflow", title: "app-flow.html", iconName: "globe", format: "dag" as const, filePath: "src/pages/app-flow.html", isClosable: true },
      { id: "tab-sa-notes", title: "STANDALONE.md", iconName: "wiki", format: "md" as const, filePath: "STANDALONE.md", isClosable: true },
    ];

    const getWorkspaceSpy = vi.spyOn(apiWorkbenchPersistence, "getWorkspaceTabs").mockImplementation(async (pid, sid) => {
      if (sid === "sess-1") {
        return { projectId: pid, tabs: sess1Tabs, activeTabId: "tab-md-s1", revision: 2, updatedAt: 1000 };
      }
      return { projectId: pid, tabs: [], activeTabId: "", revision: 0, updatedAt: 0 };
    });
    const putWorkspaceSpy = vi.spyOn(apiWorkbenchPersistence, "putWorkspaceTabs").mockResolvedValue({
      projectId: PROJECT_UUID,
      tabs: [],
      activeTabId: "",
      revision: 1,
      updatedAt: 1000,
    });
    const getSessionTabsSpy = vi.spyOn(apiWorkbenchPersistence, "getSessionCanvasTabs").mockResolvedValue({
      projectId: "",
      tabs: standaloneTabs,
      activeTabId: "tab-sa-notes",
      revision: 1,
      updatedAt: 1000,
    });
    vi.spyOn(apiWorkbenchPersistence, "putSessionCanvasTabs").mockResolvedValue({
      projectId: "",
      tabs: [],
      activeTabId: "",
      revision: 1,
      updatedAt: 1000,
    });
    vi.spyOn(apiDeliverables, "listDeliverables").mockResolvedValue({ capsules: [] });

    const { result, rerender } = renderHook(
      ({ projectId, sessionId }: { projectId?: string; sessionId?: string }) =>
        useTabNavigationState(undefined, undefined, projectId, sessionId, "fe-dag"),
      { initialProps: { projectId: PROJECT_UUID as string | undefined, sessionId: "sess-1" as string | undefined } }
    );

    await waitFor(() => expect(result.current.tabs.map((t) => t.id)).toEqual(["tab-userflow", "tab-md-s1"]));
    expect(result.current.activeTab.id).toBe("tab-md-s1");
    expect(getWorkspaceSpy).toHaveBeenCalledWith(PROJECT_UUID, "sess-1");

    rerender({ projectId: PROJECT_UUID, sessionId: "sess-2" });
    expect(result.current.tabs.map((t) => t.id)).toEqual(["tab-userflow"]);
    expect(result.current.activeTab.id).toBe("tab-userflow");
    await waitFor(() => expect(getWorkspaceSpy).toHaveBeenCalledWith(PROJECT_UUID, "sess-2"));
    expect(result.current.tabs.map((t) => t.id)).toEqual(["tab-userflow"]);
    expect(putWorkspaceSpy).not.toHaveBeenCalled();

    rerender({ projectId: PROJECT_UUID, sessionId: "sess-1" });
    await waitFor(() => expect(result.current.tabs.map((t) => t.id)).toEqual(["tab-userflow", "tab-md-s1"]));
    expect(result.current.activeTab.id).toBe("tab-md-s1");

    rerender({ projectId: undefined, sessionId: "standalone-1" });
    await waitFor(() => expect(getSessionTabsSpy).toHaveBeenCalledWith("standalone-1"));
    await waitFor(() => expect(result.current.tabs.map((t) => t.id)).toEqual(["tab-userflow", "tab-sa-notes"]));
    expect(result.current.activeTab.id).toBe("tab-sa-notes");
  });

  it("isolates attached files and quoted snippets per (projectId, sessionId)", () => {
    const insertedTokens: string[] = [];
    const onInsertToken = (ev: Event) => {
      const detail = (ev as CustomEvent<{ token?: string }>).detail;
      if (detail?.token) insertedTokens.push(detail.token);
    };
    window.addEventListener("cowok:insert-composer-token", onInsertToken);
    try {
      const { result, rerender } = renderHook(
        ({ projectId, sessionId }: { projectId?: string; sessionId?: string }) =>
          useWorkbenchAttachments(projectId, sessionId),
        { initialProps: { projectId: PROJECT_UUID as string | undefined, sessionId: "sess-1" as string | undefined } }
      );

      act(() => {
        result.current.handleCommentOnNode("prd-a.md");
      });
      expect(insertedTokens).toEqual(["[Node prd-a.md]"]);

      act(() => {
        result.current.handleAddFileChips(["prd-a.md"], { "prd-a.md": "snippet-a" });
      });
      expect(result.current.attachmentChips).toEqual(["@[File: prd-a.md]"]);

      rerender({ projectId: PROJECT_UUID, sessionId: "sess-2" });
      expect(result.current.attachmentChips).toEqual([]);
      expect(result.current.attachmentSnippets).toEqual({});

      rerender({ projectId: undefined, sessionId: "standalone-1" });
      expect(result.current.attachmentChips).toEqual([]);

      rerender({ projectId: PROJECT_UUID, sessionId: "sess-1" });
      expect(result.current.attachmentChips).toEqual(["@[File: prd-a.md]"]);
      expect(result.current.attachmentSnippets).toEqual({ "@[File: prd-a.md]": "snippet-a" });
    } finally {
      window.removeEventListener("cowok:insert-composer-token", onInsertToken);
    }
  });

  it("clears proposals immediately when switching to a conversation with zero nodes", async () => {
    vi.spyOn(apiChangeProposal, "getProposals").mockResolvedValue([
      {
        id: "11111111-1111-4111-8111-111111111111",
        tenantId: "local-default",
        projectId: PROJECT_UUID,
        nodeId: "node-s1",
        title: "Session 1 proposal",
        description: "",
        status: "pending",
        files: [],
        createdAt: "2026-12-17T00:00:00Z",
        updatedAt: "2026-12-17T00:00:00Z",
      } as never,
    ]);

    const { result, rerender } = renderHook(
      ({ sessionId, sessionNodeIds }: { sessionId: string; sessionNodeIds: string[] }) =>
        useNodeProposalController({
          projectId: PROJECT_UUID,
          activeSessionId: sessionId,
          sessionNodeIds,
          selectedNodeId: null,
          isModalOpen: false,
          isInlineCodeOpen: false,
        }),
      { initialProps: { sessionId: "sess-1", sessionNodeIds: ["node-s1"] } }
    );

    await waitFor(() => expect(result.current.proposalsCount).toBe(1));

    rerender({ sessionId: "sess-2", sessionNodeIds: [] });
    await waitFor(() => expect(result.current.proposalsCount).toBe(0));
  });
});
