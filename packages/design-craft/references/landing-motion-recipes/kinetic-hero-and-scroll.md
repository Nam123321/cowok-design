# Recipe 03: Kinetic Hero, Scroll Reveal & Continuous Marquee (Pure CSS/Canvas Craft)

## Timing & Curve Laws (Zero Vendor Dependencies)
- **Landing Decelerates, Leaving Accelerates:** Elements arriving into view use brisk ease-out deceleration (`cubic-bezier(0.16, 1, 0.3, 1)` or `cubic-bezier(0.22, 1, 0.36, 1)`, `220ms–480ms`). Elements exiting across a frame accelerate out (`140ms–240ms`).
- **Move-Led Entrances (Never Pure Fade):** Pair short opacity ramps (`140ms–200ms`) with spatial travel (`translateY(14px) -> 0`, `scale(0.95) -> 1`, or `clip-path`) so arrivals feel physical. Use 1-frame hard cuts for system/telemetry state updates.
- **Asymmetric Stagger Cadence:** Keep sibling stagger intervals compact (`40ms–80ms`) with overlapping tails so a group resolves as one gesture under `600ms`.

## Declarative Attributes (Zero Untrusted Script)
- `data-cowok-motion="reveal-up"` / `"reveal-left"` / `"reveal-right"` / `"scale-in"` / `"stagger"` (`data-cowok-delay="60"`): smooth GPU-composited reveal via `IntersectionObserver` with `@media print` and `beforeprint` reveal guarantee.
- `data-cowok-motion="marquee"`: seamless continuous logo/item ribbon paused automatically on hover and frozen under `prefers-reduced-motion` and `@media print`.
- `data-cowok-motion="parallax"` (`data-cowok-speed="0.14"`): scroll-linked `translate3d(0, y, 0)` depth without layout thrashing.
- `data-cowok-motion="scroll-progress"`: top progress hairline driven by `--cowok-scroll-progress`.
- `data-cowok-motion="magnetic"`: subtle pointer-reactive `translate3d` pull on primary focal controls.

## React Handoff Equivalent (Standard CSS + MIT Motion)
When compiling `Screen.tsx`, preserve `@media (prefers-reduced-motion: reduce)` and `@media print` freeze overrides (`opacity: 1 !important; transform: none !important; transition: none !important; animation: none !important;`).
