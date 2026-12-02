---
name: 15-combinatorial-brainstorming-and-kinetic-choreography
version: 1.0.0
description: Four contrasting creative lanes anchored to the brief paired with bounded kinetic choreography.
stage_affinity: phase-2
token_cost_estimate: 430
user_guide_visible: true
---

# Lesson 15 — Combinatorial Brainstorming & Kinetic Choreography

## 1. Four Contrasting Creative Lanes (Anchored to the Brief)
Instead of producing 4 minor CSS tweaks of the same layout, explore genuinely opposite architectural lanes in the Design Tournament while preserving every entity in `BriefAnchorContract`:
1. **Monumental Clarity:** Editorial typographic hierarchy, surface-driven palette, strict 3-size body discipline, zero eyebrow/badge clutter.
2. **Living GenUI:** On-canvas interactive workbench where users inspect real diagrams, toggle states, and test controls directly above the fold.
3. **Kinetic Choreography:** 60fps pure CSS/Canvas scroll-driven narrative, SVG data-beam flow, and continuous storyboard scrubbing with zero third-party vendor scripts.
4. **Wildcard Moonshot:** Cross-domain structural mashup that takes a bold compositional risk while passing `BriefAnchorContract` (`primaryGoal`, `requiredEntities`, `forbiddenDriftTokens`).

## 2. Physics-Grounded 60fps Choreography (Zero GSAP)
- **Landing decelerates, leaving accelerates:** Incoming reveals settle cleanly with ease-out curves (`cubic-bezier(0.16, 1, 0.3, 1)`); exits clear the frame swiftly without dragging.
- **Move-led arrivals:** Combine `transform` / `clip-path` travel with brief opacity transitions (`140ms–200ms`), reserving 1-frame hard cuts for system status changes.
- **Parity Across Preview & Export:** Declare interactive behaviors with `data-cowok-motion` (`reveal-up`, `stagger`, `parallax`, `magnetic`, `constellation`, `tabs`, `pricing-toggle`, `modal-open`/`modal-close`, `hyperframes-play`, `hyperframes-scrubber`).
- **Print & Reduced-Motion Safety:** Always pair animations with `@media (prefers-reduced-motion: reduce)`, `@media print` (`opacity: 1 !important`), `beforeprint` reveal hooks, and `role="slider"` keyboard accessibility on scrubbers.
