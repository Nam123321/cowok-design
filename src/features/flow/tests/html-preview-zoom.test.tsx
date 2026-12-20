// @vitest-environment jsdom
import React, { useState } from "react";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StageCenterZoneControls } from "../components/HtmlPreviewToolbarClusters";
import type { HtmlPreviewToolbarProps } from "../components/HtmlPreviewToolbar";
import { PreviewDeviceFrame } from "../components/CompanionPreviewDeviceFrame";
import { clampPreviewZoom } from "../hooks/useCompanionViewportHooks";
import { extractSafeImageDataUrl } from "../../chat-vault/safe-image-data-url";
import { buildStaticExternalBridgeScriptSource } from "../utils/html-sandbox-bridge";
import { buildBridgeListenersSnippet } from "../utils/html-sandbox-listeners";
import { wrapUserHtmlSrcDoc } from "../utils/html-sandbox-wrapper";
import { processValidSlotMessage } from "../utils/sandbox-bridge-handlers";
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

    // Zoom out and back in via Ctrl+wheel (multiplicative 0.005 matching DAG)
    fireEvent.click(screen.getByTestId("html-preview-zoom-out"));
    expect(resetBtn.textContent).toBe("85%");
    const wheelTarget = sizer.parentElement!;
    fireEvent.wheel(wheelTarget, { deltaY: -100, ctrlKey: true });
    expect(resetBtn.textContent).toBe("127%");
    expect(iframe.style.transform).toBe("scale(1.275)");

    // Safari / WKWebView host-window trackpad gesture pinch while pointer inside stage
    const gStart = new Event("gesturestart", { bubbles: true, cancelable: true }) as Event & { scale?: number };
    gStart.scale = 1;
    fireEvent(wheelTarget, gStart);
    const gChange = new Event("gesturechange", { bubbles: true, cancelable: true }) as Event & { scale?: number };
    gChange.scale = 1.2;
    fireEvent(wheelTarget, gChange);
    expect(resetBtn.textContent).toBe("153%");
    expect(iframe.style.transform).toBe("scale(1.53)");

    // Fit button returns to auto-fit mode ("fit")
    fireEvent.click(fitBtn);
    expect(resetBtn.textContent).toBe("100%");
    expect(screen.queryByTestId("html-preview-zoom-sizer")).toBeNull();
  });

  it("activates sketch-paper skin synchronously on boot and bridges iframe trackpad pinch gestures", () => {
    const wrapped = wrapUserHtmlSrcDoc("<html><body><header>H</header><main>M</main></body></html>", {
      epoch: 3,
      bootSecret: "boot-secret-token-1234",
      artifactSha256: "a".repeat(64),
      isolatedThemeMode: "sketch-paper",
    });
    expect(wrapped).toContain('applyStageSkinSwap("sketch-paper"');
    expect(wrapped).toContain("header, html[data-stage-skin='sketch-paper'] aside");

    const listenersSrc = buildBridgeListenersSnippet();
    expect(listenersSrc).toContain("PREVIEW_ZOOM_GESTURE");
    expect(listenersSrc).toContain("gesturechange");

    const onPreviewZoomGesture = vi.fn();
    const port1 = { postMessage: vi.fn(), close: vi.fn() } as unknown as MessagePort;
    const channel = { port1, port2: port1 } as unknown as MessageChannel;
    const deps = {
      slot: {
        slotId: "s1",
        cacheKey: "k1",
        projectId: "p1",
        nodeId: "n1",
        artifactSha256: "a".repeat(64),
        rawHtml: "<div>hi</div>",
        epoch: 3,
        bootSecret: "boot-secret-token-1234",
        channelSecret: "chan-secret-token-5678",
        scriptNonce: "nonce-1",
        wrappedSrcDoc: "",
        port1,
        initPortDispatched: true,
        isPortVerified: true,
        retryCount: 0,
        protocolStatus: "PORT_BOUND" as const,
        elementRects: {},
        liveStateChips: [],
        lastAcceptedSeq: 1,
        lastUsedAt: 1,
        outboundQueue: [],
        iframeRef: React.createRef<HTMLIFrameElement>(),
      },
      channel,
      nodeLabel: "n1",
      latestParamsRef: {
        current: {
          activeSubState: "DEFAULT" as const,
          onRegionClick: vi.fn(),
          onPreviewZoomGesture,
        },
      },
      outboundQueueRef: { current: [] },
      clearRetryTimer: vi.fn(),
      setProtocolError: vi.fn(),
      seqRef: { current: 1 },
      refreshSlots: vi.fn(),
    };

    const raw = {
      type: "PREVIEW_ZOOM_GESTURE",
      epoch: 3,
      bootSecretAck: "boot-secret-token-1234",
      channelSecret: "chan-secret-token-5678",
      seq: 2,
      kind: "wheel",
      deltaY: -120,
    };
    processValidSlotMessage({ data: raw } as MessageEvent, deps);
    expect(onPreviewZoomGesture).toHaveBeenCalledWith({
      kind: "wheel",
      deltaY: -120,
      scale: undefined,
    });
  });

  it("preserves small trackpad deltas via 4-decimal precision, gates slide-cms gestures, and blocks CSS/SVG bypasses", () => {
    expect(clampPreviewZoom(1 - -1 * 0.0025)).toBe(1.0025);

    const disabledSlideWrap = wrapUserHtmlSrcDoc("<div>Slide</div>", {
      isolatedThemeMode: "neutral-light",
      enableZoomGestures: false,
    });
    expect(disabledSlideWrap).toContain("var ZOOM_GESTURES_ENABLED = false;");

    const sketchWrap = wrapUserHtmlSrcDoc("<html><head><style>body{background:#fff;}</style><style id=\"cowok-sketch-paper-art\">spoof{}</style></head><body><div>Sketch</div></body></html>", {
      isolatedThemeMode: "sketch-paper",
    });
    expect(sketchWrap).toContain('data-stage-skin="sketch-paper"');
    expect(sketchWrap.match(/id="cowok-sketch-paper-art"/g)?.length).toBe(1);
    expect(sketchWrap).not.toContain("spoof{}");
    expect(sketchWrap.indexOf('id="cowok-sketch-paper-art"')).toBeGreaterThan(sketchWrap.indexOf("body{background:#fff;}"));
    expect(sketchWrap).toContain("--border-strong:#9E9990");

    // Non-sketch mode must strip any spoofed data-stage-skin="sketch-paper" attribute on <html>
    const spoofNonSketch = wrapUserHtmlSrcDoc('<html data-stage-skin="sketch-paper"><body><div>Normal</div></body></html>', {
      isolatedThemeMode: "neutral-light",
    });
    expect(spoofNonSketch).not.toContain('data-stage-skin="sketch-paper"');
    expect(sketchWrap).toContain('if (inlineMode && (s.indexOf("{") !== -1 || s.indexOf("}") !== -1)) return "";');
    expect(sketchWrap).toContain("SAFE_SVG_TAGS");

    const tauriWrap = wrapUserHtmlSrcDoc("<html><body><h1>Tauri App</h1></body></html>", {
      epoch: 7,
      bootSecret: "tauri-boot-secret-1234",
      scriptNonce: "nonce-tauri-7",
      parentOrigin: "tauri://localhost",
      isolatedThemeMode: "sketch-paper",
    });
    expect(tauriWrap).toContain('data-stage-skin="sketch-paper"');
    expect(tauriWrap).toContain('name="cowok-bridge-config"');
    expect(tauriWrap).toContain('src="tauri://localhost/cowok-sandbox-bridge.js"');
    expect(tauriWrap).not.toContain('data-cowok-sandbox-bridge="v1" nonce="nonce-tauri-7">(');

    const diskBridge = fs.readFileSync(path.resolve(process.cwd(), "public/cowok-sandbox-bridge.js"), "utf8");
    expect(diskBridge).toBe(buildStaticExternalBridgeScriptSource());

    expect(extractSafeImageDataUrl("data:image/svg+xml;base64,PHN2Zy8+")).toBeNull();
    expect(extractSafeImageDataUrl("data:image/png;base64,iVBORw0KGgo=")).toBe("data:image/png;base64,iVBORw0KGgo=");
  });
});
