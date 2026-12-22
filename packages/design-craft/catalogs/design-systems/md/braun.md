# Braun v2 — "The Instrument Panel": A Warm-White Body, a Charcoal Display Window, and One Yellow Equals Key

> An independent design-language study inspired by Braun (the industrial design of the Rams / Lubs era and the Braun brand today). Contains no commercial font files and does not use Braun trademarks.
> Version: v3 final, revised after three rounds of on-device review.

**Good for**: utility apps built around numbers, rankings, and metrics (daily data digests, monitoring, finance, health readouts) that want to feel precise, trustworthy, and durable rather than lively. **Not for**: image-led or mood-led content communities, or products for children.

## 0. The Soul, in One Sentence

**The app is not a web page. It is an instrument.** The screen is a warm-white body panel. The single most important number lives in a charcoal display window. There is exactly one color on the whole screen — a yellow "equals key" — and it tells you where to look or press right now. Everything else is grayscale, tick marks, hairlines, and precise small-size labels.

Three sources that make Braun recognizable even with the logo covered:
1. **The ET66 calculator**: the interface divides its labor by keycap color — black and brown for routine keys, green for functions, and **a single yellow "=" key** that draws the eye.
2. **The AB 1 / BN series clocks and watches**: a white dial, fine black tick marks, and **one yellow second hand**. The ticks are the information; the yellow is "now".
3. **T3 / SK 4 / T 1000 audio**: a warm-white body, a regular grid of round perforations, a tuning scale, **a row of band keys (the pressed one sits lower)**, and small sans-serif labels printed directly on the body.

**Anti-pattern (found in the first build)**: "warm gray background + one large dark widget card + an ordinary list" is only a reskin. The Braun quality does not come from color. It comes from **every element looking like a machined part**: it has dimensions, tolerances, and graduations, and it aligns to a shared line.

## 1. Color (Grayscale Is the Body, Color Is the Signal)

| token | Value | Usage |
|---|---|---|
| `shell` | `#EFEDE8` | Body color, full-bleed across the screen (warm white, not pure white) |
| `panel` | `#F8F7F4` | Raised panels / keycaps |
| `groove` | `#E3E0D9` | Recesses: input slots, switch tracks, pressed keys |
| `hairline` | `#D9D6CF` | Hairlines, 0.5pt panel strokes |
| `ink` | `#222221` | Primary text, charcoal controls |
| `graphite` | `#5C5B57` | Secondary text (≥5:1 against shell) |
| `mute` | `#8E8C86` | Tick marks, units, index numbers; supporting use only |
| `window` | `#262624` | Display window |
| `windowText` / `windowMute` | `#F2F0EA` / `#8F8D86` | Primary readout inside the window / scale labels |
| `signal` | `#F2B300` | **The yellow equals key**: one solid fill per screen, with ink text on top |
| `power` | `#3C8F5A` | Green indicator light, used only as a 6pt dot |

- Yellow is a **fill** only (keycaps, the second hand), never a text color. **Each screen makes exactly one yellow "statement"**: either one yellow key, or the second hand inside one display window (a yellow key and a second hand in the same window count as one sentence). Micro scales in list rows are **never yellow** — five yellow second hands in a column instantly demote yellow from "signal" to "decoration".
- App icons are the only outside color allowed: scaled down, with a 0.5pt stroke, like a nameplate set into the body.

## 2. Typography

- Latin and numerals: **Helvetica Neue** (ships with iOS; Braun's former corporate typeface was Neue Helvetica, and its current one is the custom Braun Linear — a humanist sans-serif with almost no stroke contrast). Open-source alternatives: Inter / Nimbus Sans. Readouts and right-aligned number columns use tabular figures (see the mixed-script rules below).
- **Numerals use Light / Regular only. Thin / UltraLight are forbidden.** Thin is the voice of the iOS Lock Screen; Braun's numerals are printed on a dial, and their strokes need real substance.
- Chinese text: **PingFang SC** (open-source alternatives: Noto Sans SC / Source Han Sans). Titles in Medium; Heavy / Black are forbidden.
- **Numerals inside Chinese strings are also Helvetica.** In mixed-script strings such as dates, month headings, and item counts ("24 items today"), set the numeral and Latin runs in Helvetica Neue and leave the Han characters in PingFang, concatenating `Text` by character run. PingFang's numerals are rounder and wider, and they break the "printed on a dial" character the moment they appear. Long body sentences are exempt.
- **Proportional figures for mixed text, tabular figures for readouts.** Helvetica Neue defaults to tabular figures, which leaves so much space around a "1" that a date like "11" appears to be missing a character. Turn on proportional figures in dates, titles, and type-plate values; only the large display-window numerals and the right-aligned multiplier column stay tabular. Where a Han character meets a letter or numeral, add a 1/6 em gap; add none at punctuation.
- Hierarchy (pt): window readout 52–60 Light; page title 30 Medium; item title 17 Medium; body 16 Regular with line spacing +7; **label 11 Medium, tracking +0.6, graphite** — the line of small type printed on the body.

## 3. Shape and Depth

- Corner radii: panels 18, keys 12 or fully circular, icons 11 (at 44pt), display window 16.
- **Matte, never glossy.** A keycap may express its raised form only with a 1px top highlight and a 1px bottom shadow line. Full-surface highlight gradients are forbidden: they turn the yellow key into a piece of gold candy and a long bottom key into glass. Recessed surfaces (grooves, windows) take a 1px inner shadow line along the top.
- No large drop shadows; at most a 1pt contact shadow.
- 8pt grid; 20 margins; text is left-aligned, and number columns are right-aligned into a single vertical line.

## 4. Signature Components

1. **Display Window**: charcoal and recessed (inner shadow line along the top). **Compact**: height ≤ 190pt, with no dead black inside — the large readout and the scale sit side by side or directly against each other. At most one per screen.
2. **Scale**: a time series drawn as evenly spaced vertical ticks (a tuning scale / minute scale), with a row of fine minor ticks beneath; the latest tick is the yellow second hand. The same component appears at three sizes: the large scale in the window, the **micro scale** inside list rows, and the detail window. Repeat one part rather than inventing several.
   Micro scale: 14 ticks × 16pt, in ink, **each tick at least 35% height** (otherwise flat stretches shrink to dots and read as a dotted leader), with the latest tick 2× as thick; add a 0.5pt baseline so it reads as "comb teeth" rather than an "ellipsis".
3. **Key**: a matte circle or rounded square. The primary action is the only yellow key; secondary actions are ink keys (like the black keys on the ET66) or panel keys.
4. **Slide Switch**: a groove track with a charcoal thumb. **Each segment is sized to its content and never wraps** — a label like "Chrome extension" must not break onto two lines.
5. **Band Keys (bottom bar)**: the bottom bar uses no SF Symbols. It is a row of keys in the manner of the T 1000, text only; the selected key is "pressed" (groove fill + ink text + inner shadow line along the top), and the rest are flat graphite text.
6. **LED**: a 6pt green dot plus one line of label text.
7. **Grille**: the holes are **holes** — graphite rather than pure black, 4pt in diameter, on an 8pt pitch, set in a slightly recessed field, with a trace of highlight on each hole's lower edge. Solid pure-black dots read as braille or dot-matrix print. It appears exactly once in the whole app (on the Ask screen), and it must be **large**: it is the AI's "speaker", the hero part of that screen.
8. **Type Plate**: specifications do not use iOS grouped-settings styling. They are a nameplate from the back of the device: a hairline frame, small labels + tabular values, in a two-column grid. Include only facts that are **not** already in the display window; delete any duplicate cells.

## 4.5 Composition

- **No ellipsis truncation** in the display window or the type plate: if it does not fit, delete the secondary text rather than showing "…".
- **No dead band taller than 120pt in the middle of the screen.** Empty space has only two places to go: absorbed by enlarging the hero part (display window, speaker), or settling naturally at the bottom of the page (the end of a top-to-bottom read). Do not pin a footer to the bottom and leave a hole in the middle.
- Each screen has exactly one hero part: Rankings = the display window; Detail = the display window + yellow key; Ask = the speaker; Profile = the sign-in key panel.

## 5. Screen Skeletons (for a Sample Rankings App)

- **Rankings**: body header (label + date + LED); slide switch; the first-place item goes in a compact display window (large multiplier on the left, scale on the right, a type-plate row beneath); the remaining items are numbered rows: `02` / icon / name + subtitle / **micro scale** / right-aligned multiplier.
- **Detail**: matte circular back key + source label; large name title; display window: `3 → 31` + matte yellow `×10` key + scale; `01 Why it's rising` `02 What it is`; type plate; at the bottom, a long ink key + a square panel key.
- **Ask**: a full-width, **large** speaker panel at the top (about 200pt tall: grille + a "3000+ products researched" readout on the right + a "Ready" LED), then title + subtitle. Suggestions form **a single key-matrix panel** (three rows separated by hairlines, an index number at the start of each row, a small circular key at the end). At the bottom, a groove input + yellow send key. No hole in the middle.
- **Profile**: sign-in panel (groove avatar + yellow forward key); settings-row panel; **the type plate follows immediately** (product / version / today), and empty space settles naturally at the bottom.
- Bottom bar: band keys.

## 5.5 Dark Mode (Derived, Not Yet Validated in a Build)

shell `#1C1C1B`, panel `#262625`, groove `#151514`, ink `#EDEBE6`, graphite `#A9A7A1`; the display window inverts to a deeper `#0F0F0E` with a 0.5pt `#3A3936` stroke; yellow and green are unchanged. Think of Braun's black editions (the black ET66, the black-dial BN): the same set of parts in a different body color.

## 6. Never

A second accent color; large areas of yellow; full-surface highlight gradients; frosted glass; emoji; heavy black Chinese titles; Thin numerals; large drop shadows; a generic SF Symbols tab bar; specification tables styled as iOS grouped settings; line or area charts; decorative illustration; any segment that wraps; ellipses in the display window; yellow in lists; pure-black solid dot matrices; a dead band in the middle of the screen.
