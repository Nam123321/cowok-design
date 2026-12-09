---
name: 3d-shader
version: 1.0.0
description: Builds lazy-loaded Three.js, R3F, and GLSL shaders with SSR guards, WebGL context caps, deep .dispose() cleanup, and print fallback.
risk_tier: 2
tags: [3d, threejs, r3f, glsl, webgl]
---

# 3D, R3F & GLSL Shader JIT Pack

## Purpose
Renders interactive Three.js, React Three Fiber (R3F), and GLSL shader scenes with strict dependency verification, SSR isolation, WebGL context budgeting, and deterministic static fallbacks.

## Operating Contract (Zone-2 JIT Only)
1. **Dependency Pre-Flight:** Inspect `package.json` for `three`, `@react-three/fiber`, and `@react-three/drei` before emitting R3F scene imports; halt or request installation if any peer dependency is missing.
2. **SSR Guard & Lazy Chunking:** Gate WebGL mounts with `typeof window !== 'undefined'`, `React.lazy(...)`, and `<Suspense fallback={...}>` so SSR and headless bundles stay isolated.
3. **StrictMode-Safe Deep `.dispose()`:** In `useEffect` unmount cleanup (`return () => { ... }`), traverse scenes and invoke `.dispose()` across every `BufferGeometry`, `Material`, `Texture`, `RenderTarget`, and `WebGLRenderer`.
4. **Single Shared WebGL Context, Virtualization & Fallback (`BS-05`, `EC-E15-01`, `EC-E15-09`):** Prefer a Single Shared WebGL Context (`gl.setScissor` / `gl.setViewport` or R3F `<View>`) across multi-canvas galleries, or Viewport Virtualization via `IntersectionObserver` (`workbenchPaneReferenceBudget = 2` is strictly a non-normative internal workbench reference, never a multi-card gallery ceiling), lock `dpr={[1, 2]}`, check `WebGLRenderingContext` availability, handle `webglcontextlost` via `e.preventDefault()`, and swap to a static poster/SVG inside `@media print`.
5. **Offline Asset Purity:** Never reference remote `https` texture, HDRI, or script URLs. Load [references/r3f-webgl-hygiene.md](references/r3f-webgl-hygiene.md) for canonical patterns.
