# Omega v2 · Deep-Sea Lacquer and the Tachymeter Bezel — Mobile Design Specification (v3)

> An independent design-language study inspired by Omega: the deep-sea gradient lacquer of the Seamaster Planet Ocean Ultra Deep, the laser-engraved waves of the Diver 300M, and the Speedmaster's tachymeter bezel and red-tipped chronograph seconds hand.
> It uses no Omega Ω logo, wordmark, Seahorse emblem, official photography, or commercial font files, and the brand name never appears in the interface. Only font families are described, along with their iOS system and open-source alternatives.
> Target medium: an app with no hero imagery — only text (Latin and CJK) and data feeds. Reference sample: a four-screen ranking app (boards / detail / ask / me).
> This document evolved through three rounds of "on-device screenshot → harsh critique → revise the spec first → redraw." Every rule tagged "v2" or "v3" answers a problem actually seen on a device.

## 0. Soul

**A chronograph with a deep-sea gradient lacquer dial: the edges sink to near-black while the center glows deep blue; a non-linear tachymeter bezel precisely "measures" every number; and the entire screen carries exactly one red needle tip.**

Three things you would recognize at a glance with the logo covered:
1. **Ultra Deep lacquer** — not a flat navy fill, but a radial gradient that grows darker toward the edges, plus an ultra-fine layer of radial sunray brushing.
2. **The bezel arc** — a section of the bezel seen from directly above the watch: a black ceramic band, Futura scale numerals rotated along the radius, and precision ticks on the inner side. On boards it is a **tachymeter bezel** (a logarithmic scale measuring growth multiples); on ask it is a **dive bezel** (a lume triangle at minute 0). One geometry, repeated across screens, becomes the family signature.
3. **A single point of red** — the red tip of the Speedmaster's chronograph seconds hand. One focal red per screen plus the red DON dot in the navigation, used only as "needle tip, triangle, dot" — never as a fill.

## 1. Color

| Role | Hex | Usage |
|---|---|---|
| Base · Abyss | `#050C17` | Screen edges, tab bar background, input field background |
| Surface · Lacquer Blue | `#0E2744` | Bright zone of the lacquer, bright end of the certificate card (always the bright end of a gradient, never a flat fill on its own) |
| Text · Enamel White | `#ECEFF2` | Titles, scale numerals, primary data |
| Secondary · Ceramic Steel Gray | `#7E93AA` | Secondary text, units, minor ticks, leader lines; 28% opacity when used as a hairline |
| Accent · Chrono Red | `#C8102E` | Needle tips, the fastest-item marker, the signature's starting point, the dot on the send button, the tab DON dot |

Auxiliary colors (outside the core palette): Ceramic Black `#03070E` (bezel band); Lume `#D8F0E2` (lume triangle, today's data bar, leader-line endpoints — simulating Super-LumiNova); polished steel gradient `#E9EDF1 → #8C9AA8 → #F4F6F8`.

Rules:
- The background is always lacquer: `RadialGradient(#123459 → #0A1C33 → #050C17)`, with the bright center at 30% from the top of the screen and a radius of roughly 520pt.
- Red: one focal point per screen, plus the tab DON dot. Never as a fill, never as text, never as a button background.
- Enamel White is never pure white; secondary information is always steel gray, never translucent white.

## 2. Materials

- **Sunray brushing**: 180 radial lines at 0.5pt, centered on the bright center, alternating between 4% and 1.8% opacity, **starting at a radius ≥ 56pt and fading out along their length**. (v2: in v1 the lines converged into a white dot at the bright center that looked like a dead pixel.)
- **Ceramic bezel**: a `#03070E` band 30pt wide, with an outer knife edge of 0.5pt white at 26% and an inner knife edge of 0.5pt white at 18%; numerals in Enamel White.
- **Wave dial**: Seamaster-style laser-engraved horizontal waves — one 1pt sine line every 7pt (amplitude 3pt, period roughly 138pt, phase +0.9 per row), white at 5%. Applied to "one surface" only: the certificate card, the dial area below the ask bezel arc, and the center of the caseback. Never across the full screen.
- **Azurage**: 9 concentric fine rings inside each subdial, white at 4%.
- **Steel**: polished steel is reserved for the send button, the applied indices, and the date window frame.
- No glassmorphism, no colored shadows, no stacks of large-radius cards. Hierarchy comes only from "lacquer light and dark + hairlines + bands."

## 3. Typography

- **Latin / numerals**: Futura (Omega's brand typeface, Omega CT, is modeled on Futura; iOS ships `Futura-Medium` and `Futura-CondensedMedium`).
  - Large numerals (multiples, serial numbers): Futura Medium.
  - Bezel numerals, eyebrows, and small numerals in lists: Futura Condensed Medium; eyebrows are all caps with +1.8pt tracking.
  - Open-source alternatives: Jost / League Spartan (Futura lineage); Barlow Condensed for the condensed cut.
- **CJK**: PingFang SC (open-source alternative: Source Han Sans). **Display-size headlines use Regular** (v2: Medium looked heavy and clumsy on the dark ground, instantly reading as a generic app); list titles Medium; body Regular; secondary text Light. No negative tracking on CJK text; headlines get +1pt.
- The "×" is 40% smaller than the numerals and raised 22% above the baseline, like a unit engraved on a dial.
- Displayed data never repeats a word: for example, `born = "Released July 2026"` appears as "July 2026" when placed in the "Released" row (the underlying data is left unchanged).

## 4. Proportion and Layout

- 24pt left and right margins; 8pt vertical rhythm; the bezel arc and dial may bleed to full width.
- **One dial-level anchor per screen** (bezel arc / chrono dial / caseback); everything else is a hairline list.
- Ticks: major ticks 1pt × 9pt, minor ticks 0.5pt × 4.5pt.
- Corner radius: app icons 22%; cards 0 (in the world of dials, rectangles are sharp); the capsule shape is reserved for the input field.
- **The 874pt budget** (v3): on iPhone 17 Pro, the first screen of every page must fit; backgrounds of small elements must use `ignoresSafeAreaEdges: []`. (In v2 the me page overflowed, and the date window's gradient background extended all the way into the status bar, becoming a gray column.)
- **The clearance rule** (v2): no line — hand, leader line, tick, or data bar — may ever cross text, and text keeps 8pt of clear space on all sides. (In v1, the hand crossed the caption and the data bars sat on top of labels — the most direct source of the "AI template" look.)

## 5. Signature Components

1. **Bezel Arc** — v1's "semicircle + center needle" looked like a car dashboard; from v2 onward it is a top-down view of a bezel:
   - The circle's center sits far below; radius = 1.3 × screen width. The arc bleeds to full width, and its ends drop only about 40pt.
   - **Numerals are printed only on the band, and ticks sit only on the band's inner side** — the two never share a row; numerals rotate along the radial direction. (v2's horizontal ruler crammed the "10" together with the minute ticks.)
   - **The canvas must be taller than the visible arc** (v3): the Canvas that carries the band needs a height of at least layout height + 50pt, reclaimed in layout with negative padding; otherwise the bottom edge of the canvas clips the band into a horizontal cut line at both sides of the screen.
   - Tachymeter version (boards): a logarithmic scale from ×5 → ×1000, with numerals 5/10/20/50/100/200/500/1000. Each app gets a lume dot on the inner side of the scale, with a hairline leader drawn diagonally down to a 26pt icon below; icons keep a center-to-center spacing ≥ 40pt through automatic collision avoidance, and the multiple is printed beneath each icon. The fastest item gets a red triangle on the band's inner edge — this screen's focal red.
   - **DON dot**: a 3pt Enamel White dot inside the band, directly above the ×100 numeral, sitting against the outer knife edge (a tribute to the "dot over ninety"). (v2 placed it outside the band, detached from the bezel, where it read as stray noise.)
   - Dive version (ask): a lume triangle at the very top of the arc = minute 0; on the band, ±5 and ±15 are 2pt steel bars, and ±10 are printed "10" and "50"; on the inner side, the right carries one tick per minute from 0–15, while the left carries only the 5-minute ticks. The entire area below the arc is a wave-dial surface.
2. **Scale segmented control**: beneath the segment labels runs a 60-division scale track (a major tick every 5 divisions), with an Enamel White triangle under the selected item.
3. **Date window**: a small white window with a steel frame and Futura numerals, placed at the right of the page header (the date window at a dial's 3 o'clock position).
4. **Chrono Dial (the detail anchor)**: an outer ceramic bezel printed with 14 dates (today at 12 o'clock); a 70-division minute track on the inner side; 14 wedge-shaped data bars (**square-root scale** — a log scale makes 2 and 31 look nearly the same; past days in steel gray at 60%, today in lume); a red-tipped seconds hand pointing to 12 o'clock; "start / today" azurage subdials at 9 o'clock and 3 o'clock; the multiple and its label at 6 o'clock.
   - Zoning: the upper half of the dial is reserved for the hand alone; data bars begin at r ≥ 0.6R; subdials have a radius ≤ 0.19R and a center distance ≤ 0.34R, and keep at least 6pt from the data bars. (In v2 the 9 o'clock data bar collided with the subdial.)
5. **DON dot navigation**: selected tab = a 5pt red dot above the label + Enamel White text; unselected tabs are steel gray. No underline, no background fill.
6. **Certificate card (me)**: wave dial + Lacquer Blue gradient + a 0.75pt steel-gradient border; a "HOLDER" eyebrow, a large "Sign In" title, and a signature line (a red starting point + an Enamel White hairline); two certificate fields at the bottom (Number / Issued), separated by a 0.5pt divider.
7. **Caseback**: a 172pt circle whose outer 34pt is a concentric brushed ring; the upper arc is engraved with the app name and maker's mark (e.g. "APP NAME · STUDIO"), and the lower arc is engraved in the reverse direction with a serial number and date (e.g. "NO. 24 · NOV 25"), so both read upright; **angles accumulate by glyph width** (CJK glyphs 12pt, Latin 8pt, spaces and dots 4.5pt) (v2 used equal angles, which crushed the CJK glyphs together); a small patch of wave dial at the center.
8. **Applied indices**: each suggestion row on ask opens with a 3 × 18pt polished steel bar; the ordinal sits at the end of the row.

## 6. Four-Screen Blueprint

- **boards**: date + date window → the app title as headline (Regular 36) → scale segmented control → tachymeter bezel arc + icon leader lines (anchor) → "TACHYMÈTRE · TODAY'S FASTEST" × 64pt multiple + name and install count on the right → hairline list (ordinal / icon / name + one-line description / multiple + from→to).
- **detail**: ‹ back to the ranking + source eyebrow → 52pt icon + name + one-line description → chrono dial (anchor) → "01 · Why it's rising" at 17pt → "02 · What it is" at 15pt Light → spec table (Source / Released / Daily installs / Multiple).
- **ask**: eyebrow + date → the question in Regular 44pt → one line of secondary text (no wrapping) → dive bezel arc (anchor) → three applied-index suggestions on the wave-dial area → capsule input field + steel send button (a red dot on the button = this screen's focal red). The gap between the question and the bezel arc must not exceed 100pt.
- **me**: eyebrow + date window → certificate card (Sign In) → hairline menu → caseback sign-off + footer.

## 7. Off-Limits

- No Ω, no brand name, no Seahorse, and no reproduction of the complete dial of any official watch model.
- No colorful gradient buttons, no emoji, no oversized SF Symbols used as decoration.
- No more than one focal red (+ the tab DON dot); never two dial-level elements on the same screen.
- No line may cross text; ticks and numerals never share a row; no element may overflow 874pt.

## 8. Iteration Log

- **v1** Initial version. On-device problems: the tachymeter arc looked like a speedometer; the hand crossed text; the ask bezel cut in from off-screen and sat on the suggestion rows, leaving the middle dead empty; a white dot appeared at the bright center of the sunray brushing; the secondary text was forced to wrap; the bottom third of the me page below the card was empty, and half of the ring lettering was upside down.
- **v2** The bezel arc replaced the semicircular gauge; the clearance rule; square-root wedge data bars + dial zoning; ask moved to a wave dial + a horizontal dive scale ruler; sunray brushing starts at r ≥ 56; display headlines switched to Regular; certificate fields; bidirectional caseback engraving. On-device problems: the DON dot was detached from the bezel; the 9 o'clock data bar collided with the subdial; numerals and ticks fought on the horizontal ruler, and the middle of ask was still empty; overflow on me produced the gray column from the date window; CJK glyphs were cramped in the ring lettering; the word "Released" was duplicated.
- **v3** The large-radius bezel arc became the cross-screen family signature (tachymeter on boards / dive on ask); the DON dot moved inside the band; subdial-to-data-bar spacing; ring lettering set by glyph width; the 874pt budget and safe areas; de-duplicated display data; the band canvas must be taller than the visible arc; the question at 44pt, ask whitespace ≤ 100pt.
- Left for v4: on boards, the leader-line icon cluster bunches to the left in the ×5–×50 range, leaving only one icon on the right half of the arc — consider staggering the leader zone into two tiers; on detail, today's data bar overlaps the seconds hand — the hand could become a "lume-filled hand body" so the two merge into one; on ask, the gap between the question and the bezel arc measures about 105pt, slightly over the 100pt target — tighten the suggestion rows further or enlarge the bezel arc.
