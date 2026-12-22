# Flos · Mobile Design Language (flos-v2)

> An independent design language study, inspired by Flos (Milano, 1962–). It uses no Flos logo, commercial font files, or official photography; it borrows only the brand's **way of seeing light**.
> Version: final (revised after two rounds of on-device screenshot review; the lessons from those rounds are folded into the rules below)

## 0. Soul: The wall isn't white — it's lit

Flos doesn't sell lamps. It sells **the patch of light that falls on a white wall**. Cover the logo and three things still say Flos:

1. **The white-box gallery**: one object, a great expanse of wall, one small wall label. The objects are reduced to a single piece; the empty space is generous enough to feel tense.
2. **Light is the only color**: the whole world is grayscale (plaster, graphite, ink), and the only warm color is 2700K light. It is never a painted block of color; it is brightness emitted from a point and falling off outward.
3. **Engineered lightness**: the glass sphere of IC Lights rests at an angle on a thin rod; Arco sweeps a single arc from its marble base across the whole room. Structure is always as thin as 1pt, and all the weight sits at a single point.

Translated to an app with no hero imagery — only text and numbers: **each screen "lights" exactly one thing; everything else is wall and wall label**.

## 1. Color (grayscale + one beam of light)

| token | hex | Usage |
|---|---|---|
| wall | `#EDEAE4` | Background: plaster wall out of the direct beam, slightly darker, slightly warm |
| lit | `#FBF9F4` | Surface: the wall where the light lands (center of the light pool); card surfaces |
| ink | `#141413` | Text: titles, numerals, 1pt structural lines |
| graphite | `#8B8880` | Secondary: wall-label small print, tick marks, non-current items |
| light | `#F2A33A` | Accent: the 2700K source itself and its halo. **Appears only as a luminous body or gradient — never as a text color, never as a solid button** |

- Light pool = radial gradient `lit → wall`, centered slightly above the middle to simulate a fixture washing the wall from above. Darken the edges of the frame slightly (vignette); this is what makes the "white" read as light.
- **The color of light appears on the wall, not on the lamp.** An orange halo around the source reads as a notification badge or a cigarette ember. Instead, the source itself is opal glass (core `#FFFFFF`→`#FFF8EC`, with only a very faint warm tint at the edge and a 0.5pt graphite outline), and the warmth of the light is spread across the wall as `light` at ≤ 22% opacity with a radius ≥ 160pt. It should look as though the wall has been warmed, not as though there is an orange dot.
- **One light per screen.** Each screen may have only one lit source (Boards = the Arco lamp head over the top entry; Detail = today's pendant; Ask = the IC lamp; Me = no lamp on, only a single indicator light inside the switch). Every other sphere is unlit opal glass (`#F7F5F0` fill + 0.5pt graphite outline). Selected states for tabs and segments never use a luminous body.
- Forbidden: colored category tags, green-for-up / red-for-down, large blocks of brand color, stacked shadowed cards.

## 2. Typography

- Chinese: PingFang SC. Large titles in Ultralight / Thin (the lightness of light), body in Regular, wall labels in Light. Open-source alternatives: Source Han Sans / Noto Sans SC Light.
- Latin and numerals: Helvetica Neue (system). Oversized numerals in UltraLight, like a filament; small labels in Medium, all caps, tracking +1.5. Open-source alternatives: Inter / Inter Display.
- Rule: **the larger, the thinner**. Everything at 48pt and above is UltraLight; Medium is allowed only at 12pt and below. There is no Bold.
- All caps is reserved for very short Latin eyebrows ("NR. 01", "GOOGLE PLAY"), like the catalog numbers on an exhibition label.
- **Don't play Italian.** Eyebrows such as "Perché / Cos'è / Colophon / Chiedi" are affectation; remove them. Chinese eyebrows use PingFang Regular 11pt, tracking +2, graphite; Latin all caps is kept only for catalog numbers and sources. Never set Chinese text in the all-caps Latin style (it falls back to an unattractive system font).

## 3. Grid and Proportion

- Horizontal margins 28pt; a 6-column grid in which content often occupies only the left 4 columns. The empty space on the right is part of the composition.
- Vertical rhythm 8pt; sections are separated by generous whitespace (48–72pt), not by cards.
- Dividers: 0.5pt `ink` at 12% opacity, horizontal only.
- Corner radius: 0 (gallery walls, wall labels); only spheres are round. App icons are clipped to a 22% continuous corner radius, like a small object hung on the wall.
- **Icons ≤ 64pt.** Source artwork is only 132px, and it is already soft at 108pt. An exhibit should be "small and precious", gaining stature from whitespace and its cast shadow, not from enlargement. List 40pt, top entry 56pt, detail 64pt.
- **No boxes.** A light pool confined to a hard-edged rectangle looks like an image placeholder. The light pool must be full-bleed and borderless, falling off naturally across the wall; any "niche" is simply a brighter region of the wall.
- **First-screen density:** the first screen of Boards must show the top entry plus at least 3 wall labels. The complete top-entry group (lamp + wall label + large numeral) is ≤ 300pt tall.

## 4. Signature Components

1. **Wall Label**: every entry is an exhibition label —
   `NR. 01   GOOGLE PLAY` (graphite caps) / name (ink 20pt Light) / subtitle (graphite) / one line of fact: "Launched July 2026 · daily installs 3 → 31".
2. **Lit Niche**: at the top entry and at the top of the detail screen. A large area of wall with a beam of light falling from above (radial gradient); the icon hangs as the "exhibit" at the center of the light pool and casts a soft shadow down and to the right.
3. **Pendant**: the selected state uses neither an underline nor a capsule. Instead, a 0.5pt suspension wire drops from the top with a small glowing sphere, hanging directly above the current item.
4. **Pendant Series**: time series are not drawn as line charts. They are drawn as a row of pendants hanging from a ceiling line: wire length ∝ value, a small sphere at the end, the maximum value lit (light halo), the rest hollow graphite spheres.
5. **Parentesi**: key multiples are written as `( ×489 )`. The parentheses are UltraLight, taller and thinner than the numeral, as though the number were held between two taut wires.
6. **Switch**: send / the primary action is a circular toggle; when on, a warm point of light appears at its center. No solid colored buttons.
7. **Arco Arc**: top entry only. A small "marble base" at lower left (14×9pt, solid graphite), from which a 0.75pt arc rises, spans the screen, and lowers a hemispherical shade on the right, hanging precisely above `( ×489 )`. Light falls from the lower rim of the shade onto the large numeral (the wall in the numeral's area is lit). This is the only "grand gesture" in the entire app. (The geometry and base are refined in item 11.)
8. **Scheda Tecnica (technical sheet)**: facts on the detail screen are not written as sentences but as a product catalog's technical data sheet: left column in small graphite text (Source / Launched / Metric / Baseline / Today / Multiple), right column in ink; row height 30pt, 0.5pt dividers.
9. **IC Lamp**: Ask screen only. A thin rod tilted 12° (0.75pt ink) with a 22pt opal glass sphere "resting" on its tip, held in balance — the balance of the moment before the AI thinks. The light on the wall radiates from the sphere and illuminates the title.
10. **Wall scrim for floating actions**: a floating button at the bottom must sit on a vertical gradient of `wall` 0 → 100%. It must never sit on top of body copy (a floating CTA on the detail screen will otherwise cover the "Why it's rising" section).
11. **Arco geometry**: the arc must **first rise almost vertically** (horizontal offset < 12pt within the first 1/3 of its height), then sweep across in one broad arc and turn downward at the shade. Setting off at a slant like a fishing rod is wrong. The base is a small marble block (18×13pt, `#D9D5CD`→`#BDB8AE` vertical gradient + 0.5pt graphite outline), not a gray bar.
12. **A lamp must stand on something.** The base of the IC lamp rests on a 0.5pt "tabletop line" (bleeding off to the right from beneath the lamp); pendants hang from a line. A floating base immediately looks fake.
13. **Halos stay in bounds.** The center of a halo is ≥ 56pt from the screen edge; for small sources (≤ 14pt) the halo radius is ≤ 120pt. A lamp pressed against the right edge has its halo cropped into a stain on the side of the screen.
14. **Primary action = solid ink bar.** A Flos button is a square-cornered bar, white text on black. The single primary action on a screen uses solid `ink`, `lit` text, and a thin white-line circular switch on the left; only secondary actions are outlined. An outlined white bar looks like a web form.
15. **The tab bar is opaque.** The bottom bar is `wall` at 100% solid, with a 28pt vertical gradient scrim above it. Text beneath must never show through (no "ghost text").
16. **The unlit lamp.** On the Me screen, a suspension wire drops from the last index line and carries a 34pt unlit opal sphere — "signing in = turning on the light". The only light on this screen is inside the sign-in switch.

## 5. The Four Screens

Screen skeletons (these supersede any conflicting parts of the initial concept below):

- boards: date row → the app title in Thin 40 → segments (top line + suspension wire + small unlit sphere) → the top-entry Arco group (left: NR.01 wall label + 56pt icon; right: the large parenthesized numeral beneath the shade) → wall-label list (numerals on the right, no luminous bodies).
- detail: back row → 64pt icon exhibit (casting a shadow on the wall) side by side with the wall-label title → `3 → 31 ( ×10 )` → Pendant Series (only today's lamp is lit; the wall warms around it) → technical sheet → Why it's rising / What it is → switch button at the bottom (with scrim).
- ask: IC lamp at upper right, its light illuminating three lines of large title on the left → suggestion wall labels → input line + switch at the bottom.
- me: a room with the lights off. Title → sign-in wall label (a toggle switch on the right; the indicator light inside it is the only light on this screen) → index rows → a short colophon in small print (date, issue number, number of exhibits) → the app wordmark in oversized thin type to close. The middle of the screen must not contain a large dead-white area; move the colophon up.

Further refinements:

- **One fact, one place.** A given fact appears only once per screen. Writing 3 / 31 / ×10 in both the large numeral and the technical sheet reads as a template. The technical sheet carries only what the large numeral doesn't say: source, launch date, metric, rank.
- **Story before specs.** Order of the detail screen: exhibit and title → large numeral → Pendant Series → **Why it's rising** → What it is → technical sheet. The most valuable sentence must fall within the first screen.
- The Pendant Series carries no value labels: today's value is already in the large numeral (one fact, one place). A "31" beside the lamp collides with the previous day's lamp at the same height and is redundant. The lit lamp is the reading.
- The issue number at the upper right of boards is written out as "Issue 24" rather than with NR., to avoid colliding with the ranking numbers.

Initial concept (retained to show the evolution):

- **boards**: eyebrow with date + issue number; the app title as an oversized Thin headline; segmented navigation using the Pendant indicator; the top entry (by multiple) gets the Lit Niche + wall label + large parenthesized numeral; the rest is a wall-label list, with a small sphere on the right that brightens with the multiple.
- **detail**: a Lit Niche at the top displaying the `feed[0]` icon; a wall-label-style title; "3 → 31 ( ×10 )"; a 14-day Pendant Series; two sections, "Why it's rising / What it is", with small caps eyebrows; a "switch"-style button at the bottom.
- **ask**: a pendant hangs above the title, its light pool illuminating three lines of large title; the three suggestions are three wall labels; the input field is a 1pt horizontal line + a circular switch.
- **me**: the last page of a gallery catalog (colophon): sign-in wall label, index rows (values on the right in graphite), and the app wordmark in oversized thin type to close.

## 6. Motion (beyond static screenshots)

Lights on: the light pool rises from 0 over 0.6s ease-out. When switching segments, the pendant slides along the top line and sways slightly (spring damping 0.7).
