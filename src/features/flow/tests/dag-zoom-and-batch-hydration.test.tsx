// @vitest-environment jsdom
import React, { useSyncExternalStore } from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { createNewFlowWorkbenchStore } from "../store/flow-workbench-store";
import { sharedChatStore } from "../store/shared-chat-sync";
import { DagCanvas2D } from "../components/DagCanvas2D";

describe("DAG 2D Zoom/Pinch, SVG Bounds, and Batch Hydration", () => {
  afterEach(() => {
    cleanup();
  });

  it("batches multiple hydrated chat messages with a single store notification and deduplication", () => {
    const scope = `test-batch-${Date.now()}`;
    const listener = vi.fn();
    const unsub = sharedChatStore.subscribe(listener);

    sharedChatStore.appendMessagesBatch(scope, [
      { id: "m1", sender: "human", text: "hi", timestamp: "10:00", createdAtMs: 1000, nodeId: "n1" },
      { id: "m2", sender: "agent", text: "hello", timestamp: "10:01", createdAtMs: 2000 },
      { id: "m1", sender: "human", text: "duplicate-in-batch", timestamp: "10:02", createdAtMs: 3000 },
    ]);

    expect(listener).toHaveBeenCalledTimes(1);
    expect(sharedChatStore.getMessages(scope).map((m) => m.id)).toEqual(["m1", "m2"]);

    // Subsequent batch with only existing IDs should emit 0 times
    sharedChatStore.appendMessagesBatch(scope, [
      { id: "m1", sender: "human", text: "dup", timestamp: "10:00", createdAtMs: 1000 },
    ]);
    expect(listener).toHaveBeenCalledTimes(1);
    unsub();
  });

  it("handles zoom buttons, non-passive wheel zoom/pan, Safari gesturechange, and node selection", async () => {
    const store = createNewFlowWorkbenchStore(
      [
        {
          id: "n-alpha",
          screenKey: "alpha-home",
          title: "Alpha Home",
          nodeType: "screen",
          posX: 120,
          posY: 80,
          status: "synced",
          version: 1,
          layoutVersion: 1,
        },
        {
          id: "n-beta",
          screenKey: "beta-detail",
          title: "Beta Detail",
          nodeType: "screen",
          posX: 460,
          posY: 80,
          status: "synced",
          version: 1,
          layoutVersion: 1,
        },
      ],
      [
        {
          id: "e-1",
          sourceNodeId: "n-alpha",
          targetNodeId: "n-beta",
          triggerEvent: "onClick",
          edgeType: "main",
          status: "synced",
          version: 1,
        },
      ],
      { projectId: "proj-zoom-test" }
    );
    store.setViewport({ zoom: 1, panX: 0, panY: 0 });

    const onSelectNode = vi.fn((id: string | null, multi?: boolean) => store.selectNode(id, multi));
    const onSetViewport = vi.fn((vp: Partial<{ zoom: number; panX: number; panY: number }>) => store.setViewport(vp));

    const Harness: React.FC = () => {
      const state = useSyncExternalStore(store.subscribe, store.getState);
      return (
        <DagCanvas2D
          state={state}
          projectId="proj-zoom-test"
          onUpdatePosition={vi.fn()}
          onSetViewport={onSetViewport}
          onSelectNode={onSelectNode}
          onSelectTransition={vi.fn()}
          onUpdateNodeNote={vi.fn()}
          onAddTransition={vi.fn()}
        />
      );
    };

    const { container } = render(<Harness />);

    const svgEl = container.querySelector("svg.dag-svg-edges") as SVGSVGElement;
    expect(svgEl).toBeTruthy();
    expect(svgEl.style.width).toBe("1px");
    expect(svgEl.style.height).toBe("1px");
    expect(svgEl.style.overflow).toBe("visible");

    // Wait for initial mount auto-fit rAF to settle cleanly before testing zoom controls
    await waitFor(() => {
      expect(onSetViewport).toHaveBeenCalledTimes(1);
    });
    store.setViewport({ zoom: 1, panX: 0, panY: 0 });
    onSetViewport.mockClear();

    // 1. Zoom-in / Zoom-out buttons
    fireEvent.click(screen.getByLabelText("Phóng to"));
    expect(onSetViewport).toHaveBeenCalledWith(expect.objectContaining({ zoom: 1.2 }));
    fireEvent.click(screen.getByLabelText("Thu nhỏ"));
    expect(onSetViewport).toHaveBeenCalled();

    // 2. Non-passive wheel zoom (ctrlKey) & wheel pan
    const canvasEl = screen.getByTestId("dag-canvas-2d");
    const wheelZoomEv = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      deltaY: -40,
      clientX: 300,
      clientY: 200,
    });
    const dispatched = canvasEl.dispatchEvent(wheelZoomEv);
    expect(dispatched).toBe(false); // preventDefault() called on non-passive listener
    expect(store.getState().viewport.zoom).toBeGreaterThan(1);

    // 3. Safari WKWebView gesturestart + gesturechange
    const gs = new Event("gesturestart", { bubbles: true, cancelable: true }) as Event & { scale?: number };
    gs.scale = 1.0;
    expect(canvasEl.dispatchEvent(gs)).toBe(false);

    const prevZoom = store.getState().viewport.zoom;
    const gc = new Event("gesturechange", { bubbles: true, cancelable: true }) as Event & { scale?: number };
    gc.scale = 1.25;
    expect(canvasEl.dispatchEvent(gc)).toBe(false);
    await waitFor(() => {
      expect(store.getState().viewport.zoom).toBeGreaterThan(prevZoom);
    });

    // 4. Native wheel pan
    const prevPanY = store.getState().viewport.panY;
    const panWheel = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      deltaX: 0,
      deltaY: 45,
    });
    expect(canvasEl.dispatchEvent(panWheel)).toBe(false);
    await waitFor(() => {
      expect(store.getState().viewport.panY).toBeLessThan(prevPanY);
    });

    // 5. Node click selection
    fireEvent.mouseDown(screen.getByTestId("dag-node-n-alpha"));
    expect(onSelectNode).toHaveBeenCalledWith("n-alpha", false);
  });
});
