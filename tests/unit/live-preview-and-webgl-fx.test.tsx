// @vitest-environment jsdom
// @story 17.8
// @implements AC-05, AC-06, AC-07, AC-08 (Live 3D Proxy SDK, Conditional 3D Preview, <=1 Coordinator, React Fiber Bridge, 1-Context WebGL2 Stage, 9-Locale Parity)
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  Detect3dResponseSchema,
  PROHIBITED_LIVE_PREVIEW_PORTS,
  ReactFiberSelectionEventSchema,
  StartLivePreviewResponseSchema,
  StopLivePreviewResponseSchema,
  VerifyLiveResponseSchema,
  detect3dSignalsFromHtml,
  validateLoopbackExternalTargetUrl,
} from "../../src/lib/validations/live-preview";
import { LivePreviewClient, livePreviewApi, parseReactFiberMessage } from "../../src/api/live-preview";
import {
  LiveProxiedPreviewFrame,
  getActiveLivePreviewSlotId,
  isSafePreviewUrl,
} from "../../src/features/flow/components/LiveProxiedPreviewFrame";
import { matchBffRoute } from "../../src/lib/vite-bff-routes";
import { dispatchMiddlewareRequest } from "../../src/lib/vite-bff-plugin";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { CompanionLiveHtmlRightPane } from "../../src/features/flow/components/CompanionLiveHtmlRightPane";
import {
  WebGlShaderPreviewCanvas,
  buildShaderSnippet,
} from "../../src/features/flow/components/WebGlShaderPreviewCanvas";
import { FxVisualStage } from "../../src/features/flow/components/FxVisualStage";
import { UnifiedEditPlaneEffectsTab } from "../../src/features/flow/components/UnifiedEditPlaneEffectsTab";
import { DEFAULT_MASTER_FX_CATALOG } from "../../src/lib/validations/material-vault";
import type { SlidePhaseItem } from "../../src/features/flow/components/companion-canvas-data";

const SLICE_17_8C_FILES = [
  "src/lib/validations/live-preview.ts",
  "src/api/live-preview.ts",
  "src/features/flow/components/LiveProxiedPreviewFrame.tsx",
  "src/features/flow/components/WebGlShaderPreviewCanvas.tsx",
  "src/features/flow/components/FxVisualStage.tsx",
  "src/features/flow/components/UnifiedEditPlaneEffectsTab.tsx",
  "src/features/flow/components/CompanionPreviewDeviceFrame.tsx",
  "src/features/flow/components/CompanionLiveHtmlRightPane.tsx",
];

const SAMPLE_SLIDE: SlidePhaseItem = {
  id: "SLD-01ARZ3NDEKTSV4RRFFQ69G5FAV",
  code: "SLD-01 • HERO",
  title: "Hero Stage",
  headline: "3D Scene Stage",
  subtitle: "Deterministic Motion",
  kpi1: 1200,
  kpi2: "99.9%",
  kpi3: "8ms",
};

const SAMPLE_SCREEN = {
  eyebrow: "WEB",
  headline: "Interactive Stage",
  subtitle: "Preview",
  amount: 420,
  statusText: "Ready",
  latency: "12ms",
  actionTitle: "Action",
  ctaLabel: "Launch",
};

function collectLeafKeys(obj: Record<string, unknown>, prefix = ""): Set<string> {
  const keys = new Set<string>();
  for (const [k, v] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      for (const child of collectLeafKeys(v as Record<string, unknown>, next)) keys.add(child);
    } else {
      keys.add(next);
    }
  }
  return keys;
}

function createMockWebGlContext() {
  const loseContext = vi.fn();
  const deleteShader = vi.fn();
  const deleteProgram = vi.fn();
  const deleteBuffer = vi.fn();
  const ctx = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    FLOAT: 0x1406,
    TRIANGLE_STRIP: 0x0005,
    drawingBufferWidth: 560,
    drawingBufferHeight: 256,
    createShader: vi.fn(() => ({}) as WebGLShader),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    getShaderParameter: vi.fn(() => true),
    deleteShader,
    createProgram: vi.fn(() => ({}) as WebGLProgram),
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true),
    deleteProgram,
    createBuffer: vi.fn(() => ({}) as WebGLBuffer),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    deleteBuffer,
    getAttribLocation: vi.fn(() => 0),
    enableVertexAttribArray: vi.fn(),
    vertexAttribPointer: vi.fn(),
    viewport: vi.fn(),
    useProgram: vi.fn(),
    getUniformLocation: vi.fn((_prog: unknown, name: string) => ({ name }) as unknown as WebGLUniformLocation),
    uniform1f: vi.fn(),
    uniform2f: vi.fn(),
    uniform3f: vi.fn(),
    drawArrays: vi.fn(),
    getExtension: vi.fn((name: string) => (name === "WEBGL_lose_context" ? { loseContext } : null)),
  };
  return { ctx, loseContext, deleteShader, deleteProgram, deleteBuffer };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Story 17.8 Slice 17.8C — Live 3D Proxy, React Fiber Bridge & 1-Context WebGL2 Studio", () => {
  it("detect3dSignalsFromHtml distinguishes 2D HTML from WebGL/Three.js/ESM and validates loopback SSRF bounds", () => {
    const plain2d = detect3dSignalsFromHtml("<main><h1>Billing Dashboard</h1><button>Pay</button></main>");
    expect(plain2d.has3dFx).toBe(false);
    expect(plain2d.requiresLocalHttp).toBe(false);
    expect(plain2d.modeHint).toBe("inline-2d");

    const threeHtml = detect3dSignalsFromHtml('<script type="module">import * as THREE from "three"; new THREE.WebGLRenderer();</script>');
    expect(threeHtml.has3dFx).toBe(true);
    expect(threeHtml.requiresLocalHttp).toBe(true);
    expect(threeHtml.modeHint).toBe("3d-http-preview");
    expect(threeHtml.signals).toContain("threejs");
    expect(threeHtml.signals).toContain("esm-module");

    expect(validateLoopbackExternalTargetUrl("http://127.0.0.1:5173").ok).toBe(true);
    expect(validateLoopbackExternalTargetUrl("http://localhost:4173/app").ok).toBe(true);
    expect(validateLoopbackExternalTargetUrl("http://127.0.0.1/app").ok).toBe(false);
    expect(validateLoopbackExternalTargetUrl("http://127.0.0.1:0/app").ok).toBe(false);
    expect(validateLoopbackExternalTargetUrl("http://127.0.0.1:5173/foo/../bar").ok).toBe(false);
    expect(validateLoopbackExternalTargetUrl("http://127.0.0.1:5173/foo/%2e%2e/bar").ok).toBe(false);
    expect(validateLoopbackExternalTargetUrl("http://127.0.0.1:5173/foo\\bar").ok).toBe(false);
    expect(validateLoopbackExternalTargetUrl("http://127.0.0.1:6390").ok).toBe(false);
    expect(validateLoopbackExternalTargetUrl("https://evil.example/").ok).toBe(false);
    expect(validateLoopbackExternalTargetUrl("http://user:pass@127.0.0.1:5173/").ok).toBe(false);
    expect(validateLoopbackExternalTargetUrl("http://169.254.169.254/latest").ok).toBe(false);
    for (const port of PROHIBITED_LIVE_PREVIEW_PORTS) {
      expect(validateLoopbackExternalTargetUrl(`http://127.0.0.1:${port}`).ok).toBe(false);
    }
  });

  it("LivePreviewClient validates all requests & responses with Zod (MG-05) and uses zero raw fetch()", async () => {
    const apiSrc = fs.readFileSync(path.resolve("src/api/live-preview.ts"), "utf8");
    expect(apiSrc).not.toMatch(/\bfetch\s*\(/);
    for (const schemaName of [
      "Detect3dResponseSchema",
      "StartLivePreviewResponseSchema",
      "StopLivePreviewResponseSchema",
      "VerifyLiveResponseSchema",
      "ReactFiberSelectionEventSchema",
    ]) {
      expect(apiSrc).toContain(`${schemaName}.`);
    }
    expect(Detect3dResponseSchema).toBeDefined();
    expect(StartLivePreviewResponseSchema).toBeDefined();
    expect(StopLivePreviewResponseSchema).toBeDefined();
    expect(VerifyLiveResponseSchema).toBeDefined();
    expect(ReactFiberSelectionEventSchema).toBeDefined();

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
      if (url.includes("/api/auth/local-session")) {
        return new Response(JSON.stringify({ sessionToken: "tok-17-8" }), { status: 200 });
      }
      if (url.endsWith("/detect-3d")) {
        return new Response(
          JSON.stringify({ has3dFx: true, requiresLocalHttp: true, signals: ["threejs"], modeHint: "3d-http-preview" }),
          { status: 200 }
        );
      }
      if (url.endsWith("/live-preview/start")) {
        return new Response(
          JSON.stringify({
            sessionId: "sess-1",
            previewUrl: "/api/v1/live-preview/sess-1/",
            externalTargetUrl: null,
            bridgeSecret: "bridge-nonce-unit",
            has3dFx: true,
            launchedInBrowser: false,
            expiresAtMs: Date.now() + 60_000,
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/verify-live")) {
        return new Response(
          JSON.stringify({
            status: "PASS",
            previewUrl: "/api/v1/live-preview/sess-1/",
            has3dFx: true,
            shannonEntropy: 4.12,
            idlePixelDelta: 25,
            overflowX: 0,
            consoleErrorCount: 0,
            consoleErrors: [],
            buttonChecksTotal: 3,
            buttonChecksPassed: 3,
            posterPngDataUrl: null,
            message: "Verified",
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ stopped: true, sessionId: "sess-1" }), { status: 200 });
    });

    const client = new LivePreviewClient({ fetchImpl: fetchMock as unknown as typeof fetch });
    const det = await client.detect3d("p1", "s1", { html: "THREE.WebGLRenderer" });
    expect(det.has3dFx).toBe(true);
    const started = await client.startLivePreview("p1", "s1", { html: "THREE.WebGLRenderer" });
    expect(started.sessionId).toBe("sess-1");
    const verified = await client.verifyLive("p1", "s1", { previewUrl: started.previewUrl });
    expect(verified.status).toBe("PASS");
    const stopped = await client.stopLivePreview("p1", "s1");
    expect(stopped.stopped).toBe(true);

    // React Fiber message parsing requires matching sessionId & bridgeSecret
    expect(
      parseReactFiberMessage(
        {
          type: "COWOK_REACT_FIBER_SELECT",
          sessionId: "sess-1",
          bridgeSecret: "wrong-secret",
          componentName: "HeroCanvas",
        },
        "sess-1",
        "bridge-nonce-unit"
      )
    ).toBeNull();
    const validFiber = parseReactFiberMessage(
      {
        type: "COWOK_REACT_FIBER_SELECT",
        sessionId: "sess-1",
        bridgeSecret: "bridge-nonce-unit",
        componentName: "HeroCanvas",
        propsSummary: "{intensity:0.8}",
        debugSource: { fileName: "src/HeroCanvas.tsx", lineNumber: 42 },
        selector: "#hero-canvas",
        textPreview: "Hero",
      },
      "sess-1",
      "bridge-nonce-unit"
    );
    expect(validFiber?.componentName).toBe("HeroCanvas");
  });

  it("LiveProxiedPreviewFrame enforces <=1 active Canvas slot, validates React Fiber bridge & forwards to chat", async () => {
    const onDemoteFirst = vi.fn();
    const onDemoteSecond = vi.fn();
    const onForward = vi.fn();
    const verifySpy = vi.spyOn(livePreviewApi, "verifyLive").mockResolvedValue({
      status: "BROWSER_BINARY_MISSING",
      previewUrl: "/api/v1/live-preview/s2/",
      has3dFx: true,
      shannonEntropy: 0,
      idlePixelDelta: 0,
      overflowX: 0,
      consoleErrorCount: 0,
      consoleErrors: [],
      buttonChecksTotal: 0,
      buttonChecksPassed: 0,
      message: "Chrome not found",
    });
    const stopSpy = vi.spyOn(livePreviewApi, "stopLivePreview").mockResolvedValue({ stopped: true, sessionId: "s2" });

    const DualSlotHarness: React.FC = () => {
      const [slot1Active, setSlot1Active] = React.useState(true);
      const [slot2Active, setSlot2Active] = React.useState(false);
      return (
        <div>
          <button type="button" data-testid="activate-slot-2" onClick={() => setSlot2Active(true)}>
            Activate 2
          </button>
          {slot1Active && (
            <LiveProxiedPreviewFrame
              slotId="slot-screen-1"
              projectId="proj-1"
              screenId="scr-1"
              previewUrl="/api/v1/live-preview/s1/"
              bridgeSecret="secret-1"
              sessionId="s1"
              onBackTo2d={() => {
                onDemoteFirst();
                setSlot1Active(false);
              }}
            />
          )}
          {slot2Active && (
            <LiveProxiedPreviewFrame
              slotId="slot-screen-2"
              projectId="proj-1"
              screenId="scr-2"
              previewUrl="/api/v1/live-preview/s2/"
              bridgeSecret="secret-2"
              sessionId="s2"
              onBackTo2d={() => {
                onDemoteSecond();
                setSlot2Active(false);
              }}
              onConnectExternalUrl={vi.fn()}
              onForwardSelectionToChat={onForward}
            />
          )}
        </div>
      );
    };

    render(<DualSlotHarness />);
    expect(getActiveLivePreviewSlotId()).toBe("slot-screen-1");

    fireEvent.click(screen.getByTestId("activate-slot-2"));
    await waitFor(() => {
      expect(onDemoteFirst).toHaveBeenCalledTimes(1);
    });
    expect(getActiveLivePreviewSlotId()).toBe("slot-screen-2");
    expect(screen.getAllByTestId("live-proxied-3d-iframe")).toHaveLength(1);

    const iframe = screen.getByTestId("live-proxied-3d-iframe");
    expect(iframe.getAttribute("src")).toBe("/api/v1/live-preview/s2/");
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts allow-forms");

    // Toggle Inspect Component uses opaque-safe "*" targetOrigin with secret-authenticated payload
    const iframeEl = iframe as HTMLIFrameElement;
    const postMsgSpy = vi.spyOn(iframeEl.contentWindow!, "postMessage");
    fireEvent.click(screen.getByTestId("live-3d-inspect-toggle-btn"));
    expect(screen.getByTestId("live-3d-inspect-toggle-btn").getAttribute("aria-pressed")).toBe("true");
    expect(postMsgSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "COWOK_SET_INSPECT_MODE",
        sessionId: "s2",
        bridgeSecret: "secret-2",
        enabled: true,
      }),
      "*"
    );

    // Untrusted origin ignored
    fireEvent(
      window,
      new MessageEvent("message", {
        origin: "https://evil.example",
        source: iframeEl.contentWindow,
        data: { type: "COWOK_REACT_FIBER_SELECT", sessionId: "s2", bridgeSecret: "secret-2", componentName: "Evil" },
      })
    );
    expect(screen.queryByTestId("live-3d-selected-fiber-chip")).toBeNull();

    // Untrusted ev.source (even with opaque "null" origin & valid bridgeSecret) ignored
    fireEvent(
      window,
      new MessageEvent("message", {
        origin: "null",
        data: { type: "COWOK_REACT_FIBER_SELECT", sessionId: "s2", bridgeSecret: "secret-2", componentName: "SpoofedSource" },
      })
    );
    expect(screen.queryByTestId("live-3d-selected-fiber-chip")).toBeNull();

    // Wrong bridgeSecret (even with opaque "null" origin & matching ev.source) ignored
    fireEvent(
      window,
      new MessageEvent("message", {
        origin: "null",
        source: iframeEl.contentWindow,
        data: { type: "COWOK_REACT_FIBER_SELECT", sessionId: "s2", bridgeSecret: "wrong-secret", componentName: "WrongSecret" },
      })
    );
    expect(screen.queryByTestId("live-3d-selected-fiber-chip")).toBeNull();

    // Opaque sandboxed iframe origin ("null") + matching ev.source + valid bridgeSecret displays chip and forwards to chat
    fireEvent(
      window,
      new MessageEvent("message", {
        origin: "null",
        source: iframeEl.contentWindow,
        data: {
          type: "COWOK_REACT_FIBER_SELECT",
          sessionId: "s2",
          bridgeSecret: "secret-2",
          componentName: "OrbitalMesh",
          propsSummary: "{speed:1.2}",
          debugSource: { fileName: "src/OrbitalMesh.tsx", lineNumber: 27 },
          selector: ".orbital-mesh",
          textPreview: "Orbital",
        },
      })
    );
    const chip = await screen.findByTestId("live-3d-selected-fiber-chip");
    expect(chip.textContent).toContain("<OrbitalMesh />");
    expect(screen.getByTestId("live-3d-fiber-source-badge").textContent).toBe("src/OrbitalMesh.tsx:27");
    fireEvent.click(screen.getByTestId("live-3d-forward-fiber-btn"));
    expect(onForward).toHaveBeenCalledWith(expect.objectContaining({ componentName: "OrbitalMesh" }));

    // Prohibited port blocked in Link Localhost bar
    fireEvent.click(screen.getByTestId("live-3d-link-localhost-btn"));
    fireEvent.change(screen.getByTestId("live-3d-external-url-input"), { target: { value: "http://127.0.0.1:6379" } });
    fireEvent.click(screen.getByTestId("live-3d-external-url-submit"));
    expect(await screen.findByTestId("live-3d-external-url-error")).toBeTruthy();

    // Verify Chrome & Back to 2D
    fireEvent.click(screen.getByTestId("live-3d-verify-chrome-btn"));
    await waitFor(() => {
      expect(verifySpy).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("live-3d-verify-result").getAttribute("data-verify-status")).toBe("BROWSER_BINARY_MISSING");
    });
    fireEvent.click(screen.getByTestId("live-3d-back-to-2d-btn"));
    expect(stopSpy).toHaveBeenCalledWith("proj-1", "scr-2");
    expect(onDemoteSecond).toHaveBeenCalledTimes(1);
  });

  it("CompanionLiveHtmlRightPane hides 3D Preview on 2D screens and renders conditional 3D Preview + live proxy on 3D HTML", async () => {
    const startSpy = vi.spyOn(livePreviewApi, "startLivePreview").mockResolvedValue({
      sessionId: "sess-pane",
      previewUrl: "/api/v1/live-preview/sess-pane/",
      externalTargetUrl: null,
      bridgeSecret: "sec-pane-1234",
      has3dFx: true,
      launchedInBrowser: false,
      expiresAtMs: Date.now() + 60_000,
    });
    const onQuoteText = vi.fn();

    const baseProps: React.ComponentProps<typeof CompanionLiveHtmlRightPane> = {
      activeTab: { id: "tab-app", title: "app-flow.html", iconName: "workflow", format: "dag" },
      structureLens: "userflow",
      selectedNodeId: "node-1",
      selectedNodeKey: "SCR-01",
      activeSlide: SAMPLE_SLIDE,
      activeScreenData: SAMPLE_SCREEN,
      pointerMode: "interact",
      onSetPointerMode: vi.fn(),
      isInlineCodeOpen: false,
      onToggleInlineCode: vi.fn(),
      inlineCodeText: "",
      onChangeInlineCode: vi.fn(),
      viewportPreset: "desktop-1440",
      onSetViewportPreset: vi.fn(),
      aspectRatio: "auto",
      onSetAspectRatio: vi.fn(),
      isPresenting: false,
      onTogglePresenting: vi.fn(),
      isLeftStructureHidden: false,
      onToggleLeftStructureHidden: vi.fn(),
      highlightedRegionId: "",
      onRegionClick: vi.fn(),
      onQuoteText,
    };

    const { rerender } = render(
      <CompanionLiveHtmlRightPane {...baseProps} customRawHtml="<html><body><h1>Simple 2D Card</h1></body></html>" />
    );
    expect(screen.queryByTestId("toggle-live-3d-preview-btn")).toBeNull();

    rerender(
      <CompanionLiveHtmlRightPane
        {...baseProps}
        customRawHtml='<html><body><canvas id="c"></canvas><script type="module">import * as THREE from "three"; new THREE.WebGLRenderer();</script></body></html>'
      />
    );
    const btn = screen.getByTestId("toggle-live-3d-preview-btn");
    expect(btn).toBeTruthy();
    fireEvent.click(btn);
    await waitFor(() => {
      expect(startSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("live-proxied-3d-iframe")).toBeTruthy();
    });
  });

  it("WebGlShaderPreviewCanvas enforces dpr<=2, prefers-reduced-motion freeze, webglcontextlost fallback, deep cleanup & snippet copy", () => {
    const mockGl = createMockWebGlContext();
    const origWebGl = globalThis.WebGLRenderingContext;
    const origMatchMedia = window.matchMedia;
    vi.stubGlobal("WebGLRenderingContext", function MockWebGL() {});
    Object.defineProperty(window, "devicePixelRatio", { value: 3, configurable: true });
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })) as unknown as typeof window.matchMedia;

    const getCtxSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockImplementation((kind: string) => (kind === "webgl2" ? (mockGl.ctx as unknown as WebGL2RenderingContext) : null));
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    const { rerender, unmount } = render(
      <WebGlShaderPreviewCanvas
        fxId="ascii-glyph-matrix"
        uniforms={{ k: 0.85, p1: 110, p2: 0.25, speedMs: 480 }}
      />
    );

    const stage = screen.getByTestId("webgl-shader-preview-stage");
    expect(stage.getAttribute("data-dpr")).toBe("2");
    expect(stage.getAttribute("data-frame-frozen")).toBe("true");
    expect(screen.getByTestId("webgl-reduced-motion-badge")).toBeTruthy();
    expect(stage.querySelector("style")?.textContent).toContain("@media print");
    expect(mockGl.ctx.uniform1f).toHaveBeenCalledWith(expect.objectContaining({ name: "uDensity" }), 110);
    expect(mockGl.ctx.uniform2f).toHaveBeenCalledWith(expect.objectContaining({ name: "uPointer" }), 0.5, 0.5);
    expect(mockGl.ctx.uniform3f).toHaveBeenCalledWith(expect.objectContaining({ name: "uPrimary" }), expect.any(Number), expect.any(Number), expect.any(Number));
    expect(mockGl.ctx.uniform3f).toHaveBeenCalledWith(expect.objectContaining({ name: "uAccent" }), expect.any(Number), expect.any(Number), expect.any(Number));

    const canvas = screen.getByTestId("webgl-shader-canvas") as HTMLCanvasElement;
    expect(canvas.width).toBe(560);
    expect(canvas.height).toBe(256);

    fireEvent.click(screen.getByTestId("webgl-copy-tsl-btn"));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("three/tsl"));
    expect(buildShaderSnippet({ fxId: "ascii-glyph-matrix", mode: "webgl2-inline", uniforms: { k: 0.85, p1: 110, p2: 0.25, speedMs: 480 } })).toContain("#version 300 es");

    // Switching fxId to GLSL1 shader compiles cleanly with VERTEX_SHADER_GL1 without calling loseContext
    rerender(
      <WebGlShaderPreviewCanvas
        fxId="depth-relight-cursor"
        uniforms={{ k: 1.6, p1: 0.65, p2: 0.9, p3: 0.3, speedMs: 480 }}
        glslFragment="precision mediump float; varying vec2 vUv; uniform float uAmbient; void main() { gl_FragColor = vec4(vec3(uAmbient), 1.0); }"
      />
    );
    expect(mockGl.loseContext).not.toHaveBeenCalled();
    expect(mockGl.ctx.shaderSource).toHaveBeenCalledWith(expect.anything(), expect.stringContaining("attribute vec2 aPosition;"));

    // Context lost triggers e.preventDefault() and static CSS fallback
    const lostEv = new Event("webglcontextlost", { cancelable: true });
    fireEvent(canvas, lostEv);
    expect(lostEv.defaultPrevented).toBe(true);
    expect(screen.getByTestId("webgl-shader-static-fallback")).toBeTruthy();

    unmount();
    expect(mockGl.deleteShader).toHaveBeenCalled();
    expect(mockGl.deleteProgram).toHaveBeenCalled();
    expect(mockGl.deleteBuffer).toHaveBeenCalled();
    expect(mockGl.loseContext).not.toHaveBeenCalled();

    getCtxSpy.mockRestore();
    window.matchMedia = origMatchMedia;
    vi.stubGlobal("WebGLRenderingContext", origWebGl);
  });

  it("Edit Studio keeps FxVisualStage thumbnails 0-WebGL and mounts exactly 1 shared WebGL2 stage for shader FX", async () => {
    const mockGl = createMockWebGlContext();
    const origWebGl = globalThis.WebGLRenderingContext;
    vi.stubGlobal("WebGLRenderingContext", function MockWebGL() {});
    const getCtxSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockImplementation(() => mockGl.ctx as unknown as WebGL2RenderingContext);

    const asciiItem = DEFAULT_MASTER_FX_CATALOG.find((x) => x.id === "ascii-glyph-matrix")!;
    const { container, rerender } = render(
      <div>
        <FxVisualStage item={asciiItem} isActive={false} />
        <UnifiedEditPlaneEffectsTab
          surface="fe-app"
          archetype="hero"
          activeStack={[{ channel: "entrance", fxId: "text-char-blur-reveal", cssVars: {} }]}
          hasUnsavedCombo={false}
          speedMs={480}
          staggerDelayMs={0}
          easingPreset="cinematic"
          onToggleEffect={vi.fn()}
          onRemoveChannel={vi.fn()}
          onChangeSpeed={vi.fn()}
          onChangeStagger={vi.fn()}
          onChangeEasing={vi.fn()}
          onReplay={vi.fn()}
          onSaveCombo={vi.fn()}
          onOpenShowroom={vi.fn()}
        />
      </div>
    );

    // Thumbnails and Edit Studio Tab 2 have 0 detached <canvas>; non-shader stack has zero GPU stage banner
    expect(screen.getByTestId("uep-fx-stage-ascii-glyph-matrix").querySelector("canvas")).toBeNull();
    expect(screen.queryByTestId("uep-gpu-stage-applied-banner")).toBeNull();
    expect(container.querySelectorAll("canvas")).toHaveLength(0);

    const appliedEvents: Array<Record<string, unknown>> = [];
    const onApplyStage = (ev: Event) => appliedEvents.push((ev as CustomEvent).detail as Record<string, unknown>);
    window.addEventListener("cowok:apply-webgl-stage-fx", onApplyStage);
    try {
      // Switching active stack to ascii-glyph-matrix applies WYSIWYG to Right Canvas and mounts 1-line GPU status + </> Dev popover
      rerender(
        <div>
          <FxVisualStage item={asciiItem} isActive />
          <UnifiedEditPlaneEffectsTab
            surface="fe-app"
            archetype="hero"
            activeStack={[{ channel: "ambient_particles_3d", fxId: "ascii-glyph-matrix", cssVars: {}, over: { k: 0.9 } }]}
            hasUnsavedCombo={false}
            speedMs={480}
            staggerDelayMs={0}
            easingPreset="cinematic"
            onToggleEffect={vi.fn()}
            onRemoveChannel={vi.fn()}
            onChangeSpeed={vi.fn()}
            onChangeStagger={vi.fn()}
            onChangeEasing={vi.fn()}
            onReplay={vi.fn()}
            onSaveCombo={vi.fn()}
            onOpenShowroom={vi.fn()}
          />
        </div>
      );

      expect(screen.getByTestId("uep-gpu-stage-applied-banner")).toBeTruthy();
      expect(screen.getByTestId("uep-open-live-3d-from-fx-btn")).toBeTruthy();
      expect(container.querySelectorAll("canvas")).toHaveLength(0);
      expect(appliedEvents.some((d) => d.fxId === "ascii-glyph-matrix" && d.activate3d === false)).toBe(true);

      fireEvent.click(screen.getByTestId("uep-shader-code-popover-btn"));
      expect(screen.getByTestId("uep-shader-code-popover")).toBeTruthy();
      expect(screen.getByTestId("webgl-copy-inline-btn")).toBeTruthy();
      expect(screen.getByTestId("webgl-copy-tsl-btn")).toBeTruthy();

      fireEvent.click(screen.getByTestId("uep-open-live-3d-from-fx-btn"));
      expect(appliedEvents.some((d) => d.fxId === "ascii-glyph-matrix" && d.activate3d === true)).toBe(true);
    } finally {
      window.removeEventListener("cowok:apply-webgl-stage-fx", onApplyStage);
    }

    getCtxSpy.mockRestore();
    vi.stubGlobal("WebGLRenderingContext", origWebGl);
  });

  it("Formatting Guardian & Clean-Code Invariants: 9-locale parity and zero dark:/toLocaleString/Buffer leaks", () => {
    const localesDir = path.resolve(process.cwd(), "src/i18n/locales");
    const locales = ["vi", "en", "zh", "ja", "ko", "fr", "es", "pt", "it"];
    const enJson = JSON.parse(fs.readFileSync(path.join(localesDir, "en.json"), "utf-8")) as Record<string, unknown>;
    const enKeys = collectLeafKeys(enJson);
    expect(enKeys.has("canvas.live3d.toggleBtn")).toBe(true);
    expect(enKeys.has("editPlane.fx.webgl.stageTitle")).toBe(true);

    for (const loc of locales) {
      const json = JSON.parse(fs.readFileSync(path.join(localesDir, `${loc}.json`), "utf-8")) as Record<string, unknown>;
      const locKeys = collectLeafKeys(json);
      expect(Array.from(enKeys).filter((k) => !locKeys.has(k)), `${loc}.json missing keys`).toEqual([]);
      expect(Array.from(locKeys).filter((k) => !enKeys.has(k)), `${loc}.json extra keys`).toEqual([]);
    }

    for (const relPath of SLICE_17_8C_FILES) {
      const src = fs.readFileSync(path.resolve(process.cwd(), relPath), "utf8");
      expect(src, `${relPath} must not call toLocaleString`).not.toContain(".toLocaleString(");
      expect(src, `${relPath} must not use Buffer.*`).not.toMatch(/\bBuffer\./);
      expect(src, `${relPath} must not use Tailwind dark: class`).not.toMatch(/className="[^"]*\bdark:/);
    }
  });

  it("registers Story 17.8 BFF routes, blocks unsafe preview URLs, and proxies /api/v1/live-preview/* raw bytes & CSP", async () => {
    expect(matchBffRoute("POST", "/api/v1/projects/p1/screens/s1/detect-3d")).not.toBeNull();
    expect(matchBffRoute("POST", "/api/v1/projects/p1/screens/s1/live-preview/start")).not.toBeNull();
    expect(matchBffRoute("DELETE", "/api/v1/projects/p1/screens/s1/live-preview/stop")).not.toBeNull();
    expect(matchBffRoute("POST", "/api/v1/projects/p1/screens/s1/verify-live")).not.toBeNull();

    expect(isSafePreviewUrl("/api/v1/live-preview/sess-1/")).toBe(true);
    expect(isSafePreviewUrl("http://127.0.0.1:4170/api/v1/live-preview/sess-1/")).toBe(true);
    expect(isSafePreviewUrl("javascript:alert(1)")).toBe(false);
    expect(isSafePreviewUrl("https://evil.example/")).toBe(false);
    expect(isSafePreviewUrl("//evil.example/")).toBe(false);

    const tmpRoot = fs.mkdtempSync(path.join(process.cwd(), "node_modules/.story178-bff-"));
    const origWs = process.env.UXUI_OS_WORKSPACE_ROOT;
    try {
      const lockDir = path.join(tmpRoot, ".cowok-design");
      fs.mkdirSync(lockDir, { recursive: true });
      fs.writeFileSync(
        path.join(lockDir, "daemon.lock"),
        JSON.stringify({
          host: "127.0.0.1",
          port: 49123,
          pid: process.pid,
          daemon_nonce: "nonce-178",
          hmac_key_hex: "001122",
          schema_version: 43,
        })
      );
      process.env.UXUI_OS_WORKSPACE_ROOT = tmpRoot;

      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = String(input);
        if (url.endsWith("/api/v1/health")) {
          return new Response(JSON.stringify({ service: "cowok-design-harness-daemon", schema_version: 43 }), { status: 200 });
        }
        if (url.includes("/api/v1/live-preview/sid-1/app.js")) {
          return new Response("export const ok = true;", {
            status: 200,
            headers: {
              "content-type": "application/javascript; charset=utf-8",
              "content-security-policy": "frame-ancestors 'self' http://127.0.0.1:*",
            },
          });
        }
        return new Response("raw-not-found-text", {
          status: 404,
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      });

      const runDispatch = async (urlPath: string) => {
        const sock = new Socket();
        const req = new IncomingMessage(sock);
        req.method = "GET";
        req.url = urlPath;
        req.headers = { host: "127.0.0.1:5173", "sec-fetch-site": "same-origin" };
        const res = new ServerResponse(req);
        const chunks: Buffer[] = [];
        const origWrite = res.write.bind(res);
        const origEnd = res.end.bind(res);
        res.write = ((chunk: unknown, ...rest: unknown[]) => {
          if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
          return (origWrite as (...a: unknown[]) => boolean)(chunk, ...rest);
        }) as typeof res.write;
        res.end = ((chunk?: unknown, ...rest: unknown[]) => {
          if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
          return (origEnd as (...a: unknown[]) => ServerResponse)(chunk, ...rest);
        }) as typeof res.end;
        await dispatchMiddlewareRequest(req, res, () => undefined);
        return { status: res.statusCode, headers: res.getHeaders(), body: Buffer.concat(chunks).toString("utf8") };
      };

      const jsResp = await runDispatch("/api/v1/live-preview/sid-1/app.js");
      expect(jsResp.status).toBe(200);
      expect(jsResp.headers["content-type"]).toBe("application/javascript; charset=utf-8");
      expect(jsResp.headers["content-security-policy"]).toContain("frame-ancestors");
      expect(jsResp.body).toBe("export const ok = true;");

      const missingResp = await runDispatch("/api/v1/live-preview/sid-1/missing.txt");
      expect(missingResp.status).toBe(404);
      expect(missingResp.headers["content-type"]).toBe("text/plain; charset=utf-8");
      expect(missingResp.body).toBe("raw-not-found-text");
    } finally {
      if (origWs === undefined) delete process.env.UXUI_OS_WORKSPACE_ROOT;
      else process.env.UXUI_OS_WORKSPACE_ROOT = origWs;
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("AC-06 regression: detect3dSignalsFromHtml matches non-word-boundary WebGL2/Three/R3F/GLSL tokens and keeps 2D HTML false", () => {
    expect(detect3dSignalsFromHtml("<div>Static 2D Card</div>").has3dFx).toBe(false);

    const webgl2 = detect3dSignalsFromHtml(`<script>const gl = canvas.getContext('webgl2');</script>`);
    expect(webgl2.has3dFx).toBe(true);
    expect(webgl2.signals).toContain("webgl");

    const three = detect3dSignalsFromHtml(`<script type="module">import * as THREE from 'three';</script>`);
    expect(three.has3dFx).toBe(true);
    expect(three.requiresLocalHttp).toBe(true);

    const r3f = detect3dSignalsFromHtml(`import { Canvas } from '@react-three/fiber';`);
    expect(r3f.has3dFx).toBe(true);
    expect(r3f.signals).toContain("threejs");

    const glsl = detect3dSignalsFromHtml(`<script id="frag" type="x-shader/x-fragment">#version 300 es\nprecision highp float;</script>`);
    expect(glsl.has3dFx).toBe(true);
    expect(glsl.signals).toContain("webgl");
  });
});
