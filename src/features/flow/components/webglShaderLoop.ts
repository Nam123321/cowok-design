// @story 17.8
// @implements AC-04, AC-07 (WebGL2 Render Loop, Uniform Binding, Reduced Motion Freeze & Deep Dispose)
import { useEffect, useRef, type MutableRefObject, type RefObject } from "react";
import type { WebGlShaderUniformValues } from "../../../lib/validations/live-preview";
import { acquireGlPipeline, type QuadPipelineResources } from "./webglShaderProgram";

export const MAX_WEBGL_DPR = 2;
export const STAGE_WIDTH_PX = 280;
export const STAGE_HEIGHT_PX = 128;
export const POINTER_CENTER_COORD = 0.5;

const QUAD_VERTEX_COUNT = 4;
const DEFAULT_SPEED_MS = 480;
const MIN_SPEED_MS = 120;
const MS_PER_SEC = 1000;
const DEFAULT_AMBIENT_UNIFORM = 0.3;
const RGB_SCALE = 255;
const HEX_RADIX = 16;
const SHORT_HEX_LEN = 3;
const FULL_HEX_LEN = 6;
const NEUTRAL_PRIMARY_CHANNEL = 0.12;
const NEUTRAL_ACCENT_CHANNEL = 0.5;
const NEUTRAL_PRIMARY_RGB: readonly [number, number, number] = [NEUTRAL_PRIMARY_CHANNEL, NEUTRAL_PRIMARY_CHANNEL, NEUTRAL_PRIMARY_CHANNEL];
const NEUTRAL_ACCENT_RGB: readonly [number, number, number] = [NEUTRAL_ACCENT_CHANNEL, NEUTRAL_ACCENT_CHANNEL, NEUTRAL_ACCENT_CHANNEL];
const RGB_FN_RE = /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/i;

function parseCssColorNormalized(raw: string): readonly [number, number, number] | null {
  const val = raw.trim();
  if (val.startsWith("#")) {
    const hex = val.slice(1);
    if (hex.length === SHORT_HEX_LEN) {
      const r = Number.parseInt(hex[0]! + hex[0]!, HEX_RADIX) / RGB_SCALE;
      const g = Number.parseInt(hex[1]! + hex[1]!, HEX_RADIX) / RGB_SCALE;
      const b = Number.parseInt(hex[2]! + hex[2]!, HEX_RADIX) / RGB_SCALE;
      return Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) ? [r, g, b] : null;
    }
    if (hex.length >= FULL_HEX_LEN) {
      const r = Number.parseInt(hex.slice(0, 2), HEX_RADIX) / RGB_SCALE;
      const g = Number.parseInt(hex.slice(2, 4), HEX_RADIX) / RGB_SCALE;
      const b = Number.parseInt(hex.slice(4, 6), HEX_RADIX) / RGB_SCALE;
      return Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) ? [r, g, b] : null;
    }
  }
  const m = RGB_FN_RE.exec(val);
  if (m) {
    return [Math.min(1, Number(m[1]) / RGB_SCALE), Math.min(1, Number(m[2]) / RGB_SCALE), Math.min(1, Number(m[3]) / RGB_SCALE)];
  }
  return null;
}

function resolveThemeRgb(varNames: readonly string[], fallback: readonly [number, number, number]): readonly [number, number, number] {
  if (typeof document === "undefined" || typeof getComputedStyle !== "function" || !document.documentElement) return fallback;
  const style = getComputedStyle(document.documentElement);
  for (const name of varNames) {
    const parsed = parseCssColorNormalized(style.getPropertyValue(name));
    if (parsed) return parsed;
  }
  return fallback;
}

export interface DrawShaderFrameOptions {
  gl: WebGLRenderingContext | WebGL2RenderingContext;
  program: WebGLProgram;
  uniforms: WebGlShaderUniformValues;
  timeSec: number;
  pointer?: { x: number; y: number };
}

export interface StartShaderLoopOptions {
  gl: WebGLRenderingContext | WebGL2RenderingContext;
  program: WebGLProgram;
  uniformsRef: MutableRefObject<WebGlShaderUniformValues>;
  pointerRef: MutableRefObject<{ x: number; y: number }>;
  isReducedMotion: boolean;
}

function buildShaderUniformPairs(uniforms: WebGlShaderUniformValues, timeSec: number): ReadonlyArray<readonly [string, number]> {
  const ambientVal =
    typeof uniforms.p3 === "number" && Number.isFinite(uniforms.p3) ? uniforms.p3 : DEFAULT_AMBIENT_UNIFORM;
  return [
    ["uTime", timeSec], ["uIntensity", uniforms.k], ["uParam1", uniforms.p1], ["uParam2", uniforms.p2],
    ["uDensity", uniforms.p1], ["uEdgeBoost", uniforms.p2], ["uRadius", uniforms.p1], ["uRelief", uniforms.p2],
    ["uAmbient", ambientVal], ["uFlowSpeed", uniforms.p1], ["uFoldScale", uniforms.p2], ["uWarpAmount", uniforms.p1],
    ["uTurbulence", uniforms.p2], ["uSpectrumShift", uniforms.p1], ["uContourDensity", uniforms.p2],
    ["uDispersion", uniforms.p1], ["uIor", uniforms.p2], ["uGrainFreq", uniforms.p1], ["uSheenSharpness", uniforms.p2],
    ["uSmoothK", uniforms.p1], ["uOrbScale", uniforms.p2], ["uTubeRadius", uniforms.p1], ["uWireDensity", uniforms.p2],
    ["uFacetCount", uniforms.p1], ["uOrbitSpeed", uniforms.p2],
  ];
}

function bindVectorUniforms(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  program: WebGLProgram,
  pointer: { x: number; y: number }
): void {
  if (typeof gl.uniform2f === "function") {
    const pointerLoc = gl.getUniformLocation(program, "uPointer");
    if (pointerLoc) gl.uniform2f(pointerLoc, pointer.x, pointer.y);
  }
  if (typeof gl.uniform3f === "function") {
    const primaryRgb = resolveThemeRgb(["--bg-workspace", "--bg-surface"], NEUTRAL_PRIMARY_RGB);
    const accentRgb = resolveThemeRgb(["--action-primary", "--accent-primary"], NEUTRAL_ACCENT_RGB);
    const primaryLoc = gl.getUniformLocation(program, "uPrimary");
    if (primaryLoc) gl.uniform3f(primaryLoc, primaryRgb[0], primaryRgb[1], primaryRgb[2]);
    const accentLoc = gl.getUniformLocation(program, "uAccent");
    if (accentLoc) gl.uniform3f(accentLoc, accentRgb[0], accentRgb[1], accentRgb[2]);
  }
}

export function drawShaderFrame(opts: DrawShaderFrameOptions): void {
  const { gl, program, uniforms, timeSec, pointer = { x: POINTER_CENTER_COORD, y: POINTER_CENTER_COORD } } = opts;
  gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
  gl.useProgram(program);
  for (const [name, val] of buildShaderUniformPairs(uniforms, timeSec)) {
    const loc = gl.getUniformLocation(program, name);
    if (loc) gl.uniform1f(loc, val);
  }
  bindVectorUniforms(gl, program, pointer);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, QUAD_VERTEX_COUNT);
}

function disposeGlResources(gl: WebGLRenderingContext | WebGL2RenderingContext, res: QuadPipelineResources): void {
  gl.deleteShader(res.vertexShader);
  gl.deleteShader(res.fragmentShader);
  gl.deleteProgram(res.program);
  if (res.buffer) gl.deleteBuffer(res.buffer);
}

export function startShaderAnimationLoop(opts: StartShaderLoopOptions): () => void {
  const { gl, program, uniformsRef, pointerRef, isReducedMotion } = opts;
  const startMs = typeof performance !== "undefined" ? performance.now() : Date.now();
  drawShaderFrame({ gl, program, uniforms: uniformsRef.current, timeSec: 0, pointer: pointerRef.current });
  if (isReducedMotion) return () => undefined;
  let disposed = false;
  let rafId = 0;
  const tick = (nowMs: number) => {
    if (disposed) return;
    const speedFactor = DEFAULT_SPEED_MS / Math.max(MIN_SPEED_MS, uniformsRef.current.speedMs || DEFAULT_SPEED_MS);
    drawShaderFrame({ gl, program, uniforms: uniformsRef.current, timeSec: ((nowMs - startMs) / MS_PER_SEC) * speedFactor, pointer: pointerRef.current });
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);
  return () => {
    disposed = true;
    if (rafId) cancelAnimationFrame(rafId);
  };
}

export function useWebGlShaderLifecycle(opts: {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  uniformsRef: MutableRefObject<WebGlShaderUniformValues>;
  pointerRef: MutableRefObject<{ x: number; y: number }>;
  webGlAvailable: boolean;
  isReducedMotion: boolean;
  fxId: string;
  glslFragment?: string;
  setContextLost: (v: boolean) => void;
  setFallbackActive: (v: boolean) => void;
}) {
  const { canvasRef, uniformsRef, pointerRef, webGlAvailable, isReducedMotion, fxId, glslFragment, setContextLost, setFallbackActive } = opts;
  const drawFrameRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!webGlAvailable || typeof window === "undefined" || !canvas) { setFallbackActive(true); return; }
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_WEBGL_DPR);
    canvas.width = Math.round(STAGE_WIDTH_PX * dpr);
    canvas.height = Math.round(STAGE_HEIGHT_PX * dpr);
    let stopLoop: () => void = () => undefined;
    const onLost = (e: Event) => { e.preventDefault(); setContextLost(true); stopLoop(); };
    canvas.addEventListener("webglcontextlost", onLost);
    const pipe = acquireGlPipeline(canvas, fxId, glslFragment);
    if (!pipe) { setFallbackActive(true); return () => canvas.removeEventListener("webglcontextlost", onLost); }
    setFallbackActive(false);
    setContextLost(false);
    drawFrameRef.current = () => drawShaderFrame({ gl: pipe.gl, program: pipe.resources.program, uniforms: uniformsRef.current, timeSec: 0, pointer: pointerRef.current });
    stopLoop = startShaderAnimationLoop({ gl: pipe.gl, program: pipe.resources.program, uniformsRef, pointerRef, isReducedMotion });
    return () => {
      drawFrameRef.current = null;
      stopLoop();
      canvas.removeEventListener("webglcontextlost", onLost);
      disposeGlResources(pipe.gl, pipe.resources);
    };
  }, [canvasRef, fxId, glslFragment, isReducedMotion, pointerRef, setContextLost, setFallbackActive, uniformsRef, webGlAvailable]);

  return drawFrameRef;
}
