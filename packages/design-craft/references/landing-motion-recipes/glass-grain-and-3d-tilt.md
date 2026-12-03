# Recipe 05: Tactile Film Grain, SVG Blur Atmosphere & 3D Tilt Stage (MIT Craft Pattern)

## Declarative HTML/CSS
- **SVG Grain Filter:** Embed `<svg class="sr-only"><filter id="grain"><feTurbulence type="fractalNoise" baseFrequency="0.78" numOctaves="3"/></filter></svg>` inside `<body>` and overlay a pointer-events-none layer with `filter: url(#grain); opacity: 0.035;`.
- **3D Tilt Mockup Stage:** Add `data-cowok-motion="tilt-3d"` on the hero product preview wrapper to enable smooth pointer-reactive `perspective(1200px) rotateX(...) rotateY(...)` motion with `prefers-reduced-motion` safety.
- **2D Constellation `<canvas>`:** `<canvas data-cowok-motion="constellation" width="960" height="320" aria-hidden="true"></canvas>` renders calm geometric node constellations directly via the trusted sandbox bridge.
