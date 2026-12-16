// @vitest-environment jsdom
// @story 04.1, 05.5
// @implements Pilot R26 App-Shell-First Interactive Sketch, Inline Dock Save DAG, Single-Row Lens Bar & Brand Minimap Legend
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { composeAppShellPreviewHtml } from "../utils/app-shell-preview-composer";
import { DagRightVerticalDock } from "../components/DagRightVerticalDock";
import { DagRadarMinimap } from "../components/DagRadarMinimap";
import { DagEdgeCaseDetectPopover } from "../components/DagEdgeCaseDetectPopover";
import { DagEdgeCaseLensBar } from "../components/DagEdgeCaseLensBar";
import type { WorkbenchNode, WorkbenchTransition } from "../store/flow-workbench-types";

function makeNode(overrides: Partial<WorkbenchNode> & { id: string; screenKey: string; title: string }): WorkbenchNode {
  return {
    nodeType: "screen",
    routePath: `/${overrides.screenKey}`,
    componentEntryPath: "",
    activeSubState: "DEFAULT",
    fixtureJson: "{}",
    note: "",
    viewportPreset: "desktop-1440",
    posX: 100,
    posY: 100,
    version: 1,
    status: "synced",
    ...overrides,
  };
}

describe("Pilot R26 — App-Shell Sketch, Inline Dock Save DAG & Minimap Legend", () => {
  const hero = makeNode({ id: "node-hero", screenKey: "hero-studio", title: "Studio Workbench Hero", posX: 80, posY: 80 });
  const checkout = makeNode({ id: "node-checkout", screenKey: "checkout-payment", title: "Thanh toán đơn hàng Pro", posX: 380, posY: 80 });
  const modal = makeNode({ id: "node-modal", screenKey: "confirm-export-modal", title: "Xác nhận xuất bản", nodeType: "modal", posX: 220, posY: 240 });
  const edge = makeNode({ id: "node-edge", screenKey: "edge-hero-e3", title: "Retry Mạng", posX: 380, posY: 260, status: "draft" });
  const transitions: WorkbenchTransition[] = [
    { id: "tr-1", sourceNodeId: hero.id, targetNodeId: checkout.id, triggerEvent: "onClick", guardCondition: null, edgeType: "main", version: 1, status: "synced" },
    { id: "tr-2", sourceNodeId: hero.id, targetNodeId: modal.id, triggerEvent: "onClick", guardCondition: null, edgeType: "main", version: 1, status: "synced" },
  ];
  const labels = { portalLabel: "Studio", nextCtaPrefix: "Đi tới", closeModalLabel: "Đóng", modalContextPrefix: "Mở trên" };

  it("wraps primary screens in Shared App Shell with 2-way data-cowok-nav links and mobile bottom tabs", () => {
    const pageHtml = "<!doctype html><html><body><section data-ff-id='sec-1'><h1>Hero Page</h1></section></body></html>";
    const desktopShell = composeAppShellPreviewHtml({
      enabled: true, selectedNode: hero, nodes: [hero, checkout, modal], transitions,
      viewportPreset: "desktop-1440", projectTitle: "FlowOps", rawHtml: pageHtml, labels,
    });
    expect(desktopShell).toContain('data-cowok-app-shell="true"');
    expect(desktopShell).toContain('data-testid="app-shell-sidebar"');
    expect(desktopShell).toContain('data-cowok-nav="checkout-payment"');
    expect(desktopShell).toContain("<h1>Hero Page</h1>");

    const mobileShell = composeAppShellPreviewHtml({
      enabled: true, selectedNode: checkout, nodes: [hero, checkout, modal], transitions,
      viewportPreset: "mobile-390", projectTitle: "FlowOps", rawHtml: pageHtml, labels,
    });
    expect(mobileShell).toContain('data-shell-variant="mobile-tabs"');
    expect(mobileShell).toContain('data-testid="app-shell-bottom-tabs"');
  });

  it("renders modal nodes inside a contextual backdrop over cached parent screen HTML with close link", () => {
    const parentHtml = "<!doctype html><html><body><div data-testid='parent-hero'>Parent Workspace</div></body></html>";
    const modalHtml = "<!doctype html><html><body><div>Confirm export body</div></body></html>";
    const out = composeAppShellPreviewHtml({
      enabled: true, selectedNode: modal, nodes: [hero, checkout, modal], transitions,
      viewportPreset: "desktop-1440", projectTitle: "FlowOps", rawHtml: modalHtml, parentScreenHtml: parentHtml, labels,
    });
    expect(out).toContain('data-testid="app-shell-modal-backdrop"');
    expect(out).toContain("Parent Workspace");
    expect(out).toContain("Confirm export body");
    expect(out).toContain('data-cowok-nav="hero-studio"');
  });

  it("bypasses App Shell for chromeless, auth routes, or existing nav landmarks", () => {
    const raw = "<div>Login form</div>";
    const loginNode = makeNode({ id: "n-login", screenKey: "login", title: "Sign in", routePath: "/login" });
    expect(composeAppShellPreviewHtml({ enabled: true, selectedNode: loginNode, nodes: [loginNode], transitions: [], rawHtml: raw, labels })).toBe(raw);
    const navRaw = "<nav>Custom Nav</nav><div>Content</div>";
    expect(composeAppShellPreviewHtml({ enabled: true, selectedNode: hero, nodes: [hero], transitions: [], rawHtml: navRaw, labels })).toBe(navRaw);
  });

  it("renders inline Save DAG and Discard Draft buttons beside Undo/Redo on DagRightVerticalDock", () => {
    const onDeploy = vi.fn();
    const onDiscard = vi.fn();
    const { rerender } = render(
      <DagRightVerticalDock zoom={1} canUndo canRedo={false} isDraftDirty orphanCount={2} isMinimapOpen onAddNode={vi.fn()} onUndo={vi.fn()} onRedo={vi.fn()} onDeployDraft={onDeploy} onDiscardDraft={onDiscard} onZoomIn={vi.fn()} onZoomOut={vi.fn()} onResetZoom={vi.fn()} onFitView={vi.fn()} onToggleMinimap={vi.fn()} />
    );
    const saveBtn = screen.getByTestId("dag-dock-save-btn") as HTMLButtonElement;
    const discardBtn = screen.getByTestId("dag-dock-discard-btn") as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(false);
    fireEvent.click(saveBtn);
    fireEvent.click(discardBtn);
    expect(onDeploy).toHaveBeenCalledTimes(1);
    expect(onDiscard).toHaveBeenCalledTimes(1);

    rerender(
      <DagRightVerticalDock zoom={1} canUndo canRedo={false} isDraftDirty={false} isMinimapOpen onAddNode={vi.fn()} onUndo={vi.fn()} onRedo={vi.fn()} onDeployDraft={onDeploy} onDiscardDraft={onDiscard} onZoomIn={vi.fn()} onZoomOut={vi.fn()} onResetZoom={vi.fn()} onFitView={vi.fn()} onToggleMinimap={vi.fn()} />
    );
    expect((screen.getByTestId("dag-dock-save-btn") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByTestId("dag-dock-discard-btn")).toBeNull();
  });

  it("classifies DagRadarMinimap node colors per brand tokens (zero purple) and toggles legend", () => {
    const tiers = new Map<string, "PRIMARY" | "EDGE_CASE">([
      [hero.id, "PRIMARY"],
      [modal.id, "PRIMARY"],
      [edge.id, "EDGE_CASE"],
    ]);
    render(<DagRadarMinimap nodes={[hero, modal, edge]} viewport={{ panX: 0, panY: 0, zoom: 1 }} selectedNodeId={hero.id} nodeTiers={tiers} />);
    expect(screen.getByTestId(`minimap-dot-${hero.id}`).getAttribute("data-node-color-role")).toBe("primary");
    expect(screen.getByTestId(`minimap-dot-${hero.id}`).getAttribute("data-selected")).toBe("true");
    expect(screen.getByTestId(`minimap-dot-${modal.id}`).getAttribute("data-node-color-role")).toBe("modal-logic");
    expect(screen.getByTestId(`minimap-dot-${edge.id}`).getAttribute("data-node-color-role")).toBe("edge-case");
    expect(screen.getByTestId(`minimap-dot-${edge.id}`).getAttribute("data-draft")).toBe("true");

    fireEvent.click(screen.getByTestId("minimap-legend-trigger"));
    expect(screen.getByTestId("minimap-legend-popover")).toBeTruthy();
    expect(screen.getByTestId("minimap-legend-item-modal-logic")).toBeTruthy();
  });

  it("renders flat dropdown-style rows in DagEdgeCaseDetectPopover and single-row lens bar breakdown", () => {
    render(
      <>
        <DagEdgeCaseLensBar projectId="11111111-1111-4111-8111-111111111111" nodes={[hero]} showEdgeCaseFlows edgeCaseBranchCount={4} lastSummary={null} onToggleEdgeCaseFlows={vi.fn()} edgeCaseCategoryCounts={{ E2: 1, E3: 3 }} />
        <DagEdgeCaseDetectPopover
          candidates={[{ candidateId: "c1", sourceNodeId: hero.id, sourceScreenKey: hero.screenKey, sourceTitle: hero.title, edgeCaseClass: "E3", reason: "Timeout", reasonCode: "network_timeout_retry", severityBand: "HIGH", suggestedScreenKey: "edge-hero-e3", suggestedTitle: "Retry", triggerEvent: "onClick" }]}
          selectedIds={new Set(["c1"])} isApplying={false} onToggleId={vi.fn()} onToggleAll={vi.fn()} onApply={vi.fn()} onAskAgentDeepScan={vi.fn()} onClose={vi.fn()}
        />
      </>
    );
    expect(screen.getByTestId("dag-edge-case-lens-bar").style.flexWrap).toBe("nowrap");
    expect(screen.getByTestId("show-edge-case-flows-toggle").getAttribute("title")).toContain("E2: 1");
    expect(screen.getByTestId("edge-case-candidate-c1").style.borderStyle).not.toBe("solid");
  });
});
