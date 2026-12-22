# design-craft

Standalone Cognitive Progressive Design & Presentation Operating Kit (`agentskills.io/v1`) for AI coding and design agents across **Claude Code**, **Cursor**, **VS Code**, **OpenAI Codex**, **Antigravity**, **Cowok Design**, and **OpenClaw**.

## What Is Included

- **24 Flat 1-Level Skills (`skills/<slug>/SKILL.md`):**
  - **5 Verb-First Core Workflow Skills (`category: core`):** `frame-intent`, `map-userflow`, `direct-brand-style`, `craft-screen`, `verify-handoff`.
  - **6 Domain Skills (`category: domain`):** `simulate-user` (8 nonlinear `REAL-USER` dimensions), `surface-unknowns` (`Probe-Before-Ask` epistemic provenance), `business-requirements-distiller`, `data-viz-storyteller`, `responsive-and-a11y-craft`, `ux-microcopy-and-i18n`.
  - **13 Craft Skills (`category: craft`):** `guard-edge-cases` (DAG leaf closure + `E1..E6` UX/Data FMEA), `creative-direction`, `parametric-motion-choreography`, `surface-shader-fx`, `archify-diagram`, `dashboard-ux`, `impeccable-polish`, `oklch-palette`, `reference-design-contract`, `self-healing-eval-gate`, `sketch-monochrome`, `stageshow-slide`, `typography`.
- **24 Craft Lessons (`lessons/01..24`):** Loaded JIT via `cowok://design-craft/lessons/{slug}`, including Lesson 16 clean-room MIT tactile micro-interaction physics, Lesson 17 cognitive UX laws, Lessons 18–20 parametric motion, 4-tier Canvas/GLSL/3D media prep, and 6-viewport hygiene, Lessons 21–22 HITL media intake (`L2.4`), hybrid raster synthesis, and bounded visual design loops (`L3 <-> L4`), Lesson 23 covering the **2-Tier (`4 + 5`) Living Spec Architecture**, Deliverable Capsules, `.docx` Word intake, `NEW_DELIVERABLE` routing, and `PATTERN_LIBRARY.md` Zero Auto-Promote, and Lesson 24 covering **Design System DNA & Deterministic QC Heuristics**.
- **2-Tier (`4 + 5`) Living Spec Templates (`templates/specs/`):**
  - **Tier 1 — Project Universal DNA (`.cowok-design/specs/`):** `PROJECT_CONTEXT.md`, `BRAND_IDENTITY.md`, `DESIGN_TOKENS.md`, `PATTERN_LIBRARY.md` (with `01..09_*.md` legacy aliases preserved).
  - **Tier 2 — Per-Deliverable Capsule (`.cowok-design/deliverables/<kind>/<slug>/`):** `BLUEPRINT.md`, `SURFACE_SPECS.md`, `DATA_CONTRACT.md` (mandatory for `app`, conditional for `deck`/`website`), `CRAFT_AND_INTERACTION.md`, `QA_AND_BINDING.md` + `artifact.json`.
- **Clean-Room Resource Catalogs (`catalogs/*.json` & `*.md`):** Includes `design-systems/` (`376` MIT web & mobile systems: `134` `VoltAgent` + `242` `stringers`), `reference-archetypes.json` (`10` multi-disciplinary aesthetic archetypes + `8` curated `inspirationSources`), `craft-recipes.json` (`8` composable MIT optical/environmental-motion/texture/data-UI idioms), `motion-archetypes.json` (`12` archetypes + spring/bezier physics), `motion-feels.json` (`6` motion personalities), `motion-standard-core.md` (token-lean motion standard), `popular-components.fe.json` (`26` MIT interactive recipes), and `surface-fx-uniforms.json` (12 shader/Canvas2D/WebGL2/Three.js presets & curated looks).
- **Opt-In Specialist JIT Packs (`optional-packs/` — 7 packs, `defaultOptIn: false`):** Includes `diagram-infographic`, `motion-hyperframes`, `3d-shader`, `sprite-pixel`, `sceneview-web`, and `mobile-ios-craft` (SwiftUI/Expo/React Native craft floor), plus `hyperframes-peer`.
- **Motion Audit & Share Utilities (`engine/motion-audit.mjs`, `engine/motion-share.mjs`):** Optional `traceFrames` / `easingSample` curve & jank checks wired into `qc-live-motion`, plus readable `s<k>_<c>_<m>` / `b<x1>_<y1>_<x2>_<y2>` parameter codec.
- **6 Specialized Agents (`agents/*.md`):** `design-orchestrator`, `flow-architect`, `brand-stylist`, `creative-motion-agent`, `ui-crafter`, and strictly read-only `design-auditor` (`product_write_allowed: false`, `write_scope: []`).
- **Zero-Dependency Portable MCP Server & CLI (`mcp/server.mjs`, `bin/design-craft.mjs`):** 28+ typed MCP tools (`1` Discovery `cowok_discover` + `20` Builder incl. `de-deliverable-capsule`, `de-promote-pattern`, `de-detect-3d`, `de-serve-preview`, `de-prep-media`, `de-design-loop`, `de-chart-scaffold`, `de-diagram-scaffold`, `de-design-system-audit` + `7` QC/Audit + `cowok_submit_feedback`), 24 skills, 24 craft lessons, and 6 agents protected by Zero-Trust Path Jail and Zero-PII scrubbing.

## Quick Start

### Install into your AI Host
```bash
npx design-craft install --target claude --dir .
npx design-craft install --target cursor --dir .
npx design-craft install --target vscode --dir .
npx design-craft install --target codex --dir .
npx design-craft install --target antigravity --dir .
npx design-craft install --target cowok --dir .
npx design-craft install --target openclaw --dir .
```

### Create a New Deliverable Capsule (`NEW_DELIVERABLE`, inherits Confirmed Tier-1 Brand)
```bash
npx design-craft --new-deliverable --kind deck --slug q4-board-review --dir .
```

### Run the Stdio MCP Server
```bash
npx design-craft-mcp
# or directly
node ./mcp/server.mjs
```

### Readiness Skill Map & Craft Precedence
- Readiness levels (`L0..L4`) replace waterfall `phase-0..4` prefixes while retaining 1-release `legacyAliases` in `plugin.json`.
- `NEW_DELIVERABLE` mode skips `L2` brand selection when Tier-1 `BRAND_IDENTITY.md` is `CONFIRMED` (`L0 -> L1 BLUEPRINT -> L2.4 Media -> L3 HTML -> L4 QC`).
- Craft Precedence Hierarchy: **`Confirmed Project Spec SSOT` > `User Locked Receipt` > `creative-direction Anti-Template Baseline`**.

## CLI & MCP Tool Reference (Primary Goal)

### Builder & Discovery MCP Tools (`design-craft-mcp` / `design-craft run <tool>`)
| Tool | Primary Goal |
| :--- | :--- |
| `cowok_discover` | Searches all design-craft skills, craft lessons, agents, catalogs, and motion recipes by query, readiness phase, and kind. |
| `cowok_submit_feedback` | Submits a PII-scrubbed bug report, feature request, skill request, or question attributed to the active host channel. |
| `de-phase-router` | Routes prompts, attachments, and active deliverable context to the exact readiness phases, HITL gates, and entry mode. |
| `de-intake` | Normalizes a project brief, output track, user-requested theme modes, and jailed source files into `cognitive-state.json`. |
| `de-scan-sketch` | Audits wireframe HTML for semantic landmarks, `data-ff-id` anchors, interactive controls, and loading/empty/error states. |
| `de-tokens-oklch` | Generates perceptual OKLCH semantic CSS custom properties strictly for user-requested display theme modes. |
| `de-brand-preview` | Renders an interactive HTML brand token showcase across all requested display modes using semantic OKLCH variables. |
| `de-extract-contract` | Builds a Keep/Change/Do-Not-Copy design contract from live reference evidence or offline visual archetypes. |
| `de-patch-dom` | Applies surgical text, inner-HTML, attribute, and class patches to elements by `data-ff-id` inside the path jail. |
| `de-catalog-lookup` | Queries clean-room motion archetypes, surface FX uniforms, craft micro-recipes, multi-disciplinary aesthetic archetypes, popular component catalogs, domain blueprints, and 376 bundled web & mobile design systems (`design-systems` / `design-system-slices`). |
| `de-compile-motion` | Compiles parametric motion archetypes into deterministic spring/bezier curves, LCG stagger orders, and reduced-motion JS/CSS. |
| `de-lock-spine` | Locks the Wave 1 Shared Design Spine (`tokens.css`, `shared-components.css`, `motion-spine.json`, `asset-manifest.json`) with a SHA-256 fingerprint. |
| `de-emit-make-it-yours` | Emits a schema-validated `.cowok-design/make-it-yours.json` customization manifest binding copy, brand, focal, and pacing slots. |
| `de-detect-3d` *(alias: `detect-3d`)* | Scans HTML, JS, and asset lists for WebGL/Three.js/GLSL/R3F and local HTTP runtime signals. |
| `de-serve-preview` *(alias: `serve-preview`)* | Starts an ephemeral loopback HTTP preview server on a non-prohibited port for live multi-viewport verification. |
| `de-prep-media` *(alias: `de_prep_media`)* | Normalizes L2.4 media slot manifests with `focalAnchor` coordinates while enforcing the photorealism provenance boundary. |
| `de-design-loop` *(alias: `de_design_loop`)* | Initializes and records bounded L3-to-L4 design refinement and multimodal visual-state critique iterations (`requiredVisualStates`, `visualStatesReviewed`, `artDirectionCritique`) with regression detection and a 3-iteration cap. |
| `de-deliverable-capsule` | Creates, lists, reads, and binds Tier-2 deliverable capsules (`BLUEPRINT.md` through `QA_AND_BINDING.md` and `artifact.json`). |
| `de-promote-pattern` | Manages Tier-1 `PATTERN_LIBRARY.md` entries while blocking auto-promotion from reference collection to mandatory standards. |
| `de-chart-scaffold` | Generates a zero-CDN, concentric-radius HTML+SVG bar, comparison, or telemetry chart inheriting CSS tokens with Pre-Attentive Spotlight and sanitized labels. |
| `de-diagram-scaffold` | Generates a zero-CDN, responsive `viewBox` SVG architecture, flow, or optical cross-section diagram container with CSS variables, arrow markers, and caption legend. |
| `de-design-system-audit` | Deterministically audits project HTML/CSS against a selected bundled design system's palette roles, typography stacks, and Do/Don't DNA rules. |

### QC & Audit MCP Tools
| Tool | Primary Goal |
| :--- | :--- |
| `qc-a11y-contrast` | Audits OKLCH and hex foreground/background pairs against WCAG 2.1 AA and AAA contrast thresholds. |
| `qc-anti-slop-linter` | Flags internal jargon, placeholder copy, Tailwind `dark:` overrides, raw hex leaks, duplicate headings, unguarded `<pre>` blocks, and compact `< 40px` buttons. |
| `qc-layout-overflow` | Detects horizontal/vertical viewport overflow and sibling bounding-box overlaps across Desktop, Mobile, and 16:9 Slide presets. |
| `qc-chart-and-data` | Validates chart action titles, declared metric units, finite series values, accessible labels, and pie/donut slice limits. |
| `qc-spec-parity` | Computes coverage parity between required spec screens, states, theme modes, and components versus rendered output. |
| `qc-popular-coverage` | Measures reuse of canonical popular FE or 16:9 slide components and flags reinvented aliases. |
| `qc-live-motion` | Verifies live Chromium telemetry, sibling overlap collisions, WAAPI fill traps, spine SHA-256 inheritance, and HMAC-signed tool receipts. |

### CLI Commands (`npx design-craft <command>`)
| Command | Primary Goal |
| :--- | :--- |
| `install` | Exports portable skills, agents, lessons, catalogs, and host MCP configuration into a target AI coding environment. |
| `doctor` | Verifies local skill/lesson/agent integrity, foreign collision hygiene, and live MCP stdio capabilities. |
| `orchestrate` | Builds the progressive wave orchestration brief and JIT skill/lesson bundle for a target project directory. |
| `audit-run` | Audits HMAC-signed session receipts, skill/lesson coverage, and foreign skill drift for a completed run. |
| `run` | Executes any registered builder or QC tool synchronously from JSON `--input` inside the path jail. |
| `new-deliverable` / `--new-deliverable` | Routes a new deliverable intent and scaffolds its Tier-2 deliverable capsule inheriting confirmed Tier-1 brand identity. |
| `detect-3d` | Inspects HTML or project files from the CLI to determine whether inline 2D or local HTTP 3D preview is required. |
| `serve-preview` | Serves a jailed directory over `127.0.0.1` for live browser inspection while blocking prohibited infrastructure ports. |
| `prep-media` | Validates and writes `.cowok-design/media-manifest.json` from CLI flags or a jailed manifest file. |
| `design-loop` | Initializes, records, or inspects bounded visual refinement loop state from the command line. |
| `chart-scaffold` | Emits a clean-room `de-chart-scaffold` HTML+SVG widget from CLI flags or JSON `--input`. |
| `diagram-scaffold` | Emits a clean-room `de-diagram-scaffold` responsive SVG diagram figure from CLI flags or JSON `--input`. |
| `mcp` | Starts the zero-dependency JSON-RPC 2.0 stdio MCP server for host integrations. |
| `list-tools` | Prints the JSON list of all registered builder, QC, discovery, and feedback tool identifiers. |
| `feedback` | Submits a PII-scrubbed feedback ticket to a local daemon or writes it to the local scrubbed outbox. |

## License & Security
- Licensed under the [MIT License](./LICENSE).
- Third-party MIT attributions & commit SHAs are documented in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
- Vulnerability reporting and Zero-Trust path-jail policies are documented in [SECURITY.md](./SECURITY.md).
