---
name: flighty-v2
version: 3
source: "The Flighty iOS product itself (ADA 2023 Interaction; founder Ryan Jones's own words in Apple's 'Behind the Design'), not the marketing site"
appearance: dark-only
colors:
  canvas: "#000000"     # Pure black; on OLED, cards appear to float in the night
  card: "#131417"
  card-2: "#1D1F23"     # Flap cells, unselected pills
  hairline: "#FFFFFF14"
  ink: "#FFFFFF"
  ink-2: "#9A9CA3"
  ink-3: "#5E6067"
  flighty-blue: "#0099FF"  # Reserved for the actionable: send, primary buttons, selection
  go: "#34D27B"       # Rising: < ×20
  surge: "#FFB534"    # Surging: ×20–×99
  blast: "#FF5A4F"    # Breakout: ≥ ×100
type:
  page-title: "34 bold"
  hero-num: "56–64 bold · monospacedDigit · tracking -1.5"
  row-num: "20 bold · monospacedDigit"
  flap: "SF Pro bold + monospacedDigit (no SF Mono: the slashed 0 reads as code), one cell per character, top half 4% lighter, one black seam through the center"
  title: "17 semibold"
  body: "15–16 regular · line spacing +4"
  label: "11 semibold · ink-3 (the equivalent of a departure-board column header)"
radius: { card: 24, flap: 5, icon: 22.5% }
---

# Flighty · Mobile Design Specification

## 1. Soul

Flighty's archetype is not the map and not the airplane. It is the **airport departure board**. Ryan Jones: "That board gives one line to each flight; over 50 years it has worked out exactly what matters." "We want it to work so well it's **boringly obvious**." "The information is always there, and that is reassuring."

The sense of quality comes from four things:
1. **One row, one flight.** The list is a departure board, not a wall of cards. One screen should let you scan every entry for the day.
2. **The next flight is the largest.** Flighty's home screen enlarges only the next flight into a card; everything else collapses into compact rows. Hierarchy is structural, not a game of font sizes.
3. **Color is status.** Green, amber, and red appear only on status (the multiplier, today's bar, the end point of the timeline). Any decorative use of color is a violation.
4. **Numbers lead; labels are column headers.** Numbers are bold, large, and monospaced. Labels are 11pt gray and sit **above** the number, like the column headers on a departure board or the GATE / SEAT fields on a boarding pass.

## 2. Mapping Your App's Data to a Flight

| Flight | Your app's data |
|---|---|
| Airline | `source` |
| Flight number | Product name (the part of `title` before the colon); the part after the colon is the subtitle |
| Departure → Arrival | `from` → `to` (`label`: daily installs) |
| Status: On Time / Delayed | `mult`, colored by heat tier, plus a one-word status label (Rising / Surging / Breakout) |
| Route | `series`: **the stretch between the departure number and the arrival number is drawn as the series bars**. The route itself is the data |
| Timeline | Launch (`born`) → trigger (`why`, using the date it contains) → today (`to`) |

## 3. Signature Moments (at most one per screen)

- **Flap cells**: The multiplier is set in SF Pro bold with monospaced digits, one cell per character. The **top and bottom halves of each cell differ in lightness** (top half #24262B, bottom half #1B1D21), with a 1pt pure-black seam through the center. That is what makes it read as a real split-flap board rather than "text typed into a dark gray box." Cell width ≈ 0.78× the font size; height ≈ 1.3× the font size.
  **Reserve it for the single most important number**: the multiplier on the rankings hero, the multiplier on the detail screen, the primary number on the passport. Index numbers on the Ask screen may use a small size. Never use it inline in rows.
- **Route bars**: The "from ▁▁▂▁█ to" on the hero and the detail screen. **The bars must fill the entire width between the two numbers**; bar width is adaptive, bar spacing is 3. A hairline underneath serves as the runway. Values near 0 are drawn as short 2pt-high ticks (ink-3 at 40%) and **must never be drawn as dots** (a string of dots reads as a loading animation). The last bar (today) takes the status color; the rest use ink-3 at 55%.
- **Status glow**: Across the top of the hero card and the detail header, lay a vertical gradient from the status color to transparent (starting opacity 0.16, fading out at 55% of the height). This is what gives a Flighty card its "in flight" presence. It expresses status, not decoration; **use it only on the hero and the detail header**, never on list rows.

## 4. Screen Structure

- **Rankings**: Gray date line → large title → segmented pills → **hero card** (feed[0]): a status line (color dot + status label + "daily installs"), the flap multiplier at top right, oversized from/to with the route bars between them, and a three-column strip of boarding-pass fields along the bottom (source / launched / origin).
  → Section header "Still rising n" → **departure-board list**: one product per row, with a 32 icon · name + subtitle · **"from → to"** on the right (from at 13pt ink-3, arrow in ink-3, to at 20pt white bold) and a colored "status label + multiplier" beneath it. Every row must read as "departure → arrival + status"; that is what makes it a departure board. Hairlines between rows start at the leading edge of the text, and the whole block sits on a single card background. Column headers "Product / Daily installs" are 11pt ink-3.
- **Detail**: Icon + name + subtitle → status banner (colored status label + flap multiplier) → large route (from, bars, to, with "n days ago / Today" beneath) → three-column boarding-pass fields (no card, separated by thin vertical rules) → **timeline** (short dates in the left column, dots and a vertical line in the middle, events in the right column, end point in the status color) → an "About" section.
  The timeline's left column **must stay on a single line**: "Jul 2026", "Nov 17", "11-22", "Today". Parenthetical additions (such as "8 days") move into the body text of the right column.
- **Ask**: Large title + subtitle. Suggestions are rendered as departure-board rows (a small flap index on the left: 01/02/03). A glass input field with a blue send button sits at the bottom.
  **Composition**: The title block hugs the top and the suggestions block hugs the bottom (directly above the input field). The space between is breathing room, not a void. Think of a gate display: the flight above, the action below.
- **Me**: A **passport boarding pass**: a dark card (not a bright blue gradient). The top half carries a large flap number, "24 today"; across the middle runs a perforated dashed line (with a semicircular notch at each edge); the bottom half shows today's 6 product icons in a row, like passport stamps. Below that come the primary sign-in row (blue button) and the settings group.

## 5. Rhythm and Alignment

- **Paired numbers must share a baseline** (from/to, the passport's left and right numbers): use `alignment: .lastTextBaseline` or labels of equal height.
- Horizontal page margins: 16 (cards) / 20 (body content without a card). Card padding: 18. Spacing between sections: 28. Spacing between a label and its number: 3–6.
- A screen may have only one largest number (the hero's to, or the detail screen's to). Every other number sits at least one size step smaller.

## 6. Lessons from Earlier Iterations (Don'ts)

- **Don't draw a route line or an airplane on every item.** Repeated decoration is noise. Small airplane icons are a cosplay of "a flight app," not the soul of Flighty.
- **Don't build a wall of fat cards.** A screen that fits only 2.5 items violates "one row, one flight."
- **Don't repeat information.** If the same number appears twice on a screen, delete one.
- **Don't use decorative color.** No yellow bells, no colored section headers. Status colors are for status only; blue is for the actionable only.
- **Don't use large bright-gradient cards.** That is the stock look of a finance app. A Flighty card is black with a hint of gray showing through.
- **Don't use SF Mono for display numbers.** The slashed 0 and monospaced Latin letters turn a departure board into a terminal.
- **Don't use a string of dots** to represent small values or a baseline.
- **Don't show the arrival without the departure.** A list row without its from is just "a number," no longer a flight.
- No shadows. No colored icon backgrounds.

## 7. Review of the Latest Build (notes for the next iteration)

- Achieved: the flap multiplier, full-width route bars with a runway line, "from → to + colored status label" on every row, the status glow on the detail header, the single-line timeline, and the boarding-pass passport.
- Still falling short:
  - On departure-board rows, from → to crowds the subtitle (long subtitles get truncated). Let the subtitle wrap to a full-width second line rather than narrowing the number column.
  - The Ask screen has too much empty space in the middle. If the backend can supply the most frequently asked recent questions, place a "Today's top questions" departure board there; otherwise, move the title down to the golden-ratio position.
  - The flap cells on the rankings hero (20pt) look slightly weak beside the large numbers; consider raising them to 24pt.
  - The top half of the passport boarding pass still holds two isolated numbers; consider adding a three-column row of boarding-pass fields (research library 3000+ / 5 source types / date).
