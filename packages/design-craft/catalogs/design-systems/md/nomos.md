# NOMOS-v2 · Blued-Steel Hands on a Silver-White Dial

> An independent design-language study, inspired by NOMOS Glashütte. It contains no commercial font files, official photography, or trademark graphics; it describes only character, proportion, and usable system or open-source substitutes.
> Version: final, revised through two rounds of on-device screenshot review.

## 0. Soul (the second you recognize it with the logo covered)

NOMOS is not "minimal." It is **calculated lightness**. The dial of a Tangente carries only four things:
a matte silver-white ground, a hairline minute track, five slender serif numerals, and two cornflower-blue hands tempered at 290°C.
Plus one nearly invisible yet memorable **red dot** (the red markers flanking the date ring, the Glashütte "little red dot").

Translated to an app made purely of text and data, the soul comes down to three sentences:

1. **The page is the dial.** The ground is galvanized silver, not paper white, and content is printed directly on the dial: no cards, no shadows, nothing floating.
2. **Only the hands are blue.** Blued steel is reserved for "what is being pointed at": the current item, the growth multiple, the primary action. It is a hand, not a theme color.
3. **The track is the data.** Curves, dividers, and progress are all expressed as hairline ticks (the minute track); a 14-day install curve is simply one ring of minute marks.

## 1. Color

| Role | Name | Hex | Usage |
|---|---|---|---|
| Ground | Galvanic Silver | `#F2F1EC` | Global background, with a touch of warm gray; never #FFFFFF |
| Surface | Frosted Dial | `#FAF9F6` | The very few surfaces that need separation (input fields, the inner ring of the subdial) |
| Text | Dial Print | `#151515` | Primary text, ticks, numerals |
| Secondary | Graphite | `#6B6A66` | Captions, units, secondary ticks (≥ 5:1 on the ground color) |
| Accent | Tempered Blue | `#2A4B9B` | Dial hands, the short hand under a selected item, the top-ranked "today" reading, the single primary button; visible area ≤ 3% per screen |
| Signal | Date Red | `#D23A2A` | Dots only: the red markers beside the date, "now," the latest data point. Diameter ≤ 6pt, ≤ 3 per screen |

Rules:
- Blue is a line, not a surface. The largest blue area allowed is one 44pt circular button.
- Red is always a dot or a short tick no wider than 2pt, and it never sets type.
- No gradients, no frosted glass, no drop shadows.

## 2. Typography

| Level | Family (substitutes) | Spec |
|---|---|---|
| Dial Numerals | Condensed serif: system New York (`.serif`) Light, horizontally compressed to 0.78; open-source substitutes Libre Caslon Condensed / compressed EB Garamond | Only for dial scale numerals, large dates, and index numbers |
| Data numerals | SF Pro Light / Thin, `.fontWidth(.condensed)`, monospaced digits | Multiples, install counts, version numbers |
| Body text | PingFang SC Regular / Light (Source Han Sans as substitute) | 15–17pt, line height 1.45 |
| Titles | PingFang SC Light; at large sizes use Ultralight for a "fine print" feel | Page title 34pt, question 44pt, tracking 0 |
| Eyebrow (engraving) | SF Pro Medium 10–11pt, all caps, tracking +2.2 | Reads like caseback engraving; non-Latin eyebrows take the same tracking |

Principle: **thin, never weak**. Set a title one size larger in a light weight before reaching for bold to shout. Nothing on the page is heavier than Medium.

## 3. Lines and Proportion

- Hairline: 0.5pt, `#151515` at 18% opacity. Primary dividers are full-width hairlines; secondary dividers are inset 20pt from the left.
- Corner radius: icons at 22% radius; all other controls 0–2pt, or a full capsule/circle. No 12–20pt "card radius."
- Grid: 24pt left and right margins; vertical rhythm in multiples of 8.
- Long-lug proportion: leave "more than you think is enough" whitespace above and below the title area. On a NOMOS dial, empty space is 70%.

## 4. Signature Components

1. **Growth Dial**: one ring of 60 minute ticks (multiples of 5 lengthened), with the logarithmic scale 1 / 10 / 100 / 1000 printed at the 10/12/2/4 o'clock positions.
   **Hour hand = previous day's value, minute hand = today's value**, both in blued steel; a small subdial at 6 o'clock shows the multiple.
   - Scale numeral height ≤ 12% of the dial radius (at 16%, "1000" collides with the 4 o'clock tick and the dial turns clumsy, like a wall clock).
   - The hands are needles, not blades: minute hand width ≤ 2% of the radius, hour hand ≤ 3%; tips end in a short taper.
   - **Dial inscription**: directly below the 12 o'clock numeral (at about 0.5R), print the product name in small, widely tracked capitals, the way a real watch prints its brand below 12. This is the single stroke that turns it from a "dashboard chart" into "a watch."
     Descriptive labels such as "Daily installs · log" move down into the subdial, beneath the multiple, so they never compete with the inscription.
   - **Hand clearance**: in a static screenshot, a hand covering type is a defect (an hour hand that hides a letter of the product name, for example). Hour hand length ≤ 0.40R, inscription placed beyond 0.5R, so the hour hand can never reach it;
     when the minute hand sweeps across the inscription, add a 1.5pt dial-colored stroke on both sides of the hand, so it "floats" above the printed layer like a real watch hand.
   - At most one large dial per page.
2. **Date Window**: a small thin-framed square window showing today's date. The inside of the window is Frosted Dial, with one 3pt red dot above and one below the window (not short dashes left and right, which read as hyphens: "- 25 -").
3. **Tick Series**: a time series is a row of evenly spaced vertical hairline ticks whose heights map to values (square-root scaling); the final tick is blued steel, thickened to 1.6pt.
   - At large size (detail page) it must span the full width, sit on a hairline baseline, carry the labels "14 days ago" and "Today" at either end, and place one red dot on top of the latest tick.
   - At small size (list rows) it takes no red dot. One dot per row puts 6 on a screen, and the red dot loses its meaning as "the one and only now."
4. **Caliber Sheet**: laid out like a movement specification sheet, with small gray labels in the left column, body text in the right column, and hairlines between rows.
5. **Caseback**: the page footer is a caseback: an outer hairline circle, the product's native-script name engraved clockwise along the upper arc, and its Latin name engraved along the lower arc **upright and readable** (on a real caseback, lower-arc lettering reads right side up).
   Letter spacing is weighted by glyph width (roughly 2 units for CJK, 1 unit for Latin), and the same content must never repeat. The version number appears exactly once, at the center, with one red dot above it. For the inner-ring texture, see the me page in §5.

## 5. Pages (a reference app)

- **boards**: eyebrow inscription plus Date Window at the top; a large light-weight title, "Today's Movers," with a subline carrying only the date and item count (no invented copy); the segmented control is a row of text with a short blue hand beneath the selected item.
  The Growth Dial takes first position (the entry with the largest multiple, about 240 in diameter, no longer filling the screen). Below the dial sit a three-column "hand readings" row (hour hand / minute hand / multiple) and a one-line reason.
  Everything else is a numbered list ranked by multiple: condensed-serif index / icon / name plus a one-line description / on the right, the multiple in **ink** plus a Tick Series. Multiples in the list are never blue: blue is reserved for the hands in first position.
- **detail**: the dial is the detail view, a large two-handed dial: the short (hour) hand points to the previous value, the long (minute) hand to the current value, and the subdial shows the multiple.
  Below it is the 14-day Tick Series, then a Caliber Sheet (why it's rising / what it is / release; the source already appears as an inscription at the right of the top bar and is not repeated), and finally a thin-framed blued-steel capsule, "Ask."
- **ask**: a large, light-weight question. **Whitespace must be designed**: a meaningless void one-third of a screen tall between the question and the suggestions is a failure.
  Instead, place a horizontal "minute ruler" (60 divisions, a long tick every 5) beneath the question as both divider and ritual, with the subtitle under the ruler; the suggestion list follows immediately, and the input bar is pinned to the bottom.
  The 3 suggestions use condensed-serif indices 01/02/03 with hairlines; the input bar is a thin-framed capsule, and the send button is a blued-steel circle.
  - The ruler alone can still leave a hole 1/4 of a screen tall, because all the content crowds the top and bottom edges. The rule: **the question group (question + ruler + subtitle) is vertically centered in the upper half**,
    held between two equally weighted flexible spacers, with the question enlarged to 44pt Ultralight, so the emptiness reads as "dial whitespace" rather than "unfinished layout."
- **me**: styled like a watch's "passport / warranty card": at the top, a square-cornered registration card with a hairline frame (eyebrow "Account" + "Sign in" in 24pt Light + a note on sign-in methods + a blued-steel circular arrow on the right).
  No full-width black capsule (the black capsule is the most template-flavored element an app can carry); settings rows are a Caliber Sheet; the footer is the Caseback.
  - The eyebrow and the large title never repeat the same word (an eyebrow reading "ME" above a title reading "Me" is noise): the eyebrow carries the brand inscription, the large title carries the page name.
  - The inner ring of the caseback uses **parallel ribbed bands** (Glashütte ribbing: alternating light and dark bands 4pt wide, tilted 20°, ≤ 5% opacity), not fine diagonal lines (which read as hatching or a restricted zone).
  - The upper arc of the caseback carries the native-script name, the lower arc only the Latin name, and the version number appears exactly once, at the center.

## 6. Revision Notes (for the next round)

- First → second revision: dial numerals reduced, hands thinned, dial inscription added; red dots held strictly to "≤ 3 per screen"; the void on the ask page replaced by the minute ruler; caseback lettering rearranged; the black capsule button removed.
- Second → third revision: hands clear the inscription (shortened hour hand + dial-colored stroke on the minute hand); the index "01 · Today's biggest mover" added above the home dial, bringing the dial into the list's numbering system;
  subtitles are always Regular, never Medium (Medium is reserved for list item names); the question group on the ask page vertically centered; duplication removed on the me page, and the caseback switched to ribbing.

## 7. Still Worth Refining After Sign-off (self-review of final screenshots)

- The caseback ribbing reads one step heavier on device than intended; in the next version, drop the dark bands to 3%.
- In SF Pro condensed Light, "×" looks too much like the letter x; switch to the × from the New York condensed serif, or shrink the × and raise it 1pt.
- The red dots above and below the Date Window "float" slightly; try seating them on the hairlines of the window frame's top and bottom edges.

## 8. Prohibited

- Stacked cards, shadows, gradients, frosted glass, emoji, colored tag capsules.
- The system default TabView floating glass bar (replace it with a flat bottom bar topped by a hairline).
- More than one accent-color area on a single screen.
- Bold large titles.
