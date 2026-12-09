// @story 17.8
// @implements AC-04 (Pure MIT WebGL2 & Three.js TSL Shader Preset Snippets for WYSIWYG Canvas + Dev Copy Popover)
import type { WebGlShaderUniformValues } from "../../../lib/validations/live-preview";

export const DEFAULT_FRAGMENT_GL2 = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform float uTime;
uniform float uIntensity;
uniform float uParam1;
uniform float uParam2;
void main() {
  float band = 0.5 + 0.5 * sin(vUv.x * 8.0 + uTime + vUv.y * 5.0 + uParam1 * 0.02);
  vec3 col = mix(vec3(0.07, 0.11, 0.17), vec3(0.24, 0.58, 0.94), band * clamp(uIntensity + uParam2 * 0.2, 0.15, 1.2));
  fragColor = vec4(col, 1.0);
}`;

export const PRESET_FRAGMENT_GL2: Readonly<Record<string, string>> = {
  "ascii-glyph-matrix": `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform float uTime;
uniform float uIntensity;
uniform float uParam1;
uniform float uParam2;
void main() {
  float cols = clamp(uParam1 * 0.35, 12.0, 64.0);
  vec2 grid = floor(vUv * cols) / cols;
  vec2 cell = fract(vUv * cols) - 0.5;
  float wave = 0.5 + 0.5 * sin(grid.x * 12.0 + uTime * 1.4) * cos(grid.y * 9.0 - uTime * 1.1);
  float edge = smoothstep(0.45 - uParam2 * 0.3, 0.12, length(cell));
  vec3 col = mix(vec3(0.05, 0.08, 0.13), vec3(0.18, 0.72, 0.88), wave * edge * clamp(uIntensity, 0.1, 1.5));
  fragColor = vec4(col, 1.0);
}`,
  "depth-relight-cursor": `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform float uTime;
uniform float uIntensity;
uniform float uParam1;
uniform float uParam2;
void main() {
  vec2 light = vec2(0.5 + 0.28 * cos(uTime * 0.9), 0.5 + 0.22 * sin(uTime * 1.2));
  float dist = length(vUv - light) / max(0.15, uParam1);
  float falloff = exp(-dist * dist * (1.2 + uParam2));
  vec3 base = vec3(0.08, 0.1, 0.16);
  vec3 lit = vec3(0.28, 0.54, 0.96) * falloff * clamp(uIntensity * 0.65, 0.2, 2.2);
  fragColor = vec4(base + lit, 1.0);
}`,
  "lens-refraction-card": `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform float uTime;
uniform float uIntensity;
uniform float uParam1;
uniform float uParam2;
void main() {
  vec2 p = vUv - 0.5;
  float r = length(p);
  float warp = sin(r * 14.0 - uTime * 1.2) * 0.04 * clamp(uParam1 / 20.0, 0.2, 2.0);
  vec2 uv = vUv + normalize(p + 1e-4) * warp;
  float rim = smoothstep(0.48, 0.22, r) * (0.35 + uParam2 * 0.65);
  vec3 col = mix(vec3(0.09, 0.12, 0.18), vec3(0.36, 0.62, 0.98), clamp(uv.x * 0.6 + rim * uIntensity, 0.0, 1.0));
  fragColor = vec4(col, 1.0);
}`,
  "aurora-silk-mesh": `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform float uTime;
uniform float uIntensity;
uniform float uFlowSpeed;
uniform float uFoldScale;
void main() {
  float t = uTime * uFlowSpeed;
  float wave = sin(vUv.x * uFoldScale + t) * cos(vUv.y * (uFoldScale * 0.7) - t * 0.6);
  float ribbon = smoothstep(-0.35, 0.75, wave + (vUv.y - 0.5) * 0.9);
  vec3 col = mix(vec3(0.09, 0.14, 0.28), vec3(0.34, 0.72, 0.96), clamp(ribbon * uIntensity, 0.0, 1.0));
  fragColor = vec4(col, 1.0);
}`,
  "nebula-domain-warp": `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform float uTime;
uniform float uIntensity;
uniform float uWarpAmount;
uniform float uTurbulence;
void main() {
  vec2 q = vUv * uTurbulence;
  float d = 0.5 + 0.5 * sin(q.x + sin(q.y + uTime * 0.25) * uWarpAmount);
  vec3 col = mix(vec3(0.06, 0.09, 0.18), vec3(0.42, 0.36, 1.0), clamp(d * uIntensity, 0.0, 1.0));
  fragColor = vec4(col, 1.0);
}`,
  "thermal-iridescent-field": `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform float uTime;
uniform float uIntensity;
uniform float uSpectrumShift;
uniform float uContourDensity;
void main() {
  float f = sin(vUv.x * uContourDensity + uTime * 0.4) + cos(vUv.y * uContourDensity - uTime * 0.3);
  float phase = 0.5 + 0.5 * sin(f * 1.8 + uSpectrumShift);
  vec3 col = mix(vec3(0.08, 0.14, 0.24), vec3(0.95, 0.45, 0.32), phase * uIntensity);
  fragColor = vec4(col, 1.0);
}`,
  "chromatic-caustics-glass": `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform vec2 uPointer;
uniform float uIntensity;
uniform float uDispersion;
uniform float uIor;
void main() {
  float dist = length(vUv - uPointer);
  float c = pow(max(0.0, 1.0 - dist * uIor), 2.5);
  vec3 col = mix(vec3(0.08, 0.12, 0.2), vec3(0.35 + uDispersion * 0.4, 0.65, 0.98), clamp(c * uIntensity, 0.0, 1.0));
  fragColor = vec4(col, 1.0);
}`,
  "anisotropic-brushed-foil": `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform vec2 uPointer;
uniform float uIntensity;
uniform float uGrainFreq;
uniform float uSheenSharpness;
void main() {
  float angle = atan(vUv.y - uPointer.y, vUv.x - uPointer.x);
  float sheen = pow(0.5 + 0.5 * cos(angle * 2.0), uSheenSharpness);
  float streak = fract(sin(floor(vUv.y * uGrainFreq) * 78.233) * 43758.5453);
  vec3 col = mix(vec3(0.14, 0.17, 0.24) * (0.8 + streak * 0.2), vec3(0.72, 0.82, 0.98), clamp(sheen * uIntensity, 0.0, 1.0));
  fragColor = vec4(col, 1.0);
}`,
  "sdf-metaball-telemetry": `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform float uTime;
uniform float uIntensity;
uniform float uOrbScale;
void main() {
  vec2 p = vUv - 0.5;
  vec2 c1 = vec2(sin(uTime * 0.8) * 0.18, cos(uTime * 0.6) * 0.12);
  float mask = smoothstep(0.02, -0.02, length(p - c1) - uOrbScale) * uIntensity;
  vec3 col = mix(vec3(0.06, 0.09, 0.16), vec3(0.24, 0.78, 0.94), mask);
  fragColor = vec4(col, 1.0);
}`,
  "kinetic-torus-wireframe": `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform float uTime;
uniform float uIntensity;
uniform float uTubeRadius;
uniform float uWireDensity;
void main() {
  vec2 p = (vUv - 0.5) * 2.2;
  float ring = abs(length(p) - 0.65) - uTubeRadius;
  float wire = smoothstep(0.28, 0.0, abs(ring)) * (0.5 + 0.5 * sin(atan(p.y, p.x) * uWireDensity + uTime));
  vec3 col = mix(vec3(0.07, 0.1, 0.18), vec3(0.42, 0.56, 1.0), clamp(wire * uIntensity, 0.0, 1.0));
  fragColor = vec4(col, 1.0);
}`,
  "faceted-prism-orbit": `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform float uTime;
uniform vec2 uPointer;
uniform float uIntensity;
uniform float uFacetCount;
uniform float uOrbitSpeed;
void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float a = atan(p.y, p.x) + uTime * uOrbitSpeed + (uPointer.x - 0.5) * 1.5;
  float seg = 6.28318 / max(3.0, uFacetCount);
  float d = cos(floor(0.5 + a / seg) * seg - a) * length(p);
  float facet = smoothstep(0.58, 0.54, d) * (0.55 + 0.45 * cos(floor(0.5 + a / seg)));
  vec3 col = mix(vec3(0.08, 0.11, 0.2), vec3(0.52, 0.44, 1.0), clamp(facet * uIntensity, 0.0, 1.0));
  fragColor = vec4(col, 1.0);
}`,
};

function roundGlslFloat(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? `${rounded}.0` : String(rounded);
}

export function buildShaderSnippet(opts: {
  fxId: string;
  mode: "webgl2-inline" | "three-tsl";
  uniforms: WebGlShaderUniformValues;
  glslFragment?: string;
  threeTslSnippet?: string;
}): string {
  const { fxId, mode, uniforms, glslFragment, threeTslSnippet } = opts;
  if (mode === "three-tsl") {
    if (threeTslSnippet?.trim()) return threeTslSnippet;
    return [
      `// MIT Three.js TSL Shader Preset: ${fxId}`,
      `import { uniform, uv, sin, mix, vec3 } from "three/tsl";`,
      `export const uIntensity = uniform(${roundGlslFloat(uniforms.k)});`,
      `export const uParam1 = uniform(${roundGlslFloat(uniforms.p1)});`,
      `export const uParam2 = uniform(${roundGlslFloat(uniforms.p2)});`,
      `export const shaderNode = mix(vec3(0.07, 0.11, 0.17), vec3(0.24, 0.58, 0.94), sin(uv().x.mul(8.0)).mul(uIntensity));`,
    ].join("\n");
  }
  const frag = glslFragment?.trim() || PRESET_FRAGMENT_GL2[fxId] || DEFAULT_FRAGMENT_GL2;
  return [
    `// MIT WebGL2 Inline Preset: ${fxId} (speedMs=${uniforms.speedMs})`,
    `const UNIFORMS = { k: ${uniforms.k}, p1: ${uniforms.p1}, p2: ${uniforms.p2}, speedMs: ${uniforms.speedMs} };`,
    `const FRAG_GLSL = \`${frag.replace(/`/g, "\\`")}\`;`,
  ].join("\n");
}
