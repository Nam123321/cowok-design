# Marshall-inspired · Design Language v2 (Final)

> An independent design language study, inspired by the industrial design of Marshall speakers and amplifiers. It uses no Marshall wordmark, trademarks, official photography, or commercial font files.

## Soul
A black amplifier standing at the edge of the stage: pebble-grain black vinyl wraps the whole cabinet, a strip of brushed brass runs across the top, engraved with black capitals, and a row of knobs reads 0–10.
Cover the logo and you still know what it is, because **black vinyl + brass panel + engraved lettering + knobs + cream piping** are all present at once — but each appears only where it belongs.

## Lessons from the first revision
- **Brass is a panel, not paint.** The first pass coated buttons, labels, and panels in gold, and the result was a "black-and-gold luxury app." On a real amplifier, brass is only a narrow band across the cabinet.
  Rule: **one brass panel per screen, plus a few knobs.** Buttons become solid cream, or black with cream piping. Small labels become gray engraved text. Brass-colored text is reserved for one place only: the date in the page header.
- **Brushing must be fine and flat.** Strong light-and-dark banding reads as wood grain. Brass uses a low-contrast gradient, lighter at the top and darker at the bottom, plus ultra-fine (0.5pt) low-opacity brush lines.
- **Grille cloth must be dense.** A weave at 3pt pitch looks like a maze. Use a 2pt pitch on a black ground with a few warm-gray threads: pure black fabric from a distance, a visible weave only up close.
- **Small knobs are unreadable at 34pt** (×10 and ×11 look identical). Inline, use a "volume scale" instead: a 0–10 tick bar, filled with brass up to the current value. Knobs are large only (≥54pt).
- A large grille face must never sit half empty: content fills the speaker face, or the panel gets shorter.

## Lessons from the second revision
- **The screen is one machine, not a scrolling article.** Empty lower halves on the ask and me screens exposed "web-style stacking." Rule: non-list screens do not scroll.
  Use flexible layout so the speaker face (grille) or the nameplate absorbs the remaining height, with suggestions and input pinned to the bottom, like an amplifier's panel and base.
- **The scale should read as silkscreen, not noise.** Draw the inline volume scale with Canvas: a 1pt dark track + a solid brass line filled to the current value + 11 evenly spaced ticks (0/5/10 are longer),
  with engraved 0 and 10 at the left and right ends. Even spacing is a hard requirement.
- **The index moves into the label row.** "01 · GOOGLE PLAY" becomes gray engraved text above the name, no longer hanging beneath the icon.
- **The tab bar is the lower edge of the cabinet.** A thin cream piping line runs along its top (20% opacity). The selected item is bold cream with a short 2pt brass bar above it, like a channel indicator. No iOS-style dots.
- **Data needs coordinates.** Label the level bars underneath with "14 days ago / Today"; the bar for today is brass.
- Use even fewer brass dots on the grille cloth: gold thread in old fabric, not sequins.

## Color
| token | hex | Usage |
|---|---|---|
| tolex | #0F0E0D | Background: warm black vinyl (not #000), with a fine grain overlay |
| tolex-hi | #1A1816 | Surface: raised vinyl, input fields |
| cream | #EDE5D3 | Text and piping: cream white |
| ash | #8A8377 | Secondary text, ticks, labels |
| brass | #C6A867 | Accent: brushed brass (panel, knobs, scale fill) |
| engrave | #17130C | Engraved lettering on brass |
| jewel | #D2402A | Ruby indicator light; at most one per screen |

## Materials
- **Black vinyl grain**: random 1px dots over the base color (light 3.5% / dark 45%); reads as a solid color from a distance.
- **Brushed brass**: a gentle vertical gradient #DCC48E → #C6A867 → #A88A4C + 0.5pt horizontal brush lines (opacity ≤6%); a 1px highlight on the top edge, a 1px dark line on the bottom edge, and a drop shadow.
- **Cream piping**: a 1.2pt thin cream line, stroked as an inset rounded frame. Used only on the "speaker face" (the grille area).
- **Grille cloth**: a 2pt-pitch weave, warm-gray threads on a black ground, with an occasional brass-colored dot.

## Typography
- Chinese: PingFang SC. Heavy for titles, Regular for body. No light weights.
- Latin engraved lettering: system Sans `.width(.condensed)` Bold, all caps, tracking +1.5~2. Used only on panels and small labels.
- Numerals: system Sans Black `.width(.compressed)`, for multipliers and readouts — this is the "loudness."
- Open-source alternatives: Oswald / Barlow Condensed (engraved lettering, numerals), Noto Sans SC (Chinese).

## Signature Components
1. **Control panel**: a strip of brushed brass with black engraved lettering (a small uppercase English caption + a primary label). One per screen, carrying navigation or key readouts.
2. **Knob**: a knurled brass skirt + a domed cap + a black pointer, with 0–10 around the outer ring. Multipliers map logarithmically (×1 = 0, ×1000 = 10). Large only.
3. **Volume scale**: 11 ticks + 0 / 10 at the two ends, filled with brass up to the current value. Used in list rows.
4. **Input jack**: a hex nut + a brass ring + a black center. Leads each "suggestion" row.
5. **Indicator light**: a ruby with a glow, meaning "online."
6. **Cream button**: solid cream, black text, 6pt corner radius (like the cream switch caps on an amplifier). The secondary button is black with cream piping.

## Layout
- 20pt margins. Separation comes from 1pt hairlines in #2A2622. No card grids.
- Page header: small brass date → extra-heavy cream title. Section labels use gray engraved text (a primary label + an uppercase English caption).

## Four Screens
- boards: page header (brass date + ruby ON) → brass channel panel (5 categories, engraved CH1–CH5) → the "Loudest Today" grille speaker face (×489 + a large 0–10 knob) → list rows: icon / engraved "01 · GOOGLE PLAY" label / product name + a large multiplier on the right / one-line summary / why it is rising / silkscreen volume scale + start and end readouts.
- detail: back → extra-heavy product name + one-line summary → brass three-knob panel (Yesterday / Today / Multiplier) → 14-day segmented level bars (the last bar is brass, with "14 days ago / Today" coordinates) → why it is rising / what it is → listing info → cream button pinned to the bottom.
- ask: does not scroll. The grille speaker face flexes to fill the upper half of the screen (ruby + title inside, with an engraved readout such as "3000+ PRODUCTS INDEXED" at the bottom) → three jack suggestions → black vinyl input bar + round brass send button → tab bar.
- me: does not scroll. Brass nameplate (a screw in each of the four corners) → STANDBY indicator light + sign-in (cream button) → settings rows → flexible spacer → engraved footer text pinned to the bottom.

## Open Issues from the Latest Visual Review (Start Here Next Round)
- The middle of the grille speaker face on ask feels empty. Either place a very small cream nameplate at the center of the panel (the app name, not any brand wordmark), or move the three jack suggestions onto the lower edge of the grille to make it a true "front panel."
- On me, about 1/6 of the screen is still blank between the settings rows and the footer. Make the nameplate taller and add a line of back-panel-style specs (for example, "24 ITEMS / TODAY · 6 SOURCES").
- On detail, the base of the bottom cream button covers the last row, the listing info. The bottom padding of the scrolling content must be ≥ the height of the button base.
- A longer category name in the channel panel can get squeezed when selected. In production, let the panel scroll horizontally or use a shorter label.
