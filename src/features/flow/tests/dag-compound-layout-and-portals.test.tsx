// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { FlowGraphSnapshotSchema } from "@/lib/validations/flow-workbench";
import { apiFlowWorkbench } from "@/api/flow-workbench";
import { matchBffRoute } from "@/lib/vite-bff-routes";
import { saveSessionDraft, loadSessionDraft } from "../store/session-recovery";
import { createInitialWorkbenchState } from "../store/flow-workbench-mutations";
import { createNewFlowWorkbenchStore } from "../store/flow-workbench-store";
import { applyHydrateFromSnapshotDto } from "../store/flow-workbench-actions";
import { CoordinateSyncQueue } from "../store/coordinate-sync-queue";
import { enqueueSerializedScreenPatch, getScreenOccState, setScreenOccState } from "@/lib/sketch-polish-occ-store";
import { buildAppCmsStorageKey } from "../hooks/appScreenCmsHelpers";
import { DagCanvas2D } from "../components/DagCanvas2D";
import { DagNodeCard } from "../components/DagNodeCard";
import { EdgeConditionInspector } from "../components/EdgeConditionInspector";
import {
  computeTopologicalAutoLayout,
  isCollapsedOrOverlappingLayout,
  type AutoLayoutNodeLike,
  type AutoLayoutTransitionLike,
} from "../utils/dag-auto-layout";
import {
  computeEdgeRoutingContext,
  deoverlapLabelPositions,
  routeTransitionEdge,
} from "../utils/dag-edge-router";
import { DagPortalSwitcherBar } from "../components/DagPortalSwitcherBar";

describe("2-Level Compound Sugiyama Layout & Multi-Portal Opt 1", () => {
  afterEach(() => {
    cleanup();
  });
  it("detects flat single-row multi-cluster layout and stacks clusters without bbox overlap", () => {
    const flatNodes: AutoLayoutNodeLike[] = [
      { id: "set1", screenKey: "settings-api-keys", nodeType: "screen", clusterId: "settings", posX: 0, posY: 80 },
      { id: "hub1", screenKey: "projects-hub", nodeType: "screen", clusterId: "projects-hub", posX: 320, posY: 80 },
      { id: "new1", screenKey: "new-project-modal", nodeType: "modal", clusterId: "projects-hub", posX: 640, posY: 80 },
      { id: "stu1", screenKey: "studio-workspace", nodeType: "screen", clusterId: "studio-workspace", posX: 960, posY: 80 },
      { id: "rub1", screenKey: "scene-inspector", nodeType: "modal", clusterId: "studio-workspace", posX: 1280, posY: 80 },
      { id: "brd1", screenKey: "brand-vault", nodeType: "screen", clusterId: "brand-assets", posX: 1600, posY: 80 },
    ];
    expect(isCollapsedOrOverlappingLayout(flatNodes)).toBe(true);

    const edges: AutoLayoutTransitionLike[] = [
      { sourceNodeId: "hub1", targetNodeId: "new1", edgeType: "main" },
      { sourceNodeId: "stu1", targetNodeId: "rub1", edgeType: "main" },
    ];
    const laidOut = computeTopologicalAutoLayout(flatNodes, edges);
    const byId = new Map(laidOut.map((n) => [n.id, n]));

    expect(byId.get("hub1")!.posY).toBeLessThan(byId.get("stu1")!.posY);
    expect(byId.get("stu1")!.posY).toBeLessThan(byId.get("brd1")!.posY);
    expect(byId.get("brd1")!.posY).toBeLessThan(byId.get("set1")!.posY);

    expect(byId.get("new1")!.posX).toBe(byId.get("hub1")!.posX);
    expect(byId.get("new1")!.posY).toBeGreaterThan(byId.get("hub1")!.posY);
    expect(byId.get("rub1")!.posX).toBe(byId.get("stu1")!.posX);
    expect(byId.get("rub1")!.posY).toBeGreaterThan(byId.get("stu1")!.posY);
  });

  it("wraps >12 satellite modals across rows without AABB bounding-box overlap", () => {
    const nodes: AutoLayoutNodeLike[] = [
      { id: "p0", screenKey: "p0", nodeType: "screen", clusterId: "core", posX: 0, posY: 0 },
      { id: "p1", screenKey: "p1", nodeType: "screen", clusterId: "core", posX: 0, posY: 0 },
      { id: "p2", screenKey: "p2", nodeType: "screen", clusterId: "core", posX: 0, posY: 0 },
    ];
    const edges: AutoLayoutTransitionLike[] = [
      { sourceNodeId: "p0", targetNodeId: "p1", edgeType: "main" },
      { sourceNodeId: "p0", targetNodeId: "p2", edgeType: "main" },
    ];
    for (let i = 0; i < 15; i += 1) {
      const mid = `m-${i}`;
      nodes.push({ id: mid, screenKey: mid, nodeType: "modal", clusterId: "core", posX: 0, posY: 0 });
      edges.push({ sourceNodeId: "p0", targetNodeId: mid, edgeType: "main" });
    }
    const laidOut = computeTopologicalAutoLayout(nodes, edges);
    for (let i = 0; i < laidOut.length; i += 1) {
      for (let j = i + 1; j < laidOut.length; j += 1) {
        const dx = Math.abs(laidOut[i]!.posX - laidOut[j]!.posX);
        const dy = Math.abs(laidOut[i]!.posY - laidOut[j]!.posY);
        expect(dx >= 220 || dy >= 140).toBe(true);
      }
    }
  });

  it("uses contrast-safe var(--action-primary-fg), aria-label on close, and inline create errors", async () => {
    const onCreatePortal = vi.fn().mockRejectedValue(new Error("409 Portal exists"));
    const onSelectPortal = vi.fn();
    render(
      <DagPortalSwitcherBar
        activePortalKey="customer-app"
        availablePortals={[
          { portalKey: "customer-app", title: "Customer App", graphId: "g1", nodeCount: 4 },
          { portalKey: "admin-portal", title: "Admin Portal", graphId: "g2", nodeCount: 3 },
        ]}
        onSelectPortal={onSelectPortal}
        onCreatePortal={onCreatePortal}
      />
    );
    const activeTab = screen.getByTestId("portal-tab-customer-app");
    expect(activeTab.style.color).toBe("var(--action-primary-fg)");
    expect(activeTab.outerHTML).not.toContain("#fff");

    fireEvent.click(screen.getByTestId("portal-add-btn"));
    expect(screen.getByRole("button", { name: "Đóng" })).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText("Tên portal..."), { target: { value: "Billing Ops" } });
    fireEvent.submit(screen.getByPlaceholderText("Tên portal...").closest("form")!);
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("409 Portal exists");
    });

    fireEvent.click(screen.getByTestId("portal-tab-admin-portal"));
    expect(onSelectPortal).toHaveBeenCalledWith("admin-portal");
  });

  it("hides + add button in read-only overview mode and isolates sessionStorage drafts per portalKey", () => {
    render(
      <DagPortalSwitcherBar
        activePortalKey="all"
        isReadOnly
        availablePortals={[
          { portalKey: "customer-app", title: "Customer", graphId: "g1", nodeCount: 2 },
          { portalKey: "admin-portal", title: "Admin", graphId: "g2", nodeCount: 2 },
        ]}
        onCreatePortal={vi.fn()}
      />
    );
    expect(screen.queryByTestId("portal-add-btn")).toBeNull();

    saveSessionDraft({
      schema: "cowok-design.draft-session.v2",
      projectId: "proj-1",
      portalKey: "customer-app",
      draftId: "draft-a",
      baseSnapshot: { graphVersion: 1, layoutVersion: 1, nodes: [], transitions: [], portalKey: "customer-app" },
      nodes: [],
      transitions: [],
      savedAt: Date.now(),
    });
    expect(loadSessionDraft("proj-1", "customer-app")?.draftId).toBe("draft-a");
    expect(loadSessionDraft("proj-1", "admin-portal")).toBeNull();
  });

  it("registers POST /api/projects/:id/flow/portals in Vite BFF router", () => {
    const matched = matchBffRoute("POST", "/api/projects/proj-123/flow/portals");
    expect(matched).not.toBeNull();
    expect(matched?.params).toEqual({ id: "proj-123" });
  });

  it("parses FlowGraphSnapshotSchema backward-compatibly with and without portal fields", () => {
    const legacy = FlowGraphSnapshotSchema.parse({
      graphId: "g1",
      graphVersion: 1,
      layoutVersion: 1,
      nodes: [],
      transitions: [],
    });
    expect(legacy.portalKey).toBe("default");
    expect(legacy.availablePortals).toEqual([]);

    const multi = FlowGraphSnapshotSchema.parse({
      graphId: "g2",
      portalKey: "admin-portal",
      availablePortals: [{ portalKey: "customer-app", title: "Customer", graphId: "g1", nodeCount: 3 }],
      graphVersion: 2,
      layoutVersion: 2,
      nodes: [],
      transitions: [],
    });
    expect(multi.portalKey).toBe("admin-portal");
    expect(multi.availablePortals).toHaveLength(1);
  });
});

describe("Round 2 Multi-Portal Read-Only, Draft Restore, Cancel & Slug Guards", () => {
  afterEach(() => {
    cleanup();
  });
  it("F2: restores portal sessionStorage draft AND rebuilds clusters during snapshot hydration", () => {
    const portalKey = "creator-studio";
    saveSessionDraft({
      schema: "cowok-design.draft-session.v2",
      projectId: "proj-f2",
      portalKey,
      draftId: "draft-f2",
      baseSnapshot: { graphVersion: 3, layoutVersion: 2, nodes: [], transitions: [], portalKey },
      nodes: [
        {
          id: "n-draft",
          screenKey: "draft-screen",
          title: "Draft Screen",
          nodeType: "screen",
          clusterId: "draft-cluster",
          status: "draft",
          posX: 120,
          posY: 160,
          version: 1,
          layoutVersion: 1,
          activeSubState: "DEFAULT",
          fixtureRef: "DEFAULT",
        },
      ],
      transitions: [],
      savedAt: Date.now(),
    });
    const state = createInitialWorkbenchState([], [], "proj-f2");
    applyHydrateFromSnapshotDto(
      state,
      {
        graphId: "g-creator",
        portalKey,
        availablePortals: [],
        graphVersion: 3,
        revision: 3,
        layoutVersion: 2,
        nodes: [],
        transitions: [],
      },
      true
    );
    expect(state.isDraftDirty).toBe(true);
    expect(state.draftId).toBe("draft-f2");
    expect(state.nodes).toHaveLength(1);
    expect(state.clusters.some((c) => c.id === "draft-cluster")).toBe(true);
  });

  it("F3: enforces readOnly across DagNodeCard and EdgeConditionInspector", () => {
    const onUpdateNote = vi.fn();
    const onRenameNode = vi.fn();
    const onReverse = vi.fn();
    const onDelete = vi.fn();
    const nodeWidth = 220;
    const nodeHeight = 120;
    render(
      <>
        <DagNodeCard
          node={{
            id: "node-ro",
            screenKey: "settings",
            title: "Settings",
            nodeType: "screen",
            status: "synced",
            posX: 40,
            posY: 40,
            version: 1,
            layoutVersion: 1,
            activeSubState: "DEFAULT",
            fixtureRef: "DEFAULT",
            note: "locked note",
          }}
          isSelected
          readOnly
          onNodeMouseDown={vi.fn()}
          onPortMouseDown={vi.fn()}
          onUpdateNote={onUpdateNote}
          onRenameNode={onRenameNode}
          nodeWidth={nodeWidth}
          nodeHeight={nodeHeight}
        />
        <EdgeConditionInspector
          readOnly
          transition={{
            id: "edge-ro",
            sourceNodeId: "node-a",
            targetNodeId: "node-b",
            edgeType: "main",
            triggerEvent: "onClick",
            status: "synced",
            version: 1,
          }}
          onUpdate={vi.fn()}
          onReverse={onReverse}
          onDelete={onDelete}
          onClose={vi.fn()}
        />
      </>
    );
    expect(screen.getByText("locked note")).toBeTruthy();
    expect(document.querySelector(".dag-node-menu-trigger")).toBeNull();
    expect(screen.queryByPlaceholderText(/Thêm ghi chú|Add note/i)).toBeNull();
    fireEvent.doubleClick(screen.getByText("Settings"));
    expect(screen.queryByTestId("rename-node-input-node-ro")).toBeNull();
    expect(screen.queryByTestId("reverse-edge-btn")).toBeNull();
    expect(screen.queryByTestId("delete-edge-btn")).toBeNull();
  });

  it("F5: CoordinateSyncQueue.cancelPending drops pre-switch queued flushes", async () => {
    const debounceMs = 15;
    const waitMs = 35;
    const batchSpy = vi.spyOn(apiFlowWorkbench, "batchUpdateNodePositions").mockResolvedValue({
      layoutVersion: 2,
      nodes: [],
    });
    try {
      const queue = new CoordinateSyncQueue(debounceMs);
      const result = queue.enqueueMove(
        {
          projectId: "proj-f5",
          activePortalKey: "creator-studio",
          isDeploying: () => false,
          isPersistedNode: () => true,
          getNodeLayoutVersion: () => 1,
          onLayoutSynced: vi.fn(),
          onStaleLayoutResync: async () => {},
        },
        "n-1",
        300,
        240
      );
      expect(result).toBe("queued_persisted");
      queue.cancelPending();
      await new Promise((r) => setTimeout(r, waitMs));
      expect(batchSpy).not.toHaveBeenCalled();
    } finally {
      batchSpy.mockRestore();
    }
  });

  it("F6: normalizes diacritics and leading punctuation when deriving new portalKey", async () => {
    const onCreatePortal = vi.fn().mockResolvedValue(undefined);
    render(
      <DagPortalSwitcherBar
        activePortalKey="creator-studio"
        availablePortals={[
          { portalKey: "creator-studio", title: "Creator", graphId: "g1", nodeCount: 2 },
          { portalKey: "admin-ops", title: "Admin", graphId: "g2", nodeCount: 2 },
        ]}
        onCreatePortal={onCreatePortal}
      />
    );
    fireEvent.click(screen.getByTestId("portal-add-btn"));
    const input = screen.getByPlaceholderText("Tên portal...");
    fireEvent.change(input, { target: { value: "---Quản Trị 🚀" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => {
      expect(onCreatePortal).toHaveBeenCalledWith("quan-tri", "---Quản Trị 🚀");
    });
  });

  it("Round3 F6: converts Vietnamese Đ/đ to d and deduplicates existing portal slugs", async () => {
    const onCreatePortal = vi.fn().mockResolvedValue(undefined);
    render(
      <DagPortalSwitcherBar
        activePortalKey="diem-ban"
        availablePortals={[
          { portalKey: "diem-ban", title: "Điểm Bán", graphId: "g1", nodeCount: 1 },
          { portalKey: "admin-ops", title: "Admin", graphId: "g2", nodeCount: 1 },
        ]}
        onCreatePortal={onCreatePortal}
      />
    );
    fireEvent.click(screen.getByTestId("portal-add-btn"));
    const input = screen.getByPlaceholderText("Tên portal...");
    fireEvent.change(input, { target: { value: "Điểm Bán" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => {
      expect(onCreatePortal).toHaveBeenCalledWith("diem-ban-2", "Điểm Bán");
    });
  });

  it("Round3 F5: blocks all store writes in 'all' overview mode while keeping canvas click-to-inspect working", async () => {
    const store = createNewFlowWorkbenchStore([], [], { projectId: "proj-ro" });
    store.hydrateFromSnapshot({
      graphId: "all",
      portalKey: "all",
      availablePortals: [
        { portalKey: "a", title: "A", graphId: "ga", nodeCount: 1 },
        { portalKey: "b", title: "B", graphId: "gb", nodeCount: 1 },
      ],
      graphVersion: 1,
      revision: 1,
      layoutVersion: 1,
      nodes: [
        {
          id: "n-inspect",
          portalId: "core",
          screenKey: "home",
          title: "Overview Home",
          nodeType: "screen",
          routePath: "/",
          componentEntryPath: "",
          fixtureRef: "DEFAULT",
          fixtureJson: "{}",
          note: "",
          viewportPreset: "desktop-1440",
          portalGroup: null,
          sharedAppShellId: null,
          miniSkeletonHtml: null,
          ctaPillsJson: "[]",
          posX: 80,
          posY: 80,
          version: 1,
          layoutVersion: 1,
          revision: 1,
          tenantId: "local-default",
          projectId: "proj-ro",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
        },
      ],
      transitions: [],
    }, false);
    expect(store.addNode({ id: "blocked", screenKey: "x", title: "X", nodeType: "screen", posX: 0, posY: 0, layoutVersion: 1 })).toBeNull();
    const deployRes = await store.syncDeployDraft("proj-ro");
    expect(deployRes.ok).toBe(false);

    const onSelectNode = vi.fn();
    render(
      <DagCanvas2D
        state={store.getState()}
        projectId="proj-ro"
        onUpdatePosition={vi.fn()}
        onSetViewport={vi.fn()}
        onSelectNode={onSelectNode}
        onSelectTransition={vi.fn()}
        onUpdateNodeNote={vi.fn()}
        onAddNode={vi.fn()}
        onAddTransition={vi.fn()}
        onUndo={vi.fn()}
        onRedo={vi.fn()}
      />
    );
    fireEvent.mouseDown(screen.getByTestId("dag-node-n-inspect"));
    expect(onSelectNode).toHaveBeenCalledWith("n-inspect", false);
    expect((screen.getByLabelText("Hoàn tác") as HTMLButtonElement).disabled).toBe(true);
  });

  it("Round3 F9: places >64 satellite modals around 1 parent without 260x175 AABB collision", () => {
    const totalModals = 68;
    const minSepW = 260;
    const minSepH = 175;
    const nodes: AutoLayoutNodeLike[] = [
      { id: "root", screenKey: "root", nodeType: "screen", clusterId: "core", posX: 0, posY: 0 },
      ...Array.from({ length: totalModals }, (_, i) => ({
        id: `m-${i}`, screenKey: `m-${i}`, nodeType: "modal", clusterId: "core", posX: 0, posY: 0,
      })),
    ];
    const edges: AutoLayoutTransitionLike[] = Array.from({ length: totalModals }, (_, i) => ({
      sourceNodeId: "root", targetNodeId: `m-${i}`, edgeType: "main",
    }));
    const laidOut = computeTopologicalAutoLayout(nodes, edges);
    for (let i = 0; i < laidOut.length; i += 1) {
      for (let j = i + 1; j < laidOut.length; j += 1) {
        const dx = Math.abs(laidOut[i]!.posX - laidOut[j]!.posX);
        const dy = Math.abs(laidOut[i]!.posY - laidOut[j]!.posY);
        expect(dx >= minSepW || dy >= minSepH).toBe(true);
      }
    }
  });

  it("Round4 F-05/F-08/F-09: OCC isolation, CMS storage scoping, and CoordinateSyncQueue serialization", async () => {
    setScreenOccState("proj-r4", "settings", { rev: 3, sha: "a".repeat(64) }, "default");
    expect(getScreenOccState("proj-r4", "settings", "admin-ops").rev).toBe(0);
    await expect(
      enqueueSerializedScreenPatch({
        projectId: "proj-r4",
        screenId: "settings",
        portalKey: "all",
        ffId: "sec-header",
        opKind: "TEXT_EDIT",
        payloadJson: { text: "blocked" },
      })
    ).rejects.toThrow(/READ_ONLY_OVERVIEW/);

    expect(buildAppCmsStorageKey({ tenantId: "t1", projectId: "p1", portalKey: "creator-studio" })).not.toBe(
      buildAppCmsStorageKey({ tenantId: "t1", projectId: "p1", portalKey: "admin-ops" })
    );

    const callOrder: string[] = [];
    const origBatch = apiFlowWorkbench.batchUpdateNodePositions;
    const origUpdate = apiFlowWorkbench.updateNode;
    apiFlowWorkbench.updateNode = vi.fn(async () => {
      callOrder.push("drain:start");
      await new Promise((r) => setTimeout(r, 25));
      callOrder.push("drain:end");
      return { id: "n1", layoutVersion: 2 } as unknown as Awaited<ReturnType<typeof apiFlowWorkbench.updateNode>>;
    });
    apiFlowWorkbench.batchUpdateNodePositions = vi.fn(async () => {
      callOrder.push("flushBatch:start");
      return {
        layoutVersion: 2,
        nodes: [{ id: "n1", posX: 300, posY: 300, layoutVersion: 2 }],
      } as unknown as Awaited<ReturnType<typeof apiFlowWorkbench.batchUpdateNodePositions>>;
    });
    try {
      const q = new CoordinateSyncQueue(5);
      const target = {
        projectId: "proj-r4",
        activePortalKey: "creator-studio",
        isDeploying: () => false,
        isPersistedNode: () => true,
        getNodeLayoutVersion: () => 1,
        onLayoutSynced: vi.fn(),
        onStaleLayoutResync: vi.fn(async () => {}),
      };
      q.enqueueMove(target, "n1", 10, 20);
      const drainP = q.drainQueue(target);
      const flushP = q.flushBatchNow(target, [{ id: "n1", screenKey: "s1", title: "S1", posX: 300, posY: 300, version: 1, layoutVersion: 1, status: "synced" }]);
      await Promise.all([drainP, flushP]);
      expect(callOrder.indexOf("drain:end")).toBeLessThan(callOrder.indexOf("flushBatch:start"));
    } finally {
      apiFlowWorkbench.batchUpdateNodePositions = origBatch;
      apiFlowWorkbench.updateNode = origUpdate;
    }
  });

  it("places modal-transitive destination screen to the right with 280x240 clearance in TS layout", () => {
    const nodes: AutoLayoutNodeLike[] = [
      { id: "studio", screenKey: "studio-workbench", nodeType: "screen", clusterId: "3-studio", posX: 0, posY: 0 },
      { id: "lock", screenKey: "modal-picture-lock", nodeType: "modal", clusterId: "3-studio", posX: 0, posY: 0 },
      { id: "render", screenKey: "render-export", nodeType: "screen", clusterId: "3-studio", posX: 0, posY: 0 },
    ];
    const edges: AutoLayoutTransitionLike[] = [
      { sourceNodeId: "studio", targetNodeId: "lock", edgeType: "main" },
      { sourceNodeId: "lock", targetNodeId: "render", edgeType: "main" },
    ];
    const laidOut = computeTopologicalAutoLayout(nodes, edges);
    const byId = new Map(laidOut.map((n) => [n.id, n]));
    expect(byId.get("render")!.posX).toBeGreaterThan(byId.get("studio")!.posX);
    expect(byId.get("render")!.posY).toBe(byId.get("studio")!.posY);
    expect(byId.get("lock")!.posY - byId.get("studio")!.posY).toBeGreaterThanOrEqual(240);
  });

  it("routes cross-cluster edges cleanly through outer orthogonal gutters with fanout separation", () => {
    const nodes = [
      { id: "n1", posX: 60, posY: 80, clusterId: "hub", nodeType: "screen" },
      { id: "n2", posX: 440, posY: 80, clusterId: "hub", nodeType: "screen" },
      { id: "m1", posX: 60, posY: 340, clusterId: "hub", nodeType: "modal" },
      { id: "n3", posX: 60, posY: 600, clusterId: "studio", nodeType: "screen" },
      { id: "n4", posX: 60, posY: 960, clusterId: "settings", nodeType: "screen" },
    ];
    const transitions = [
      { id: "e-horiz", sourceNodeId: "n1", targetNodeId: "n2", edgeType: "main", conditionLabel: "Brand" },
      { id: "e-modal", sourceNodeId: "n1", targetNodeId: "m1", edgeType: "main", conditionLabel: "New" },
      { id: "e-cross-1", sourceNodeId: "n1", targetNodeId: "n3", edgeType: "main", conditionLabel: "Studio" },
      { id: "e-cross-2", sourceNodeId: "n1", targetNodeId: "n4", edgeType: "main", conditionLabel: "Settings" },
    ];
    const ctx = computeEdgeRoutingContext({ nodes, transitions, defaultW: 256, defaultH: 175 });
    const rHoriz = routeTransitionEdge({ transition: transitions[0]!, source: nodes[0]!, target: nodes[1]!, ctx });
    const rModal = routeTransitionEdge({ transition: transitions[1]!, source: nodes[0]!, target: nodes[2]!, ctx });
    const rCross1 = routeTransitionEdge({ transition: transitions[2]!, source: nodes[0]!, target: nodes[3]!, ctx });
    const rCross2 = routeTransitionEdge({ transition: transitions[3]!, source: nodes[0]!, target: nodes[4]!, ctx });

    expect(rHoriz.routeKind).toBe("horizontal-forward");
    expect(rModal.routeKind).toBe("vertical-child");
    expect(rCross1.routeKind).toBe("corridor-left");
    expect(rCross2.routeKind).toBe("corridor-left");
    expect(rCross1.d).toContain("Q ");
    expect(rCross1.midpoint.x).toBeLessThan(ctx.globalMinX);
    expect(rCross1.midpoint.x).not.toBe(rCross2.midpoint.x);
    expect(rCross1.d).not.toBe(rCross2.d);

    const nudged = deoverlapLabelPositions([
      { id: "a", pos: { x: 100, y: 200 }, showLabel: true },
      { id: "b", pos: { x: 110, y: 205 }, showLabel: true },
    ]);
    expect(nudged.get("b")!.y).toBeGreaterThan(205);
  });

  it("collapses DagPortalSwitcherBar into responsive dropdown card in narrow compact mode", async () => {
    const onSelectPortal = vi.fn();
    const onCreatePortal = vi.fn().mockResolvedValue(undefined);
    render(
      <DagPortalSwitcherBar
        compact
        activePortalKey="all"
        availablePortals={[
          { portalKey: "creator-studio", title: "creator-studio", graphId: "g1", nodeCount: 3 },
          { portalKey: "admin-ops", title: "admin-ops", graphId: "g2", nodeCount: 3 },
        ]}
        onSelectPortal={onSelectPortal}
        onCreatePortal={onCreatePortal}
      />
    );
    const bar = screen.getByTestId("dag-portal-switcher-bar");
    expect(bar.getAttribute("data-layout-mode")).toBe("dropdown");
    expect(screen.queryByTestId("portal-switcher-dropdown-menu")).toBeNull();

    const trigger = screen.getByTestId("portal-switcher-dropdown-trigger");
    expect(trigger.textContent).toContain("Liên cổng");
    fireEvent.click(trigger);

    const menu = screen.getByTestId("portal-switcher-dropdown-menu");
    expect(menu.getAttribute("role")).toBe("listbox");
    expect(screen.getByTestId("portal-tab-creator-studio")).toBeTruthy();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("portal-switcher-dropdown-menu")).toBeNull();

    fireEvent.click(trigger);
    fireEvent.click(screen.getByTestId("portal-tab-admin-ops"));
    expect(onSelectPortal).toHaveBeenCalledWith("admin-ops");
    expect(screen.queryByTestId("portal-switcher-dropdown-menu")).toBeNull();

    fireEvent.click(screen.getByTestId("portal-add-btn"));
    fireEvent.change(screen.getByPlaceholderText("Tên portal..."), { target: { value: "Billing Portal" } });
    fireEvent.submit(screen.getByPlaceholderText("Tên portal...").closest("form")!);
    await waitFor(() => {
      expect(onCreatePortal).toHaveBeenCalledWith("billing-portal", "Billing Portal");
    });
  });
});
