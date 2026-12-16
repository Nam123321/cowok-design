// @vitest-environment jsdom
import React, { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StageCenterZoneControls } from "../components/HtmlPreviewToolbarClusters";
import type { HtmlPreviewToolbarProps } from "../components/HtmlPreviewToolbar";
import { PreviewDeviceFrame } from "../components/CompanionPreviewDeviceFrame";
import { clampPreviewZoom } from "../hooks/useCompanionViewportHooks";
import { setGlobalLocale } from "../../../hooks/useTranslation";

afterEach(() => {
  cleanup();
  setGlobalLocale("vi");
  vi.restoreAllMocks();
});

const ZoomHarness: React.FC<{ initialZoom?: number | "fit" }> = ({ initialZoom = "fit" }) => {
  const [previewZoom, setPreviewZoom] = useState<number | "fit">(initialZoom);
  const iframeRef = React.useRef<HTMLIFrameElement>(null);
  const onZoomIn = () => setPreviewZoom((prev) => clampPreviewZoom((prev === "fit" ? 1 : prev) + 0.15));
  const onZoomOut = () => setPreviewZoom((prev) => clampPreviewZoom((prev === "fit" ? 1 : prev) - 0.15));
  const onResetFit = () => setPreviewZoom("fit");

  const toolbarProps: HtmlPreviewToolbarProps = {
    structureLens: "userflow",
    pointerMode: "interact",
    onSetPointerMode: vi.fn(),
    isInlineCodeOpen: false,
    onToggleInlineCode: vi.fn(),
    viewportPreset: "desktop-1440",
    onSetViewportPreset: vi.fn(),
    aspectRatio: "auto",
    onSetAspectRatio: vi.fn(),
    previewZoom,
    onSetPreviewZoom: setPreviewZoom,
    onZoomInPreview: onZoomIn,
    onZoomOutPreview: onZoomOut,
    onResetPreviewZoom: onResetFit,
    isPresenting: false,
    onTogglePresenting: vi.fn(),
    isLeftStructureHidden: false,
    onToggleLeftStructureHidden: vi.fn(),
  };

  return (
    <div>
      <div data-testid="top-toolbar-host">
        <StageCenterZoneControls p={toolbarProps} isCompactLabels={false} />
      </div>
      <PreviewDeviceFrame
        routeBadge="/studio"
        viewportPreset="desktop-1440"
        structureLens="userflow"
        zoomMode="fit"
        previewZoom={previewZoom}
        onSetPreviewZoom={setPreviewZoom}
        onZoomInPreview={onZoomIn}
        onZoomOutPreview={onZoomOut}
        onResetPreviewZoom={onResetFit}
        slideScale={1}
        activeSubState="DEFAULT"
        aspectRatio="auto"
        isPortVerified={true}
        wrappedSrcDoc="<html><body><h1>FlowOps Studio</h1></body></html>"
        iframeRef={iframeRef}
        onLoad={vi.fn()}
        pointerMode="interact"
        visiblePins={[]}
        elementRects={{}}
        onOpenComments={vi.fn()}
        onRegionClick={vi.fn()}
      />
    </div>
  );
};

describe("HTML Preview Floating Vertical Zoom Dock & Gesture Scaling", () => {
  it("renders DAG-style floating zoom dock (omitted from top toolbar), supports +/-/100%/fit & Ctrl+wheel", () => {
    setGlobalLocale("vi");
    render(<ZoomHarness />);

    const topHost = screen.getByTestId("top-toolbar-host");
    expect(topHost.querySelector('[data-testid="html-preview-zoom-controls"]')).toBeNull();

    const dock = screen.getByTestId("html-preview-zoom-controls");
    expect(dock.className).toContain("dag-right-vertical-dock");
    expect(dock.closest(".live-html-frame")).toBeTruthy();

    const resetBtn = screen.getByTestId("html-preview-zoom-reset");
    const fitBtn = screen.getByTestId("html-preview-zoom-fit");
    expect(resetBtn.textContent).toBe("100%");

    fireEvent.click(screen.getByTestId("html-preview-zoom-in"));
    expect(resetBtn.textContent).toBe("115%");
    const sizer = screen.getByTestId("html-preview-zoom-sizer");
    expect(sizer.style.width).toBe(`${Math.round(1440 * 1.15)}px`);
    const iframe = screen.getByTestId("sandboxed-html-iframe");
    expect(iframe.style.transform).toBe("scale(1.15)");

    // Clicking the percentage pill jumps back to 100%
    fireEvent.click(resetBtn);
    expect(resetBtn.textContent).toBe("100%");
    expect(iframe.style.transform).toBe("scale(1)");

    // Zoom out and back in via Ctrl+wheel
    fireEvent.click(screen.getByTestId("html-preview-zoom-out"));
    expect(resetBtn.textContent).toBe("85%");
    const wheelTarget = sizer.parentElement!;
    fireEvent.wheel(wheelTarget, { deltaY: -100, ctrlKey: true });
    expect(resetBtn.textContent).toBe("110%");
    expect(iframe.style.transform).toBe("scale(1.1)");

    // Fit button returns to auto-fit mode ("fit")
    fireEvent.click(fitBtn);
    expect(resetBtn.textContent).toBe("100%");
    expect(screen.queryByTestId("html-preview-zoom-sizer")).toBeNull();
  });
});
