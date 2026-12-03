---
name: sceneview-web
version: 1.0.0
description: Opt-in specialist adapter for .glb, .3mf, and AR viewer assets only; stays disabled by default with zero upstream source cloning.
risk_tier: 2
tags: [sceneview, glb, 3mf, ar, opt-in-specialist]
---

# SceneView Web Specialist (`OPT_IN_SPECIALIST`)

## Governance Contract
1. **Opt-In Disabled by Default:** `defaultOptIn` is strictly `false`. Activate only when the user explicitly opts in or the brief targets `.glb`, `.3mf`, or AR viewer capabilities.
2. **Strict Boundary vs `3d-shader`:** Never activate on procedural Three.js, React Three Fiber (`r3f`), or GLSL shader prompts — those belong exclusively to `3d-shader`.
3. **Zero Upstream Clone Guard:** Never fork or vendor Android/Kotlin or upstream `sceneview` repository files into the workspace.
4. **Air-Gapped Safety (`COWOK_AIRGAPPED=1`):** Block external CDN WASM or GitHub fetches when `COWOK_AIRGAPPED=1`; require local asset paths or fall back to static preview posters.
