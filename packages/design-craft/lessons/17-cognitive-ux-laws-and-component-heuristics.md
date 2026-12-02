---
name: cognitive-ux-laws-and-component-heuristics
version: 1.0.0
description: Clean-room cognitive HCI heuristics mapping 15 UI component types to quantitative thresholds (Fitts, Hick/Miller, Doherty, Gestalt, Peak-End, Postel, Tesler).
stage_affinity: craft-screen
token_cost_estimate: 480
user_guide_visible: true
---

# Lesson 17 — Cognitive UX Laws & Component Heuristics

## 1. Purpose & Clean-Room HCI Grounding
Translates foundational, public-domain human-computer interaction (HCI) research — Fitts (1954), Hick-Hyman (1952), Miller (1956), Gestalt grouping laws (Wertheimer 1923), Doherty & Thadani (1982), Jakob Nielsen's consistency heuristics, Postel's robustness principle, Tesler's conservation of complexity, Kahneman's Peak-End rule, Von Restorff isolation (1933), and Zeigarnik progress tension — into concrete, measurable UI tolerances and token-bound design decisions for `design-craft` and `cowok-design`.

## 2. 15 Component-Type → Cognitive Heuristics Matrix

| Component Type | Primary Heuristics (Always Enforce) | Secondary Heuristics (Verify by Context) |
| :--- | :--- | :--- |
| **Form / Input Flow** | Gestalt Proximity, Hick's Law, Postel's Law, Chunking, Cognitive Load | Fitts's Law, Doherty Threshold, Miller's Law, Tesler's Law |
| **Dashboard / KPI Overview** | Miller's Law, Serial Position, Von Restorff Effect, Chunking | Aesthetic-Usability, Cognitive Load, Prägnanz |
| **Top / Section Navigation** | Jakob's Law, Serial Position, Hick's Law, Fitts's Law | Gestalt Proximity, Similarity, Miller's Law |
| **Wizard / Multi-Step Stepper** | Goal-Gradient Effect, Zeigarnik Effect, Peak-End Rule, Chunking | Doherty Threshold, Cognitive Load, Tesler's Law |
| **List / DataTable** | Miller's Law, Chunking, Serial Position, Gestalt Similarity | Proximity, Hick's Law, Cognitive Load |
| **Modal / Dialog / Drawer** | Cognitive Load, Fitts's Law, Doherty Threshold, Tesler's Law | Hick's Law, Von Restorff, Prägnanz |
| **Card Grid / Bento Layout** | Common Region, Proximity, Similarity, Uniform Connectedness | Aesthetic-Usability, Miller's Law, Prägnanz |
| **Landing / Hero Section** | Von Restorff Effect, Fitts's Law, Aesthetic-Usability, Peak-End | Hick's Law, Serial Position, Cognitive Load |
| **Empty / Error / Recovery State** | Peak-End Rule, Aesthetic-Usability, Jakob's Law | Zeigarnik Effect, Postel's Law, Cognitive Load |
| **Settings / Configuration** | Tesler's Law, Hick's Law, Chunking, Cognitive Load | Jakob's Law, Postel's Law, Common Region |
| **Search / Command Palette** | Postel's Law, Doherty Threshold, Hick's Law, Jakob's Law | Miller's Law, Serial Position |
| **Notification / Toast** | Doherty Threshold, Von Restorff Effect, Prägnanz | Peak-End Rule, Serial Position |
| **Sidebar / Rail** | Jakob's Law, Serial Position, Fitts's Law, Proximity | Miller's Law, Hick's Law, Similarity, Common Region |
| **Tabs / Segmented Control** | Hick's Law, Miller's Law, Serial Position, Jakob's Law | Proximity, Similarity, Aesthetic-Usability |
| **Pagination / Load More** | Goal-Gradient Effect, Miller's Law, Fitts's Law | Doherty Threshold, Jakob's Law |

## 3. Quantitative Measurable Thresholds

1. **Fitts's Law (Target Acquisition):**
   - Mobile (`<= 480px` viewport): every interactive `<button>`, `<a>`, `<input>`, `<select>`, or `<summary>` touch target MUST measure `>= 44×44px` (`width >= 44px && height >= 44px`).
   - Desktop (`>= 1024px`): primary CTAs SHOULD maintain `>= 36px` height and generous hit padding, with destructive actions separated from primary confirm buttons (`>= 12px` gap).
2. **Hick's & Miller's Laws (Choice & Working-Memory Budget):**
   - Limit ungrouped peer actions inside any `<nav>`, `<menu>`, `[role="toolbar"]`, or `[role="tablist"]` container to **`<= 7` visible choices**. Group overflow actions behind a clean overflow trigger or structured sections of `3–5` chunks.
3. **Doherty Threshold (Perceived Responsiveness `< 400ms`):**
   - Every async mutation or route change MUST surface immediate visual acknowledgment `< 400ms` via disabled/busy state (`aria-busy="true"`), optimistic state swap, or deterministic skeleton shimmer.
4. **Gestalt Proximity & Common Region:**
   - Outer spacing separating distinct semantic groups MUST be **`>= 2×`** the inner gap between tightly related items (e.g., `4px–8px` label-to-input vs `16px–24px` section gap). Keep border-radius concentric (`innerRadius = max(0, outerRadius - padding)`).
5. **Peak-End & Zeigarnik Rules (Flow Arcs):**
   - Multi-step flows MUST show explicit step progress (`Step X / Y` or visual bar) and conclude critical journeys (onboarding, checkout, sync, empty/error states) with a clear, reassuring summary and reversible next action.
6. **Postel's & Tesler's Laws (Robustness & Inherent Complexity):**
   - Accept flexible user input formats (trimmed whitespace, dashed/undashed numbers, pasted TSV/CSV) and absorb irreducible complexity on the system side via smart defaults and progressive disclosure rather than exposing raw schema toggles upfront.

## 4. Concrete Anti-Pattern Transformations

| Slop / Anti-Pattern | Cognitive Violation | Required Clean Transformation |
| :--- | :--- | :--- |
| Native `window.confirm()` / `window.alert()` | Breaks Jakob's Law & Aesthetic-Usability | Render token-styled `ConfirmModal` / `Dialog` with explicit consequence copy and keyboard focus trap. |
| Cycling button needing multiple clicks (`7d → 30d → 90d`) | Violates Fitts's Law & Choice Efficiency | Replace with a 1-click Segmented Control showing all valid presets (`<= 5` pills). |
| Exposing raw internal identifiers (`provider_fallback_used`, `chunks`) | Triggers Cognitive Load & Jargon Leak | Translate into plain human language via `useTranslation().t()` with actionable recovery guidance. |
| Permanently pinning dense shortcut cheat-sheets for new users | Creates Visual Clutter & Cognitive Overload | Reveal keyboard-shortcut hints progressively after first power-user interaction or inside an optional `?` popover. |
