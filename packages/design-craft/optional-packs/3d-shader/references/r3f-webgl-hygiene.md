# R3F, Three.js & WebGL Hygiene Contract

## 1. Pre-Flight Dependency Check (`AC-01`)
Before authoring any R3F or Three.js component, inspect `package.json` (`dependencies` and `devDependencies`) for:
- `three`
- `@react-three/fiber`
- `@react-three/drei`

If any package is absent, do not emit unguarded runtime imports; declare the missing dependency or render the static inline SVG poster fallback.

## 2. SSR Safety & Lazy Code-Splitting (`AC-01`)
- Gate browser/WebGL mounting behind `typeof window !== 'undefined'` and `typeof WebGLRenderingContext !== 'undefined'`.
- Wrap the 3D scene module in `React.lazy(() => import('./SceneCanvas'))` and `<Suspense fallback={<StaticScenePoster />}>`.

## 3. Industry-Standard WebGL Pooling, DPR Lock & Context-Lost Recovery (`AC-04`, `BS-05`)
- **Single Shared Context (Preferred Industry Standard):** For multi-card galleries, bento grids, and hero + secondary views on generated sites, mount **one shared WebGL context** via `gl.setScissor()` / `gl.setViewport()` or React Three Fiber `<View>` portals (and render thumbnail cards as CSS/SVG `0`-context previews).
- **Viewport Virtualization Fallback:** When independent contexts are unavoidable, virtualize active mounts with `IntersectionObserver` so off-screen canvases release or pause rendering, and run `detect-3d` / `serve-preview` before live verification.
- **Non-Normative Internal Workbench Reference (`workbenchPaneReferenceBudget = 2`):** The value `2` is strictly a non-normative internal workbench pane reference budget for split-pane previews; it is NOT a normative site-wide cap when using a Single Shared WebGL Context (`setScissor` / R3F `<View>`).
- **DPR Lock:** Clamp pixel ratio strictly to `<= 2` via `dpr={[1, 2]}` or `renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))`.
- **Context Lost Listener:** Attach `canvas.addEventListener('webglcontextlost', handleLost)` where `handleLost` calls `event.preventDefault()` and switches React state to the static SVG fallback.
- **`@media print` Fallback:** Hide the live `.webgl-canvas-shell` and show `.webgl-print-fallback` inside `@media print` with `animation: none !important; transition: none !important;`.

## 4. StrictMode-Safe Deep `.dispose()` Cleanup (`AC-01`, `EC-E15-09`)
Every `useEffect` creating or owning Three.js resources must instantiate and dispose all GPU allocations inside the same `useEffect` scope so React StrictMode double-invocations never reuse disposed objects:

```tsx
useEffect(() => {
  const scene = new THREE.Scene();
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const texture = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  texture.needsUpdate = true;
  const material = new THREE.MeshStandardMaterial({ map: texture });
  scene.add(new THREE.Mesh(geometry, material));

  const renderTarget = new THREE.WebGLRenderTarget(256, 256);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

  const canvas = renderer.domElement;
  const handleContextLost = (event: Event) => {
    event.preventDefault();
    setContextLostFallback(true);
  };
  canvas.addEventListener('webglcontextlost', handleContextLost, false);

  return () => {
    canvas.removeEventListener('webglcontextlost', handleContextLost, false);
    scene.traverse((obj) => {
      if ((obj as THREE.Mesh).geometry) {
        (obj as THREE.Mesh).geometry.dispose();
      }
      const rawMat = (obj as THREE.Mesh).material;
      if (rawMat) {
        const mats = Array.isArray(rawMat) ? rawMat : [rawMat];
        for (const mat of mats) {
          for (const value of Object.values(mat)) {
            if (value && typeof (value as { dispose?: () => void }).dispose === 'function') {
              (value as { dispose: () => void }).dispose();
            }
          }
          mat.dispose();
        }
      }
    });
    renderTarget.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
  };
}, []);
```

## 5. Offline Purity (`EC-E15-01`)
Never load external HDRI, environment maps, textures, or shader includes from remote `https` CDN endpoints; generate procedural GLSL uniforms or load bundled workspace assets only.
