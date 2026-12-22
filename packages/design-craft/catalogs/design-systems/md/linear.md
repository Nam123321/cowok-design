---
name: linear-v2
version: 3
source: "The Linear product itself (2024-03 LCH rebuild, 2026-03 calmer refresh, Linear Mobile's custom glass material), not the marketing site"
appearance: dark-only
colors:
  canvas: "#0E0E10"        # warm near-black; not pure black, no blue cast
  surface-1: "#161618"     # panels (data panel and command palette only)
  surface-2: "#1D1D20"     # selected, pressed
  hairline: "#FFFFFF12"    # 7% white
  ink: "#EDEDEF"
  ink-2: "#A0A0A8"
  ink-3: "#75757D"
  accent: "#5E6AD2"        # Linear indigo; at most 2 uses per screen
  accent-ink: "#8F98F5"
  urgent: "#F2784B"
  warn: "#F0BF4C"
  ok: "#4CB782"
type:
  page-title: "PingFang/SF 26 · medium(500) · tracking -0.4"   # CJK titles never 600+
  stat: "SF Pro 40–44 · medium · monospacedDigit"              # one per screen
  title: "15 · semibold"
  body: "15 · regular · line spacing +5"
  meta: "12–13 · medium"
  code: "SF Mono 11 · only for STR-xx IDs and chart axis ticks"
radius: { chip: 6, row-icon: 7, panel: 14, tabbar: capsule }
spacing: { gutter: 16, row-v: 10, group-gap: 22 }
---

# Linear · Mobile Design Specification

## 1. Soul

**Linear is a quiet tool that puts your loose ends in order for you.** Its sense of quality comes from a very dark, warm-gray canvas; lists that are dense but never cramped; a **small, precise status glyph** on every row; aligned numerals; structure you can barely see; and indigo that appears only once or twice on the whole screen.

In an app with **no promotional imagery, only text (often CJK) and a stream of data**, the Linear approach is:
1. Treat every item as an *issue*: status glyph + ID + properties + timeline.
2. **Draw the data as an engineering diagram** (Insights): give each screen one precise, restrained, readable graphic as its signature moment, rather than cramming a sparkline into every row.

## 2. Three Principles (Linear 2026 refresh)

1. **Don't compete for attention you haven't earned.** Information that repeats (for example, "Google Play" on every row) is noise. Move it to the column header or the detail screen and delete it from the list.
2. **Structure is felt, not drawn.** Group with 22pt of whitespace plus a single small group header. **Never group with full-width gray bands.** Bands slice the screen into bricks, and it immediately reads as a template.
3. **Keep the density, lose the pressure.** A list row holds ≤ 2 lines of text. Each row has one lead (the name); the multiplier is the supporting role.

## 3. Color

- Elevation uses white opacity only (surface-1/2). Shadows are reserved for floating glass.
- Text has three levels: ink / ink-2 / ink-3.
- **Indigo is only for: the selected state, the single primary button, and the "today" bar in a chart.**
- Semantic colors appear only in status glyphs and health dots of ≤14pt. The one larger semantic color allowed is the urgent dot on the distribution chart.

## 4. Typography and Numerals

- **Large CJK titles use medium (500) and cap at 26pt.** PingFang 600 at 30pt looks like a heavy gothic poster, not like the lightness of Linear's Inter Display.
- **Never set CJK text in SF Mono.** A CJK date string set in mono opens up huge gaps between characters. Mono is only for pure-ASCII IDs (STR-05) and chart axis ticks.
- Multipliers, install counts, and other **numbers use SF Pro + monospacedDigit** (tabular figures), not the typewriter feel of SF Mono.
- Each screen has only one "big number" (today's value on the detail screen). All other numbers are ≤ 15pt.

## 5. Signature Components

### 5.1 Status Glyph (priority grammar)
- `×100+` → **Urgent**: a rounded square (urgent) with a white "!" inside.
- `×20–×100` → three signal bars, all lit; `×10–×20` → 2 bars lit; `<×10` → 1 bar lit. Unlit bars are ink-3 35%.

### 5.2 Growth Distribution Chart (the rankings screen's signature moment)
A single **logarithmic axis** (×1 · ×10 · ×100 · ×1000). Each of today's products is one dot placed at its multiplier. Above the dot sits its 20pt icon; when icons overlap, stack them upward in layers and connect each to its dot with a 1px leader line.
The urgent dot uses the urgent color and is labeled with its multiplier. The panel title is "Today's Growth Distribution", with "Median ×N · Max ×N" on the right.
This replaces a 44pt per-row sparkline, which looked like an underline.

Refinements:
- Panel height is **computed from the actual number of layers** (22 + layers×28 + 30), leaving no empty space at the top.
- Dot = 6pt solid + 2pt surface-1 stroke, so that **adjacent dots (×10 and ×11) read as two beads rather than one blob**.
- Behind the `×100 – ×1000` stretch of the axis sits a "surge zone" tint: **a vertical fade from 0% at the top to urgent 8% at the bottom**. A flat 5% fill reads as a hard-edged brown brick.
  At ×100, draw a dashed line in urgent 30%. It echoes the "Surging" group below and is the only semantic color field on the entire screen.

### 5.3 List Row
`[icon 28 r7]  Name (15 semibold)                                  ×489 (15 semibold tabular)`
`              Subtitle (14 ink-2, single line)                    6 → 2,935 (12 ink-3 tabular)`
No dividers, no cards, no sparklines. **STR-xx IDs do not appear in the list.** Once rows are sorted by multiplier, the IDs fall out of order (05·04·03·02·01·06) and readers assume it's a bug. The ID appears only in the detail screen's top bar, as on a Linear issue page.

### 5.4 Group Header
`[status glyph 12] Group name (13 medium ink-2) Count (13 ink-3)`, with 22pt of whitespace above and **no background**.

### 5.5 Property Chips (detail screen)
On Linear mobile, properties are not a two-column table. They are a row of **small chips** under the title: height 26, radius 6, hairline stroke, 12pt icon + 13pt text.

### 5.6 Insights Number + Bar Chart (the detail screen's signature moment)
Top left: the metric name in ink-3. On the next line: **one big number** (today's value, 44pt), with `×10` and "vs. 3" to its right.
Below: 14 thin bars. Historical bars are ink-3 30%; today's bar is indigo. A dashed line at the top marks the maximum. Axis ticks are mono 10.

### 5.7 Command Palette (Ask)
The ⌘K structure: **the input row sits at the top of the panel** (✦ icon + placeholder + ↵ keycap), then a hairline, then a group of suggestion rows (first row selected = white 5%).
**Do not add a second input capsule at the bottom.** An input capsule stacked above a tab capsule is clumsy.
**Place the panel in the thumb zone**, and place the title block slightly above the visual center of the space remaining above it. If the title and panel are both piled into the top half, the bottom 40% sits hollow and the screen looks unfinished.
Leave ≈ 100pt of breathing room between the panel and the tab bar, so the title starts at ~25% of the screen height. If the panel sits too low, the title is pushed below the 1/3 mark with a large void above it, and the screen looks just as unfinished.

### 5.8 Detail Screen Bottom Comment Bar
On Linear mobile, the bottom of an issue page is always a glass comment bar. Use the same material here to hold "Ask anything…" (the entry point to Ask, with ✦ and an indigo send button).
This gives the detail screen a place to land instead of trailing off after the timeline. The detail screen does not show the tab bar.

### 5.9 Section Labels
Every section on the detail screen (Why It's Rising, Activity) uses the same section label: 13 medium ink-3, 10pt above the section. **Do not place another label in the top-right corner inside a card.**

### 5.10 Floating Glass Tab Bar
**Compact, centered, and not full-width** (Linear 2026's "smaller rounded tab bar"): width ≈ 248, height 54.
Base = ultraThinMaterial + a surface-1 70% darkening layer. Raw material on a dark background is a slab of gray plastic. Add a 1px highlight along the top (white 20%→0%).
Selected item = a small white 8% capsule + ink; all others ink-3.

## 6. Four Screens

- **Rankings**: compact top bar (brand square + name ⌄ + search/filter) → the title "Today's Rankings" sharing a baseline with "Date · Weekday · N items" on the right → segments → **growth distribution chart** → list grouped by status glyph. Do not put a footer at the end of the list where the tab bar will cover it.
- **Detail**: back bar (‹ Rankings · STR-01 · …) → icon + name + subtitle → property chips → body text describing what the item is → **Insights big number + bar chart** → "Why It's Rising" update card (health dot: confirmed = ok / inferred = warn) → timeline → bottom glass comment bar.
- **Ask**: title + supporting text (upper visual center) → command palette (thumb zone).
- **Me**: the top is a **workspace identity header** (the workspace square at the top left of Linear's settings page): a 40pt brand square + the app title + the workspace name.
  Do not add a separate large "Me" title, and do not strand footer copy in the middle of the screen. When identity is reduced to a line of gray footer text, the page has no owner.
  Then the sections: Account (the only indigo button, "Sign In") and General (inset hairlines start at the leading edge of the text).

## 7. Don'ts

- Full-width gray bands for grouping; a sparkline on every row; a stroked card around every item.
- CJK text in mono; CJK titles at 600+ and >26pt.
- Two glass capsules stacked vertically; small labels in the top-right corner inside a card; out-of-order IDs in a list.
- Large gradients or glows; emoji; green +xx% badges; pure black backgrounds or pure white text.

## 8. Known Open Issues

- The lower half of the Me screen is still empty. A settings page is naturally short, but if real signed-in data exists (conversation count, connected agents), place a row of small Linear-style stats under the identity header.
- White-background app icons run bright on the warm-black canvas and pull attention away from the name. The only permitted remedy is a 0.5pt white 8% stroke to contain the edge; never apply a filter to the icon.
- The detail screen's status glyph reuses the rankings tiers (×10 = 2 bars), so "Up ×10" feels slightly weak when the detail screen is viewed on its own. If the detail screen needs more emotional weight, it should come from the Insights big number, not from upgrading the glyph.
- Only the dark appearance exists. A light version needs ink-3 retuned: warm gray tends to look dirty on white, and the refresh notes themselves warn that "too warm turns muddy."
