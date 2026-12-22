# Motion Standard (Token-Lean Core)

*Adapted under MIT from `pnhathuy09/phation` (`321766a3`). Load on demand (~550 tokens) before authoring or auditing UI motion.*

- **Token-Lean Workflow:** Search catalog first → write component/HTML directly to disk (do not retype existing source into chat) → edit only the `export const MOTION = { ... }` constants, copy, and semantic CSS tokens → run `motion-audit` / `qc-live-motion`, fix blockers, and re-run.
- **Core Rules:** Motion explains a spatial or state change · one primary motion at a time (secondary starts ≥ 80 ms later) · morph touched elements instead of cross-fading duplicates · animate `transform` and `opacity` only (`layout`/`layoutId` for size) · exits ≈ 0.7× enter duration · user-driven gestures must be interruptible via springs.
- **Curves (`cubic-bezier`):** `enter` `0.16, 1, 0.3, 1` (default) · `move` `0.65, 0, 0.35, 1` (A → B) · `fade` `0.4, 0, 0.2, 1` (opacity/color) · `exit` `0.7, 0, 0.84, 0` (≤ 250 ms) · `overshoot` `0.34, 1.56, 0.64, 1` (max once per screen). Never use linear for positional moves (ambient spinners/marquees only).
- **Springs (`k / c / m`):** `snap` `420 / 32 / 1` (controls, pills, rolls) · `pop` `400 / 20 / 1` (small elements) · `soft` `170 / 22 / 1` (large surfaces) · `follow` `420 / 34 / 0.6` (pointer tracking) · `bounce` `160 / 14 / 1` (one celebration per screen). Overshoot < 22 %. Close with critical damping (ζ ≥ 1, e.g. `k220 c30`).
- **Durations & Stagger:** micro `120–220 ms` · small `300–450 ms` · medium `450–650 ms` · large `700–900 ms` · scenic ≤ `1400 ms`. Moves > 60 px take `110 ms` to `1.3 s`. Stagger: letters `25–60 ms` · items `35–80 ms` · groups `100–300 ms` (total stagger ≤ `400 ms`).
- **Never:** linear movement · hard cuts/pops (prefer fade + 18–24 px rise) · overshoot > 22 % · animating `width`/`height`/`top`/`left` on large surfaces · ignoring `prefers-reduced-motion`.
- **Reduced Motion (mandatory):** swap transforms/layout moves for ≤ 150 ms opacity fades and stop ambient loops (`<MotionConfig reducedMotion="user">` or `@media (prefers-reduced-motion: reduce)`).
- **Tuned Share Format:** encode only deltas from defaults as readable query tokens (`s<k>_<c>_<m>` for springs, `b<x1>_<y1>_<x2>_<y2>` for Bezier curves, plain numbers for ms/px).
- **Code & Parity:** store durations as ms numbers in `export const MOTION = { ... }`, convert at call site, support keyboard parity for drag/hold controls, and restore focus when closing overlays.
