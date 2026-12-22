---
brand: Railway
slug: railway
version: v2
mode: dark
source: "The Railway product itself (Project Canvas, service drawer, deploy logs, Metrics) and the night-sky nebula illustrations of the railway.com marketing site; not a templated 'dark SaaS' look"
colors:
  canvas: "#13111C"        # Deep violet-black canvas, hsl(250 24% 9%); not pure black, not blue-black
  canvas-deep: "#0D0B14"   # Darkened canvas edges; the deepest layer, beneath the bottom navigation
  surface-1: "#181622"     # Node cards, list containers
  surface-2: "#1D1B29"     # Drawers, popovers, pressed state
  surface-3: "#262336"     # Blocks nested inside cards (volume strip, keycaps, input wells)
  hairline: "#2B2740"      # Solid stroke; glass cards floating over the nebula use #FFFFFF at 9% instead
  dot-grid: "#38344F"      # Canvas dot grid, 1pt dots / 20pt pitch
  ink: "#F7F7F8"
  ink-2: "#A19DB5"         # Violet-gray secondary text, ≥ 6.8:1 on canvas
  ink-3: "#6E6A85"         # Labels, units, timestamps; ≥ 11pt only
  brand: "#853BCE"         # Brand purple, hsl(270 60% 52%): solid primary button, selected-node stroke
  brand-bright: "#A970FF"  # Bright purple: connectors, primary chart line, focus ring
  brand-soft: "#C4A1FF"    # Soft purple: text on purple fills, links
  nebula-pink: "#E05CC4"   # Nebula pink: appears only in background glow, never as text or buttons
  ok: "#3DD68C"            # Online / success
  building: "#5B9DFF"      # In progress
  warn: "#F5C451"          # Waiting / sleeping
  fail: "#F2555A"          # Failed / crashed
typography:
  display: "Inter Tight 28–34 · semibold(600) · tracking -0.02em · line-height 1.12"
  title: "Inter Tight 20–22 · semibold · tracking -0.015em"
  headline: "Inter 15–16 · semibold · node names, list primary titles"
  body: "Inter 14–15 · regular · line-height 1.5 · mostly ink-2"
  meta: "Inter 12–13 · medium · ink-2 / ink-3"
  mono: "JetBrains Mono 11–12.5 · medium · timestamps, IDs, coordinates, reading units; ASCII only"
  stat: "Inter Tight 36–44 · semibold · tabular-nums · one per screen"
  cjk: "Noto Sans SC / PingFang SC · headings 500–600, body 400"
radii: { dot: 999, chip: 8, key: 6, node: 12, card: 14, sheet: 20, tabbar: 22, button: 10 }
spacing: { unit: 4, gutter: 16, card-pad: 14, row-v: 12, group-gap: 24, grid: 20, node-gap: 12 }
---

# Railway · Mobile Design Specification (v2)

> An independent design-language study drawn from Railway's product interface and public brand materials. It contains no commercial font files and uses none of Railway's trademarks.
> **Good fit**: tools built on "objects + relationships + state" — topologies, workflows, plans, trackers, home devices, travel routes — that want to feel deep, intelligent, and spatial.
> **Poor fit**: pure content feeds, e-commerce shelves, and anything read outdoors in bright daylight.

## 0. The Soul in One Sentence

**The screen is not a form; it is a canvas suspended in the night sky.** A barely visible dot grid covers the deep violet-black ground. Each object is a small, self-contained node card that reports its own state. Relationships between objects are not explained in words; they are drawn as thin dashed lines. A purple-pink nebula glows in the distance, but it always stays in the background and never competes with the readings.

Three things identify Railway even with the logo covered:

1. **The dot-grid canvas**: 1pt dots at a 20pt pitch, dark enough to be nearly invisible, yet enough to make every card "sit at a position" rather than drift on a black screen.
2. **Self-reporting node cards**: a 20pt icon at top left, one line for the name, and beneath it, always, "● status word · how long ago". Database nodes also carry a small volume strip along the bottom, like a drawer pulled halfway out.
3. **The purple night**: brand purple is not a button color first; it is **a kind of light** — a radial glow at the top or one corner of the canvas, fading from `#853BCE` at 22% to 0%.

The counter-example: "pure black background + large purple gradient button + neon-stroked cards" is the generic cyber template, not Railway. Railway's purple is **mist**, not a **neon tube**; its cards are quiet, matte, and almost shadowless.

## 1. Three Principles

1. **Space before lists.** Anything that can be drawn as "nodes + connectors" should not be laid out as a table. Every screen needs at least one place where the user feels that "things have a position": a small patch of canvas, a timeline, a connector. Even a pure list screen keeps a band of canvas at the top (≥ 140pt) as an anchor.
2. **State is content.** The first line of information on every object is always how it is doing right now: a 6pt status dot + one word + one relative time. The user should never have to tap in to learn whether something is healthy.
3. **Only one light.** A screen is allowed one nebula glow and one solid purple button. Everything else is violet-gray. The fewer bright things there are, the deeper the canvas feels.

## 2. Color

| token | Value | Use | Off-limits |
|---|---|---|---|
| `canvas` | `#13111C` | Full-screen background | Never swap for `#000` or blue-black `#0B1020` |
| `canvas-deep` | `#0D0B14` | Darkened canvas corners, beneath the Tab Bar | Not a card fill |
| `surface-1` | `#181622` | Node cards, list containers | Never stack a same-color card on top of it |
| `surface-2` | `#1D1B29` | Drawers, popovers, pressed state | — |
| `surface-3` | `#262336` | Blocks nested in cards, keycaps, input wells | Not for large areas |
| `hairline` | `#2B2740` | 1pt solid stroke | Strokes never use pure white or brand purple (selected state excepted) |
| `ink` / `ink-2` / `ink-3` | `#F7F7F8` / `#A19DB5` / `#6E6A85` | Primary text / secondary / annotation | `ink-3` is not for body text; never use neutral gray `#888` (it muddies the purple ground) |
| `brand` | `#853BCE` | The only solid primary button; 1.5pt stroke on the selected node | ≤ 1 solid instance per screen |
| `brand-bright` | `#A970FF` | Connectors, primary chart line, focus ring, current Tab | Never a fill; lines and dots only |
| `brand-soft` | `#C4A1FF` | Links, text on purple fills, highlighted numbers | — |
| `nebula-pink` | `#E05CC4` | Second color of the background glow (≤ 14% opacity) | Never in the foreground |
| `ok` / `building` / `warn` / `fail` | `#3DD68C` / `#5B9DFF` / `#F5C451` / `#F2555A` | Status dots, status words, chart anomaly points | Not a button fill, not a card fill; limited to dots ≤ 14pt or small chips at 12% opacity |

- **Grays must carry purple.** Lock the hue of every neutral to 250–260° with 10–24% saturation. Mix in a single achromatic gray and the screen immediately looks like two skins stitched together.
- **Hierarchy comes from stepped lightness, not shadow.** canvas → surface-1 → surface-2 rises +2.5% lightness per level. Shadows are reserved for things that truly float (drawers, popovers, the floating Tab Bar): `0 16px 40px rgba(5,3,12,0.55)`.
- **Nebula glow recipe**: `radial-gradient(90% 46% at 78% 0%, rgba(133,59,206,.30), transparent 70%)` layered with `radial-gradient(60% 34% at 12% 8%, rgba(224,92,196,.12), transparent 72%)`. It appears only in the top third of the screen; the lower half stays pure canvas so lists remain readable.
- **Status colors always come as a pair**: dot + word. Color without a word is unreadable to color-blind users; a word without a dot is too slow to scan.

## 3. Typography and Numerals

- **Headings use Inter Tight 600, never 700.** Railway's headings are tight, not heavy; on violet-black, 700 swells into a blob. CJK headings use Noto Sans SC / PingFang at 600, capped at 30pt.
- **Body text defaults to `ink-2`, not `ink`.** White is reserved for names, numbers, and headings. Once white text passes 30% of the screen, the night sky lights up.
- **Monospace sets ASCII only.** JetBrains Mono 11–12.5pt is for: timestamps `21:40:07`, short IDs `a3f9c1`, coordinates, version numbers, reading units, and small section labels (all caps + 0.08em tracking). **CJK text never goes in monospace** — it opens enormous gaps between characters.
- **All numerals use `tabular-nums`.** Relative times (`3 min ago`), percentages, and counts must align in columns. A screen has only one large number at 36pt+; every other number is ≤ 17pt.
- **Small-label grammar**: `MONO 10.5 · uppercase · ink-3 · tracking 0.08em`, placed 8pt above its section, like a layer name on the canvas. Every section heading on a screen uses this one style; never mix a bold text-face heading system with a monospace uppercase one.
- Line height: headings 1.12–1.2, body 1.5, monospace rows 1.6 (so they read like records streaming out line by line).

## 4. Radii, Borders, and Materials

- **Radius scale**: status dot 999 → keycap 6 → small chip 8 → button 10 → node card 12 → container card 14 → bottom drawer 20 (top two corners only) → floating Tab Bar 22. No seventh radius appears on a screen; **no fully rounded, oversized pill cards**.
- **A 1pt stroke, always present.** Node card = `surface-1` fill + 1pt `hairline`. A dark card without a stroke dissolves into the violet-black ground. Selected state: the stroke becomes `brand-bright` at 1.5pt plus an outer glow of `0 0 0 4px rgba(169,112,255,.14)` (a soft halo, not neon).
- **Light glass is only for cards "floating on the canvas"**: `rgba(29,27,41,.72)` + `backdrop-filter: blur(16px) saturate(1.4)` + a 1pt stroke of white at 9% + a 1pt top-edge highlight of white at 6%. Cards sitting on pure canvas skip the glass and use `surface-1` directly. Calculate text contrast inside glass cards against the worst-case background; never rely on the blur for legibility.
- **Dot grid**: `radial-gradient(#38344F 1px, transparent 1.2px)`, `background-size: 20px 20px`. The grid covers the canvas region only and fades out at the edges through a radial mask; **never lay it behind a list**.
- **Connectors**: 1.25pt, `brand-bright` at 55% or `ink-3`, `stroke-dasharray: 3 4`, round caps. Route them with horizontal / vertical segments and 8pt rounded bends, or as a single smooth cubic Bézier; no straight diagonals cutting across the canvas. Each end of a connector carries a 5pt solid port dot in the line's color.
- **Grain**: overlay 3% noise across the whole screen to suppress banding in large gradients.

## 5. Key Components

### 5.1 Node Card (the atom of the system)
Width ≥ 148, padding 12–14, radius 12.
```
[icon 20 r6]  Name (15 semibold ink)                   [⋯]
● Status word (12.5 medium, status color) · 3 min ago (12.5 ink-3)
─────────────────────────────────
[▤] Attachment name (mono 11 ink-2)        capacity / value
```
- Icon block 20×20, radius 6, `surface-3` fill; icon stroke 1.5pt in `ink` or a category color.
- The second line is always the status line. In progress = a `building` dot with a 1.6s breathing pulse; failed = a `fail` dot, static, never blinking.
- The bottom "attachment strip" is optional: full card width, `surface-3` fill, a 1pt hairline above it, like a drawer hanging beneath the card. A node carries at most one.

### 5.2 Canvas Region
Height 220–360pt: dot grid + 2–5 node cards + connectors. Nodes snap to the 20pt grid. The top-left corner holds an **environment chip**: height 28, radius 8, `surface-2` + hairline, reading `● Name ⌄`. The bottom-right corner holds a small `− 100% +` zoom control (mono 11). No large titles inside the canvas; titles live outside it.

### 5.3 Record Stream
One row = `timestamp (mono 11 ink-3, width 64)` + `5pt level dot` + `body (13.5 ink-2, keywords in ink)`. Row height 26, no dividers, no cards; the current row gets a 2pt `brand-bright` vertical bar on its left and a row fill of white at 4%. Separate groups with a single mono small label (a date or phase name), not a color band.

### 5.4 Metrics Panel
Inside an r14 container card: a mono small label at top left, then one large number (Inter Tight 36–44) + unit (15 ink-2). Chart area height 96–140; primary line `brand-bright` at 1.75pt, with a vertical fade of `rgba(169,112,255,.22) → 0` beneath it; 3 dashed `hairline` grid lines; axis ticks in mono 10 ink-3. Mark **the current moment** with a 1pt vertical line of white at 40% and a small chip at its top showing the value. One primary line per panel; comparison lines use `ink-3`.

### 5.5 Buttons and Chips
- Primary button: height 46, radius 10, solid `brand`, white 15 semibold label, inner top-edge highlight of white at 18%. One per screen.
- Secondary button: same dimensions, `surface-2` + hairline, `ink` label.
- Ghost button: no fill, `brand-soft` label.
- Status chip: height 22, radius 8, status color at 12% as fill + status-color label at 12 medium + a 5pt dot.
- Keycap: height 20, radius 6, `surface-3` + hairline, mono 10.5.

### 5.6 Bottom Drawer
Rises from the bottom; top two corners 20, `surface-2`, with a 36×4 grabber at the top (`ink-3` at 50%). Drawer header: icon + name + status line. Below it sits a row of segmented tabs (underline style: the current item in `ink` with a 2pt `brand-bright` underline; never a pill segmented control).

### 5.7 Tab Bar
A floating glass bar: 16 inset on the left and right, 26 from the bottom, height 58, radius 22, `rgba(24,22,34,.82)` + blur + a 1pt stroke of white at 9% + a heavy shadow. Four equal items, 22pt icons with a 1.6 stroke; the current item's icon and label are `ink`, with a 4pt `brand-bright` dot beneath; the rest are `ink-3`. No selected background block.

### 5.8 Empty and Loading States
Empty state = a small patch of dot-grid canvas + a ghost node card with a dashed stroke (`hairline`, dash 4 4) reading `+ New`. Loading = a node-card skeleton whose stroke carries a bright `brand-bright` arc traveling around the perimeter (one lap per 1.2s); no activity spinner.

## 6. Motion

- **Placement**: a node appears by scaling up from 0.96 and springing in from 8pt below, `spring(response .36, damping .78)`; adjacent nodes stagger by 40ms, as if set onto the canvas one at a time.
- **Connector flow**: on an active connector, `stroke-dashoffset` travels 14pt every 1.2s, in the direction the data moves; static relationships do not flow.
- **Status breathing**: an in-progress dot pulses 1 → 0.35 opacity, 1.6s, ease-in-out. At the moment of success, the dot emits one expanding ring of `ok` at 30% (420ms), then rests. Failure does not move, shake, or flash red.
- **Drawer**: 320ms, `cubic-bezier(.2,.8,.2,1)`; the canvas simultaneously scales to 0.97 and dims by 30%.
- **Nebula**: the glow may drift very slowly on a 24s cycle (displacement ≤ 12pt); it holds still when Reduce Motion is enabled.
- Global durations run 160–360ms; cut any transition longer than 400ms.

## 7. Screen Skeletons (General)

- **Overview**: top bar (environment chip + two 36pt rounded-square buttons) → title + a one-line status summary → **canvas region** → mono small label + node list (each row is a flattened node card).
- **Object detail**: back row (`‹ Parent · short ID`) → icon + name + status line → a row of attribute chips → **metrics panel** → record stream → one primary button at the bottom.
- **Records**: title + large-number summary → a record stream grouped by date, with the current row highlighted.
- **Profile**: identity header (40pt rounded-square avatar + name + mono ID) → three small stat cells → sectioned settings (row height 52, inset hairline starting at the leading edge of the text).

## 8. Never

- **Never** use pure black `#000` or blue-black as the background; **never** use achromatic gray for text or strokes.
- **Never** turn brand purple into a large gradient button, gradient text, or a neon outer glow; purple is mist, not a neon tube.
- **Never** put two glows or two solid purple buttons on one screen.
- **Never** let state rely on color alone: every dot carries a word. **Never** let a failed state blink.
- **Never** set CJK text in monospace; **never** show two 36pt+ numbers on one screen.
- **Never** draw straight diagonal connectors, solid connectors, or thick connectors with arrowheads; **never** let a connector cross a node card's text.
- **Never** give a node card a heavy shadow or a radius ≥ 20; it is a matte component, not a floating bubble.
- **Never** lay the dot grid behind a list or extend the nebula into the lower half of the screen — the reading area must be clean canvas.
- **Never** group with full-width color bands, use emoji as icons, or substitute a pill segmented control for underline tabs.
- **Never** stack glass on glass; a screen has at most one floating glass layer (the Tab Bar or the drawer, plus at most one floating canvas card).
