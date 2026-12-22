# reMarkable v2 — Paper, Ink, and a Single Highlighter (Mobile Design Specification)

> An independent design-language study, inspired by reMarkable. It uses none of the brand's trademarks, wordmarks, official photography, or font files; it describes only character, proportion, and substitutable system or open-source typefaces.
> Version: v1.0 (final)

## 0. Soul (in one sentence)

**A page someone has written on with care: warm gray paper, near-black ink, and a single stroke of highlighter as the only color.**

What makes reMarkable recognizable with the logo covered is not the word "minimal". It is these things:
1. **The paper is not white.** The Canvas e-ink display is a light gray with a touch of warmth. Everything looks printed on paper: no glow, no glass.
2. **Templates.** Ruled lines, dot grid, square grid. Every page on the device starts from a template; it is the brand's most everyday object.
3. **Handwritten annotation.** A circle, a stroke, a pass of highlighter. Data is not "displayed"; it has been "read and marked up".
4. **E-ink grayscale.** Images render in gray on the display; color is a scarce resource.
5. **Nordic typography.** A geometric sans-serif (officially Maison Neue) paired with a high-contrast serif (officially a custom Portrait) for display titles; generous white space, sentence case, no slogans.

## 1. Color

| Role | Hex | Usage |
|---|---|---|
| Base — Paper | `#EEEDE8` | Full-screen background; the warm light gray of e-ink |
| Surface — Sheet | `#F7F6F2` | A sheet of paper: cards, chart pages, input pages; it sits on the base like paper on a desk |
| Text — Ink | `#1C1C1A` | Primary text, ink lines, primary button |
| Secondary — Graphite | `#77756F` | Captions, metadata, unselected states |
| Accent — Highlighter | `#EED65C` | **Highlighter strokes only**, multiplied beneath ink text; never a text color, never a button color; ≤ 1 per screen |

Supporting values: dot grid Ink 16 %; ruled lines Ink 9 %; hairline dividers Ink 10 %; paper shadow Ink 6 %, y 1, radius 0 (paper has almost no thickness).
Prohibited: large areas of pure white `#FFFFFF`, pure black `#000`, gradient backgrounds, frosted glass, colored icons.

## 2. Typography

- CJK text: PingFang SC. Display titles in Light (28–36), body in Regular 15 / line height 1.6, never Bold; hierarchy comes from size, gray value, and white space.
- Large Latin and numeric readouts: New York (`Font.system(design: .serif)`), matching the high-contrast character of the official serif, Portrait; open-source alternatives are Source Serif 4 and Newsreader.
- Small labels and UI text: SF Pro (standing in for Maison Neue; open-source alternatives are Inter and Work Sans). Sentence case, no all caps, no added tracking.
- No monospaced type as decoration (that is an engineering/terminal character, not paper).

## 3. Materials: Paper, Ink, Pen

- **Sheet**: `#F7F6F2`, square corners or a 2 pt radius (paper is not a card), a 0.5 pt hairline stroke plus a very faint 1 pt drop shadow.
- **Template**: dot grid (dot diameter 1.2 pt, spacing 16 pt), ruled lines (spacing = body line height), square grid. Templates appear only on a sheet; they never fill the base color.
- **Ink**: lines of 1.4–2.0 pt with **per-segment pressure** — each segment's width varies slightly with position, like pen pressure. Round caps and round joins, straight segments joined end to end, no smoothing, no filled areas. The endpoint lands on a 3.5 pt ink dot. A uniform-width line reads as a vector chart, not a pen.
- **Highlighter**: **covers only the bottom 40 %** of the text, overshoots ≤ 3 pt on each side, with both ends cut at an uneven slant. **One stroke only**: within a single shape, opacity deepens from 0.58 → 0.82 left to right (ink pooling at the tail of the stroke), blended with multiply. A thick block that drags to the left looks like a sticker; a second small block stacked at the tail renders as a darker brick and reads as a rendering bug. Segmented or layered color of any kind is prohibited.
- **Hand-drawn Circle**: a single-stroke ellipse that starts at the upper left and travels 1.1 turns without closing. It circles the **endpoint ink dot**. The circle is at least 44×32 pt, with its center offset up and to the right of the ink dot by (+4, −4), so the dot sits in the circle's lower left. The line then "reaches into" the circle instead of cutting straight through its center (a small circle crossed by a flat line reads as a ⊖ symbol). The annotation sits outside the circle on its left, with ≥ 8 pt of clearance from the ink line.
- **No circles in thumbnails**: a circle drawn on a 44 pt wide page turns into a "lollipop". Small pages carry only the ink line and the endpoint ink dot.

## 4. Signature Components

1. **Annotated Page** (shared by the home headline and the detail screen): one sheet of dot-grid paper = ink line chart + hand-drawn circle + in-page readout. The readout (`Daily installs 3 → 31`) is written in the page's top-left corner; the multiplier `×10` is written beside the circle and marked with highlighter. The data reads like notes that have been "read and marked up", not a chart with a large number hung beneath it (separating chart and readout is both redundant and empty). The page number `1 / 6` is written in the bottom-right corner.
2. **Marked Figure**: a large New York numeral (`×10`) with a highlighter stroke across its lower half. At most one per screen, and it must live inside an Annotated Page.
3. **Page Row**: modeled on the device's "My files" list. On the left, a small 3:4 paper page (44×58) carrying that item's small ink line chart and endpoint ink dot — no circle at this size (see §3). On the right, one line of "18 pt grayscale icon + name", two lines of reasoning, and a New York multiplier at the far right. Never hang a mini line chart beneath the multiplier; it reads as a scribble.
4. **Template Thumb**: a small 3:4 paper page printed with ruled lines, dot grid, or square grid. **The suggestion text is written directly on the page** (the title sits on the first line), like a freshly started note, not an image with a caption beneath it.
5. **Writing Page**: the input field is a sheet of ruled paper, with the placeholder text sitting on the first line. **It takes all of the remaining screen height**: a blank ruled page waiting to be written on is reMarkable's most powerful image, stronger than any illustration. The send button is a small ink-colored circle in the page's bottom-right corner. Do not pad the layout with a `Spacer`, which leaves meaningless voids in the middle of the screen; empty space must be "the paper's empty space", never "the base color's empty space".
7. **Ruled Body**: detail body text is set on ruled paper, with line spacing = rule spacing (30 pt) and the text sitting on the lines. This is the most direct signature of a notebook.
8. **Folio Cover** (Me screen only): a gray cover with a woven texture (fine threads interlaced in two directions, like a fabric Folio), with a spine crease down the left side. A paper label is affixed to it: the app name (Light) + the publisher name (New York italic) + a sign-in row beneath a ruled line. **Sign-in appears exactly once, inside the label** (never add a separate sign-in button outside the cover, which repeats the same word twice). The woven material is used only this once in the entire app.
6. **Ink Tab Bar**: a single hairline along its top edge, thin-line icons with small labels; the selected item is Ink, the rest Graphite. No glass, no capsule.

## 5. Layout

- Horizontal margins 24 pt; 32–40 pt between blocks; one idea per screen.
- The header is a single line of small text (date / page name); the title sits on its own below, like a notebook's running head.
- Icons are grayscale (`grayscale(1)`) and multiplied onto the paper color, so they look printed on e-ink.

## 6. Four-Screen Blueprint

- **boards**: running head (the app title / date) → Light title → category text tabs (the selected tab is underlined with a stroke of ink) → headline Annotated Page (height ≤ 40 % of screen height, so at least 2 rows show beneath it) → remaining Page Rows.
- **detail**: back row (page number `1 / 6` at the right) → grayscale icon + **the name as the display title** (Light 30) + a one-line description (Graphite 16). **Long sentences never become display titles**: a 17-character tagline set at 26 pt breaks mid-word, and it is ugly. → Annotated Page → Ruled Body (Why it's rising / What it is) → primary button at the bottom, with a 40 pt fade to the paper color above it; body text must never show through on either side of the button.
- **ask**: a three-line Light display title (the line "Just ask." marked with highlighter) → subtitle → "Start from a page" with three Template Thumbs carrying written text → Writing Page taking the remaining height. Base-color empty space between any two blocks ≤ 40 pt.
- **me**: running head → Folio Cover (sign-in inside the paper label) → settings rows → footer directly after the list; leftover space goes to the bottom of the page, ≤ 1/4 of the screen.

## 7. Don'ts

- No color, gradients, glow, glass, or stacked shadows.
- No emoji, no filled heavy icons.
- No marketing slogans.
- No decorative sparklines attached to numbers; ink lines appear only on paper.
- Never force a line break mid-word in a title.

## 7.5 Known Limitations

- When the last two days of data are equal (a plateau), the line enters the hand-drawn circle horizontally and still reads slightly like "⊖". A future revision can stop the plateau segment 4 pt outside the circle, or start the circle's stroke from the lower right.
- The Me screen leaves roughly 18 % of base-color empty space at the bottom; once signed in, it can be filled with Page Rows for recent conversations.
- On the detail screen, roughly one line height of empty space sits above the CTA. It belongs to the fade zone and is acceptable.

## 8. Compliance

This specification describes font families and suggested alternatives only, and ships no commercial font files. It uses no official logo or product photography. Third-party app icons come from product data and receive grayscale treatment only.

## 9. Changelog

- **v1.0**: All four screens are recognizable as "paper + ink + a single highlighter" with the logo covered; the blank ruled Writing Page on the ask screen is the strongest image in the set. Remaining issues are listed in §7.5.
- **v0.2 → v1.0**: The Annotated Page, Ruled Body, written-on Template Thumbs, and Folio Cover make all four screens read as paper and pen at a glance. Fixes: the hand-drawn circle is enlarged and offset from center, circles are removed from thumbnails, the highlighter becomes a single deepening stroke, the Writing Page on the ask screen takes the full remaining height, and sign-in on the Me screen moves into the label.
- **v0.1 → v0.2**: The base color, grayscale icons, New York numerals, and Template Thumbs were the right direction, but the whole read as a "warm minimal template" with scattered signature objects. Changes: chart and readout merge into the Annotated Page; lists become Page Rows; the highlighter covers only the lower half; the hand-drawn circle steers clear of the line; body text gains ruled lines; the Me screen gains the Folio Cover.
