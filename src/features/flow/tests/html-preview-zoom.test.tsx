// @vitest-environment jsdom
import React, { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { HtmlPreviewZoomControls } from "../components/HtmlPreviewToolbarClusters";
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

  return (
    <div>
      <HtmlPreviewZoomControls
        previewZoom={previewZoom}
        onZoomIn={() => setPreviewZoom((prev) => clampPreviewZoom((prev === "fit" ? 1 : prev) + 0.15))}
        onZoomOut={() => setPreviewZoom((prev) => clampPreviewZoom((prev === "fit" ? 1 : prev) - 0.15))}
        onResetZoom={() => setPreviewZoom("fit")}
      />
      <PreviewDeviceFrame
        routeBadge="/studio"
        viewportPreset="desktop-1440"
        structureLens="userflow"
        zoomMode="fit"
        previewZoom={previewZoom}
        onSetPreviewZoom={setPreviewZoom}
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

describe("HTML Preview Canvas Zoom Controls & Gesture Scaling", () => {
  it("supports zoom in (+15%), zoom out (-15%), reset to fit, sizer overflow & Ctrl+wheel zoom", () => {
    setGlobalLocale("vi");
    render(<ZoomHarness />);

    const resetBtn = screen.getByTestId("html-preview-zoom-reset");
    expect(resetBtn.textContent).toBe("Vừa");

    fireEvent.click(screen.getByTestId("html-preview-zoom-in"));
    expect(resetBtn.textContent).toBe("115%");
    const sizer = screen.getByTestId("html-preview-zoom-sizer");
    expect(sizer.style.width).toBe(`${Math.round(1440 * 1.15)}px`);
    const iframe = screen.getByTestId("sandboxed-html-iframe");
    expect(iframe.style.transform).toBe("scale(1.15)");

    fireEvent.click(screen.getByTestId("html-preview-zoom-out"));
    expect(resetBtn.textContent).toBe("100%");
    expect(iframe.style.transform).toBe("scale(1)");

    const wheelTarget = sizer.parentElement!;
    fireEvent.wheel(wheelTarget, { deltaY: -100, ctrlKey: true });
    expect(resetBtn.textContent).toBe("125%");
    expect(iframe.style.transform).toBe("scale(1.25)");

    fireEvent.click(resetBtn);
    expect(resetBtn.textContent).toBe("Vừa");
    expect(screen.queryByTestId("html-preview-zoom-sizer")).toBeNull();
  });
});
