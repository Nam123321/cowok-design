// @story 17.8
// @implements AC-04, AC-07 (WebGL2/WebGL1 Shader Compilation & Quad Pipeline Setup)
import { DEFAULT_FRAGMENT_GL2, PRESET_FRAGMENT_GL2 } from "../utils/webgl-shader-snippets";

const QUAD_COMPONENT_COUNT = 2;

const VERTEX_SHADER_GL2 = `#version 300 es
in vec2 aPosition;
out vec2 vUv;
void main() {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

const VERTEX_SHADER_GL1 = `
attribute vec2 aPosition;
varying vec2 vUv;
void main() {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

const DEFAULT_FRAGMENT_GL1 = `
precision mediump float;
varying vec2 vUv;
uniform float uTime;
uniform float uIntensity;
uniform float uParam1;
uniform float uParam2;
void main() {
  float band = 0.5 + 0.5 * sin(vUv.x * 8.0 + uTime + vUv.y * 5.0 + uParam1 * 0.02);
  vec3 col = mix(vec3(0.07, 0.11, 0.17), vec3(0.24, 0.58, 0.94), band * clamp(uIntensity + uParam2 * 0.2, 0.15, 1.2));
  gl_FragColor = vec4(col, 1.0);
}`;

function compileGlShader(gl: WebGLRenderingContext | WebGL2RenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  gl.deleteShader(shader);
  return null;
}

function linkQuadProgram(gl: WebGLRenderingContext | WebGL2RenderingContext, vs: WebGLShader, fs: WebGLShader) {
  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
  gl.deleteProgram(program);
  return null;
}

function compileAndLinkPair(gl: WebGLRenderingContext | WebGL2RenderingContext, vsSource: string, fsSource: string) {
  const vs = compileGlShader(gl, gl.VERTEX_SHADER, vsSource);
  const fs = compileGlShader(gl, gl.FRAGMENT_SHADER, fsSource);
  const program = vs && fs ? linkQuadProgram(gl, vs, fs) : null;
  if (!vs || !fs || !program) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    if (program) gl.deleteProgram(program);
    return null;
  }
  return { program, vertexShader: vs, fragmentShader: fs };
}

function setupQuadProgram(gl: WebGLRenderingContext | WebGL2RenderingContext, isWebGl2: boolean, fxId: string, customGlsl?: string) {
  const candidateFs = customGlsl?.trim() || PRESET_FRAGMENT_GL2[fxId] || DEFAULT_FRAGMENT_GL2;
  const isWebGl2Shader = candidateFs.trimStart().startsWith("#version 300 es");
  let linked =
    isWebGl2 || !isWebGl2Shader
      ? compileAndLinkPair(gl, isWebGl2Shader ? VERTEX_SHADER_GL2 : VERTEX_SHADER_GL1, candidateFs)
      : null;
  if (!linked) {
    linked = isWebGl2
      ? compileAndLinkPair(gl, VERTEX_SHADER_GL2, DEFAULT_FRAGMENT_GL2)
      : compileAndLinkPair(gl, VERTEX_SHADER_GL1, DEFAULT_FRAGMENT_GL1);
  }
  if (!linked) return null;
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const posLoc = gl.getAttribLocation(linked.program, "aPosition");
  if (posLoc >= 0) {
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, QUAD_COMPONENT_COUNT, gl.FLOAT, false, 0, 0);
  }
  return { ...linked, buffer };
}

export type QuadPipelineResources = NonNullable<ReturnType<typeof setupQuadProgram>>;

export function acquireGlPipeline(canvas: HTMLCanvasElement, fxId: string, glslFragment?: string) {
  const gl2 = canvas.getContext("webgl2", { alpha: true, antialias: true, powerPreference: "low-power" });
  const gl = gl2 || canvas.getContext("webgl", { alpha: true, antialias: true });
  if (!gl) return null;
  const resources = setupQuadProgram(gl, Boolean(gl2), fxId, glslFragment);
  if (!resources) return null;
  return { gl, resources };
}
