# Tate v2 · Mobile Design Specification (inspired by Tate)

> Version: v3 (revised after reviewing the second build; see "Evolution" at the end for the change log)
> An independent design-language study, not an official Tate specification. No commercial font files are included, and no Tate logos, photography, or collection images are used.

## 0. The Soul, in One Sentence

**A wall label on a white wall: black type states the facts, scattered dots say "coming into focus," and there is only ever one curator color.**

Cover the Tate logo and you would still recognize it, because of three things:
1. **Dots that focus.** The Tate wordmark is built from hundreds of dots, some sharp, some soft, like a photograph in the middle of focusing. It says: Tate is always changing, always seeing more clearly.
2. **Wall-label grammar.** The small card on a gallery wall: artist / title / date / medium / credit line. Facts are set in a fixed order at fixed sizes, with no explanation and no decoration.
3. **White wall + black type + one curator color.** The space is white, the text is black, and each exhibition gets exactly one color, drawn from the work itself.

## 1. Translation: How an App Without Hero Imagery Grows Into Tate

The app has no artwork photography — only text, numbers, and a small 132px icon. So:
- **Data is the exhibit.** Every rising product is treated as an "exhibit" and gets its own wall label.
- **Dots are the chart.** Time series are not drawn as line charts but as a row of dots: dot size = value, and the larger the dot, the more "in focus" it is. The wordmark's language grows directly into data visualization.
- **The multiplier is the display type.** A number like ×489 is rendered in dot type (a large heavy grotesque rasterized into a dot matrix, sharp on the left, soft on the right). It plays the role of the exhibition headline on Tate's homepage.
- **Categories are galleries.** "Feed / App / GitHub…" are ordered by gallery number: 01 Feed, 02 App…

## 2. Color

| Role | Hex | Usage |
|---|---|---|
| Wall | `#FFFFFF` | Page background; pure white, no warm tint |
| Plinth | `#F0EFEB` | Areas where work is "hung," membership card base, input field background |
| Ink | `#0A0A0A` | All body text, headings, heavy rules, primary button |
| Caption | `#6E6E6E` | Credit lines, dates, and metadata in wall labels (≥4.6:1) |
| Curator | `#FF4B1F` | The single accent color for the current "exhibition" (a vermilion orange-red, taken from pigment rather than a UI palette) |

Rules:
- The curator color takes **at most one starring role per screen** (the large dot-type number, or a single dot in a selected state). It is never a button fill and never decoration beyond a large background area.
- Exception: the membership card on the Me screen may be a solid block of curator color. It is a card, not a background.
- No gradients and no shadows (except for work on the plinth, which is allowed exactly 1 layer of very light drop shadow).

## 3. Typography

- Original brand typeface: Tate Pro (a commercial custom face; not included). Character: a sturdy grotesque, headings often in all caps, using only two or three weights.
- Substitutes:
  - Latin / numerals: SF Pro (system), headings in `.black`/`.heavy`, tight tracking (-2% ~ -4%); open-source alternatives are Inter Tight / Archivo Black.
  - Chinese: PingFang SC (system), headings in Semibold/Heavy; open-source alternatives are Source Han Sans Heavy / Alibaba PuHuiTi Heavy.
- Type scale (pt): large number 88–120 / page title 34 heavy / exhibit title 17 semibold / body 15 regular, line height 1.45 / wall-label metadata 12 medium / index number 13 heavy with monospaced digits.
- **All numerals use `monospacedDigit()`.**
- Small all-caps English labels are allowed, but only as numbering (`№`, `01`). Never write English slogans.

## 4. Layout

- Horizontal margins are 20pt. Content is left-aligned, never centered (except for work on the plinth).
- **Rules are black.** Between sections, a 2pt heavy Ink rule; between items, a 0.5pt Ink hairline (30% opacity). A museum's precision comes from lines, not cards.
- No rounded cards. Icon corner radius ≤ 3pt (like a hung picture frame).
- Generous whitespace: 32–40pt between sections.

## 5. Signature Components

1. **DotType** (rewritten in v2): rasterize a string in a heavy grotesque, sample it on a grid, and draw one circle per cell.
   - **Dots must always remain separate dots.** Defocus = the dot grows slightly, fades, and softens at the edge (radial gradient). **It must never smear into a solid mass.** The first build applied a Gaussian blur to the whole layer, and the glyphs dissolved into blobs of color that looked like a rendering error. This approach is banned.
   - **Dots must be sparse.** Grid step ≈ font size × 0.055 (128pt → 7pt), dot diameter ∝ coverage (15%–95%). Any denser and it becomes an LED ticker.
   - Focus distribution: the primary direction is "sharp left, soft right," overlaid with a ±0.2 random offset hashed per cell, so the focus breathes like the Tate wordmark rather than reading as a mechanical gradient.
   - **CJK wordmarks sample at Semibold, with defocus capped at 0.55** (v3). CJK strokes are too dense: Black weight plus full defocus turns complex characters into gray noise blocks (this hit both the masthead and the membership card in the second build). A CJK dot matrix is read through the gaps between strokes. Numerals may use Black and defocus up to 1.
   - Masthead wordmark: step ≥ 2.6pt, font size 32. Membership card wordmark: step ≥ 3.8pt. Anything smaller turns into fax noise.
   - There are only two uses: the **masthead wordmark** (Ink, small, the app title) and the **single hero number on the screen** (curator color).
2. **Masthead** (new in v2): every top-level screen places the app title in Ink dot type at the top left (about 28pt glyph height), with context (date / screen name) on the right. This is the signboard that tells you whose app this is even with the title covered — the equivalent of the dot-matrix logo that always sits at the top left of Tate's website. A 2pt Ink rule sits below it.
3. **FocusDots**: N days = N dots, diameter ∝ √(value/max), **minimum 3pt**. **The bottom of each dot sits on** a 0.5pt Ink baseline, like a row of beads standing on a display shelf (v3). The first build had no baseline, so it read as an ellipsis. The second build ran the baseline through the dot centers with one large dot at the end, so it read as a UISlider thumb. Only dots sitting on the line read as a chart. **In lists, the final dot is Ink.** Only the "today" dot in the featured exhibit and on the detail screen uses the curator color.
4. **WallLabel**: the order is fixed — title (bold) / subtitle / source · listing date (gray) / one line of "medium" (the what) / number row / credit line (id, in small gray monospaced type, like an accession number).
5. **Plinth** (revised in v2, wall color added in v3): the top half of the detail screen is the wall. **Wall color = Plinth gray blended with 18% of the work's (icon's) average color.** Tate repaints its galleries to suit the work, and the color comes from the work itself. The work (icon) is **never larger than 96pt** (the source image is only 132px, so anything larger goes soft). A small white label (name / source / listing date) is placed at the bottom right, like the card beside a painting in a real gallery.
6. **Gallery-number navigation**: `01 Feed  02 App …`. The selected item is bold Ink with a solid Ink dot before its number; unselected items are gray.
7. **Bottom navigation**: three text-only items, with an **Ink** dot above the selected one (v2: no longer the curator color — navigation is architecture, not an exhibit).

8. **Wall-label list row** (v3): `number | icon | name ……… multiplier` on one line. The subtitle takes the full remaining width (it is no longer squeezed by the number on the right, which caused awkward mid-phrase line breaks in the second build). The next line is a full-width FocusDots row with `11→510` at the right end.
9. **Ink action bar** (v3): a full-width Ink bar fixed to the bottom of the detail screen, with white text and an arrow, like "Book now" on a museum website. This is the only button style.
10. **Horizontal navigation bleed**: the gallery-number row scrolls all the way to the screen edge instead of being clipped at the 20pt content margin.

## 5.1 Curator Color Budget (new in v2, hard rule)

At most **one** curator-color hero per screen, plus one "today" dot. The first build used it in 7 places on the Boards screen (the final dot of each row + the hero + the navigation dot), and the color was immediately devalued into a bullet point.
- Boards: the featured exhibit's multiplier in DotType + the "today" dot in the featured series.
- Detail: the multiplier in DotType + the "today" dot in the series.
- Ask: the final sentence of the headline, "Just ask."
- Me: the membership card (solid block).

## 6. The Four Screens

- **Boards**: Masthead (dot-type wordmark + date). The featured exhibit is numbered `01`, and the rest continue from `02`. The "featured exhibit" is the item with the largest multiplier, shown as large DotType + wall label. Then the gallery numbers. The remaining exhibits are sorted by multiplier, each row showing: number / icon / abbreviated wall label / multiplier + FocusDots.
- **Detail**: the plinth (light gray) in the top half, with the work's icon hung on it. Below it, a complete wall label; a number area with `3 → 31` + DotType `×10`; a dot series with a day axis; the "why" written as a curatorial note; and a credit line.
- **Ask**: Masthead. An oversized black headline (`askHeadline`, three lines, with the final sentence in the curator color) + subtitle. Three suggestions set as numbered entries separated by black hairlines. The input bar (v2) is a long Plinth-gray strip with no stroke and a square Ink send button flush to the right edge. The black-outlined box in the first build looked like an old web form.
- **Me**: Masthead. (v3) The footer `meFooter` is pinned to the bottom of the page as a copyright line (with a hairline above). The whitespace in between is the gallery breathing, not a void. A membership card (solid curator color, the app title in white dot type, credit-card proportions of 1.586:1) + sign-in. A row list with black hairlines. The footer contains only `meFooter`: the arbitrary string of dots in the first build's footer carried no meaning and was removed. Dots appear only when they mean something.

## 7. Off-Limits

- No frosted glass, no rounded white cards from the default iOS grouped list, no colorful gradients, no emoji.
- No more than one accent color. Never use the curator color as a button.
- Do not fake a Tate voice with English slogans. The voice comes from typography, not copy.
- Tate's name, logo, and artwork images must not appear.

## Evolution

- **v1 → v2 (after reviewing the first build)**: DotType changed from "whole-layer blur" to "discrete soft dots + sparse grid + randomized focus." Added the Masthead dot-type wordmark. Introduced the curator color budget (one per screen). FocusDots gained a baseline and a 3pt minimum. The plinth gained a small wall label, and the icon was capped at 96pt. The navigation dot changed to Ink. The Ask input bar changed to Plinth gray. Meaningless dots were removed from the Me screen.
- **v2 → v3 (after reviewing the second build)**: CJK DotType got a lighter weight, capped defocus, and a larger step. FocusDots now sit on the baseline (removing the slider look). List rows now put name and multiplier on one line, with a full-width subtitle. The detail wall color is derived from the icon's average color, and the Ink action bar was added. Gallery navigation bleeds to the screen edge. The Me screen footer is pinned to the bottom.

## Review of the Third Build (notes for the next round)

The third build meets the bar: the large dot-type number, the wall-label rows, the membership card wordmark, and the Ask headline are all recognizable with the name covered. Remaining issues, in priority order:
1. **The curatorial note is not visible on the first screen of Detail.** The 280pt plinth + the bottom Ink action bar push the "why it's rising" note below the fold. Next round: reduce the plinth to ~230pt, or move the "why" ahead of the number area — the note is closer to the soul of a wall label than the numbers are.
2. **The 32pt masthead wordmark is still grainy.** The defocused characters at the end of the wordmark read slightly gray. Try font size 36 / step 3.0, or lower the defocus cap to 0.45.
3. **Whitespace in the middle of the Me screen.** After sign-in, this could hold "recently asked questions" as a list of exhibits. The sample data did not include it, so it was not built.
4. **The wall color is nearly invisible for icons with a white background.** This is consistent with restraint; the effect only shows with colorful icons (a green or beige one, for example). This is expected behavior — do not increase the blend ratio just to make it visible.
