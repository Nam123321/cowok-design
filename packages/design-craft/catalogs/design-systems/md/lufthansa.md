# Lufthansa · Mobile Design Specification (lufthansa-v2)

> An independent design-language study, inspired by Lufthansa. It reproduces no commercial font files, official photography, or logo (the crane); it describes only type families and their system or open-source substitutes.
> Version: v3.1 (final; revised over two rounds of build review)

## 0. Soul

**A deep-blue tail, a white fuselage, one yellow signal.** Ever since the 1962 system by Otl Aicher and the Ulm School of Design, Lufthansa has been German functionalism in airline form:
a strict grid, sans-serif type, a circular emblem, blue and yellow. The 2018 redesign deepened the blue to a near-midnight Lufthansa Blue and demoted yellow from primary color to "signal."
Treat the app as an airport departure system: every item is a flight on the climb, its data is a flight track, and its detail page is a boarding pass.

Five things that still read as Lufthansa with the logo covered:

1. **Midnight blue + pure white.** Large fields of blue act as the tail, white as the fuselage.
2. **The ring-in-circle emblem**: a solid circle with one fine inner ring. This is Lufthansa's strongest geometric memory. We borrow the geometry only, never the crane: the center holds a single character (the app's monogram) or a numeral.
3. **Yellow appears once**: one instance per screen, like the yellow sign at a gate.
4. **Large, slender Latin numerals**: the Thin/Light weights of the Head family set big numbers that are elegant rather than loud.
5. **Aviation wayfinding**: the fixed-width columns of a departure board, the fields of a boarding pass, the route from A to B.

## 1. Color

| Token | Hex | Usage |
|---|---|---|
| `blue` | `#05164D` | Tail band, heading text, primary button, chart lines |
| `paper` | `#FFFFFF` | Fuselage white: page body, cards |
| `mist` | `#F2F3F6` | Apron gray: page background beneath white cards, input fields |
| `slate` | `#5D6789` | Secondary text (a blue-tinted gray) |
| `hair` | `#DCDFE7` | Hairlines |
| `yellow` | `#FFAD00` | The sole signal: one instance per screen |

- **v2 · No gradients, no gloss.** A membership card with a blue gradient and a stroke instantly reads as a credit-card template. Lufthansa's blue is a flat coat of paint.
- **v2 · No shadows.** White cards sit on a `mist` background and separate by color difference alone, or by a 0.5pt `hair` stroke. A heavy shadow reads as a generic iOS card.

## 2. Typography

- Brand families: Lufthansa Head / Lufthansa Text (proprietary, in use since 2018, not bundled).
- iOS substitutes: SF Pro (Latin, numerals) + PingFang SC (Chinese). Open-source substitutes: Inter + Source Han Sans / Noto Sans SC.
- **v2 · Thin/Light is for Latin numerals only.** A CJK headline set at 38pt light looks washed out, like placeholder text. The rule: Thin/Light at ≥ 40pt is reserved for numerals and `×`;
  CJK headings use `.regular` (28–32pt) or `.medium`; body is `.regular` 15–16; field labels are 11pt `.medium` with +0.6 tracking.
- All numerals are monospaced (`monospacedDigit`) and align into columns in tables.

## 3. Grid

- Horizontal margins 20pt; 8pt base grid.
- Corner radius: cards 12pt, buttons 6pt (a Lufthansa button is a restrained rectangle with small radii, not a capsule).
- **v2 · Every text block inside a VStack gets `frame(maxWidth: .infinity, alignment: .leading)`.** Body copy on the detail page that doesn't fill the width gets centered, landing 6pt off the left edge of the fields above it.
- **v2 · No dead space.** Any gap > 64pt must be deliberate. Empty stretches of 270pt in the middle of the Ask page, or 250pt on the Me page, must be replaced with something informative.
- **v3 · The blue band extends itself into the status bar; never use a fixed-height blue background for the whole page.** A 400pt blue page background placed behind the status bar leaves the departure-board header and row 01
  sitting on blue, where the deep-blue text simply disappears. The rule: the tail band's `.background` is a `TailBand`. Use GeometryReader to draw the blue and the oversized emblem 140pt taller, then shift the whole layer with `offset(y: -140)`,
  and apply `clipped()` on that layer only. Do not apply `.clipped()` to the tail band's content itself, or the emblem is sliced in a hard line along the bottom edge of the status bar.
  The same holds inside a ScrollView (both the home page and the detail page extend this way).
- **v3 · The detail page tells the whole story in one screen.** The second line of the "What it is" section must not be covered by the bottom button bar. The boarding-pass stub is 1 row × 3 columns, the altitude chart is 52pt tall, and text cards have 14pt inner padding;
  the last word of the body copy must be visible on the first screen.
- **v3.1 · Every icon gets a 0.5pt `hair` stroke.** A white-background app icon has no edge on white paper; without the stroke, rows 01 and 05 of the departure board look like their images failed to load.
- **v3.1 · A breathing space of ≤ 80pt is allowed above the input field.** On the Ask page, the gap after the suggestions and before the input field is a deliberate "distance from the counter." Do not fill it with more information.
- **v2 · Say each thing once.** The home page must not restate the "Why it's climbing" copy in a headline card, and a detail field must not repeat its own label in its value (a "Listed" field that reads "Listed: listed July 2026").

## 4. Signature Components

1. **Roundel**: a solid circle + a 1pt fine ring inset by 7%. The brand row uses the white-ring version (on blue) with the app's monogram at the center. Never draw the crane or any bird form.
2. **Tail graphic**: a cropped emblem outline, ~260pt in diameter (white at 8% opacity), in the top-right corner of the tail band. It makes the blue band read as a tail rather than just a block of color.
3. **Departure board**: fixed-width columns `Flight 02 | Icon | Item name + subtitle | From→To / Climb`. All 6 flights use the same row; there is no separate "headline card."
   Row height is uniform. The right column is 76pt, right-aligned: the multiplier (Light 22) on top, `3 → 31` in small type below.
4. **Status plate**: on the departure board, the multiplier of the fastest-climbing flight (×489) sits in a yellow plate. This is the only yellow on the home page.
5. **Boarding pass**: `3 → 31` reads like `FRA → JFK`, with a dotted route line + a small airplane between them; a tear line (semicircular notches on both sides, filled with the page background `mist`) + a 1 row × 3 column stub
   (Metric / Source / Listed). **v3**: add a header strip across the top of the pass: a small roundel + "App title · Boarding pass" + "Flight 01 / 06" on the right, separated by a 0.5pt line.
   The header is what makes it a real boarding pass rather than "two numbers in a white card." The flight number therefore appears only in the header; the top of the tail band keeps only the Back control.
6. **Altitude chart**: a thin line + a very faint area fill, standing on a 1pt blue runway baseline; the endpoint is a solid dot.
7. **Departure tiles**: **v3** small tiles on the Me page: icon 36 + name 13 semibold + multiplier 12, on `mist` with an 8pt radius, replacing a row of 6 bare icons.
   **v3.1** laid out as 2 columns × 3 rows: at 3 columns, longer names are truncated with an ellipsis and shrunk to a smaller size by minimumScaleFactor. Names are never truncated and never scaled down.

## 5. Pages

- **boards**: tail band (roundel brand row "Monogram · App title · Issue 24" / date / a Thin 96 "6" + beside its baseline, regular 22 "items on the climb" and "Fastest flight: Item name ×489" /
  segmented control, selected state marked by a white 2pt underline; cropped oversized emblem at top right) → departure board, 6 rows (×489 in the yellow status plate) → Tab bar.
- **detail**: page background `mist`; tail band (Back + icon 56 + name regular 28 + subtitle) → white boarding pass overlapping the bottom edge of the blue band (multiplier = yellow plate) → altitude chart → Why it's climbing / What it is → bottom primary button (blue) + secondary button (outlined).
- **ask**: the tail band holds the question (regular 32) + an info strip (3000+ profiles / 6 flights today / Issue 24, Thin numerals + vertical hairlines) → gate suggestions (A1 yellow, the rest blue;
  **v3** row height ≥ 76pt, gate square 44pt, so the suggestions absorb what would otherwise be 120pt of empty space mid-page) → input field.
- **me**: white background; "Me" + a flat blue membership card (cropped emblem watermark, field-style information) → yellow sign-in button → list → "Today's departures · 6 flights" 2×3 tiles → footer.
  The status bar follows the page's top color: the three pages topped by the blue band use `.preferredColorScheme(.dark)` (white status bar), and the white-topped Me page uses `.light`. Every color is specified explicitly; nothing depends on system colors.

## 6. Don'ts

- Don't draw the crane or any bird-shaped mark, and don't use official photography, aircraft photos, or route-map imagery. "Aviation" is expressed only through information structure (departure board / boarding pass / flight track) and geometry (the ring in a circle).
- Don't use gradients, glass, shadows, capsule buttons, or neon. Don't introduce a second accent color.
- Yellow appears once per screen: home = the status plate of the fastest flight; detail = the multiplier on the boarding pass; ask = gate A1; me = the sign-in button.
- Don't set CJK text in Thin/Light. Don't set large Latin numerals in Bold/Heavy.
- The small airplane SF Symbol appears exactly once in the entire app, on the boarding-pass route line. It is never a decorative icon.
