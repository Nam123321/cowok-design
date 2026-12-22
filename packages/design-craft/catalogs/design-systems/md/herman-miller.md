# Herman Miller — "The Engineering Catalog": Ivory Paper, Harper Red, One Ball Clock

> An independent design-language study inspired by Herman Miller: the mid-century modernism of Irving Harper, George Nelson, the Eameses, and Alexander Girard, together with the 2024 brand standards led by Order. It contains no commercial font files and uses no Herman Miller trademarks, logos, official photography, or furniture product imagery.

**Good for**: utility and news apps built around numbers, rankings, and growth curves that also want to feel designed, cultured, and built to last. **Not for**: e-commerce that needs a lively, promotional feel; children's products (colored discs slide easily into toy territory).

## 0. The Soul in One Sentence

**The app is a 1950s furniture catalog: on ivory paper, every number is drawn as an engineering figure with dimension lines, and every screen carries exactly one spot of Harper red.**

Cover the logo and the Herman Miller lineage is still recognizable:
1. **Irving Harper's red M (1946)**: a bold, geometric, red single glyph, set beside Bodoni Ultra Bold. Red is the brand's primary value, so it must be the protagonist, not an accent color scattered everywhere.
2. **George Nelson's Ball Clock (1949)**: spokes and spheres, drawing time as geometry.
3. **Eames diagrams, patent drawings, and the Hang-It-All**: dimension lines, leader lines, numbered circles, "FIG. 1"; a row of balls hanging from a single line.
4. **Nelson and Girard posters and textiles**: large flat-color circles and semicircles in saturated mid-century hues (ochre, steel blue, olive, walnut).
5. **The 2024 Order brand standards**: a Söhne-style grotesque, generous white space, a strict grid, numbered indexing, and a palette led by red, black, and white.

**Anti-patterns**:
- "Ivory ground with four-color dots scattered everywhere" reads as a color palette, a color-blindness test plate, or a certain search engine's four dots. It is not Herman Miller. The mid-century secondary colors must be **confined inside a single hero geometry**, and they must either encode data or be the poster itself.
- "Red dot as segment indicator + red tab + red CTA + red readout" devalues the red. Harper's M exists only once.
- A floating numbered circle is a sticker, not an engineering drawing. Every numbered circle needs a leader line connecting it to the thing it refers to.
- "A few big color blocks placed casually" is a Bauhaus poster template, not Herman Miller. Nelson and Eames geometry is **constructed**: circles are tangent to circles, centers carry a cross center mark, and a radius dimension line sits alongside. **Bold geometry + engineering annotation = the signature of this language.** Drop either half and it collapses into someone else's style.
- A row of small hollow circles reads as a string of beads or an ellipsis, and 14 data points drawn as circles within 70pt will always smear. At small scale, use "peg + ball" (the wooden pegs of the Hang-It-All), never a row of hollow rings.

## 1. Color

| token | Value | Usage |
|---|---|---|
| `paper` | `#F3F0E8` | Ivory drafting paper; full-screen background |
| `sheet` | `#FBFAF6` | Plate (one step lighter than the paper) |
| `rule` | `#D9D4C9` | Hairlines, grid |
| `ink` | `#1B1A18` | Primary text, dimension lines, all secondary actions |
| `graphite` | `#5D5952` | Secondary text |
| `mute` | `#9E988D` | Index numbers, units, annotations |
| `red` | `#D3291F` | Harper red |
| `ochre` `steel` `olive` `walnut` | `#DFA42A` `#2F6A88` `#7A873A` `#6B4A31` | Mid-century secondary colors |

Rules:
1. **One red statement per screen**, and it is that screen's protagonist: Rankings = the "today" ball in the Ball Clock plus the Bodoni multiplier on the same plate; Detail = the red multiplier disc; Ask = the red circle in the poster; Profile = the sign-in button. Primary buttons, the send button, and the selected tab state always use **ink**.
2. **Secondary colors live only inside the hero geometry** (the Ball Clock's balls, the poster). They never appear in lists, buttons, labels, or numbered circles. Within the Ball Clock they cycle in a fixed order (ochre → steel → olive → walnut). This is the rhythm of the days, not randomness.
3. Only screens without data (Ask) may use "poster geometry." On screens with data, the geometry must be a data graphic.

## 2. Typography

- Latin and numerals: **Helvetica Neue** as the system substitute for Söhne (open-source substitute: Inter). Numerals in Medium; Thin is prohibited.
- **Two voices, each with its own job**:
  - **Bodoni 72 Bold** (system substitute for the Bodoni Ultra that sat beside the M in Harper's era; open-source substitute: Libre Bodoni) does exactly two things: the largest number on each screen (`×10`), and the engineering figure number "Fig. 1" (Bodoni Book Italic).
  - **Helvetica Neue / PingFang SC** handles everything else.
- Chinese text: PingFang SC (open-source substitute: Noto Sans SC). Headings in Semibold; Heavy is prohibited.
- Annotations: 11pt Medium Latin uppercase, tracking +1.0. CJK annotations take no added tracking, because tracking pulls the characters apart into isolated glyphs.
- **No ellipses** in lists or readouts: if a subtitle does not fit, wrap it to two lines or switch to a shorter field.

## 3. Shape and Depth

- The circle is the primary shape (balls, discs, numbered circles, tab balls). Rectangles are used only for plates and title blocks.
- **Construction lines**: beside the hero geometry you may draw, in 0.75pt ink, a cross center mark (`+`, arm length 6), a dashed construction circle (dash 2/3), and radius or dimension lines with short vertical end ticks and small annotations (`R`, `Ø`, `14 DAYS`). They are the other half of the "engineering catalog." They appear only alongside the hero geometry and never enter lists.
- Every app icon gets a 0.5pt rule stroke, because a white-background app icon would otherwise disappear into the ivory paper as a blank patch.
- Plate corner radius 2 (paper is cut, not molded); icons 10; buttons are capsules or perfect circles.
- No shadows. Plates get a 0.5pt rule stroke.
- 8pt grid, 20 margins.
- Fixed bottom bars (tab bar, detail action bar) must have a paper background and a 0.5pt rule along the top edge. Scrolling content disappears beneath the bar and is never left half-cropped and peeking out.

## 4. Signature Components

1. **Ball Clock** (the Rankings hero): 14 spokes = 14 days; ball diameter ∝ √value; balls cycle through the secondary colors in fixed order; **today's ball is red**, with an ink hand pointing to it from the center (a clock is only a clock with a hand); D1 and "today" each carry a small annotation.
2. **Dimension**: short vertical ticks at both ends with a centered number; used for "3 → 31" and "14 DAYS".
3. **Callout (numbered circle + leader line)**: a thin ink circle with a number; the 0.75pt leader line must land on the bar or point it refers to. The paragraph below opens with the same numbered circle, so figure and text correspond one to one.
4. **Title Block**: the gridded box in the lower-right corner of an engineering drawing; specifications live only here. Outer frame 1pt, inner cells 0.5pt, annotations in mute.
5. **Hang-It-All tab bar**: one horizontal ink line with three short pegs **connected directly** to the balls. The selected ball is solid ink and enlarged; the others are hollow ink. No red, no secondary colors.
6. **Peg Row** (replaces the hollow ball track):
   - Each day is a 1pt peg rising from the baseline.
   - **Peg height is logarithmic**: `log(v+1)/log(max+1)`. Growth data is almost always "flat for a long time, then a final spike," and a linear scale crushes 13 pegs into a gray smudge on the baseline.
   - **Only today's peg carries a ball** (ink, peg 1.5pt, ball radius 3.4pt). The rest are bare pegs in graphite 55%, because thirteen small balls crowded together read as a string of beads.
   - Size is 64 wide × 24 high, with the maximum ball radius reserved at each end. **Never clip the ball.**
   - Series shorter than 14 days are right-aligned (today is always rightmost), with a 0.5pt baseline drawn across the empty slots on the left.
   - The same part appears at three scales: Ball Clock (hero), Peg Row (list), tab bar (navigation).
7. **Poster** (the Ask screen hero):
   - A large red circle, an ink semicircle, and an ochre quarter circle, in flat color and **mutually tangent**.
   - The shapes bleed only off the left and right edges. They never bleed off the top or run under the status bar, where a red circle would tint the battery icon red.
   - The red circle's center carries a cross center mark, and a radius dimension line extends from the center, labeled `R`.
   - A center mark that straddles two ground colors (the semicircle's center sits exactly on its straight edge) uses mute `#9E988D`, which stays visible on both ink and ivory paper. Drawn in the paper color, only half of the mark would survive.
   - A dashed construction circle surrounds the ink semicircle.
   - A 1pt ink horizon line runs along the bottom edge.

## 5. Composition

- No dead band taller than >120pt in the middle of the screen. White space is either absorbed by the hero or sinks to the bottom of the page.
- One hero per screen (see §1, Rule 1).
- 24 between paragraphs and plates; 8–12 between elements in the same group.
- **No orphan lines**: if a wrapped CJK subtitle leaves fewer than 4 characters on its second line, the column width is wrong. Reclaim width by compressing the right-hand column (numeric column ≤64pt) before reducing the font size.

## 6. Screen Skeletons (for a reference app)

- **Rankings**:
  - Annotation header (INDEX · date), then a large title.
  - Segmented control (selected = solid ink dot + Semibold).
  - First-place plate: Ball Clock + dashed construction circle + red Bodoni multiplier + dimension-line readout + name + reason.
  - Remaining numbered rows: `02` / stroked icon / name + subtitle / right-hand 64pt column with the multiplier on top and the Peg Row beneath.
- **Detail**:
  - Back circle + source + index number; then icon + name + subtitle.
  - **Fig. 1 engineering drawing**: bars + two dimension lines + a leader-line callout ① pointing at the day of the spike.
  - A red multiplier disc (white Bodoni numerals) overlaps the plate's upper-right corner. Keep at least 24pt between the disc and the text above it, and tighten the plate's top padding so the disc overlaps the drawing, not empty space.
  - ① Why it rose, ② What it is; then the Title Block.
  - At the bottom, an ink capsule primary button and a hollow circular save button.
- **Ask**:
  - Poster geometry fills roughly the top 1/3 and bleeds off the edges.
  - Large title + subtitle, then suggestion rows with numbered circles.
  - At the bottom, an input capsule and a circular ink send button.
- **Profile**:
  - Sign-in plate: the red circular forward button is the only red. The avatar slot does not use a generic person glyph; it is drawn as an "awaiting assembly" position in an engineering drawing (circle + cross center mark + dashed construction circle).
  - Numbered settings rows.
  - The **Colophon** follows immediately (Bodoni Italic heading + Title Block: version / today / date), and white space sinks to the bottom.
