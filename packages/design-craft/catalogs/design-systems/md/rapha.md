# Rapha v2 — Mobile Design Language (inspired by Rapha)

> Version: v2 (final) · An independent design-language study, not an official Rapha specification. Contains no commercial font files, official logos, or official photography.

## 0. Soul (in one sentence)

**The left sleeve of a black cycling jersey: a white armband carrying a short block of orange-leaning hi-vis pink. Everything else is a stage road book.**

Cover the logo and Rapha is still recognizable within a second. That is not down to "pink"; it comes from three things being present at once:
1. **A white armband on black**: a horizontal white band with a short block of pink. It is Rapha's oldest identifier, descended from the armband on the pink jersey of the 1962 Giro d'Italia.
2. **Race ephemera**: bib numbers, stage profiles, road-book cards, club membership cards. The 2025 Six Frost rebrand grew its type system (Sans / Serif / Mono / Semi-Mono) directly out of old cycling ephemera.
3. **Documentary restraint**: it reads like a cycling documentary journal, with a great deal of black, narrow hard-edged uppercase labels, and the occasional line of italic serif narration. Pink is never scattered.

## 1. Color

| Token | Hex | Role |
|---|---|---|
| `jersey` | `#111111` | Background: jersey black (not pure black; it carries a trace of fabric grey) |
| `kit` | `#1C1C1C` | Surface: cards and input fields, black cloth layered on black cloth |
| `chalk` | `#F2EFEA` | Text / armband white: primary text, the armband, the bib background |
| `grit` | `#8A8783` | Secondary: road-surface grey for labels, captions, coordinates |
| `pink` | `#EE5873` | Accent: Rapha hi-vis pink (leaning slightly orange, never sweet; shifted toward orange from an earlier `#F0567E`) |

Rules:
- Pink appears **only on the armband block, the multiplier, the current selection, and the single primary action**. Pink covers ≤ 3% of any screen.
- The white armband is the **only large bright area**. Bibs use a `chalk` background with `jersey` black text.
- No gradients, no shadows, no frosted glass. Hierarchy comes only from the two depths of black (`jersey` / `kit`) and hairlines (`chalk` at 12%).

## 2. Typography (system substitutes)

| Role | Brand reference | iOS substitute |
|---|---|---|
| Numbers / large numerals | The condensed bold sans of vintage race bibs | `Futura-CondensedExtraBold` |
| Uppercase labels / coordinates | Rapha Mono / Semi-Mono | SF Mono (`.monospaced`), uppercase + tracking 1.5 |
| Issue number / editorial voice | Rapha Serif Italic | New York Italic (`.system(design: .serif).italic()`); iOS ships no CJK serif face, so CJK text is never set in serif |
| CJK headlines | — | PingFang SC Semibold |
| CJK body | — | PingFang SC Regular, line height 1.5 |

- CJK headlines are 22–30pt, Semibold, never Heavy. CJK body is 15pt.
- Latin and numeric labels are always **uppercase + monospaced + widely tracked**, like the small event name printed along the bottom of a bib.
- **Tracking is for Latin only**: CJK text always uses tracking 0. Tracked-out CJK characters drift apart and read like a cheap poster. When a Mono label contains CJK text, split that text out, set it separately, and apply no tracking.
- Serif is reserved for the issue number: on the boards screen, a New York Italic `Nº 24` sits to the right of the headline, like the issue number on a documentary journal's cover. Do not write English slogans; that would be impersonating brand copy.

## 3. Signature Components

1. **Armband**: a 26pt-tall `chalk` printed band. Starting 20pt from the left (aligned to the content margin) sits a **24pt** block of pink; a 44pt block reads as a color swatch or tab marker and is too heavy. Inside the band, the eyebrow is printed in `jersey` black Mono uppercase (`STAGE 24 · 11.25 · WED`).
   - A 10pt white strip under the status bar reads as a progress or loading bar and looks nothing like clothing. **The armband must carry text**, like a woven tape printed on a cuff, before it reads as a garment detail.
   - It appears once per screen, as the page header. It may additionally cross the licence card once.
   - A black armband (a `jersey` band) may only sit on a white ground. Placed along a card's bottom edge, it merges with the black page and makes the card look as if a corner has been cut off. On the licence, the black armband therefore **crosses the middle of the card**, with white above and below.
2. **Bib**: a `chalk` rectangle with a 3pt corner radius, 3pt pin holes at the four corners, and a number in Futura condensed bold black. In lists it measures 36×28. On the detail screen it scales up into a **full-width bib header** (full width × 132pt: small Mono event text along the top edge, a giant number on the left, name and source on the right).
3. **Stage Profile**:
   - Use a **logarithmic vertical axis with a floor of 1** (annotated `LOG` in Mono in the corner), so flat sections rise to 20–30% of the height and read as a valley road.
   - When the data is "a flat road, then an overnight wall" (e.g. ×489), do not leave the space above empty: **set the giant Futura multiplier directly into the blank upper-left of the profile**. Wall on the right, type on the left, and the result is a stage poster.
   - **Color by gradient**: each segment falls into one of three tiers by slope: gentle `#3A3A3A`, steep `grit`, and the single steepest segment `pink` (this is how grand-tour road-book profiles mark gradient). The top line is `chalk` at 1.5pt.
   - Implementation: first draw **one continuous** `#2E2E2E` base fill, then overlay trapezoids on the steep segments only. Drawing a trapezoid per segment leaves anti-aliased vertical seams between neighbors, and the flat road looks like a row of bricks.
   - Put the `LOG` scale annotation in the x-axis text row (`D-13 · D-6 · D0 · LOG`). Never overlay it on the graphic, and never on the pink wall.
   - Annotate the start and the finish with one Mono value each, like elevation markers. Plant a small pink flag at the top of the finish; the flag's label sits **directly above** the flagpole, not beside it.
   - Vertical dotted km lines: three dashed lines at D-13 / D-6 / D0 in `chalk` at 10%.
4. **Climb Cat**: ×≥100 `HC`, ≥30 `CAT 1`, ≥10 `CAT 2`, ≥5 `CAT 3`, everything else `CAT 4`. The `CAT` prefix is mandatory; a bare "1" or "2" means nothing to anyone.
5. **Route Sheet (replaces card stacks)**: suggestions on the ask screen are not three rounded cards but a single vertical route. On the left, a 1pt `chalk` line threads three waypoints (the start is solid pink, the others hollow). On the right, a primary line with a `grit` secondary line, ending in a thin arrow `→`. Do not end rows with A/B/C markers; they carry no information.
6. **Licence**: a `chalk` white card, the only large white block on a black page, like a racing licence. Black text, with pin holes at the four corners as on the bib. Mono header → member name → **black armband crossing the middle** → Futura `No. 0000` (light grey = unclaimed) with the caption "Sign in to claim your number".
7. **Care Label**: the footer is not a line of centered grey text but a small woven label, a rectangle with a 1pt `grit` stroke holding two lines of Mono (`APP NAME · STUDIO NAME` / `VER 1.0.1 · MADE FOR MAKERS`), like the care label sewn inside a garment.

## 3.1 Splitting Titles

List item titles typically arrive as "Name: description". **Always split at the colon**: the name is set in PingFang Semibold as the title, and the description wraps to a new line in Regular as the subtitle. This prevents titles from truncating mid-description, and lets the name stand on its own like a rider's name on a bib.

## 3.2 Documentary Narration

Each screen may carry one line of "documentary" text, introduced by a 2pt `chalk` vertical rule on the left, like a photo caption or a closing credit. On boards, it is the top entry's `why`; on detail, the `why` serves as the lede. Do not write English narration (see §2: serif is reserved for the issue number).

## 4. Layout

- Margins are 20pt; rhythm runs in multiples of 8.
- Structure of every screen: armband (with eyebrow) → large headline → content.
- **Whitespace needs a reason**: passive emptiness in the lower half of a screen is a defect. Large whitespace must be occupied by a data numeral (Futura 64) or a route, or the content must be pushed to the bottom, close to the input field. On the ask screen, the question headline is enlarged to 40pt so the three-line headline becomes a poster in itself, with `3,000+` set tight beneath it; the route sheet and the input field form a single group at the bottom.
- A fixed bottom button must sit on a solid `jersey` bar with a hairline along its top. Body text must never show through beneath the button.
- Separate with hairlines, not stacked cards. Cards appear only for the route-sheet card and the input field.
- Bottom tab bar: `jersey` background with a top hairline and three text labels (Boards / Ask / Me); the selected item has a 2pt block of pink beneath it.

## 5. Screen Notes (final)

- **boards**: armband `STAGE 24 · 11.25 · WED`; a large headline (the app's daily title) with a New York Italic `Nº 24` to its right; a small `grit` line, "Ranked by single-day install multiplier · 6 entries"; segmented tabs (pink underline on the selected one); the top-entry block = bib 01 + name/description + solid `HC` tag + logarithmic gradient profile (the upper-left blank holds a Futura 64 pink `×489` and "Single-day installs 6 → 2,935") + ruled lede (why); the remaining bib rows (bib + 18pt icon + name / description + Futura multiplier on the right + Mono CAT).
- **detail**: back row (Mono `NO.05 / 06` on the right); full-width bib header (small event text along the top edge, giant Futura 84 number on the left, vertical divider, name and description, and along the bottom edge an icon + `GOOGLE PLAY · RELEASED JULY 2026`); ruled lede (why); the profile; a four-cell data strip (start / today / multiplier in pink / gradient `CAT 2`); the "01 What it is" body text; the armband button on the solid bottom bar.
- **ask**: armband; 40pt three-line headline; secondary line; Futura 64 `3,000+` + Mono `PRODUCTS RESEARCHED`; the bottom group: `ROUTE` + three route-sheet waypoints + the input field (square corners, pink square send button).
- **me**: armband; white licence (crossed by the black armband); sign-in row (pink arrow); settings rows; a three-cell "This season" data strip (issues 24 / on today's board 6 / researched 3,000+); care-label footer.

## 6. Don'ts

- Don't scatter pink, don't use large pink backgrounds, don't use pink gradients.
- Don't use soft default iOS cards (large radii + shadows).
- Don't use emoji or filled SF Symbols-style icons; use thin-line arrows only.
- Don't include rider photography, official logos, or silhouettes.

## 7. Acceptance and Open Issues

- Holding up: the armband reads as a woven cuff tape; the bib header with its pin holes is race ephemera at a glance; the logarithmic gradient profile with the giant multiplier set into its blank space is the most screenshot-worthy block in the app; with the black armband crossing its middle, the licence card reads as whole; the care-label footer gives the me screen the warmth of a garment's inside.
- Open (next version): on the ask screen, roughly 60pt of passive whitespace remains between `3,000+` and the route sheet; the route sheet could become two columns, or the secondary line could merge into the numeral row. On detail, when the body text is short, the gap above the bottom button feels empty; "01 What it is" could be followed by a mini profile strip of comparable entries. In the data strip, the fourth cell's `CAT 2` is wider than the numerals and could be set in small Mono instead.
