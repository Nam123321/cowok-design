# HyperFrames Storyboard, Scrubber A11y & RAF Visibility Contract

## 1. Continuous Frame Composition (`HyperFrames` Mental Model)
Model product showcases and animated diagrams as a deterministic, scrubbable timeline parameterized by normalized progress `t in [0.00, 1.00]` (`--hf-progress` CSS custom property, `0 to 100` integer frame steps):

| Scene Beat | Progress Window | Motion Role | GPU Properties |
| :--- | :--- | :--- | :--- |
| `scene-enter` | `0.00 -> 0.25` | Hero frame & headline settle | `opacity`, `transform: translate3d(...)` |
| `scene-beam` | `0.25 -> 0.60` | SVG data-beam & constellation pulse | `stroke-dashoffset`, `opacity` |
| `scene-focus` | `0.60 -> 0.85` | Spotlight & bounded 3D card tilt (`<= 6deg`) | `transform: perspective(...) rotateX/Y`, `opacity` |
| `scene-settle` | `0.85 -> 1.00` | Resting state for capture/export | `opacity: 1`, `transform: none` |

All storyboard containers must stay within `min(100%, 720px)` and `box-sizing: border-box` so `390px` mobile viewports never overflow horizontally.

## 2. Keyboard-Accessible Scrubber & Replay Controls (`AC-05`)
Every interactive HyperFrames showcase block must include:
1. A native `<button type="button" data-hf-action="replay" aria-label="Replay storyboard">` control.
2. A keyboard-accessible timeline scrubber using either `<input type="range">` or an explicit slider element (`role="slider"`, `tabindex="0"`, `aria-valuemin="0"`, `aria-valuemax="100"`, `aria-valuenow`, `aria-label`).

Required keyboard bindings in the host-managed scrubber controller:
- `Space` / `Enter`: Toggle play/pause, or replay from frame `0` when at `100`.
- `ArrowLeft` / `ArrowRight`: Step progress backward or forward by `5` frames (`1` frame when `Shift` is held).
- `Home` / `End`: Jump directly to frame `0` or frame `100`.

## 3. `requestAnimationFrame` Visibility & Reduced-Motion Pause (`EC-E15-10`)
HTML fragments emitted by this pack must NEVER embed inline script tags or `on*` event attributes. When a host-managed runtime drives `HyperFrames` playback via `requestAnimationFrame`:
1. Subscribe to `document.addEventListener('visibilitychange', ...)` and immediately pause + `cancelAnimationFrame(rafId)` whenever `document.hidden === true`.
2. Query `window.matchMedia('(prefers-reduced-motion: reduce)')` before starting any RAF loop and on media-query `change` events; when reduced motion is active, cancel RAF and snap to the final resting frame (`opacity: 1`, `transform: none`).
3. Never spin an unthrottled background loop while the tab is hidden.

## 4. `beforeprint` Reveal Guard (`EC-E15-07`, `BS-04`)
Because CSS-animated entry states or runtime scrubbing may leave inline `opacity: 0` or offset transforms on elements mid-timeline, the host export controller must register a `beforeprint` listener that:
- Sets `data-hf-print-frozen="true"` on the storyboard root.
- Clears or overrides inline `style.opacity = "1"` and `style.transform = "none"` across all `[data-hf-reveal]` / `.hf-scene` nodes.
- Disables ambient particle nodes (`.hf-particles`) before PDF vector or PPTX snapshot capture.
