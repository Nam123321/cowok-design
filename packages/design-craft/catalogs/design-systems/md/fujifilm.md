---
version: v3.1
name: Fujifilm (inspired) — Film Simulation
description: "Independent design-language study inspired by Fujifilm: the app as a camera plus its roll of film. Warm print-white paper like a film box interior, a matte-black camera top plate with engraved expanded lettering, dial scales with a red index mark, frame numbers like a negative's rebate, and Fuji-box green as the one structural colour."
inspired_by: Fujifilm (X-series cameras, film packaging, instax) — study only; no logo, no official photography, no font files, no film-stock trademarks in UI
colors:
  paper: "#F4F2EC"
  paper-2: "#EAE7DF"
  ink: "#121212"
  ink-2: "#4A4A47"
  ink-3: "#8A8883"
  hairline: "#D6D2C8"
  body: "#161616"
  body-2: "#232323"
  engraving: "#F2F2EE"
  silver: "#BDBDB6"
  green: "#00995A"
  red: "#E5002D"
typography:
  masthead: { fontFamily: PingFang SC, fontSize: 28px, fontWeight: 600 }
  engraving: { fontFamily: SF Pro Expanded, fontSize: 11px, fontWeight: 600, letterSpacing: 1.2px, case: upper }
  frame-code: { fontFamily: SF Mono, fontSize: 11px, fontWeight: 600 }
  name: { fontFamily: PingFang SC / SF Pro, fontSize: 17px, fontWeight: 600 }
  body: { fontFamily: PingFang SC, fontSize: 14px, fontWeight: 400, lineHeight: 1.5 }
  figure-xl: { fontFamily: SF Pro Expanded, fontSize: 64px, fontWeight: 600 }
  figure: { fontFamily: SF Pro Expanded, fontSize: 20px, fontWeight: 600 }
rounded:
  plate: 14px
  icon: 10px
  control: 999px
spacing:
  margin: 20px
  row: 16px
---

# Fujifilm (inspired) — Film Simulation · v3.1

Units: iOS pt. Reference device: iPhone 17 Pro (402 × 874). Light appearance only — paper is the protagonist, and black appears solely in the role of the camera's top plate.

## 1. What Stays Recognizable with the Logo Covered

The soul of Fujifilm is not its logo. It is three materials layered together:

1. **The camera body**: a matte-black top plate, silver metal, knurled edges, engraved lettering. The shutter, ISO, and exposure-compensation dials carry **wide, monospaced numerals engraved in white**, plus a single **red or white index mark**. It makes you want to reach out and turn it.
2. **The film**: the **green** of the film box (that vivid printing-ink green), the **frame numbers** along the edge of the film base (12 · 12A · 13), the DX barcode, the sprocket holes. A roll of 24 exposures, or 36 — the unit "EXP" is an aesthetic in itself.
3. **The print and the data sheet**: the warm white border of instax paper, the characteristic curves and spec tables in a film's technical leaflet — an engineer's honesty.

Translated to an app with no photographs, only text and numbers: **paper is the ground, the black top plate carries the "dial", green is strictly structural (focus, current, confirm), and red appears exactly once (the index mark).**

## 2. Color

| token | hex | Usage |
|---|---|---|
| paper | #F4F2EC | Global background; warm white, like the border of photo paper |
| paper-2 | #EAE7DF | Secondary surface |
| ink / ink-2 / ink-3 | #121212 / #4A4A47 / #8A8883 | Three levels of text |
| hairline | #D6D2C8 | 0.5pt dividers |
| body / body-2 | #161616 / #232323 | Top plate, data panel |
| engraving | #F2F2EE | Engraved lettering on the top plate |
| silver | #BDBDB6 | Metal details, tick marks |
| green | #00995A | Focus brackets, current item, the "today" bar |
| red | #E5002D | Dial index mark ▲; at most one per screen |

Prohibited: gradient backgrounds, glass effects, colored shadows, a third accent color.

## 3. Type

- All Chinese text is set in PingFang SC (system).
- Latin labels = **SF Pro Expanded, uppercase, tracking +1.2**: this is "lettering engraved on the body". Open-source alternatives: Archivo Expanded / Space Grotesk.
- Frame numbers and spec-sheet figures = SF Mono (open-source alternatives: IBM Plex Mono / JetBrains Mono).
- Large figures (×489) = SF Pro Expanded Semibold with monospaced digits (monospacedDigit).
- No font files are bundled.

## 4. Signature Components

1. **Top Plate**: a block in body color with a 14 corner radius, containing only engraved lettering and dials. A 6pt knurled band runs along the top (1pt vertical lines, 2pt spacing, silver 30%).
2. **Dial Scale**: category switching is not a pill tab bar but an unrolled dial — labels above, tick marks below, the current item in white with a red ▲ index mark beneath it.
3. **Frame Code**: list items are not numbered 1, 2, 3; they use `01A`, `02A`, … (SF Mono, green).
4. **AF Brackets**: four L-shaped corner marks, 1.5pt green. Reserved for "the single most important item right now" (the first entry in a ranking, the detail header) to signal "in focus".
5. **Histogram**: every time series is drawn as a bar histogram. Bars are ink (on paper) or engraving (on the top plate); **the last bar (today) is green**.
6. **Spec Sheet**: detail-page data uses the table from a film's technical leaflet: labels on the left in small uppercase Expanded, values on the right in Mono, hairlines between rows.
7. **Rebate**: a thin black band at the bottom of the page with sprocket holes and small type (frame number, product name), like the edge of a negative.
8. **Shutter**: the send button is a pair of concentric circles: a silver outer ring and a body-color core.

## 5. Page Skeletons (v1 draft; superseded by the revisions in §7–§9)

- **boards**: a masthead with the app title, and `24 EXP` on the right; one top plate holding the engraved date and the category dial; a frame list below, with AF brackets around the first entry.
- **detail**: back button + frame code; icon and product name inside AF brackets; a black data panel (large multiplier + histogram); WHY / WHAT sections; spec sheet; bottom actions.
- **ask**: a three-line headline; three suggestions as numbered cards; a bottom input bar + shutter button.
- **me**: a top plate as the sign-in card; a menu list styled like a camera's settings menu; a rebate at the bottom of the page.

## 6. Compliance

This is an independent study. It does not use the Fujifilm logo, official photography, film-stock names (PROVIA and the like), or any commercial font files.

## 7. First-Build Review → v2 Rules (revise the spec before the code)

The verdict after looking at the four first-build screens: **it reads as a "beige background + black cards" finance template; the Fujifilm character lives only in the details.** Specifically:

1. Too much black. A top plate and a black pill tab bar share the same screen, and black swallows the visual center of gravity. The most recognizable thing about Fujifilm is the **green of the film box**, yet green appeared only in 10pt small type.
2. During flat periods, the list histogram rendered as a string of 1.5pt squares that looked like a dashed line or a broken image.
3. The first entry's title wrapped with an orphaned word; the frame code 01A occupied its own column, wasting 40pt of width and colliding with the AF brackets.
4. Every dial label sat above an identical set of five ticks — less a dial than a decorative border.
5. The detail-page spec sheet repeated what the data panel had already said (3 / 31 / daily installs); Chinese text set in Mono lost its tracking (a localized release-date string, for example).
6. Ask was the standard AI template (large headline + three white cards + input field) with the lower-middle 40% of the screen empty; the lower half of Me was blank, leaving the rebate floating in mid-air.

v2 rules:

- **Material quota (per screen)**: at most **one solid green surface** (the film box face) + **one solid black surface** (the camera body / rebate). Everything else is paper and ink. The tab bar is no longer a black pill; it becomes paper with a hairline on top and a red ▲ beneath the current item (a continuation of the dial index mark). Red still appears only once per screen: when the tab bar ▲ and the dial ▲ would share a screen, the dial wins and the tab bar switches to a short ink dash.
- **Box Face** (new component): a solid green surface with a 4 corner radius (the hard edge of a paper carton, not the generous radius of an app card) and white engraved lettering. The spec sits top-left (`24 EXP`); the large type sits bottom-right. Used for the boards masthead and the me sign-in card.
- **The dial scale becomes a continuous rule**: a fine tick every 6pt across the full width (4pt tall), a long tick (9pt) directly beneath each label; the current item's long tick turns ink with a red ▲ below. The rule is drawn in ink on paper and no longer sits inside the black top plate.
- **Histogram**: normalize with `log(1+v)` and add a hairline baseline at the bottom; minimum bar height is 1pt. Flat periods read as a low texture hugging the baseline, not as a dashed line.
- **List frame rows**: the frame code moves to the caption line above the product name (rebate-style small type such as `01A · GOOGLE PLAY`); icon 48 / corner radius 11; the four AF bracket corners sit 10pt from the content, symmetrically.
- **Chinese text never goes into Mono.** The spec sheet carries only what the data panel does not (source, release date, observation window, date of peak).
- **Ask**: suggestions become an "analog menu" — no cards, hairline-separated rows, a 10×14 color block on the left (green / ink / silver, like the color code on the side of a film box), and a red ▶ on the first row to mark the current selection. The input bar as a whole is one black top plate (knurl + input + shutter button); this is the screen's solid black surface. The screen's solid green surface = the "3,000+" spec stamp.
- **Me**: the sign-in card = a box face (green). Add a "this roll" frame counter: for issue No.24, 24 small frames laid out as a strip of film, the last frame green. The rebate sits directly above the tab bar and closes the page.

## 8. Second-Build Review → v3 Rules

What held up: **the moment the green box face appears, the design is recognizably Fujifilm even with the logo covered.** The ×10 inside green AF brackets on the detail page's black EVF data panel is the best single image in the set. The paper tab bar brings black down to one surface per screen, and the breathing room is right.

Hard criticism:

1. The middle of the box face is a large empty field of green, like an ordinary hero card. The tagline was invented copy; it does not exist in the product data.
2. With log scaling, the list histogram looks like a barcode: bar width varies with the number of data points (an item with only 6 points gets bars so thick they become black blocks), and pure ink is too heavy.
3. The detail page's bottom CTA is clipped by scrolling into a sliver of green that looks like a bug; the knurling at the top of the EVF panel is cut off by the corner radius, like a torn edge.
4. Ask's empty space falls between the list and the input field — the wrong place, so the layout looks unfinished. The color blocks on the left have no clear meaning, and the red ▶ falls outside the page margin.
5. Me's "this roll" strip of 24 dark blocks looks like a battery indicator; the lower half of the screen is still empty, and the two film elements — rebate and roll counter — talk past each other.

v3 rules:

- **Use only product data and interface labels.** No marketing taglines; no meaningless decorative English (remove `1 ACCOUNT`). Engraved English lettering serves only as labels (SOURCE / WINDOW / INPUT) and carries no information.
- **Box Face layout**: the masthead on the left (white, Bold 30) + the date; on the right, one **large spec numeral** (`24`, Expanded Bold 46) with `EXP` engraved beneath — like the exposure count on the front of a film box. A double white rule along the bottom. Height tightens to the content; no empty green.
- **List histogram**: fixed bar width 3pt, spacing 1.5pt, right-aligned; bars in ink-3, today in green. Keep the log scale (so flat periods retain texture), but step the color down one level so it no longer competes with the title.
- **Knurling belongs only to objects you can operate**: the black panel that holds the input bar and shutter. The EVF data panel gets no knurling; it takes an inner stroke of 0.5pt silver 20% plus small EVF type in the four corners (metric top-left, range top-right, −13 bottom-left, today bottom-right).
- **The detail-page CTA is pinned to the bottom**: a tray of paper with a hairline on top, holding a green box-face button — this screen's solid green surface.
- **Ask's white space is "poster white space"**: the headline is pushed to the top, the suggestion list sinks to just above the input panel, and the space between belongs to the headline. The left-hand markers become **film box end labels**: 18×24 color blocks with a 2 corner radius (green / ink / silver) containing a white Mono index number. The current item's red ▶ sits inside the page margin.
- **Contact Strip on Me** (new component, replacing v2's roll counter and rebate): a full-width black strip of film with sprocket holes top and bottom and, in between, negative frames 17–24 (dark gray frames + rebate frame numbers 17 · 17A … 24). **Frame 24 (today) is solid green and labeled "Today"**; the rebate imprint reads `App Name · Publisher`. It sits above the tab bar to close the page, and it is this screen's only solid black surface.

## 9. Third-Build Review → v3.1 (the final cut before sign-off)

What held up: the masthead box face — app title + large 24 EXP + double white rule — looks like a real film box. With fixed bar widths, the list histogram recedes into a quiet texture, and the multiplier and product name take the lead. The inner stroke makes the EVF panel read as a viewfinder display, not a card. Ask's poster white space belongs to the headline, and the box end labels give the three options the object quality of film stocks. Me's negative strip turns "one roll a day" into a picture for the first time.

Hard criticism:

1. The middle of Me still has roughly 1/4 of the screen empty; the 8 negative frames are nearly square, unlike the 3:2 landscape format of 35mm.
2. App icons with white backgrounds have no boundary on the warm white paper and look like missing images.

v3.1 rules:

- **Negative frames must be 3:2 landscape.** Me's contact strip holds only the 4 most recent frames (frames 21–24), each about 80×53, with frame numbers printed on the rebate above each frame; frame 24 is solid green and labeled "Today". Better fewer frames than frames squeezed into squares.
- **Me's vertical rhythm**: title → box face (sign-in) → settings list → flexible space → contact strip. The flexible space must not exceed 1/6 of the screen; any excess goes to the box face and to the list's row height (row height 54).
- **Every app icon takes a 0.5pt hairline stroke** (ink 12%) so that white-background icons do not dissolve into the paper.
- After the re-shoot, Me's flexible space takes up about 1/6 of the screen — exactly at the limit. If it needs tightening further: extend the contact strip to 5 frames, or add one line of small type below the settings list reading "This roll No.24 · Nov 25". Do not invent content to fill space.

## 10. Quick Reference (for the next person to use this spec)

- Paper is the ground; black is the camera body (at most one surface per screen); green is the film box (at most one surface per screen); red is the index mark (at most one per screen).
- Four signature moves: **box-face masthead / dial rule + red ▲ / green AF brackets / negative frame codes**. Give two or three of them the lead on each screen and the result is Fujifilm. When all four share a screen (the boards home), frame codes drop to 10pt small type and AF brackets wrap only the first entry — otherwise it becomes cosplay.
- Numerals use SF Pro Expanded (the engraved feel); Chinese text is always PingFang and never goes into Mono.
- No invented copy, no photographs, no film-stock names, no logo.
