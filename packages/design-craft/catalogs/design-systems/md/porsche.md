---
name: porsche-v2
version: "3"
source: "Measured Porsche Design System v4 tokens (designsystem.porsche.com/v4/tokens) + technical-data typography from porsche.com model pages + the My Porsche app + 911/Taycan instrument clusters"
appearance: dark-only
colors:
  canvas: "#010205"        # PDS dark canvas hsl(225 66.7% 1.2%): black with a trace of blue, not #000
  surface: "#19191B"       # PDS dark surface hsl(240 2% 10%)
  frosted: "rgba(107,107,112,0.23)"   # PDS frosted (dark)
  primary: "#FAFBFF"       # PDS dark primary
  contrast-high: "#F5F5F8 @ 67%"
  contrast-medium: "#F5F5F8 @ 56%"
  contrast-low: "#F5F5F8 @ 45%"
  contrast-lower: "#9C9CA0 @ 30%"   # hairlines, tick marks
  redline: "#D5001C"       # the tachometer redline; the only color in the entire app
type:
  wordmark: "SF Pro 13 · semibold · uppercase · tracking 0.42em · centered"
  display: "PingFang/SF 32 · regular · tracking -0.4"
  figure: "SF Pro Condensed 40 · regular · monospaced digits"   # the PDS font stack falls back from Porsche Next to Arial Narrow: narrow, not wide
  latin-display: "SF Pro Condensed · regular"          # Latin product names and all large figures
  heading: "17 · semibold"
  body: "15 · regular · line spacing +6"
  label: "12 · regular · contrast-medium"
radius: { xs: 2, sm: 4, lg: 8, xl: 12, full: 999 }
spacing: { gutter: 20, md: 16, lg: 32, xl: 48 }
---

# Porsche · Mobile Design Specification

## 1. Soul

Cover the crest and Porsche is still recognizable at a glance. That recognition comes not from red, but from four things:

1. **Black, white, and a single beam of red.** The page is the near-black of paintwork and an instrument panel at night, the type is cool white, and the only color is the redline band on the tachometer.
   The PDS dark theme is itself almost achromatic: color appears only where something must warn or must be seen.
2. **Technical-data typography.** The most memorable thing on any porsche.com model page is not the photography but the row of three large figures:
   "3,5 s 0–100 km/h | 478 kW | 296 km/h". Large, light numerals, a smaller unit, an even smaller caption, separated by vertical rules.
   We have no hero photography, so **the data is our car**: every product is written up the way a technical data sheet would be.
3. **Instruments.** The 911's five-dial cluster, the centered tachometer, the Sport Chrono stopwatch: the round dial is Porsche's most recognizable "component".
4. **The wordmark sets the grid.** Since the 2023 brand refresh, the wide-tracked uppercase wordmark has been the baseline of the layout: its size determines spacing and column width.
   Do the same with your own product name: centered, uppercase, extremely wide tracking, set at the top of every screen.

## 2. Structural Rules

- Everything is left-aligned; only the wordmark is centered. Left and right gutter 20.
- Separate sections with whitespace and a single contrast-lower hairline, not stacked card backgrounds. Use a card only when "this is an object" (a gauge, a data table).
- Small labels (section names, unit captions) are 12 in contrast-medium: no bold, no color.
- One protagonist per screen: Boards has the data sheet for today's No. 1, Detail has the tachometer, Ask has the large headline, Me has sign-in.

## 3. Color

- canvas #010205 is the base; surface #19191B is reserved for "objects" (gauges, input fields).
- Text uses four opacity levels of white (PDS contrast-high/medium/low/lower). Never use gray hex values.
- **Redline red #D5001C appears at most once per screen**, and only to mean "over-revving": today's bar, the tachometer's redline band and its needle.
- Primary button = white fill with black text (the PDS dark primary button), radius 4; secondary button = frosted fill with white text.

## 4. Typography

- PingFang SC for Chinese text, SF Pro monospaced for digits. Headlines are regular, not bold: Porsche Next is always light at large sizes.
- Figure notation: `489` large and regular, the `×` and the unit one size smaller, the caption below at 12. Keep thousands separators.

## 5. Signature Components

- **Wordmark bar**: your product name centered at the top in uppercase, 13 semibold, tracking 0.42em. It is the smallest yet steadiest element on the screen, and carries no decoration of any kind.
- **Instrument cluster (Boards protagonist)**: a translation of the 911's five-dial dash into three overlapping round gauges, large in the center and small on either side.
  The center gauge is today's No. 1. All three share one **logarithmic scale**: ×1, ×2, ×5, ×10, ×20, ×50, ×100, ×200, ×500,
  and **everything above ×100 is the redline** (only a needle that has truly passed 100× enters it, so red carries meaning rather than decoration).
  Dial = pure black face + 1pt cool-white bezel + an outer metal ring in surface; ticks are white, 2pt for major and 1pt for minor;
  the product name is centered beneath each gauge.
  **Geometry**:
  - The end-of-scale numerals on a 270° arc land at ±0.45r below the gauge center, so **the numeric readout must sit below those end numerals (y = +0.70r)**
    at a font size ≤ 0.34r; otherwise the readout collides with "1" and "500".
  - Total cluster width = large gauge + 2 × small gauge − 2 × overlap, with **overlap ≤ 22% of the small gauge's diameter**.
    Place no numerals on the overlapped side of a small gauge (the left gauge labels only 1, 10, and 100, visible on its left half; the right gauge mirrors this), or the large gauge will slice a "0" in half.
  - Add a 5pt isolation ring in canvas around the large gauge so that it "presses" onto the two small gauges, creating the front-to-back layering of a real dash.
  - The legend ("Growth · log scale", "— Redline = 100× and above") goes **above** the cluster as a header, and the No. 1 product's name sits directly beneath the cluster,
    with nothing allowed in between. A legend wedged between them separates the gauge from its owner.
- **Tachometer (Detail protagonist)**: the same face-and-bezel language as a single large gauge, with a scale running from 0 to the maximum in 7 major divisions and the final 15% as redline.
  **Scale numerals sit inside the ticks, ≥ 10pt away from them.** Numerals such as 25 and 30 that overlap the ticks or the red arc look like a factory reject.
  The needle is red, long, and slender, with a hub cap; the readout sits at +0.70r. **When a caption line follows the readout, shift the whole block up to +0.60r
  and keep the caption's bottom edge ≤ 0.85r**; otherwise a caption such as "Daily installs" lands on the bezel line.
  A needle sweeping across a scale numeral (for example, 489 covering "500") is how real instruments behave: keep it, and do not move the numerals.
  **Position every element inside a gauge from the gauge's own local center.** Treating the center of a GeometryReader as the gauge center can shift every scale numeral 57pt to the right,
  dropping "5" onto the hub and pushing "25" outside the bezel. Whenever you draw a gauge in a non-square container, first compute s = min(w,h), then draw in an s×s local coordinate space.
- **Technical data triptych**: three equal-width columns separated by vertical hairlines, with the figure (Condensed figure) on top and the caption (label) below.
  **The triptych must never repeat a number the gauge already shows** (for example, 31 at the gauge center, then 3 → 31 again in the triptych).
- **Starting-number roundel**: a solid white circle with a black numeral. **Only one per screen** (No. 1); every other rank uses 13 monospaced `04`, `05` in gray.
  (Six white circles become the brightest things on screen, pull attention away from the products, and read like to-do checkboxes.)
- **Vehicle data plate**: the data plate found on a Porsche door sill or in the engine bay: 2pt radius, a 0.5pt contrast-lower stroke,
  and small uppercase wide-tracked text set in rows inside. Use it for meta information such as "About / Version", in place of ordinary settings rows.
- **Trend bars**: thin bars (width ≤ 6pt, evenly spaced), gray bars in contrast-lower with today's bar in white; draw no axes.
  **Do not draw trend bars for an outlier series (maximum > 50 times the mean of the rest).** Such a series renders as a row of dots plus one red brick and looks like a rendering failure.
  Do not put mini trends in list rows: use two small figures, "start → today", which is cleaner and reads like a data sheet.
- **Taillight strip**: the light bar that spans the rear of the 911 and Taycan. A single 1.5pt red line with a 12% fade at each end and a 6pt soft glow in the same color.
  **Use it exactly once in the entire app**: on the top edge of the Ask input field, signaling "ignition ready". It is the only red on that screen, so it never competes with the gauges' red.
- **Tab bar**: three text-only items. The selected item is white with a short 2pt white line above it (the PDS tabs indicator); unselected items are contrast-low.
  No SF Symbols bubbles or person icons, which make the app look like any template.

## 6. Screens

- **boards**: wordmark → date row → **instrument cluster (top three)** → technical data triptych for No. 1 → underline-style category tabs
  → ranked list from No. 4 onward (`04` / icon 40 / name + one-line description / multiple on the right + start→today) → tab bar.
- **detail**: back + wordmark → icon + name + one-line description → tachometer (≤ 250pt, so that "Why it's rising" lands above the fold)
  → data triptych (growth / start / launch date) → Why it's rising / What it is → 14-day trend bars → two buttons at the bottom (frosted + white).
- **ask**: wordmark → three-line headline (40, large enough for the headline itself to become this screen's "car") → subtitle
  → three suggestions (rows numbered 01/02/03, each ≥ 76pt) → flexible space → taillight strip + input field.
  Avoid a dead-black gap between the suggestion list and the input field: a 130pt void leaves only typography and no object, and with the wordmark covered the brand becomes unrecognizable.
- **me**: wordmark → small "Account" label + large sign-in headline + explanatory text → **phone number field + white "Get code" button**
  (never repeat the headline's wording on the button, as in "Sign in" over "Sign in") → **technical data triptych: on today's board / categories / products researched**
  (a 170pt empty midsection is a failure; the triptych is this brand's signature, and the Me screen deserves a set of figures too) → settings rows
  → vehicle data plate at the bottom (about + version + footer, with no separate "About" row).

## 7. Don'ts

- No crest, no PORSCHE lettering, no gold, no gradients (the sole exception: the fade at each end of the taillight strip).
- No large pill buttons, no colored tags, no red/green gain-and-loss colors.
- No heavy bold headlines.
- Each number appears only once per screen; each product appears only once per screen.
- No multiplication sign other than "×"; every multiple is set as a Condensed figure + a × one size smaller.

## 8. Open Issues (for the Next Version)

- Only the dark appearance exists. Porsche's own website is black text on white, so a light version should be "white paintwork + black instruments": the dials stay black and do not invert.
- On the left gauge of the instrument cluster, the large gauge covers a corner of the redline band and leaves a short red segment exposed; a better approach is to draw each small gauge's redline only on its visible half.
- SF Pro Condensed is only an approximation of Porsche Next. If a font can be bundled, Latin text and numerals should switch to a narrow sans serif with the tracking retuned.
- How the cluster degrades (two gauges / one gauge) when a category tab has fewer than 3 top entries has not been designed.
- The Detail screen's "Add to watchlist" action is not backed by the sample data; it is a reasonable assumption about the interface. Name it after the actual feature when it is wired up.
