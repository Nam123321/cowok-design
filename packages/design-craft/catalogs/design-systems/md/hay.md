# HAY v2 — "The Colour-Paper Studio": A White Wall, a Sheet of Colour Paper, One Object, One Line of Capitals

> An independent design-language study inspired by HAY (Denmark, the furniture and everyday-objects brand founded in 2002). Contains no commercial font files and uses no HAY trademarks, logos, or official photography.
> Version: v3 final (revised after three rounds of first-screenshot review)

## 0. The Soul, in One Sentence

**Colour is a material, not a decoration.** Every HAY product image follows the same recipe: a seamless sheet of colour paper fills the background, a matte object sits on it, and a single line of small capitals underneath reads "name – size – colour". The object itself is often **two tones of one hue** (light green with dark lime, rose with dark red, petrol with dark blue). Carry this into an app that has no product photography: **every news item is an object, the app icon is that object, and the colour paper is its colour.**

What makes the source recognisable as HAY even with the logo covered (from first-hand observation of hay.com's pages and stylesheets):
1. **Serif capital headings + small sans-serif text**: on the website, h1–h4, prices, and secondary navigation are all set in ITC New Baskerville, uppercase, tracked +1~2px; body text and buttons use Neue Helvetica 55 at 11–12px, uppercase, tracked 1–2px. **One humanist serif + one Swiss sans** — two voices.
2. **Square corners**: the stylesheet contains 23 instances of `border-radius:0`; circles appear only as `50%` — swatch dots and stickers. There is no 8pt "app-style rounded card".
3. **A black-and-white skeleton**: the site itself uses only `#0A0A0A` and `#FEFEFE`, plus two greys, `#CACACA`/`#E6E6E6`; **all** colour comes from the objects and the colour-paper backgrounds.
4. **Two-tone colourway names**: "LIGHT GREEN AND DARK LIME", "ROSE AND DARK RED" — the light and the deep of a single hue, always as a pair.
5. **Slash headings**: "Conical Vase / Variants", "Conical Vase / Style it with".
6. **Prices in large serif type**: the product-page price is Baskerville at 35px — numbers are *displayed*, not *tabulated*.

**The anti-pattern**: "a large pastel square + a centred icon + one line of text below" is just a Pinterest pastel template. It fails in three ways: ① the square is **single-colour**, so HAY's two tones (a light ground + a deep tone of the same hue) never appear; ② a hard-edged "floor" line cuts the colour paper in two, making it read as a flag rather than a photo studio; ③ the colour block carries no information — it is pure decoration, and only 1.5 items fit on the first screen. HAY's colour is **the colour of the object** — and objects carry type, form, and purpose.

## 1. Colour

Skeleton (shared across the whole app):

| token | Value | Usage |
|---|---|---|
| `wall` | `#FBFAF7` | The white wall; page background (a very faint warmth, not paper-yellow) |
| `ink` | `#0A0A0A` | Body text, the black key |
| `grey` | `#7C7C78` | Secondary text |
| `rule` | `#E4E2DD` | Hairlines |
| `ruleStrong` | `#CACACA` | Input-field strokes; structural lines other than the selected underline |

Colour papers (Colourways — each item is assigned one pair; light = the paper, deep = the type and graphics that sit on it):

| Name | Light `paper` | Deep `deep` |
|---|---|---|
| Rose & Dark Red | `#F1C6BE` | `#8E2B22` |
| Light Green & Dark Lime | `#D3E2A4` | `#4D6416` |
| Petrol & Dark Blue | `#A9C3CC` | `#1F3B5C` |
| Yellow & Olive | `#F2D66B` | `#6A5A12` |
| Ochre & Toffee | `#E4B26A` | `#6B3B1A` |
| Mint & Bottle Green | `#C4DFCF` | `#1F5642` |

- Colour paper is **one solid plane**: matte, no gradients. **No hard-edged "floor" line** — without real lighting, do not fake a photo studio.
- **Every sheet of colour paper must be two-tone**: the light colour is the plane; the deep colour is the multiplier, the columns, and the labels that sit on it. A sheet with only the light colour is decoration, and is prohibited. Only three colours are allowed inside a sheet: `paper`, `deep`, and wall white `wall` (used for historical columns and as an icon backing).
- The deep colour is used only for type and graphics **on top of** colour paper; text on the white wall is always ink/grey.
- **Tray edges come from the same pair**: the offset dark edge uses the sheet's own `deep` at 35%, never grey — a grey offset edge reads as a CSS drop shadow.
- Several colour papers may appear on one screen — HAY's product grid is, after all, a wall of colour chips — but **inside each sheet there is only its own pair**.

## 2. Typography

- **Display serif**: Baskerville (bundled with iOS; the HAY website uses ITC New Baskerville; open-source alternative: Libre Baskerville). Used for large numerals (multipliers, readings, dates) and Latin uppercase headings. Numbers are "price tags".
- **Small sans-serif**: Helvetica Neue (bundled with iOS; the website uses Neue Helvetica 55; open-source alternatives: Inter / Nimbus Sans). Used for Latin uppercase labels at 11pt, tracking +1.5.
- **Chinese text**: PingFang SC (open-source alternatives: Noto Sans SC / Source Han Sans). Two weights only, Regular and Medium; **Semibold and heavier are prohibited**. HAY's headings get their elegance from the serif and the tracking; since there is no usable system serif for Chinese, use **large size + Regular + wide tracking (+1)** to reach the same quietness.
- **Serif capitals are HAY's first voice**: the page masthead sets the app's wordmark in Baskerville Latin capitals (tracking +4, centred), like the cover of a product catalogue; the Latin segment of slash headings and the colourway names are also Baskerville capitals. Confining Baskerville to numerals alone does not let the HAY voice come through.
- **The multiplier is a price tag**: the "×" behaves like a currency symbol — set at 50% of the numeral size and raised to the numeral's midline; the numerals use Baskerville's native proportions. An "×" the same size as the number reads as a multiplication sum, not a price tag.
- Use full-width colons and punctuation within Chinese text (a half-width colon in a Chinese sentence is a defect).
- Hierarchy (pt), as verified on device: masthead 22 Baskerville uppercase +5; page title 32 PingFang Regular; item name 15–19 Medium; body 16 Regular, line spacing +6; label 10.5 Helvetica Medium uppercase +1.5; multiplier in Baskerville: cards 44–72, detail 168.

## 3. Shape

- **Square corners.** Cards, buttons, input fields, and colour paper all have a corner radius of 0.
- **Circles** are reserved for: swatch dots, round stickers, and the "object" shadow outside an app icon.
- The icon as "object": corner radius 22%. **Icons are at most 64pt** — the icons in the data are only 132px, and scaling them to 128pt is visibly blurry. The lead role goes to the large Baskerville numeral; the icon steps back to become a "brand sticker".
- Hairlines are 0.5pt `rule`; there are no card shadows.
- Margins 20; 2-column grid, column gap 12.

## 4. Signature Components

1. **Colour Field**: a full sheet of light colour paper. Top-left, a Helvetica uppercase index number (deep colour); the **large deep-coloured Baskerville multiplier** is the "object" placed on the paper; 14 daily columns (history = wall white, today = deep) stand at the bottom of the sheet; the icon, at 44–64pt, acts as a brand sticker. It is a card you can read, not a background.
2. **Label**: **below** the colour paper, write only the name (Medium) + one line of subtitle (grey), like the product name under a picture in a catalogue; the index number and source are written **inside** the colour paper (small deep-coloured capitals). The colourway name appears only once, on the detail page (Baskerville capitals).
3. **Price**: the multiplier (×10) is set in large Baskerville, like a product-page price; beside it, in small type, `3 → 31 daily installs`.
3.5 **Columns**: each column is at least 4pt tall, with a 1pt `deep` ground line beneath that "stands" them on the paper; historical columns are `wall` white, today's column is `deep`. Without the ground line, flat data reads as a row of short white dashes (like a dotted line, or Morse code). Below the columns, one line of small deep-coloured annotation: "Last N days" on the left, "Today N" on the right.
4. **Swatches**: the segmented control is a row of colour-chip dots + text (like the "Variants" colour picker on a product page); the selected one gains a thin ink ring.
5. **Slash Heading**: `Product Name / Why it's rising`.
6. **Sticker** (a spare part, ultimately unused across this set of 4 pages — the large multiplier already plays the "price tag" role): diameter 56, solid fill in the colour paper's deep tone, white Baskerville numerals, tilted slightly at -8° — like a price sticker on packaging. At most one per screen. The same number is stated only once per screen (never ×10 as both a sticker and large type on the detail page).
7. **Trays**: several flat-colour polygons (hexagon, rhombus, triangle) overlap, **each with a 2pt offset dark edge with no blur (the sheet's own deep at 35%)**, so they read as stacked metal trays (objects) rather than a flat poster. The largest tray must **carry information** (on the Ask page: "3000+ products researched"); otherwise it is merely an illustration. Trays and buttons must never touch.
8. **Black Key**: a square-cornered button with a solid ink fill and white text in Helvetica uppercase / Chinese Medium. Implementation note: in SwiftUI, `.background(Color)` automatically extends into the safe area, which turns a bottom button into one large black slab; always use `Rectangle().fill()` as the background. Add a 0.5pt hairline along the top edge of the bottom button's backing bar, so that body text cut off beneath it does not look "badly cropped".

## 4.5 Composition

- **At least 3 items must be readable on the first screen**, and the first must include its "why it's rising". Colour paper is a container for information, not white space.
- Long text (the large headline on the Ask page) **must never be truncated**; it must wrap in full.
- A button pinned to the bottom must sit on a wall-white backing bar; body text must not show through beneath the button.
- White space sinks to the bottom of the page; leave no holes in the middle.
- **Leave no holes inside the colour paper either**: on the detail sheet, the empty space to the right of the large multiplier is occupied by the icon (bottom-aligned to the numeral's baseline), and the columns sit directly beneath the numeral. The same index number appears only once per screen.
- **Non-scrolling pages (Ask, Me) need a height budget**: masthead ≥ 6pt from the status bar; total content height ≤ safe-area height − tab bar. If it overflows, shrink the still life, not the text. An overflow of roughly 24pt is enough to push the masthead up against the lower edge of the Dynamic Island.
- All three tab pages share the same centred wordmark masthead, like different pages of the same catalogue.

## 5. Page Skeletons

- **Chart**: centred wordmark masthead + one line of small type (app tagline · date); large title "24 Today"; swatch segmented control; the first item is a **full-width colour-paper card** (index number, icon, large deep-coloured multiplier, columns, one sentence on why it's rising); after it, two columns of square colour-paper cards (index number, icon, multiplier, columns), each with the name and a one-line subtitle below.
- **Detail**: the top colour paper (extending under the status bar) holds a **giant deep-coloured Baskerville multiplier** as the object, with the icon bottom-aligned to its right; columns + ground line + "Last 14 days / Today 31" follow directly beneath. On the wall: the colourway name in Baskerville capitals (ROSE AND DARK RED), name, subtitle, "Daily installs 3 → 31 · Launched"; slash-heading paragraphs; a black key at the bottom (wall-white backing + hairline). No sticker.
- **Ask**: masthead; a tray still life, the largest tray carrying a deep-coloured Baskerville "3000+" and "products researched"; the full three-line headline + a row of suggestion tags + a square-cornered input field + a black key.
- **Me**: masthead; a sign-in colour-paper block ("Sign in" written only once; the tray still life at top right, the black key at bottom right, never touching); a row list; the footer follows immediately after.
- Tab bar: three text-only items, with a 6pt dot before the selected item.

## 6. Never

Rounded cards; gradients; frosted glass; emoji; heavy bold Chinese type; an SF Symbols tab bar; a third colour inside a single sheet of colour paper; grey card backgrounds; shadowed cards; single-colour colour paper; fake floor lines; icons scaled up until blurry; the same number repeated on one screen; truncated headlines; decorative colour bands; grey drop shadows; columns without a ground line; an "×" the same size as the numeral; button fills that extend into the safe area.
