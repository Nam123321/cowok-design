// @vitest-environment jsdom
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DagNodePorts } from "../components/DagNodeHeaderAndPorts";
import { DagPortalSwitcherBar } from "../components/DagPortalSwitcherBar";
import { DagSvgEdges } from "../components/DagSvgEdges";
import { DagRightVerticalDock } from "../components/DagRightVerticalDock";
import {
  applyOrthogonalLineJumps,
  buildChamferedOrthogonalPath,
  buildRoundedOrthogonalPath,
  computeEdgeRoutingContext,
  resolveEffectiveSourcePortType,
  routeTransitionEdge,
} from "../utils/dag-edge-router";
import type { WorkbenchNode, WorkbenchTransition } from "../store/flow-workbench-types";

describe("DAG 4-side Ports & Option 5 Hybrid Edge Routing", () => {
  it("routes sibling horizontal fan-out edges through a shared trunk junction and uses orthogonal loopback in branching mode", () => {
    const nodes = [
      { id: "src", posX: 40, posY: 160, clusterId: "main", nodeType: "screen" },
      { id: "dst1", posX: 420, posY: 40, clusterId: "main", nodeType: "screen" },
      { id: "dst2", posX: 420, posY: 280, clusterId: "main", nodeType: "screen" },
    ];
    const transitions = [
      { id: "e1", sourceNodeId: "src", targetNodeId: "dst1", edgeType: "main" },
      { id: "e2", sourceNodeId: "src", targetNodeId: "dst2", edgeType: "main" },
      { id: "e-loop", sourceNodeId: "dst2", targetNodeId: "src", edgeType: "loopback" },
    ];

    const ctx = computeEdgeRoutingContext({ nodes, transitions, defaultW: 256, defaultH: 175, edgeStyle: "branching" });
    const r1 = routeTransitionEdge({ transition: transitions[0]!, source: nodes[0]!, target: nodes[1]!, ctx });
    const r2 = routeTransitionEdge({ transition: transitions[1]!, source: nodes[0]!, target: nodes[2]!, ctx });
    const rLoop = routeTransitionEdge({ transition: transitions[2]!, source: nodes[2]!, target: nodes[0]!, ctx });

    expect(r1.junctionPoint).toBeDefined();
    expect(r2.junctionPoint).toEqual(r1.junctionPoint);
    expect(rLoop.d).not.toContain(" C ");
    expect(rLoop.d).toContain("Q ");

    const ctxChamfer = computeEdgeRoutingContext({ nodes, transitions, defaultW: 256, defaultH: 175, edgeStyle: "chamfer45" });
    const rc1 = routeTransitionEdge({ transition: transitions[0]!, source: nodes[0]!, target: nodes[1]!, ctx: ctxChamfer });
    expect(rc1.d).not.toContain("Q ");
    expect(rc1.d).not.toContain(" C ");
    expect(rc1.junctionPoint).toBeDefined();

    const ctxSmooth = computeEdgeRoutingContext({ nodes, transitions, defaultW: 256, defaultH: 175, edgeStyle: "smooth" });
    const rsLoop = routeTransitionEdge({ transition: transitions[2]!, source: nodes[2]!, target: nodes[0]!, ctx: ctxSmooth });
    expect(rsLoop.d).toContain(" C ");
  });

  it("inserts clean SVG arc jumps when non-incident orthogonal edges cross", () => {
    const horiz = {
      id: "e-h",
      sourceNodeId: "a",
      targetNodeId: "b",
      waypoints: [{ x: 100, y: 200 }, { x: 400, y: 200 }],
    };
    const vert = {
      id: "e-v",
      sourceNodeId: "c",
      targetNodeId: "d",
      waypoints: [{ x: 250, y: 80 }, { x: 250, y: 320 }],
    };
    const jumped = applyOrthogonalLineJumps(horiz, [horiz, vert], "branching");
    expect(jumped).not.toBeNull();
    expect(jumped).toContain("A 5 5 0 0 1 255 200");
  });

  it("renders 4 ports (including top port) and bidirectional path spotlight with junction dots", () => {
    const nodes: WorkbenchNode[] = [
      { id: "n1", screenKey: "s1", title: "Step 1", nodeType: "screen", routePath: "/s1", status: "synced", posX: 40, posY: 160, note: "", version: 1, layoutVersion: 1 },
      { id: "n2", screenKey: "s2", title: "Step 2", nodeType: "screen", routePath: "/s2", status: "synced", posX: 420, posY: 40, note: "", version: 1, layoutVersion: 1 },
      { id: "n3", screenKey: "s3", title: "Step 3", nodeType: "screen", routePath: "/s3", status: "synced", posX: 420, posY: 280, note: "", version: 1, layoutVersion: 1 },
      { id: "n4", screenKey: "s4", title: "Other 1", nodeType: "screen", routePath: "/s4", status: "synced", posX: 40, posY: 600, note: "", version: 1, layoutVersion: 1 },
      { id: "n5", screenKey: "s5", title: "Other 2", nodeType: "screen", routePath: "/s5", status: "synced", posX: 420, posY: 600, note: "", version: 1, layoutVersion: 1 },
    ];
    const transitions: WorkbenchTransition[] = [
      { id: "t1", sourceNodeId: "n1", targetNodeId: "n2", edgeType: "main", triggerEvent: "go2", status: "synced", version: 1 },
      { id: "t2", sourceNodeId: "n1", targetNodeId: "n3", edgeType: "main", triggerEvent: "go3", status: "synced", version: 1 },
      { id: "t3", sourceNodeId: "n2", targetNodeId: "n3", edgeType: "main", triggerEvent: "go2to3", status: "synced", version: 1 },
      { id: "t-other", sourceNodeId: "n4", targetNodeId: "n5", edgeType: "main", triggerEvent: "other", status: "synced", version: 1 },
    ];

    const onPortMouseDown = vi.fn();
    const { container } = render(
      <div>
        <DagNodePorts node={nodes[0]!} nodeWidth={256} nodeHeight={175} onPortMouseDown={onPortMouseDown} />
        <DagSvgEdges
          nodes={nodes}
          transitions={transitions}
          clusters={[]}
          selectedNodeId="n2"
          selectedTransitionId={null}
          onSelectTransition={vi.fn()}
          wiringSource={null}
          wiringCurrentPos={null}
          nodeWidth={256}
          nodeHeight={175}
          edgeStyle="branching"
        />
      </div>
    );

    expect(container.querySelector(".port-in")).not.toBeNull();
    expect(container.querySelector(".port-top")).not.toBeNull();
    expect(container.querySelector(".port-out-main")).not.toBeNull();
    expect(container.querySelector(".port-out-branch")).not.toBeNull();

    // Selecting n2 highlights 1-hop upstream (t1: n1->n2) and downstream (t3: n2->n3),
    // while dimming non-1-hop edges (t2: n1->n3 and t-other: n4->n5)
    expect(screen.getByTestId("dag-edge-t1").getAttribute("opacity")).toBe("1");
    expect(screen.getByTestId("dag-edge-t3").getAttribute("opacity")).toBe("1");
    expect(screen.getByTestId("dag-edge-t2").getAttribute("opacity")).toBe("0.18");
    expect(screen.getByTestId("dag-edge-t-other").getAttribute("opacity")).toBe("0.18");
    expect(container.querySelectorAll(".dag-trunk-junction-dot").length).toBeGreaterThanOrEqual(1);
  });

  it("never emits NaN/Infinity on vertical-turn orthogonal or chamfer45 segments", () => {
    const pts = [
      { x: 170, y: 176 },
      { x: 170, y: 212 },
      { x: 152, y: 212 },
      { x: 152, y: 524 },
    ];
    const rounded = buildRoundedOrthogonalPath(pts);
    const chamfer = buildChamferedOrthogonalPath(pts);
    expect(rounded).not.toContain("NaN");
    expect(rounded).not.toContain("Infinity");
    expect(chamfer).not.toContain("NaN");
    expect(chamfer).not.toContain("Infinity");
    expect(rounded).toContain("L 152 524");
  });

  it("routes same-band blocked edges via compact local top-channel hop without x<0 corridor detours", () => {
    const nodes = [
      { id: "home", posX: 60, posY: 530, clusterId: "main", nodeType: "screen" },
      { id: "mid", posX: 440, posY: 530, clusterId: "main", nodeType: "screen" },
      { id: "story", posX: 820, posY: 530, clusterId: "main", nodeType: "screen" },
    ];
    const transitions = [
      { id: "e-hop", sourceNodeId: "home", targetNodeId: "story", edgeType: "main" },
    ];
    const ctx = computeEdgeRoutingContext({ nodes, transitions, defaultW: 220, defaultH: 96, edgeStyle: "branching" });
    const routed = routeTransitionEdge({ transition: transitions[0]!, source: nodes[0]!, target: nodes[2]!, ctx });
    expect(routed.routeKind).toBe("same-band-hop");
    expect(resolveEffectiveSourcePortType(routed, "out-main")).toBe("out-top");
    expect(routed.d).not.toContain("NaN");
    expect(routed.waypoints?.every((pt) => pt.x >= 0)).toBe(true);
  });

  it("renders DagPortalSwitcherBar for a 1-portal session with active pill and + button", () => {
    const onCreatePortal = vi.fn();
    render(
      <DagPortalSwitcherBar
        activePortalKey="studio-workspace"
        availablePortals={[{ portalKey: "studio-workspace", title: "Studio", graphId: "g1", nodeCount: 27 }]}
        onSelectPortal={vi.fn()}
        onCreatePortal={onCreatePortal}
      />
    );
    expect(screen.getByTestId("dag-portal-switcher-bar")).toBeTruthy();
    expect(screen.getByTestId("portal-tab-studio-workspace")).toBeTruthy();
    expect(screen.getByTestId("portal-add-btn")).toBeTruthy();
    expect(screen.queryByTestId("portal-tab-all")).toBeNull();
  });

  it("exposes Hybrid edge-style selector in DagRightVerticalDock", () => {
    const onChangeEdgeStyle = vi.fn();
    render(
      <DagRightVerticalDock
        zoom={1}
        canUndo={false}
        canRedo={false}
        isMinimapOpen={false}
        edgeStyle="branching"
        onChangeEdgeStyle={onChangeEdgeStyle}
        onAddNode={vi.fn()}
        onUndo={vi.fn()}
        onRedo={vi.fn()}
        onZoomIn={vi.fn()}
        onZoomOut={vi.fn()}
        onResetZoom={vi.fn()}
        onFitView={vi.fn()}
        onToggleMinimap={vi.fn()}
      />
    );

    fireEvent.click(screen.getByTestId("dag-edge-style-btn"));
    expect(screen.getByTestId("dag-edge-style-menu")).toBeDefined();
    fireEvent.click(screen.getByTestId("dag-edge-style-option-chamfer45"));
    expect(onChangeEdgeStyle).toHaveBeenCalledWith("chamfer45");
  });
});
