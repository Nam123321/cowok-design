# Bottega Veneta v2 — Mobile Design Language (Final)

> An independent design language study, inspired by Bottega Veneta. It uses no official logos, trademarked font files, official photography, or copyrighted imagery; every "woven" texture is generated in code.

## 0. Soul

**"When your own initials are enough."** There is no logo. Recognition rests on three things:

1. **Intrecciato weave**: leather strips crossing over and under, forming cells that swell like small pillows.
2. **Parakeet green**: a saturated green close to Kelly Green that appears in exactly one place, like a single bag on a white plinth.
3. **Quiet cream space**: the warm white of nappa lambskin, type in fondant chocolate brown, generous whitespace, and no decorative lines trying to "explain" luxury.

Translated into a text-first, data-first app: **each screen carries exactly one parakeet-green woven leather surface**. Everything else is brown typography on a cream ground.

## 1. Color

| Role | Hex | Usage |
|---|---|---|
| Ground · Nappa | `#F4F0E8` | Full-screen background; a warm white that never turns gray |
| Surface · Cream | `#FBF8F2` | Card surfaces, input fields |
| Text · Fondant | `#2A1D16` | Body text, large numerals, the tab capsule |
| Secondary · Taupe | `#8A7D70` | Captions, dates, labels |
| Accent · Parakeet | `#0F8A45` | The single woven leather surface per screen / selected states |
| Green shadow | `#0A6B36` | The dark ends of each woven cell, where it dives under the next strip |
| Green highlight | `#1FA457` | The raised middle of each woven cell |
| Hairline | `#E3DCD0` | Dividers |

> Lesson from an early draft: applied as a flat fill, `#0E9F4E` reads like the "success green" of a payments app and looks cheap at a glance. The green must **be leather**: it always appears with a low-contrast woven texture, sits half a step darker, and gets its highlights from the texture itself.

Rule: green is either very large (an entire leather surface) or very small (a selection dot, an underline). Never scatter medium-sized green buttons across the screen.

## 2. Typography

- Chinese text: PingFang SC. Headings use Light / Regular, never stacked bold weights; names use Medium.
- Numerals / multiples: the system serif New York (`.serif`), Light or Regular, set large, like numbers hot-stamped into leather goods. Open-source alternatives: Source Serif / Cormorant.
- Small Latin labels: SF uppercase with 2.4pt tracking, 11pt, taupe.
- **Do not widen tracking on CJK text** (≤1pt). An early draft applied 2.4pt tracking to a short date label; the characters scattered into separate grains, like a cheap invitation. Restraint in CJK text comes from small sizes and pale color, not from spreading the characters apart.
- Hierarchy comes from size and whitespace, not from color.

## 3. Signature Components

- **Intreccio leather surface**: generated procedurally on a Canvas, **rotated 45°** (the diagonal weave of the Pouch / Jodie is the most recognizable), with horizontal and vertical pillows alternating in a checkerboard. Hard requirements:
  - Strips sit tight: gaps ≤0.6pt, and the gap color is only one step darker than the base color. **It must never read as a grid of tiles.**
  - Gradient contrast within each cell is extremely low: mid-cell highlight → base color → darkened only in the final 15% (where the strip dives under the next one).
  - The leather covers the entire card (tone-on-tone), with text set directly on it. Do not cut a "solid-color window" or add a "color band along the hem."
  - **Cells are strips, not cushions**: corner radius ≤ 8% of cell width. An earlier draft used a 22% radius; once rotated, it turned into quilted diamonds (like another house's matelassé), and the deep seams chopped the image into pieces.
  - Large areas use **large cells** (hero / sign-in card 34–38pt, like the maxi weave of the Cassette): fewer cells look more expensive, and denser cells look more like a doormat.
  - Halve the overall contrast again on any leather surface that carries text. Text is always cream; secondary information stays at ≥0.8 opacity. Numerals must never look translucent and washed out.
  - Failed sample from an early draft: high contrast, wide gaps, and repeating highlight bands → a bamboo mat / a Lego lawn.
- **Strap chart**: each day in the series is one vertical, round-capped leather strap whose height ∝ the log value. A single horizontal "weft strap" runs along the bottom through every vertical strap, alternating over and under column by column, so the chart itself is one pass of weaving. Ordinary days are straps in pale nappa leather; the strap for today / the peak is parakeet green. **The weft strap is fondant chocolate brown and ≥14pt thick.** Green × chocolate brown is the second color pairing of this language; a weft that is too thin and too pale (as in an earlier draft) is just a row of fence posts. An early draft stacked the bars out of small cells, which looked like a pile of chips and was abandoned.
- **Fondant capsule tab bar**: a floating chocolate-brown capsule with cream text and a green dot beneath the selected item, like a soft Pouch.
- **Knot multiple**: a multiple such as `×489` sits inside a cream capsule, set in green serif type, like the knot hardware on the Andiamo.
- **Woven round button**: the primary action (send, sign in) is a small circular woven leather surface with a cream icon, not a solid-color round button. The material carries through even at small sizes.

## 4. Layout

- Screen margins 24pt; card corner radius 22pt (soft and padded, never sharp);
- The top of the screen is a small date label plus an oversized serif numeral;
- Lists are separated by hairlines, not stacked cards;
- Only one green surface per screen.
- **Whitespace needs direction**: concentrate it in one place (above and below the title). Do not leave an ownerless void in the lower half of the screen (a lesson from earlier drafts of the me / ask screens). On screens with little content, push the list to the bottom, close to the action area; cards are allowed to grow taller.

## 5. The Four Screens

- **boards**: date → a large headline count (e.g., "24 rising") → text segments with a green underline → a fully woven green hero card (today's top item by multiple) → the remaining items in a hairline list ordered by multiple → the Fondant capsule tab bar, with a cream fade mask beneath it so the capsule never cuts directly across text.
- **detail**: shows the first item in the feed. Back + source → large icon and name → woven green number card (3 → 31, knot ×10) → strap chart → why it is rising / what it is / release details. The bottom of the page must not be left largely empty.
- **ask**: a larger title (≥42pt), like a single line in a shop window, with whitespace above it. The three suggestions **do not use cards**; they become an editorial list of Roman numerals Ⅰ Ⅱ Ⅲ (serif) with hairlines, set low on the screen near the input field. The "icon block + white card + arrow" pattern from an early draft is the standard AI template. At the bottom: a cream input capsule with a woven round send button.
- **me**: a tall woven green "Pouch" sign-in card (≥300pt). The app name moves out of the footer to become small text near the top of the card, followed by a large "Sign in" title and the sign-in method, with a cream round button at the bottom right (the round button inverts when it sits on leather: cream ground, green arrow). Below, a hairline settings list with increased row height, leaving no large void.

## 6. Don'ts

- No logos, no brand name in large type, no official photography;
- No gradient backgrounds, neon, glassmorphism, or emoji;
- No more than one accent color.

## 7. On-Device Review Notes (for the Next Designer)

- What holds up: the maxi diagonal weave with large cream serif numerals (the boards hero, the detail number card, the me Pouch) is the strongest face of this language. The fondant weft strap running through the strap chart puts green × chocolate brown "in conversation" for the first time. The Roman numeral list and woven round button on the ask screen are restrained yet memorable.
- What can be pushed further:
  1. The weave is assembled from individual cells, so it does not read as one strip passing continuously through several cells, and up close it still looks slightly quilted. A next step is to let horizontal cells in the same row share one continuous highlight, simulating a long strip.
  2. The me screen still has roughly 1/5 of the screen empty below the list. Add a discreet woven strap as a divider, or move the tab bar up.
  3. Multiples in the boards list could try the knot capsule, but guard against filling the screen with capsules.
