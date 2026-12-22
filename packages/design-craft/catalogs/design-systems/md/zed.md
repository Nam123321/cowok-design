---
brand: Zed
slug: zed
mode: dark
version: v2
source: "The Zed editor itself (the default One Dark theme, the GPUI custom-rendered interface, the Zed Plex typefaces) and the cobalt blueprint line art of zed.dev; drawn from the product, not the marketing pages"
colors:
  canvas: "#282C33"        # Editor slate: the full-screen base color, a cool gray with a hint of blue, not pure black
  chrome: "#2F343E"        # Panels / tab strip / list group headers: one step lighter than canvas
  bar: "#3B414D"           # Title bar, status bar, pressed state: the lightest structural surface
  border: "#464B57"        # Structural dividers (between surfaces)
  hairline: "#363C46"      # Row dividers (within a single surface)
  ink: "#DCE0E5"           # Primary text
  ink-2: "#A9AFBC"         # Secondary text, unselected tabs
  ink-3: "#878A98"         # Placeholders, units, timestamps
  ghost: "#5D636F"         # Line numbers, comments, inactive icons (supporting only; never carries must-read information)
  cursor: "#74ADE8"        # Cursor blue: current position, selection, links, focus ring
  cobalt: "#084CCF"        # Brand cobalt: solid fills only (primary button, logo badge), with white text on top
  selection: "#74ADE83D"   # Cursor blue at 24%: selections, current-item background
  active-line: "#2F343EBF" # Current-line background
  created: "#A1C181"       # Added / success / strings
  modified: "#DEC184"      # Modified / warning
  deleted: "#D07277"       # Deleted / error
  keyword: "#B477CF"       # Keyword purple (also the second collaborator's cursor color)
  type: "#6EB4BF"          # Type cyan
  number: "#BF956A"        # Number orange
typography:
  sans: "Zed Plex Sans → IBM Plex Sans; CJK fallback PingFang SC / Noto Sans SC"
  mono: "Zed Plex Mono → IBM Plex Mono (ASCII only)"
  title: "20 / 26 · sans 600 · tracking -0.2"
  heading: "15 / 20 · sans 600"
  body: "14 / 20 · sans 400"
  label: "12 / 16 · sans 500"
  buffer: "13 / 20 · mono 400 · tabular"
  gutter: "11 / 20 · mono 400 · ghost · right-aligned"
  status: "11 / 14 · mono 500"
  stat: "28 / 32 · mono 500 · at most one per screen"
radii: { keycap: 3, chip: 4, control: 6, panel: 8, sheet: 10, avatar: 999 }
spacing: { unit: 4, gutter: 16, row-h: 44, dense-row-h: 32, line-h: 20, gutter-col: 36, status-h: 24, group-gap: 20 }
---

# Zed · Mobile Design Specification (v2)

> An independent design-language study based on the Zed editor and its default theme, One Dark. It includes no commercial font files and does not use the Zed trademark; every color value here comes from publicly available theme files.

**A good fit for**: utility apps built around lines of text, lists, records, and numeric values, opened many times a day — logs, game records, ledgers, notes, instrument readings. **A poor fit for**: content communities driven by large imagery and mood, or e-commerce that needs a strong promotional feel.

## 0. The Soul in One Sentence

**The interface is a slab of slate, the content is line after line of text carved into it, and the only thing that moves is the cobalt-blue cursor.**

Zed's sense of quality is not "dark plus blue." It comes from three things layered together:

1. **Fast enough to need no motion.** The entire interface is drawn by the GPU frame by frame, at 120 fps. It has no loading to hide behind transitions, so it has almost no transitions — things are "already there," not "flown in."
2. **Structure comes from three grays and 1px lines, not shadows.** The title bar, panels, and editor are three tones cut from the same slab, fitted together seamlessly. Nothing floats.
3. **Every color is semantic; none is decorative.** Blue = you are here; green / yellow / red = added / modified / deleted; purple, cyan, orange = syntactic roles. Cover the text and the colors alone still tell you the state of the screen.

Four parts identify Zed even with the logo covered: the **gutter** (a column of right-aligned dim gray numbers on the left, with a 2pt diff bar beside them), the **current line** (the whole row half a step lighter than its neighbors, its line number brightened), the **cursor and name tag** (a 2pt vertical line; a collaborator's cursor carries a small name tag on top), and the **status bar** (a strip of small monospaced text at the very bottom of the screen — state on the left, position on the right).

## 1. Three Principles

1. **Everything is a row first.** Lay out any content as a row of "line number · marker · body · right-hand value" before considering anything else, with row heights strictly on the 4pt grid (20 / 32 / 44). Cards are the exception, not the default.
2. **Surfaces meet edge to edge, with no gaps and no shadows.** Adjacent regions are separated by a single 1px `border`; rows within a region are separated by a `hairline` or by nothing at all.
3. **Blue is position, not brand exposure.** On any one screen, "you are here" can have only one answer: one cursor, one selected row, one current tab — three ways of writing the same thing, and all three must point at the same object.

## 2. Color

### 2.1 Role Table

| token | Value | Role | Approx. share |
|---|---|---|---|
| `canvas` | `#282C33` | Content-area background, filling the full screen | ≈ 60% |
| `chrome` | `#2F343E` | Navigation bar, tab strip, group headers, bottom Tab Bar | ≈ 20% |
| `bar` | `#3B414D` | Status bar, pressed state, input field background, keycaps | ≈ 6% |
| `border` / `hairline` | `#464B57` / `#363C46` | Lines between surfaces / lines between rows, always 1px (0.5pt at @2x is also acceptable) | — |
| `ink` / `ink-2` / `ink-3` | `#DCE0E5` / `#A9AFBC` / `#878A98` | Primary / secondary / tertiary text | ≈ 10% |
| `ghost` | `#5D636F` | Line numbers, comments, inactive icons | — |
| `cursor` | `#74ADE8` | Cursor, current item, links, focus ring, the "now" point in a chart | ≤ 3% |
| `cobalt` | `#084CCF` | Solid brand cobalt: primary button, identity badge | ≤ 1 per screen |
| `created` / `modified` / `deleted` | `#A1C181` / `#DEC184` / `#D07277` | Added · success / modified · warning / deleted · error | Dots, bars, small text |
| `keyword` / `type` / `number` | `#B477CF` / `#6EB4BF` / `#BF956A` | Second-tier colors for category labels | Text and markers ≤ 8pt only |

### 2.2 Usage Rules

- **Hierarchy has only three grays**: `canvas` → `chrome` → `bar`, getting lighter toward the edges of the screen (the title bar and status bar are lightest; the body area is darkest). This runs against the instinct of most dark systems, where cards are lighter than the background, and it is the thing most often done wrong with Zed: **content lives on the deepest layer**.
- **`cursor` and `cobalt` have separate jobs**: `cursor #74ADE8` is the light one, used for lines, text, and dots; `cobalt #084CCF` is the dark one, with only 1.9:1 contrast against the slate background, so it **may only be used as a solid fill with white text** — never as a text color, stroke color, or thin line.
- **Selection = `cursor` at 24% opacity** layered over canvas; do not invent a second blue. Current line = `chrome` at 75% opacity, one step weaker than a selection.
- **The three diff colors appear only as bars in the gutter and as small text ≤ 12pt**. The bar is 2pt wide, sits against the right side of the line number, and matches the row height; a deletion uses a small downward-pointing triangle in place of the bar. Full-row green or red fills are allowed only in an explicit comparison view, at ≤ 14% opacity.
- **The three syntax colors are category colors, not emphasis colors**. When coloring different types of items, use a fixed mapping (for example, category A is always cyan, category B is always orange), with ≤ 4 syntax colors on one screen at a time.
- Neither pure black `#000` nor pure white `#FFF` appears in the interface; the only white is the text on a `cobalt` button.

### 2.3 Off Limits

- Do not make content cards lighter than the background and then add a shadow (that is Material dark, not Zed).
- No gradient backgrounds, glows, or glass blur. The only "light" allowed is the cursor itself.
- Do not use blue for large color blocks or full-screen ambient light; once blue becomes a surface, it stops being a position signal.

## 3. Typography and Numerals

- **Two typefaces, each with its own territory**: `sans` (Zed Plex Sans, a derivative of IBM Plex Sans) sets all interface text and all CJK text; `mono` (Zed Plex Mono) sets "what lives in the buffer" — identifiers, coordinates, timestamps, numeric values, the status bar.
- **Monospace sets ASCII only.** CJK text placed in mono falls back to a proportional font and breaks the column widths; in a row that mixes scripts, set CJK text in sans and numbers and identifiers in mono, baseline-aligned, with font sizes differing by ≤ 1pt.
- **Numbers always align in fixed-width columns**: set right-hand value columns in mono 400 / 500, right-aligned, with a consistent number of decimal places down the column; signs hold their place (`+1.2` / `−6.8`), and the minus sign is a true U+2212.
- **Weight is capped at 600.** Titles 600, labels 500, body 400. Plex at 700 smears into a blob on a dark background; CJK titles likewise never exceed 600.
- **The type scale is narrow**: 20 / 15 / 14 / 13 / 12 / 11. The largest text on screen is the 20pt page title; the sole exception is `stat` (28pt mono), at most one per screen, and it must be the answer that screen exists to give.
- **Line numbers**: 11pt mono, `ghost`, right-aligned, in a 36pt column; the current line's number is promoted to `ink`. Line numbers are always continuous and always ascending — identifiers that fall out of order when sorted do not belong in the gutter.
- All caps is used only for section labels ≤ 11pt (`OUTLINE`, `PROBLEMS`), with tracking +0.6; CJK section labels get no added tracking and no weight above 600.

## 4. Radii, Borders, Materials

- **Radii are small and consistent**: keycap 3, chip 4, buttons and input fields 6, panel 8, top corners of a bottom sheet 10. No fully rounded pills except avatars.
- **Borders are structure**: every divider is a 1px solid line. A panel is not outlined on all sides; only the edge where it meets a neighbor is drawn. Only floating elements (command palette, completion menu, name tag) get a complete outline.
- **Shadows belong only to the three things that truly float**: the command palette, completion / context menus, and toasts. The recipe is fixed: `0 8px 24px rgba(0,0,0,0.36)` + 1px `border`. Everything else is shadowless.
- **No materials**: no frosted glass, no noise, no inner glow. Zed's texture comes from pixel alignment — every line lands on a whole pixel, every text baseline on the 4pt grid.
- Icons are 16pt line icons with a 1.2–1.5pt stroke, `ink-3` by default and `ink` when active; no solid colored icons.

## 5. Key Components

### 5.1 Buffer Row — the most basic row
`[line number 36 right-aligned mono 11 ghost][diff bar 2][8][marker 16][body sans 14 / mono 13 ink][flex][right value mono 12 ink-2]`
Row height 32 (dense) or 44 (tappable); no dividers — rhythm comes from the row height. The current line fills the whole row with `active-line`, its line number turns `ink`, and a `cursor` vertical line, 2pt × row height, sits against the far left edge.

### 5.2 Tab Strip
Height 36, `chrome` background, 1px `border` along the bottom edge. Tabs are separated by 1px `hairline` vertical lines; the current tab switches its background to `canvas` and "bites out" the line along its bottom edge, so the tab and the content area read as one piece; its text is `ink`, the others `ink-2`. A tab with unread or unsaved content carries a 6pt dot to the right of its text (`cursor` or `modified`). **No underline indicator, no pills.**

### 5.3 Breadcrumb
A single 12pt line below the tab strip: `segment › segment › current`, with earlier segments in `ink-3`, the current segment in `ink-2`, and a `ghost` `›` as the separator. It answers "where am I," so the page does not add a large title repeating the same thing.

### 5.4 Cursor and Name Tag
The cursor is 2pt wide, matches the row height, uses `cursor`, and has square corners. Other people's cursors take one of `keyword` / `created` / `number` and carry a name tag on top: height 14, radius 3 with a square bottom-left corner, background matching the cursor, text 10pt sans 600 in a dark color. The name tag is the only place in the entire system where a small solid block of color is allowed.

### 5.5 Status Bar
A strip at the very bottom of the content area: height 24, `bar` background, 1px `border` along the top edge, text 11pt mono `ink-2`. State goes on the left (sync dot, branch / source, diagnostic counts `0 ✕ 2 ⚠`), position on the right (`127:10`, encoding / mode). On a phone it sits directly above the Tab Bar and is the single most Zed-like stroke in the design — don't cut it.

### 5.6 Command Palette
A floating panel that drops from the top: width = screen width − 32, radius 8, `chrome` background, complete outline + the standard shadow. The first row is the input (a blinking cursor-blue vertical line + an `ink-3` placeholder); every row below is 32 high, with text on the left and a keycap group on the right. The selected row is filled with `selection`. Matched characters are set in `cursor` at weight 600, with no background.

### 5.7 Keycap
Height 18, minimum width 18, radius 3, `bar` background, 1px `border`, text 10.5pt mono 500 `ink-2`. Appears only when the action genuinely has a shortcut or gesture.

### 5.8 Buttons
- Primary: height 36, radius 6, `cobalt` background, white text 14pt 500. At most one per screen.
- Secondary: height 32, radius 6, `bar` background, 1px `border`, `ink` text.
- Ghost: no background and no border, icon or text only, filled with `bar` when pressed. Every icon button in a toolbar is this kind.

### 5.9 Diagnostic Rows and Diff Blocks
Diagnostic = `[icon 14 deleted/modified][body 13][location mono 11 ink-3]`, with like items gathered under a collapsible group header (`chrome` background, count on the right). Diff block = consecutive `+` / `−` rows: the leading symbol in mono, the whole row filled with the corresponding color at 12%, and a 1px line of the same color at 30% above and below the block.

### 5.10 Bottom Tab Bar
`chrome` background, 1px `border` along the top edge, not floating, no glass, full width. 4 tabs: a 16–20pt line icon + a 10.5pt label. Current item: icon and text in `ink`, with a 2pt `cursor` line pressed along the top (matching how the editor marks its current tab); the rest in `ink-3`.

### 5.11 Small Charts
Only three kinds are drawn: the **sparkline** (a 1.5pt polyline in `ink-3`, with a `cursor` vertical line + a 6pt solid dot at "now"), the **activity grid** (10pt squares, radius 2, spacing 3, using `cursor` at four levels: 12 / 30 / 55 / 100%), and the **proportion bar** (height 4, square corners or radius 2). No pie charts, no gradient area fills.

## 6. Layout

- Screen margins are 16 on the left and right; the gutter takes 36 on the left, so body text actually begins at x = 16 + 36 + 2 + 8 = 62 — text in the title, breadcrumb, and status bar aligns to 16, in-row body text aligns to 62, and these are the only two left alignment lines on the screen.
- Leave 20 between groups, with group headers 28 high; use nothing but a full-width color band to mark a group.
- Information density runs high: aim for 10–14 rows in a one-screen list. Many tidy rows are better than large, sparse cards.
- The top structure is fixed, from top to bottom: system status bar → title row (44) → tab strip (36, optional) → breadcrumb (28, optional) → content; the bottom is fixed as: status bar (24) → Tab Bar.

## 7. Motion

- **No motion by default.** Page changes, tab changes, and list expansion are instant frame swaps; if motion is unavoidable, keep it ≤ 100ms, linear or ease-out, animating opacity only, never position.
- **The cursor is the only thing in continuous motion**: a hard blink on a 1-second cycle (on for 500ms / off for 500ms, no fade); solid while typing.
- Scrolling tracks the finger all the way: no custom curves with elastic overshoot, no parallax, no morphing sticky headers.
- A floating panel appears = it simply appears; it dismisses = it simply disappears. Loading is shown as a line of text in the status bar (`indexing… 62%`), not with skeleton screens or a full-screen spinner.
- Haptic feedback is given in only two places: committing the primary action, and a drag snapping to a row.

## 8. Never

- **Never** make a card lighter than the background and give it a shadow; the content area is always the deepest `canvas`.
- **Never** set text or draw thin lines in `cobalt #084CCF`; it is for solid fills only.
- **Never** let two competing blue focal points appear on one screen (two selected rows, two primary buttons, a selected row plus an unrelated large blue number).
- **Never** set CJK text in a monospaced font; **Never** left-align a value column or leave its decimal places uneven.
- **Never** use pill tags, a pill Tab Bar, or cards with large radii (> 10); in this language a radius is a chamfer, not a shape.
- **Never** add gradients, glows, frosted glass, noise, illustrations, or emoji.
- **Never** build transitions longer than 100ms, spring animations, or rolling number counters.
- **Never** treat line numbers as decoration: out-of-order, skipped, or content-unrelated numbering does not belong in the gutter.
- **Never** drop the status bar in exchange for a marketing banner; and **Never** put large tappable buttons in the status bar.
- **Never** pair a pure black background with pure white text; the slate is `#282C33`, the text is `#DCE0E5`.

## 9. Implementation Self-Check

1. Squint at the whole screen: are there only three grays + one spot of blue? If you see a fourth gray or a second blue, delete it.
2. Cover the right half of the screen: is there a continuous, right-aligned column of line numbers on the left?
3. Find "now": do the cursor line, the current line, and the current tab all point at the same object?
4. Measure the radii: are they all ≤ 10? Measure the lines: are they all 1px?
5. Read the bottom line: does the status bar state both "state" and "position" clearly in small monospaced text?
