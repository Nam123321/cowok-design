---
brand: Screen Studio
slug: screen-studio
version: v2
mode: dark                    # dark-only; a light theme is not part of this language
source: "The Screen Studio macOS editor itself (preview stage / right-hand inspector / bottom timeline) and the website's hero section — not marketing illustration"
colors:
  canvas: "#0B0A10"           # near-black with a trace of violet; not pure black, not neutral gray
  surface-1: "#16151C"        # solid fallback for dark-glass panels
  surface-2: "#211F2A"        # track wells, input wells, pressed state
  surface-3: "#2C2A37"        # slider tracks, selected segment fill
  hairline: "#FFFFFF14"       # 8% white, panel stroke
  hairline-strong: "#FFFFFF24"  # 14% white, panel top-edge highlight
  ink: "#F4F3F8"
  ink-2: "#A9A6B8"
  ink-3: "#6F6C80"
  accent: "#7C5CFF"           # Studio violet: zoom blocks, primary button, selection
  accent-ink: "#B5A4FF"       # violet for text / icons on dark surfaces
  accent-deep: "#4B32C3"      # bottom edge and pressed state of violet blocks
  glow-blue: "#4F8BFF"        # wallpaper glow · cool end
  glow-pink: "#FF7AC6"        # wallpaper glow · warm end
  clip: "#E9A557"             # amber for the "source clip" bar on the timeline
  ok: "#4ADE9A"
  danger: "#FF5F6D"
typography:
  latin: "SF Pro Text / SF Pro Display (open-source substitute: Inter)"
  cjk: "PingFang SC (open-source substitute: Noto Sans SC)"
  mono: "SF Mono (open-source substitute: JetBrains Mono), for timecodes and ruler ticks only"
  display: "30/36 · semibold 600 · tracking -0.6"
  title: "20/26 · semibold 600 · tracking -0.3"
  headline: "15/20 · semibold 600"
  body: "15/22 · regular 400"
  meta: "12.5/18 · medium 500 · ink-2"
  label: "11/14 · medium 500 · tracking +0.2 · ink-3"
  timecode: "mono 10–11 · medium 500 · tabular"
  stat: "34–40 · semibold 600 · tabular · at most one per screen"
radii: { chip: 8, block: 10, control: 12, thumb: 14, window: 18, panel: 22, sheet: 28, tabbar: 999 }
spacing: { unit: 4, gutter: 16, panel-pad: 14, row-v: 12, group-gap: 24, track-h: 36, track-gap: 6, tabbar-bottom: 26 }
---

# Screen Studio · Mobile Design Specification (v2)

> An independent design-language study, distilled from Screen Studio's product interface. It includes none of the brand's trademarks, icons, or commercial font files.

**Good for**: utility apps where a span of time is the protagonist — schedules, itineraries, training, podcast editing, sleep, observation planning — and any dark product that wants to feel like a meticulously finished native Mac app. **Not for**: data-dense admin tables, content products built around long-form reading on white, or e-commerce that needs loud promotional energy.

## 1. Soul

**A softly lit wallpaper, a window floating above it, and a track that lets you see time.**

A Screen Studio frame breaks down into three layers, recognizable even with the logo covered:

1. **Wallpaper stage**: at the very bottom sits a soft violet → blue → pink gradient glow, like a macOS desktop under diffused light. It is not decoration; it is stage lighting — it is what gives the content a foreground and a background.
2. **Floating window**: the main content always lives in a window with large corner radii and a real drop shadow, with a breathing margin between the window and the wallpaper (the product calls it padding, and the default is lavishly large). **Content never touches the edge — the most expensive decision in this language.**
3. **Timeline**: the lower half of the screen is a set of dark-glass tracks carrying rounded color blocks — the full-length amber bar is the source clip, and the short violet blocks mean "zoom in here." A single white playhead runs through every track. Time is not a line of digits; it is a length you can touch.

Its sense of quality comes not from having many elements but from the fact that **every detail has been softened**: corners are rounded, shadows are diffuse, motion carries springs and motion blur, and even the cursor is smoothed. When designing for mobile, ask first: what are this screen's wallpaper, window, and track? If you can't answer, it is just another dark app.

## 2. Three Principles

1. **Content lives in the window; the window floats on light.** For each screen, pick the single object most worth looking at (an image, a curve, a preview) and give it a window and a margin of wallpaper. All other information retreats into dark-glass panels. One window per screen, no more — put two side by side and the stage becomes a shelf.
2. **Express time as length, not as text.** Anything with a start and an end (a time slot, a task, a window of opportunity) is first drawn as a rounded block on a track, then named inside the block. The block's left and right edges are the start and the end; **do not add a separate column reading "18:30–22:00."** Numbers appear only once, in the playhead handle and the selection summary.
3. **Soft, but never blurry.** Gradients, blur, and drop shadows occur only outside the window and behind panels; text, icons, and block edges inside the window and panels must be sharp. The wallpaper may be rich, but the UI must be quiet — there is not a single glowing button in the inspector.

## 3. Color

| Role | Value | Use for | Never use for |
|---|---|---|---|
| `canvas` | `#0B0A10` | Full-screen background; the wallpaper fades out into it | Never swap for pure black `#000` (the violet glow turns muddy and bands) |
| `surface-1` | `#16151C` | Dark-glass panels (72–78% opacity + background blur) | Standalone cards for list rows |
| `surface-2` | `#211F2A` | Track wells, input wells, icon tiles | — |
| `surface-3` | `#2C2A37` | Slider tracks, selected segment fill | — |
| `ink / ink-2 / ink-3` | `#F4F3F8 / #A9A6B8 / #6F6C80` | Primary text / secondary / ticks and labels | ink-3 is not for body text (contrast falls short of 4.5:1) |
| `accent` | `#7C5CFF` | **Violet blocks, the single primary button, selected states, the filled portion of sliders** | Large background areas; body text color |
| `accent-ink` | `#B5A4FF` | Text inside violet tinted-glass blocks, selected icons | Fills |
| `glow-blue / glow-pink` | `#4F8BFF / #FF7AC6` | Wallpaper glow; "secondary category / special event" blocks on the timeline | Buttons, toggles, text |
| `clip` | `#E9A557` | The one timeline bar that represents "the whole / the source," or warm semantics such as dusk, dawn, and daylight | More than one per screen; warning color |
| `ok / danger` | `#4ADE9A / #FF5F6D` | Status dots ≤ 8pt, the instant a progress bar completes | Full-block fills |

**Restrictions and proportions**

- Color budget per screen: **wallpaper glow covers 15–25% of the area; solid violet fill ≤ 6%**. Solid violet appears in no more than 3 places at once (one primary button + one selected block + one pale-violet capsule on the selected tab is the limit).
- Timeline blocks use at most three hues, one per category: violet = primary category and selectable; blue = secondary category; pink-violet gradient = special event (one per screen). Unselected blocks are always "tinted glass" (20–24% fill of the hue + a 26% stroke of the same hue + `accent-ink` text); **only the selected block is solid violet**.
- The wallpaper glow stays in the upper half of the screen, fading into `canvas` across the 45–100% range downward. The bottom 40% must be a quiet near-black, or the tab bar has nothing to stand on.
- Meaning does not rely on red and green: express good and bad through "how much violet" or a score; red is reserved for destructive actions.

## 4. Typography and Numerals

- **Latin text and numerals use SF Pro (substitute: Inter); Chinese uses PingFang SC (substitute: Noto Sans SC).** Use only three weights, 400 / 500 / 600; **700 and above are prohibited** — Screen Studio's interface type speaks softly, and a heavy black headline drags it straight back into poster territory.
- Hierarchy (pt): page title 30 semibold (tracking −0.6) · section title 20 semibold · item name 15 semibold · body 15 regular, line height 22 · meta 12.5 medium `ink-2` · small label 11 medium `ink-3`.
- **One big number per screen** (34–40 semibold), immediately followed by its unit and a one-line explanation; all other numbers ≤ 17pt.
- **Tabular numeral rules**:
  - Every number that aligns vertically or changes in place (times of day, durations, percentages, scores) turns on `tabular-nums`, and the typeface remains SF Pro / Inter — **do not switch to a typewriter face just because it is a number**.
  - `mono` (SF Mono / JetBrains Mono) is used in exactly two places: timeline ruler ticks (10pt `ink-3`) and the timecode in the playhead handle (11pt). It is the accent of an instrument readout; in body text or buttons it is too much.
  - Mono never sets Chinese; numerals inside a Chinese string follow the body typeface.
  - Times of day always use the 24-hour format `21:30`; durations are written "5 hr 30 min" / `5h 30m`, never `05:30:00` (too easily confused with a time of day).
- Text inside blocks is 12.5–13pt semibold, left-aligned, 10pt from the block's left edge; when a block is narrower than 84pt, keep only the name and drop the right-hand note. **Delete rather than truncate with an ellipsis.**

## 5. Shape, Borders, Materials, and Shadows

- **Radius scale**: chip 8 · track block 10 · control 12 · thumbnail 14 · floating window 18 · panel 22 · bottom sheet 28 · tab bar full capsule. When nesting, inner radius = outer radius − padding (panel 22, padding 14 → inner track well 10). On iOS, use continuous curvature (`.continuous`) throughout.
- **Dark-glass panel**: `surface-1` at 72–78% + 28pt background blur + saturation ×1.5. The stroke is not a solid border but two inner shadows — a full-perimeter 1px `hairline` (8% white) + a 1px `hairline-strong` (14% white) along the top edge. Light comes from above, so only the top edge is bright.
- **Floating window**: 1px 12% white inner stroke + two drop shadows (near: `0 2 6 rgba(0,0,0,.35)`; far: `0 28 60 -12 rgba(0,0,0,.65)`). Leave at least 16pt of wallpaper on all four sides. No cards nested inside the window.
- **Shadows belong only to the three things that float**: the floating window, panels, and the tab bar. List rows, blocks, and chips never carry shadows; a block gets its dimensionality from a 1px 22% white inner highlight on the top edge + a 1px `accent-deep` bottom edge.
- **Separators**: inside a panel, use 1px `hairline`, inset 14pt on the left and right; between panels, rely on 12pt of spacing and draw no lines.
- **Icons**: linear icons with a 1.6pt stroke and rounded caps and joins (SF Symbols regular); no filled icons — the selected state is carried by color, not by a change of glyph.
- Grain: a fine 2–3% grain is allowed on the wallpaper to prevent banding; no grain inside panels.

## 6. Signature Components

### 6.1 Wallpaper Stage + Floating Window (at most one per screen)
Stage = three large-radius blurred light blobs (violet at top left, blue at top right, pink slightly below center), blur radius ≥ 60pt, never with a recognizable shape or a hard edge. Window = a content container with radius 18, width = screen width − 32. The window may carry a "viewfinder" overlay (a 1px 70% white outline with radius 10 + short corner marks) to indicate the area of focus — the static form of auto-zoom. One chip is allowed in the window's top-left corner to say what this is, and one very small readout in the bottom-right corner; beyond these, no controls sit on the window.

### 6.2 Timeline (the protagonist of the whole language)
- **Structure**: panel title row → ruler (one 4pt tick per hour, one mono label every 2 hours) → a number of track wells → selection summary row.
- **Track well**: height 36, gap 6, radius 10, `surface-2` at 40% fill. A well always spans the full width, even when its block covers only a short stretch — an empty well means "it isn't present during this time."
- **Block**: fills the full height of the well (0 inset top and bottom), radius 10; left edge = start, right edge = end. The name sits at the left inside the block, with an optional note at the right (peak, intensity). Leave a 2pt gap between adjacent blocks; no overlap.
- **Overall bar**: if there is a "source" (a whole clip, a whole night, a whole day), place it directly under the ruler as a thin 6pt-high gradient band (transitioning between `clip` amber and cool tones) rather than letting it occupy another full track.
- **Playhead**: a 1.5pt white line running from the ruler to the last track, topped by a capsule handle with dark text on white (height 20, radius 10, mono 11 timecode). Add a 6pt soft glow of 12% white outside the line so it floats above the blocks. One per screen.
- **Selection summary**: at the bottom of the panel, above a hairline: thumbnail 40 r12 + name 15 semibold + one line of meta + a violet primary button at the right. Whatever is selected on the timeline is what this row describes — the timeline answers "when," the summary answers "what."
- **Density**: 5–8 tracks per screen. Fewer than 4 looks empty — raise the well height to 44; more than 8, collapse the rest into "N more."

### 6.3 Inspector Rows and Sliders
A setting is one row: icon tile 30 r9 + name + value at the right. Continuous values use a slider: track height 4, `surface-3`; the filled portion is violet; the thumb is an 18pt white circle with a `0 2 6` drop shadow — **the thumb is the only solid pure-white circle in the entire UI**, so it is always something draggable. Toggles keep the system form, with on color = `accent`.

### 6.4 Segmented Control
A `surface-2` well (height 32, radius 10, padding 2); the selected segment is `surface-3` + top-edge highlight + `ink` text; unselected segments are `ink-2`. **Never use violet for the selected segment**: a segmented control switches views; it is not a primary action.

### 6.5 Primary Button
At most one solid violet button per screen: height 36 (inline) or 50 (full width), radius = 1/3 of the height (12 / 16), vertical gradient `#8B6DFF → #6C4BF4`, a 1px 30% white inner highlight on the top edge, and a same-hue soft glow of `0 6 16 rgba(124,92,255,.35)` beneath — this is the only control permitted to glow. Secondary button = dark glass + hairline, no glow.

### 6.6 Charts
Curves use a 1.75pt round-capped line, `accent-ink` for the primary segment and `ink-3` for de-emphasized segments; a highlighted range gets a vertical violet fade of 28% → 0% beneath the curve. Reference lines are 1px dashed (2 on, 4 off) in `hairline-strong`. Extreme points = 4pt solid white + 3pt violet stroke, aligned with the playhead. **No grid** — keep only the horizon line and one threshold line.

### 6.7 Progress and Export
Long tasks use a thin full-width bar (height 4, radius 2); the completed portion is a horizontal violet → blue gradient, with a mono percentage at the right. At the instant of completion the whole bar turns `ok`, then fades back within 0.4s. Dot-matrix progress (collections, check-ins) uses 9pt dots + 6pt spacing: earned = solid violet, planned = 1.5pt pink ring, not earned = 10% white.

### 6.8 Floating Glass Tab Bar
A centered capsule, width ≈ screen width − 72, height 62, 26 from the bottom; same material as panels but with stronger blur (30pt). 4 tabs, icon 22 + 10.5pt label. Selected = pale-violet capsule (`accent` 22% fill + `accent-ink` 22% inner stroke) + white label and white icon; unselected is `ink-3`. Nothing is placed within 12pt above the tab bar.

## 7. Motion

Screen Studio treats motion as the product itself; motion is this language's fourth material.

- **Springs, not easing curves.** All changes of position and size use springs: standard `response 0.42 / damping 0.82` (almost no overshoot); zoom-in and expansion `response 0.6 / damping 0.74` (one slight overshoot, then settle). Linear timing and harsh ease-in are prohibited.
- **Auto-zoom**: opening an object = scaling it continuously from its position in the list into the window (matched geometry), while the wallpaper drifts 8–12pt in the opposite direction to create parallax. Duration is determined by the spring, about 0.55s. **Never substitute a fade for the zoom.**
- **Stand-in for motion blur**: mobile does not do true blur; simulate it by lowering opacity by 8% during displacement and restoring it within 1 frame of settling. While the playhead is dragged, the handle scales up to 1.08×, springing back on release.
- **Playhead snapping**: within ±6pt of a block's edge, the playhead snaps and fires one light haptic; passing a block's midpoint gives no feedback.
- **Wallpaper breathing**: the three light blobs drift slowly by ±12pt on an 18–24s cycle — subtle enough that users can't tell it is moving, yet enough that a still screenshot never looks dead. With Reduce Motion on, stop the drift and the parallax, and let springs degrade to a 0.2s fade.
- **Tap feedback**: scale down to 0.97 on press, spring back on release; when the primary button is pressed, its same-hue glow contracts to 0.

## 8. Page Skeletons (General)

- **Overview**: page title (small date / context line + 30pt title) → one status panel (a score or a conclusion + 3–4 small readouts) → **timeline panel taking 50% or more of the screen height** → floating tab bar.
- **Detail**: round back button → **wallpaper stage + floating window** → name and 3 attribute chips → one chart panel (curve + a single track, telling "when" once more) → three readout cells.
- **Log**: title → one cumulative panel (big number + dot-matrix progress) → entry cards (thumbnail with radius 14 + name + **a mini track** serving as that entry's fingerprint).
- **Profile**: avatar and identity float on the wallpaper (not inside a panel) → three stat cells → one horizontal cycle strip (the next few days / periods) → an inspector-style settings panel.
- Any page: leave ≥ 12pt above the tab bar; no empty band > 96pt in the middle of the page — when there is room to spare, raise the height of the timeline tracks rather than padding with explanatory text.

## 9. Never

- Pure black or neutral gray backgrounds; forcing these components into a light mode.
- Wallpaper glow that fills the whole screen or runs behind the tab bar; hard edges, stripes, or recognizable shapes in the glow.
- Two floating windows on one screen; a window touching the screen edge; cards nested inside the window.
- Writing time spans as a "start–end" text table instead of drawing blocks; two playheads; overlapping blocks.
- Violet as body text color, as a large background, or as the selected segment; more than 3 solid-violet elements on one screen.
- Any glow other than the primary button's — glowing strokes, neon text; gradient text.
- Weight 700+; mono setting Chinese or body-text numerals; ellipses inside blocks.
- List rows as individually shadowed cards; solid-border panels (it must be an inner-shadow stroke + top-edge highlight).
- Filled icons, emoji, skeuomorphic illustration; red/green up-down badges.
- Linear animation, pure-fade page transitions, transitions > 0.8s.
- Any square-cornered container (radius < 8); capsule buttons mixed with square-cornered blocks in the same row.

---

Implementation checklist (run through it item by item after an AI generates the interface): ① Are all three layers — wallpaper / window or panel / track — present on this screen? ② Is solid violet used in ≤ 3 places, and is there exactly one primary button? ③ Is every time span a block? ④ Is there only one playhead, one window, and one big number? ⑤ Is the bottom 40% dark enough, and is the tab bar floating and centered? ⑥ Is there any weight 700, any ellipsis, or any solid border?
