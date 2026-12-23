---
id: "spoke:tokens-and-brand"
title: "Design Tokens & Brand Separation Contract"
type: "spoke"
hub: "DESIGN.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:tokens-and-brand]"
summary: "Connects src/styles/tokens.css to DTCG tokens.json and separates host chrome themes from user-defined product themeModes[]"
applies_when: "Editing CSS variables, themes, or Brand Visual Studio"
tags: ["tokens", "brand", "themes", "css-variables"]
links_to:
  - "[@hub:DESIGN]"
  - "[@spoke:brand-guideline]"
---
# Tokens & Brand Contract (`[@spoke:tokens-and-brand]`)

- **Host Tokens Source:** `src/styles/tokens.css` -> DTCG export `specs/brand/tokens/tokens.json`.
- **Host Themes:** `warm` (default), `dim`, `night`, `night-low` synced via `useGlobalThemeSync()` in `src/App.jsx`.
- **Product Theme Independence:** User project deliverables define their own `themeModes[]` (e.g., `light`, `warm`, `dark`, `dim`) inside `.cowok-design/specs/DESIGN_TOKENS.md`, never locked to the host workbench theme.
- **Bundled Design System Library:** `376` MIT entries (`packages/builtin-skills/design-systems`) available as reference (Auto-Collect writes `COLLECTED / REFERENCE` only per Constitutional Law 1).
