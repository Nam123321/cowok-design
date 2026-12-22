# Nothing — Mobile Design Language (v2)

> An independent design-language study, inspired by Nothing. It describes visual principles, font families, and open-source or system substitutes only. It ships no commercial font files and uses no official Nothing photography, logos, or product imagery.

## 0. What makes it recognizable in one second

Cover the logo, and Nothing is still identified by five things:

1. **Dot-matrix type**: Numerals and a small set of Latin letters are drawn as an LED dot matrix (Ndot, descended from the Glyph lights and dot-matrix displays). This is the brand's "voice".
2. **Black, white, grey + one drop of red**: Almost everything is a neutral greyscale. Red appears exactly once, like a recording indicator.
3. **Small monospaced annotations**: Uppercase, tracked-out monospaced micro-labels, like part numbers on an engineering drawing.
4. **Circle + capsule + rounded square**: Nothing OS components are rounded-square widgets, circular buttons, and capsule buttons, assembled on a grid.
5. **Parenthesized numbering**: `( 1 )`, `Phone ( 3 )` — spaces inside the parentheses are Nothing's punctuation signature.

Translated into an app with **no marketing imagery, only CJK text and numbers**: the CJK text does the talking (quiet, thin, never bold), and the numbers do the performing (dot-matrix, large, glowing).

## 1. Evidence (live CSS from nothing.tech, captured 2026-12)

- Font family declarations: `Ndot-Regular / Ndot-Bold`, `NType82-Regular / NType82-Headline`, `LatteraMonoLL`, `Geist Variable / Geist Mono Variable` (Geist is the new system typeface in Nothing OS 5.0).
- Chinese-language rule: `.font-ntype82 :lang(zh){font-weight:400}` — official Chinese text is set in regular weight, never bold.
- Greyscale tokens: black `rgb(4,4,4)`, dm-light `rgb(24,24,24)`, greyscale-100 `#F4F4F4`, 150 `#EDEDED`, 200 `#D8D9D9`, default `#B1B3B3`, 600 `#9B9D9D`, 800 `#6F7070`, 900 `#595A5A`, 1000 `#3C3C3C`. Note that the greys carry a slight cool-green cast (177,179,179); they are not pure neutrals.
- Accent colors: accent-red `rgb(200,16,46)` = `#C8102E`; also yellow `#FFC700` and blue `#002F6C` (not used in this system).
- Shape: capsule buttons at `999px`, small elements at `.5rem`.
- Copy: product names like `Headphone ( 1 ) Pro`, list numbering `( 1 ) ( 2 ) ( 3 )`, uppercase date eyebrows like `NYC, SEPT 2026`.

## 2. Color (dark-first — the default temperament of Nothing OS)

| token | Value | Usage |
|---|---|---|
| `void` | `#000000` | Background. Pure OLED black, so the dot matrix appears to glow |
| `tile` | `#181818` | Widget tiles (the official dm-light) |
| `tile-2` | `#232323` | Secondary surfaces inside tiles; pressed state |
| `rule` | `#2C2C2C` | Hairlines (0.5pt) |
| `ink` | `#FFFFFF` | Primary text; lit dots |
| `ink-2` | `#B1B3B3` | Secondary text (the official default grey) |
| `ink-3` | `#6F7070` | Annotations, units, numbering |
| `dot-off` | `#2A2A2A` | Unlit LED dots |
| `red` | `#C8102E` (brightened to `#E5162F` on screen) | **One instance per screen**: the live dot, the last data point, or the send button |
| `paper` | `#F4F4F4` | The only inverted widget (at most one per screen) |

## 3. Typography

| Role | Brand typeface | Substitute (open-source / system) | Rules |
|---|---|---|---|
| Dot matrix | Ndot | Open-source: Doto (OFL). This system uses a **code-rendered 5×7 dot matrix** with no font-file dependency | Numerals, ×, →, and a few uppercase Latin letters only. Never CJK |
| Latin headings | NType82 | Geist (OFL) / SF Pro | Medium sizes, never heavy |
| Annotations | Lettera Mono | Geist Mono (OFL) / SF Mono | Uppercase, tracking +0.1em, 9–11pt |
| CJK | (NType82 fallback) | PingFang SC | Regular for body text; **Light for headings ≥24pt** (30pt Regular looks bloated on pure black and reads like a system default page). Semibold and Bold are prohibited |

Type scale: `10 · 13 · 16 · 22 · 30` (CJK). Dot-matrix sizes are defined by dot pitch: small 3pt, medium 6pt, giant 12pt.

**Dot-matrix glyph rules**:
- `0` must be a clean oval, **with no slash**. A slashed 5×7 zero reads as `Ø` in a dot matrix, and "06" looks like garbled text. Ndot numerals are rounded.
- Below a 3pt dot pitch, the matrix blurs into a grey block. Don't use it; set small numerals in mono instead.
- Dim the `×` with `ink-3` and keep the numerals in `ink`, so a multiplier reads as an instrument "reading" rather than as "text".
- `.` `,` `:` occupy exactly 1 column and light exactly 1 dot (a 2×2 decimal point in `11.25` looks like a smudge).
- The dot matrix is always rendered at native 1:1 resolution. **Never scale glyphs up 2×2**; to go larger, increase the dot pitch (a scaled-up question mark looks like mosaic pixels, not LEDs).

**Mono tracking applies to Latin only**: The `tracking +1.4` on mono eyebrows applies only to uppercase Latin and numerals. CJK text is always tracking 0 and set in PingFang. In mixed-script lines, split the text into two runs (a tracked-out CJK date string scatters into a row of loose characters and looks cheap). Parenthesized numbering `( 1 )` uses tight tracking; it must not stretch into `(  1  )`.

## 4. Shape and material

- **Widget grid**: 16pt outer margins, 10pt gaps. Tiles have a 26pt corner radius (continuous corners) and 18pt padding. Half-width tiles are square.
- **Circles**: Back, send, and avatar are all perfect circles.
- **Monochrome icons**: Desaturation alone is not enough — a white-background app icon on a black background becomes a white disc that overpowers the title. Follow the approach of Nothing's monochrome icon pack instead: a dark circular base (`tile-2`) plus light line art. Implementation: take the average luminance of a ring around the icon's edge as the "background color"; each pixel's opacity equals its luminance difference from that background, painted in white. Whether the source is dark-on-white or white-on-dark, the result is always "a glowing mark inside a black circle".
- **Capsules**: Segmented controls and primary buttons. Selected = white fill, black text; unselected = `tile` fill, `ink-2` text. A horizontally scrolling capsule row must **bleed to the screen edge** (a label clipped mid-glyph by the 16pt margin looks like a bug).
- **Tab bar**: Lighter than the content. A large white capsule as the selected state is too loud and overpowers the list. Instead: a `tile` capsule containing text only; the selected item is white text with a 4pt white dot beneath, unselected items are `ink-3`. Place a strip of pure black behind the tab bar so the list does not show through underneath it.
- **The primary button is pinned above the bottom safe area**; it does not scroll under the Home indicator.
- **The only permitted gradient**: a 28pt fade to pure black where scrolling content meets the fixed tab bar or bottom button (without it, body text is cut off in a hard line and looks like a rendering error). This is functional, not decorative. **Do not apply it when the page does not scroll** (on a non-scrolling page, the fade covers the lower edge of the red send button and makes it look dirty).
- **Hairlines**: List separators are 0.5pt `rule`. No shadows, no gradients, no frosted glass.
- **Transparency**: Express it by "revealing the internals" — draw the unlit LED dots (like the LEDs visible beneath a transparent back cover).

## 5. Signature components

1. **DotNumber**: 5×7 dot-matrix numerals, with unlit dots drawn in `dot-off` to form a "dot-matrix display". Used for multipliers such as `×489` and dates such as `11.25`. **At most two dot-matrix instances per screen**; any more and it becomes a "font reskin".
2. **Glyph bar chart**: Draw a `series` as LED bars — each bar is 3 dot-columns wide with 1 empty column between bars, and the number of lit dots follows a logarithmic scale. The last bar is red. Use it only as the hero of a detail page; **never place mini bars in lists** (a 10-column × 5-row mini chart is unreadable and looks like barcode noise).
3. **Mono eyebrow**: Short uppercase Latin labels such as `GOOGLE PLAY`, `14 DAYS`, `PEAK`, `TODAY`, set monospaced and tracked out, in `ink-3`. When followed by CJK text, start a separate PingFang run (`GOOGLE PLAY` + a release-date string in CJK).
4. **Parenthesized numbering** `( 1 )`: Reserved for "sections" and "selectable prompts" (the two sections on a detail page, the three suggestions on the ask page). Settings items are not numbered (numbering everything turns it into a verbal tic). A count may also hang beside a title in parentheses: the app title followed by `( 06 )`, echoing the `Phone ( 3 )` naming convention.
5. **Red dot**: A `red` circle 6pt in diameter, meaning "live today".
6. **Inverted widget**: A light `paper` tile with black dot-matrix numerals, at most one per screen, holding the single most important number on that screen.
7. **Dot-matrix date widget** (a translation of the Nothing OS clock widget): a dark tile with `11.25` in dot matrix, and below it the weekday in CJK text + `DAY 24`. The date appears only this once on the screen.
8. **Expressing "empty"**: When there is no content, do not draw a placeholder illustration. Show a disc of entirely unlit dots with a single red dot lit at the center — literally, nothing.

## 6. Page recipes

- **boards**: The header contains only the CJK title (Light) + a parenthesized count `( 06 )` + one line of small text; it does not repeat the date. Segmented capsules (full bleed). Two square widgets: left = the inverted tile with today's largest multiplier, `×489`; right = the dot-matrix date widget. The red dot appears only on the date widget ("live today"). Each ranked list row keeps just four things: mono rank `01` · monochrome icon · name + one line of description · multiplier on the right (large mono Light, with `3→31` in small text beneath).
- **detail**: Circular back button + `( 01 / 06 )`. A large 60pt monochrome circular icon + the name (the part before the colon, Light 26pt) + a one-line summary (the part after the colon), with release information in small CJK text. A full-width "dot-matrix display" widget: the multiplier in giant dot matrix + `3 → 31` + the Glyph bar chart (red on the last bar only). Below it, two blocks: `( 1 ) Why it's rising` and `( 2 ) What it is`. A white capsule primary button is pinned to the bottom.
- **ask**: A 13×13 circular dot disc at a large dot pitch, with a 1:1 dot-matrix `?` centered (too sparse a disc feels empty, and a scaled-up glyph looks like a mosaic; use fewer, larger dots). A large CJK heading in Light. Three suggestion cards numbered `( 1 )( 2 )( 3 )`. At the bottom, a capsule input field + a red circular send button — this is the only red on the ask page, so the header carries no red dot.
- **me**: Signed out = a fully dark dot disc + a single red dot at the center (do not draw a dot-matrix figure; it reads as a keyhole). A sign-in widget. A settings list (unnumbered). At the bottom of the page, the app's name in uppercase dot matrix serves as a nameplate (like the print on the underside of a packaging box), filling what would otherwise be a large blank area.

## 7. Don'ts

- No colored accents (other than the single drop of red), no gradients (other than the scroll-edge fade), no shadows, no frosted glass, no emoji.
- CJK text is never bold and never rendered in dot matrix.
- Red appears once per screen and never signifies "up" (growth is expressed by the size of the white dot matrix itself). If a red dot and a red bar end up in the same widget on the detail page, remove the dot and keep only the red "today" bar.
- Do not stack default iOS List/NavigationBar styling. Do not use the filled style of SF Symbols; use thin outlines only.
- Do not put more than four kinds of element in one row. Do not combine a dot-matrix rank + a dot-matrix multiplier + a mini chart.
- No filler widgets (an `ON BOARD` tile that merely counts 06 products carries zero information). Every widget must answer a question the user genuinely wants answered.

## 8. Compliance

Reference font family names only. The interface uses a code-drawn dot matrix in place of Ndot. The Nothing name, logo, and product photography do not appear. App icons come from the host app's real data.

## 9. Review conclusions and next-round to-dos

Keep (the parts already worth a screenshot):
- The two widgets at the top of boards: the inverted `×489` + the dot-matrix date `11.25` with a single red dot. This is the screen in the system that most resembles Nothing OS.
- The "dot-matrix display + Glyph bars" on detail: unlit dots as the ground, and today's bar in red, so "up from 3 to 31" reads at a glance.
- Monochrome icons: 6 icons from different sources are unified into "a glowing mark inside a black circle", and the list reads as one system for the first time.
- The "empty disc + one red dot" on me: expressing "nothing here yet" without an illustration is a very Nothing kind of humor.

Not yet good enough (fix these first in the next round):
- The ranked list is still a conventional three-column layout and lacks a structural move that only Nothing would make. Consider turning the right-hand multipliers into a column of monospaced numerals on a shared baseline, with the `×` aligned into a single vertical line, like a table of instrument readings.
- The two text blocks on detail and the suggestion cards on ask use the same dark tile, so the rhythm is a little flat. One of the two could use hairlines only, with no fill.
- There is too much blank space between the settings list and the nameplate on me. The nameplate could move up to sit against the list, or the version number `1.0.1` could be placed inside the nameplate.
- The CJK Light headings use PingFang as a substitute. For production, try pairing Geist (the open-source approximation of NType82) with Source Han Sans Light, and check whether the Latin and CJK text match in typographic color.
