# 032c — Mobile Design Specification v3 (Final)

> An independent design-language study, inspired by 032c (Berlin, 1999, founded by Jörg Koch; redesigned by Mike Meiré from 2007).
> Ships with no commercial font files and uses no official photography, logo artwork, or copyrighted imagery.

## 0. Soul (in one sentence)

**A Pantone chip turned into a magazine: one unapologetic block of pure red, pressed onto a cool grid of black type on white paper.**

Three things that identify 032c even with the logo covered:
1. **That red.** The title is itself a color code (Red 032 C). The first issue looked like a swatch card, its cover a single enormous red square. Red is not an accent color; it is **a physical object**: it has edges and area, it is flat, and it carries no gradient and no shadow.
2. **Stretched type.** Meiré took horizontal and vertical type distortion, the last taboo in graphic design, and made it the layout itself (it was labelled The New Ugly at the time). Type is pushed to the full column width or pulled tall to fill an area. **The type is the layout.**
3. **Archival numbering.** `Issue #49`, `FALL/WINTER 25`, `75€` (currency symbol after the number, no space). Everything is numbered and filed.

## 1. Color

| Role | Hex | Usage |
|---|---|---|
| Paper (bg) | `#FFFFFF` | Pure white, cool; never cream |
| Surface | `#EEEEEE` | Used sparingly: input fields, pressed rows |
| Ink | `#000000` | Body text, heavy rules, black selected-state blocks; pure black |
| Meta (secondary) | `#6B6B6B` | Archival information: numbers, sources, dates |
| Red 032 | `#EF3340` | Appears only as a block |

**The red quota**: one screen = **one primary red + at most one echo**.
- Primary red: either a swatch chip or a full-page red background, never both.
- Echo: the last bar of a chart. The tab bar is not an echo; its selected state is a black block, not red.
- Multiples in list rows are always set in **black**. A red `×48` at the right of every row dilutes the primary red into an "accent color", and is the fastest way to make the screen look like a generic template.

No shadows, gradients, frosted glass, or rounded corners.

## 2. Typography

- **Latin and numerals**: the Helvetica family. iOS ships `HelveticaNeue-CondensedBlack` (large numerals, index numbers), `HelveticaNeue-Bold` (uppercase labels), and `HelveticaNeue-Medium`. Open-source alternatives: Archivo Narrow Black / Inter Tight.
- **Chinese**: PingFang SC (system). Headings in Semibold/Heavy (the system heavy weight resolves to PingFang's heaviest available weight), body in Regular. Open-source alternative: Source Han Sans Heavy/Regular.
- Latin labels are always **uppercase with 0.8pt tracking**.

### 2.1 The Stretch Rule (Fit-Stretch): the core of this specification
A fixed `scaleEffect(y:1.25)` is too polite; it only reads as "large type". Instead, measure the type, stretch it to fill, and cap the proportions:
- **Fill the block**: the signature numeral is scaled horizontally by its **measured glyph width** and vertically by its **cap height**, with `sx` and `sy` independent of each other. The top and bottom edges of the glyphs sit flush against the block's inner padding, with no leading left over.
- **Taller, never fatter**: `sx ≤ 1.0 × sy`. A `10` stretched horizontally to fill 360pt reads as a fat typeface, not as "stretched" type. The stretched look comes from being **narrower and taller than the typeface's natural proportions**. When a numeral is too short to fill the width, give the remaining width to a column of from → to data rather than flattening the glyphs.
- **`×` sits on the baseline**: the `×` is not stretched. Set it in Helvetica Bold at roughly 40pt, bottom-aligned to the numeral's baseline, as a prefix in the same way as `#`. Floating it in the top-left corner makes it look like a close button, which is an icon-semantics error rather than a style choice.
- **Consume the remaining height**: a Fit-Stretch element's height may equal all the height left on the screen. The app wordmark at the bottom of the Me screen does this, so the empty space becomes a block of tall type.
- **Chinese text stretches vertically only** (sy 1.4–1.9), set line by line, with the font size determined by the longest line filling the column width. Used for the large headline on the Ask screen.
- Only one Fit-Stretch element is allowed per screen.

Type scale (pt): 10–11 archival labels / 15 body / 17 Chinese list items / 20–30 Chinese headings / Fit-Stretch elements have no fixed size.

## 3. Grid, Rules, and Whitespace

- 16pt margins; everything left-aligned.
- Separate with rules, not cards: heavy rule 3pt (sections), hairline 1pt (rows).
- **Whitespace must have an owner**: unclaimed space in the middle of a screen looks unfinished. A block of empty space must either be a red color field, be consumed by a Fit-Stretch element, or be removed by moving content up and closing off the bottom.
- **The lead item must not consume the whole first screen**: the first screen of the rankings must show the masthead, the swatch chip, and at least 2 index rows. Compress the masthead to one and a half lines.
- App icons have square corners plus a 1pt black frame (a white-background app icon disappears on white paper without one).
- Arrows always use SF Symbols `arrow.right` / `arrow.up` in the `.black` weight; a Helvetica `→` renders as a thin line and clashes with the heavy type. Align arrows with adjacent numerals **on the baseline or centerline**, so an arrow never drifts up to the label line above its numbers.
- **The fill of a bottom-anchored component must not bleed into the Home indicator area.** A black selected block that runs to the very bottom of the screen looks like leaking ink. In SwiftUI, `.background(Color)` ignores the safe area by default; use `Rectangle().fill()` as the background instead.

## 4. Signature Components

- **Swatch Chip**: a solid red field on top, a white label strip below, and a 1pt black frame around the whole card. The top-left of the red field carries a white uppercase "color code" (e.g. `No.01 · TODAY'S TOP MULTIPLE`). The body is a baseline-aligned `×` plus a Fit-Stretch numeral; when the numeral cannot fill the width, a white from → to column sits to its right. The label strip carries either identity (icon + name) or provenance (source + listing date). It should read like a swatch torn from a color book.
- **Masthead**: one and a half lines, with `#24` in Condensed Black on the left, the app title plus date and weekday on the right, and a 3pt rule underneath.
- **Index Row**: an `02` index number, a framed square icon, a list item title, an uppercase source, and a black multiple at the right. Rows are separated by 1pt hairlines.
- **Black selected state**: the segmented control and the tab bar both mark selection with a square-cornered black block and white text. One logic throughout.
- **Tab bar**: white background, a 3pt black rule along the top, three text labels, and the current item as a black block.
- **Wordmark**: at the bottom of the Me screen, the app wordmark is Fit-Stretched to full width and acts as the back cover.

## 5. Four Screens

- **boards**: masthead (1.5 lines) → text segmented control → swatch chip (the day's top multiple) → numbered index list (multiples in black).
- **detail**: top bar with back and archive number → source + square icon + name → subtitle → swatch chip (× multiple, stretched tall; white from → to at the right; label strip with source and listing date) → numbered sections 01 Why Now / 02 What It Is / 03 Curve (black bars with the last one red, value labelled at the top, 1pt baseline and start/end labels at the bottom). Only the first section takes the 3pt heavy rule; the rest use 1pt, which avoids the template rhythm of a heavy rule on every section.
- **ask**: full-page red background; a large headline, stretched vertically line by line, consumes the middle of the screen; three suggestions separated by white hairlines; a black input bar with a white square send button.
- **me**: a colophon page: black sign-in block → numbered entries → version information block (issue number / date / version, drawn from existing data) → a small red square plus the app wordmark, filling the width and consuming all the remaining height.

## 6. Prohibited

- Rounded cards, shadows, gradients, frosted glass, emoji, illustration.
- Thin red type, red strokes, red tint.
- The system Liquid Glass tab bar (that is Apple's language, not 032c's).

## 7. Revision History
- v1 → v2: red reduced from "on every row" to "one block per screen"; stretching changed from a fixed 1.25× to measure-and-fill; swatch chip label strip introduced; whitespace must have an owner; icons gained frames; arrows switched to heavy symbols.
- v2 → v3: proportion cap added to stretching (taller, never fatter); `×` moved to the baseline (so it does not read as a close button); Fit-Stretch may consume the remaining height (the Me screen wordmark); bottom-anchored fills stay out of the safe area; label strip elements align on the baseline; the curve labels the final day's value and gains a 1pt baseline at the bottom.

## 8. Known Issues (for the next maintainer)
- On the detail screen, the swatch chip's label strip and the right-hand column of the red field both show from → to, and the source also appears twice. The label strip should keep only the listing date and a single provenance line.
- `scaleEffect` scales rasterized glyphs, so very large stretched type (the `10`, the Ask screen headline) has slightly soft edges. For production, draw at final size with `CTFont` paths or `Canvas`.
- The "why" paragraph beneath the lead item on the rankings has no enclosing frame and only a weak relationship to the swatch chip; it could move into a second line of the label strip.
- Dark mode is undefined: 032c's red on black paper becomes a different magazine. Do not simply invert the colors.
