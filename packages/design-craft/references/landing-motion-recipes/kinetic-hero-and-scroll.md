# Recipe 03: Kinetic Hero, Scroll Reveal & Continuous Marquee (MIT Craft Pattern)

## Declarative Attributes (Zero Untrusted Script)
- `data-cowok-motion="reveal-up"` + optional `data-cowok-delay="80"` -> smooth spring-like `translateY(18px) -> 0`, `opacity 0 -> 1` via `IntersectionObserver`.
- `data-cowok-motion="marquee"` -> seamless continuous logo/badge ribbon paused automatically on hover and under `prefers-reduced-motion`.
- `data-cowok-motion="parallax"` (`data-cowok-speed="0.15"`) -> gentle GPU transform depth while scrolling inside the sandbox.

## React Handoff Equivalent (`motion` + `lenis` MIT)
When compiling `Screen.tsx`, map `reveal-up` to `<motion.div initial={{ opacity: 0, y: 18 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.2 }} transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }} />`.
