---
name: muji-v2
version: "3"
source: "MUJI: in-store product hang tags / kraft paper packaging / recycled-paper stationery / muji.com and the MUJI passport app; Kenya Hara's 'emptiness' and the 2003 Horizon campaign"
appearance: light
colors:
  paper: "#F4F1EA"        # unbleached recycled paper; the full-screen background
  sheet: "#FBFAF6"        # hang-tag white (a slip of paper one step lighter than the background)
  kraft: "#CDB998"        # kraft paper: used only as a material surface
  ink: "#3A3936"          # charcoal gray; never pure black
  ink-2: "#7C786F"
  ink-3: "#AAA59A"
  rule: "#D8D2C5"         # hairline, 0.5pt
  ground: "#ECE7DC"       # the "earth" below the horizon line
  maroon: "#7F0019"       # MUJI maroon (community-reconstructed value); small square labels only
type:
  title: "PingFang SC 22 · regular (never bold)"
  body: "15 · regular · line spacing +5"
  label: "11 · regular · tracking +1.5 · ink-2"
  en: "SF 9.5 · medium · all caps · tracking +2 (only on hang-tag / card field labels)"
  price: "SF 34 · light · tabular + unit 'fold' at 11pt ink-2 (price-tag style: number first, unit after)"
radius: { label: 0, icon: 4, sheet: 0 }
spacing: { gutter: 24, row: 16, section: 36 }
---

# MUJI · Mobile Design Specification

## 1. Soul: a product hang tag, not a poster

Cover the logo and MUJI is still recognizable. What gives it away is not the maroon but the **order of "nothing added"**:
unbleached recycled paper, small charcoal type, and 0.5pt hairlines dividing a hang tag into tidy cells,
with a tiny maroon square in the top-left corner and a large printed price in the bottom-right. No shadows, no gradients, no big rounded cards.

Translated to a text-only, data-driven app with no promotional imagery:
- **Every item = one product hang tag**: item name, secondary name, an attribute grid (Source / Metric / Listed), and the multiple in the price position.
- **The page = a sheet of paper**. Content lines up along hairlines and a grid, not inside containers.
- **Maroon = the brand stamp**. It appears only on the small square label, at most once per screen.

## 2. Material and color

- The background is recycled paper, `paper`; hang-tag paper, `sheet`, is one step lighter. The two are layered by tonal difference alone — **no shadows**.
- `kraft` is used only as a material surface (for example, the notebook cover on the ask page), never as an accent color.
- Text is always one of the three charcoal steps, `ink / ink-2 / ink-3`. Numbers are never colored.
- `maroon` is used only as a small solid square with white text (like the MUJI logo block). It is never a text color and never a button.

## 3. Typography

- The primary typeface is PingFang SC, **regular or light; bold is forbidden**. MUJI type never shouts.
- **Uppercase Latin labels live only on "objects"** (field names on hang tags and the membership card), never as page eyebrows.
  (Lesson learned: hanging a line of wide-tracked, all-caps text such as `TODAY'S INDEX / MEMBER` at the top of every page reads as a Western template, not as MUJI.)
- **Large numbers read like price tags: "489 fold", not "×489"**. A MUJI price tag reads "990 yen" — the number comes first, and the unit follows one size smaller.
  (Lesson learned: a small "×" tucked against the lower-left of a large number reads as a close button.)

## 4. Components

- **Stamp block**: a solid maroon rectangle, height 22, white text at 11 regular, square corners.
- **Section marker**: a 5pt solid charcoal square + 12pt ink-2 text ("■ Why it rose"), the bullet used in MUJI catalogs. The square is the only geometric motif in the entire app (the tab bar indicator uses it too).
- **Overview table** (the spec sheet / price list found in MUJI stores; it replaces the "list row"): a header row of column names at 11pt ink-3 (Item / Daily installs / Multiple),
  a **1pt ink heavy rule** above and below the header, and 0.5pt hairlines between rows. Columns align strictly; numbers are right-aligned and tabular.
  (Lesson learned: a row of "icon + title + large number on the right" works for any brand, so it is not MUJI. MUJI's order comes from the table.)
  **Three columns only: No. / Item / Multiple**. Descriptions in the Item cell **wrap in full and are never truncated with "…"**.
  "3 → 31" hangs right-aligned beneath the multiple as price-tag small print (like "tax included" under a price), at 10pt ink-3.
  (Lesson learned: four columns squeezed into 390pt truncated every description to "…" and crushed the number column `637→7,091` into a clump. A MUJI hang tag never truncates text.)
- **Hang tag + tear line**: a slip of `sheet` paper whose body and "price stub" are separated by a **dashed tear line** (2pt dash / 3pt gap). The stub holds only the large price-tag number.
  (Lesson learned: a small round hole drawn at the top of the tag was read as a radio button. A tear line is less ambiguous and feels more like a ticket.)
  The small label in the stub sits **directly above** the price-tag number (spacing 4), not pinned to the top edge of the stub half a ticket away from the number.
  The tag must not repeat information already in the attribute grid (for example, printing "GOOGLE PLAY" in the top-right corner and then stating it again under "Source") — the top-right corner carries the date.
- **Attribute grid**: field names in the left column at 12pt ink-2 (width 56), values in the right column at 14pt ink, row height 36, one hairline per row. Do not stack a field name and its translation on two lines (this once doubled the tag's height).
- **Dimension diagram**: a time series drawn as thin vertical lines (1pt), topped by a "dimension line" with short end ticks and the multiple written at its center — like the dimension drawings on a MUJI product page.
  **Label both ends** (the starting value above the first line, today's value above the last). Chart height is ~96, using up the remaining space on the detail page's first screen (labeling only the end point left a gap at the bottom of the screen).
- **Ruled notebook**: the input area on the ask page is a page of recycled-paper notebook with **dotted rules** that run all the way to the bottom of the page — the blank rules are the material, not emptiness.
  The rules **stop before the action row**: the last line is a 1pt solid charcoal rule, and the "Ask" button sits below it, never crossed by a dotted line.
  The kraft cover need only be tall enough for the tagline: height ≤ 260, with the tagline sunk to the bottom edge so the upper half of the cover is not left empty.
- **Kraft fibers**: scatter sparse light and dark fiber strokes across kraft surfaces; without them, kraft is just a flat beige fill.
  **Use mostly dark fibers; white fibers at ≤ 6% opacity and half the count** (white fibers that are too bright look like straw or scratches from a distance).
- **Horizon**: Kenya Hara's horizon — a large expanse of empty space in the lower part of the page containing only a single full-width hairline and one line of small text. Use it to close an empty page instead of an illustration.
  **Below the line is the "earth"**: `ground #ECE7DC`, one step darker than the paper, fills to the bottom of the screen. The line sits at roughly 70% of screen height, and the small text rests on the earth.
  (Lesson learned: a line with small text beneath it and nothing else reads as an ordinary footer divider, and the horizon is lost.)
- **Tab bar**: a hairline top border and three text-only entries, with a 4pt **charcoal** square above the selected item (maroon is reserved for the one stamp per screen).

## 5. Page mapping

| Page | MUJI counterpart |
|---|---|
| boards | Stamp block + date → a one-line title → text-only segmented control → the highest multiple as a **horizontal hang tag + tear-off stub** → everything else in the **overview table** |
| detail | A complete product hang tag: stamp / item name / description / attribute grid / barcode + tear-off stub reading "10 fold"; below it, "Why it rose" and the dimension diagram, which must be visible on the first screen |
| ask | Kraft cover (with fibers) carrying the tagline → dotted-rule page: input line, three suggestions, blank rules running to the bottom → square-cornered charcoal "Ask" button |
| me | Kraft membership card (stamp + sign-in + barcode) → hairline list → horizon to close |

## 6. Don't

- No bold type, shadows, gradients, large rounded cards, glass effects, or colored icons.
- No more than one use of maroon per screen.
- No decorative illustration; empty space is the decoration.

## 7. Signature moments (check each one at acceptance)

1. **Maroon stamp block** carrying the app title: square corners, white text, only one per screen, always in the top-left corner.
2. **Horizontal hang tag + dashed tear line**: item name and source on the left; the stub on the right holds only "489 fold".
3. **Overview table**: 1pt charcoal heavy rules bracketing the header; three columns, No. / Item / Multiple; descriptions wrap in full; "6 → 2,935" in small print beneath the price tag.
4. **Price-tag numerals**: "10 fold" — the number large and light in front, "fold" one size smaller behind it; "×" appears nowhere in the app.
5. **Full product hang tag** (detail): stamp + date / item name / description / attribute grid / tear line / barcode + price tag.
6. **Dimension diagram**: a dimension line with short end ticks reading "3 → 31 · 10 fold", above thin vertical lines like the graduations on a ruler.
7. **Kraft cover + dotted-rule notebook** (ask): the rules stop before the 1pt solid line; a square-cornered charcoal "Ask" button.
8. **Kenya Hara's horizon** (me): a paper-colored sky, an earth one step darker, and one line of small text below the line.

## 8. Self-check

- [ ] No bold type, shadows, gradients, large rounded cards, glass, or colored icons
- [ ] One maroon stamp per screen, no more
- [ ] Every multiple is written as "N fold", with no "×"
- [ ] No "…" truncation anywhere
- [ ] Each piece of information appears only once per screen (including hang-tag corner marks and tab bar helper text)
- [ ] Uppercase Latin labels appear only on object fields, never as page eyebrows
- [ ] Empty space is either meaningful emptiness, such as ruled lines or the horizon, or it does not exist

## 9. Known issues (to fix in the next revision)

- On the ask page, the small text at the left of the bottom bar, "Answers with sources", repeats the cover subtitle, "…answers with sources." This violates item 5 of Section 8; leave it empty or replace it with new information.
- On the me page, the middle of the kraft membership card is too empty (196pt of height holding only two lines of "Sign in"); reduce the card height to ~160, or enlarge the barcode into the card's main element.
- On the boards page, when the horizontal hang tag's description runs to a single line, a gap is left between the description and the hairline below; the tag's height should tighten to fit its content.
