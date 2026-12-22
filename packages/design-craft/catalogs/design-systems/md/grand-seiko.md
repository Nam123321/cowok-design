# Grand Seiko · Snow and Blued Steel — Mobile Design Specification v3

> An independent design-language study, inspired by Grand Seiko. It contains no commercial font files, official photography, logos, or lion emblem; it translates the industrial aesthetic only.
> Version: v3 (revised after two rounds of on-device review; v2 revisions are marked ◆, v3 revisions are marked ★)

## 0. Soul (in one sentence)

**A snowflake dial on a winter morning: a broad expanse of textured white, one heat-blued steel seconds hand, and everything else held to mirror-polished restraint.**

What makes Grand Seiko recognizable with the logo covered is not "black-and-gold luxury" but three things:
1. **The snow surface** — not pure white, but fine silver-white grain that looks wind-blown and drifts in patches (the hand-worked texture of the snowflake dial, produced in 80 steps).
2. **The blued steel seconds hand** — the only color on the entire watch: one very thin line of blue that glides rather than ticks.
3. **Zaratsu mirror facets** — indices and hands are solid metal bars cut with multiple facets: bright and dark faces side by side, with sharp edges.

## 1. Grammar of Design → Interface Grammar

| Watch principle | Interface translation |
|---|---|
| Flat planes and two-dimensional curves | No card shadows, no frosted glass; hierarchy comes only from 0.5pt hairlines and whitespace. Corner radius ≤ 2pt (icons excepted). |
| Planes as wide as possible | Each screen has exactly 1 primary mass (a large numeral, a dial, or a certificate), surrounded by open snow surface. Left and right margins are 28pt. |
| Distortion-free mirror finish | Faceted metal appears only on indices, the crown, and the bezel, drawn with a hard-split gradient (light → dark, cut cleanly at 50%). |

## 2. Color

| Role | Name | Hex | Usage |
|---|---|---|---|
| Ground | Snow | `#F3F2EE` | Full-screen background; must always carry the snowflake texture |
| Surface | Silver Well | `#E7E6E1` | Data cells; the recessed surface around the certificate paper |
| Text | Ink | `#15171A` | Headings, body text |
| Secondary | Steel | `#6E7278` | Captions, labels, hairlines (at 28% opacity) |
| Accent | Blued Steel | `#2C4E9E` | **Appears only once per screen**, and only in the form of a line |

◆ The permitted form of blue is widened to "linear elements": the seconds hand, the input cursor, the signature line. It still never fills an area, never backs a button, and is never a text color.

## 3. Snow Texture (◆ the biggest failure of the first review round; rewritten)

The first round used diagonal strokes of one direction, equal length, and high contrast. On a device they read as rain on glass, or as scratches, and they looked dirty over text. The correct approach:
- **Three stacked layers**: ① a very fine grain layer (length 0.6–2pt, white 50–80% / gray ≤ 14%, ★ for ground-grade gray, the two-grade rule below takes precedence; density ≈ 30 / 1000pt²); ② a drift layer — 30–40 random "wind drift" centers, with grain clustering around each one to form patches of light and dark relief; ③ a highlight layer — a very small number of 1pt white dots, simulating the glint of silver plating.
- **Direction varies slowly with position** (a sine field of ±25°), rather than one angle across the whole screen.
- **Contrast ceiling**: no single grain should be individually discernible at 100% zoom; only on stepping back should the surface appear to undulate.
- No extra scrim is added over text areas; legibility relies on the texture's own low contrast.
- ★ **Two grades of texture** (lesson from the second review round: with uniformly low contrast across the whole screen, the main background degraded on device into ordinary off-white paper, and the snowflake identity disappeared):
  - **Ground grade** (full-screen background): grain gray 10–18%, white 55–90%, with slightly more pronounced wind drifts — the relief is visible from a step back.
  - **Dial grade** (dial, edge dial, inner disc of the caseback): density ×1.6, gray ×1.5, plus a center highlight. This is the most heavily textured area on the screen.
  - Rule: at most one dial-grade area per screen. It is that screen's visual anchor.

## 4. Typography

- **Display headings**: Hiragino Mincho ProN W3 (the Mincho typeface built into iOS). ◆ Verified on device in the first review round: the app title, a full-sentence prompt, and the sign-in label all rendered correctly. Its cool, crisp stroke endings are the main source of the Japanese character. Use it in only one or two places at 28pt and above, never for body text.
- **Chinese body text**: PingFang SC Regular/Light; item names may use Medium; Bold is prohibited.
- **Numerals and Latin**: New York (`.serif`) UltraLight/Light. ◆ The "×" in a multiplier must be scaled down and raised, otherwise the × is heavier than the digits (a first-round flaw). ★ The scale depends on font size: 45% at ≥ 40pt, 62% at < 40pt (in the second round, a 24pt × in a list scaled to 45% looked like a speck of dirt).
- **Small Latin labels**: all caps, tracking +2.4, 9.5pt, Steel.

## 5. Signature Components

1. **Faceted Index**: a solid metal bar, light on the left and dark on the right, hard-split at 50%. Rank 1 = the double index at 12 o'clock.
2. **Blued Steel Hand**: ◆ it must have the complete anatomy of a hand: a long, slender body + a circular pivot + a short counterweight tail. A bare line does not read as a hand (in the first round, the blue line on boards did not read as one). ★ No text within 10pt of the pivot on any side (in the second round, the pivot sat on top of the "Today" label).
3. **Index Track** ◆: 14 days of data drawn as a row of **faceted metal bars** (not hairlines; the first round's hairlines looked like a barcode), with heights normalized by √. Today is replaced by the blue hand.
4. **Date Window**: a small square window with a white ground and a silver frame. ◆ It holds only today's number (for example, on detail, the day's install count, 31), never a meaningless figure.
5. **Crown** ◆: the first round drew it as a block of vertical bars, which looked like a radiator. The correct drawing is a cylinder in side view — rounded at both ends, shaded vertically from light at the top to dark at the bottom, with fine horizontal lines along the axis (in side view, knurling appears as horizontal lines), and a short, thin tube (the crown tube) on the left that meets the edge of the input field.
6. **Certificate** ◆ new: the guarantee certificate that accompanies a watch — white paper, a double-rule frame, rows of fields. Used on the me page: sign-in becomes the "holder's signature" field, and the signature line is Blued Steel.
7. **Spec Sheet** ◆ new: a hairline table in the manner of a movement specification sheet — Steel label on the left, serif value on the right. Used for factual data on detail.
8. **Bezel**: a mirror-finish angular-gradient ring, used only on dials. ★ Add a 0.8pt bright white bevel line on the inside of the bezel; this is what gives it the sharpness of a Zaratsu knife edge.
9. ★ **Edge Dial** (new): a dial whose radius is far larger than the screen width, with its center off-screen. Only an arc of minute track and indices is visible, and the blue hand reaches in from off-screen to sweep across it. Use it to fill large whitespace that has to exist — the whitespace becomes part of the dial instead of being empty.
10. ★ **Caseback**: diameter ≥ 160pt. The outer ring is metal with a mirror-finish angular gradient, the inner disc is dial-grade snow surface, and the ring text is spaced evenly around the full circle. It is the closing signature at the bottom of the me page, not a small decorative icon.

## 6. Page Direction

- **boards**: date + date window → Mincho display heading → index-style segmented control → rank 1 as the primary mass (large multiplier + index track + blue hand) → remaining items as a hairline list.
  ★ The "large multiplier" row for rank 1 must be balanced left and right: the multiplier on the left, two right-aligned lines of small specs on the right (daily installs from → to / release date), separated by a vertical hairline — like the symmetry of 3 o'clock and 9 o'clock on a dial.
  ◆ Split titles at the colon into two lines, a name and a one-line description; never truncate a title with an ellipsis.
  ◆ The tab bar must be solid snow surface with a hairline along its top edge. It must not be translucent or let the list show through.
- **detail**: the primary mass is a "data dial": 14 days = 14 indices around the ring, with today at 12 o'clock (double index) and the blue hand pointing to 12.
  ◆ All dial text sits in the lower half of the dial (the 6 o'clock area). The blue hand travels only in the upper half and never crosses text. Index lengths are normalized by √ so that variation is visible. The date window (at 3 o'clock) holds today's number. The facts below use the spec sheet.
- **ask**: ◆ the composition becomes "Mincho question at the top / whitespace in the middle / suggestions + input field grouped and anchored to the bottom". ★ The second review round showed that the whitespace in between was still too empty (≈ 150pt of plain off-white), so the middle section carries an **edge dial**: an arc of minute track cutting in from off-screen on the right, with the blue hand pointing from off-screen to 9 o'clock — the time of the asking, gliding. The blue is spent on this hand, so the cursor becomes Ink.
- **me**: ◆ the primary mass becomes the certificate: holder (signature field = sign-in), method (phone number + verification code), version; below it, a hairline menu; at the bottom, the engraved caseback (text spaced evenly around the full circle, in a single script only). ★ The caseback is enlarged to ≥ 160pt and vertically centered in the remaining space, with a mirror-finish outer ring, filling the void below the menu seen in the second round.

## 7. Off Limits

- Black-and-gold palettes, faux leather, faux wood grain, neon, glassmorphism.
- Colored tags or capsule badges.
- Piles of filled SF Symbol icons; icons may only be hairline strokes or text glyphs (‹ › →).
- ◆ Meaningless decoration (such as the crown floating on the me page in the first round): every metal part must correspond to an action or a piece of data.

## 8. Evolution Log

- v1 → v2: texture rewritten; full anatomy added to the blue hand; index track replaces hairlines; certificate and spec sheet added; solid tab bar; dial text and hand assigned separate zones.
- v2 → v3: texture split into ground grade and dial grade; × scale tied to font size; pivot exclusion zone; symmetric multiplier row for rank 1; edge dial added to fill the whitespace on ask; caseback enlarged into a metal signature; knife-edge highlight line added to the bezel.

## 9. Third On-Device Review (what v3 has verified and what is left for v4)

**Verified** (third-round screenshots): the data dial on detail, the certificate + metal caseback on me, the edge dial + off-screen blue hand on ask, and the symmetric multiplier row for rank 1 on boards. These four screens are the reference images for this specification.

**Left for v4**:
- The gray shadow pools of the wind drifts (§3, layer ②) occasionally read as stains on large off-white areas: shadow-pool opacity should be ≤ 5%, or only the white highlight pools should be kept.
- The "Today" label below the index track must align vertically with the pivot of the blue hand (in the third round it sat about 18pt to the left); the pivot exclusion zone rule is unchanged.
- The blue hand on the edge dial should land exactly on the 9 o'clock index, or be offset by exactly one full minute mark (6°) — anything in between reads as misaligned.

## 10. Implementation Notes (SwiftUI)

- Draw the texture with `Canvas` + a fixed-seed LCG so that every render is identical; draw the shadow and highlight pools with `drawLayer` + `.blur`.
- Faceted metal bar = a `LinearGradient` with four color stops, hard-split at 0.49 / 0.5; inside Canvas, draw the same gradient with `.linearGradient`.
- Rotate the hand around its pivot: `rotationEffect(_, anchor: UnitPoint(x: 0.5, y: len / (len + tail)))`, then use `.position` to place the pivot at the center of the dial.
- Multiplier: scale down `Text("×")` + `baselineOffset`, and concatenate it with the digits into a single Text.
- Light appearance: add `.preferredColorScheme(.light)` to the root view.
