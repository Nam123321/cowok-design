---
id: "spoke:brand-guideline"
title: "Brand Guideline — cowok-brand-product-system-v4.3"
type: "spoke"
hub: "DESIGN.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:brand-guideline]"
summary: "Canonical visual identity, Zero-Tailwind Vanilla CSS policy, 4 host themes, 143/145 Brand SVG Icons, and 9-locale Formatting Guardian"
applies_when: "Applying brand tokens, icons, themes, or typography across host UI or flagship preset"
tags: ["brand", "tokens", "zero-tailwind", "iconology", "i18n"]
links_to:
  - "[@hub:DESIGN]"
---
# Brand Guideline — `cowok-brand-product-system-v4.3`

> **Source CSS:** `src/styles/tokens.css` (5,095 lines, Pure Vanilla CSS Custom Properties — Zero-Tailwind)
> **DTCG Tokens:** [tokens/tokens.json](tokens/tokens.json)
> **Mantra:** *"Warm in light. Calm in dark. Quiet by default. Color only when meaningful."*

## 1. Host Workbench Theme Modes (Independent from User Product `themeModes[]`)
| Mode | Intent | Canvas | Surface | Primary Text | Human Accent | Agent Accent |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`warm`** *(default)* | Warm paper daylight clarity | `#F7F5F0` | `#FFFFFF` | `#081E3A` | `#0057FF` | `#E89A35` |
| **`dim`** | Reduced-glare deep work | `#ECEAE4` | `#FAF9F6` | `#182230` | `#315FB6` | `#C97B1D` |
| **`night`** | Deep obsidian focus | `#0B1220` | `#172033` | `#F1F5F9` | `#4D86FF` | `#FF9A2F` |
| **`night-low`** | Low-chroma monochrome calm | `#0B1220` | `#172033` | `#F1F5F9` | `#65789E` | `#8F765E` |

## 2. Non-Negotiable Brand Guardrails
- **Zero-Tailwind in Host Workbench:** Host UI uses semantic CSS custom properties (`--bg-*`, `--text-*`, `--border-*`, `--human-*`, `--agent-*`, `--state-*`). User projects may configure their own styling policy in `PROJECT_CONSTRAINTS`.
- **Host-Isolated Overlay Tokens:** Stage overlays use `--host-*` variables so user product themes never corrupt workbench controls.
- **Typography:** `Geist` + `Inter` sans, `Geist Mono` monospace, configurable global font scale (`12px | 13px | 14px | 15px`, default `13px`).
- **Ergonomics & A11y:** 4px spacing grid, `--hit-target-min: 44px`, minimum WCAG AA `4.5:1` contrast, spring easing `cubic-bezier(0.22, 1, 0.36, 1)`.
- **Iconology:** Flagship preset ships curated Brand SVG icon manifest (`143–145` icons).
- **9-Locale Formatting Guardian:** 100% key parity across `src/i18n/locales/{en,es,fr,it,ja,ko,pt,vi,zh}.json` and locale-safe number/date formatting via `src/hooks/useFormatter.ts`.
