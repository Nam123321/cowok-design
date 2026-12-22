# Teenage Engineering — Mobile Design Specification v2

> Version: v2 · 2026-12-06 (revised twice after on-device screenshot critiques; see §7)
> Evidence: the live CSS at teenage.engineering (the `--te-*` variables and `@font-face` rules in `root.css`), the copy structure of the EP–133 and OP–1 field product pages and the EP–133 user manual, and the industrial details of the physical products (OP–1 field, EP–133 K.O. II, TX–6, TP–7).

## 0. In One Sentence

**The manual for a small aluminium instrument, and the screen built into it.** A body in white and very pale grey, Univers set so thin it nearly breaks, and a small black screen lit with four encoder colors. No stacked shadows, no gradients, no bold. Hierarchy comes from type size and whitespace alone.

These are the things that make TE recognizable with the logo covered:

1. **Extremely light type.** The website loads only two weights of Univers, Thin (100) and Light (300), with Hiragino W1 / W3 as the CJK fallback. TE never shouts in bold; it builds hierarchy from **very large thin type** and **very small thin type**.
2. **The model number is the name.** `EP–133 K.O. II`, `OP–1 field`, `TX–6 field mixer`: capital letters + an **en dash (–)** + digits, followed by a lowercase English word.
3. **Double-parenthesis numbering.** The manual writes `((1)) hardware overview` and `((11)) effects`; the product page writes `((1)) mt 83352 laser engraved.`. This is the most distinctive punctuation in TE copy.
4. **All lowercase, short sentences, dry humor.** `if it feels thinner. it is.`
5. **Four encoder colors.** The four knobs on the OP–1 are blue / green / white / orange, and the website CSS carries exactly `--te-blue #0071bb`, `--te-green #006837`, and `--te-orange #f05a24`, plus `--te-yellow #fab413` and `--te-red #b81d13`. Color is used only on "points": knobs, LEDs, and graphics inside the screen. It never fills a large background.
6. **A small black screen.** The body is light; the only dark surface is the inset OLED screen. Monospaced type, tick marks, and colored vector graphics exist only inside it.

## 1. Color (all values taken from the website CSS)

| token | value | usage |
|---|---|---|
| `canvas` | `#FFFFFF` | Page background |
| `body` | `#F5F5F5` (`--te-white`) | Body blocks / product background tiles |
| `rule` | `#E5E5E5` (`--te-grey-100`) | Hairlines |
| `key` | `#E5E5E5` face + `#CCCCCC` bottom edge | Keys |
| `ink` | `#0F0E12` (`--te-black`) | Body text, large numerals |
| `ink-2` | `#767676` (`--te-grey-600`) | Secondary descriptions |
| `ink-3` | `#B2B2B2` (`--te-grey-300`) | Labels, index numbers |
| `screen` | `#0F0E12` | Inset display |
| `orange` | `#F05A24` | The only "signal" color: multiples, send, current-page LED |
| `blue` | `#0071BB` | Encoder 1 |
| `green` | `#006837` | Encoder 2 |
| `yellow` | `#FAB413` | In-screen highlight |

Rule: on any single screen, the total **area** of orange never exceeds one key. The four encoder colors appear only inside a display, or as dots with a diameter ≤ 14pt.

## 2. Typography

iOS does not ship Univers. Substitute a neo-grotesque of the same lineage, and **use only the light weights**:

- Latin and numerals: `HelveticaNeue-Thin` / `HelveticaNeue-Light` (stand-ins for Univers TE20 Thin/Light). Large numerals are always Thin.
- Chinese: `PingFangSC-Light` for body text, `PingFangSC-Thin` for large titles, and `PingFangSC-Regular` only for small text ≤ 13pt, to keep it legible. **Medium / Semibold / Bold never appear anywhere in the app.**
- Screen type: numerals and labels inside the black display are monospaced (SF Mono, `.monospaced`), standing in for TE's TechnoType screen face. **Monospace lives only inside the screen.**
- Latin labels are all lowercase; model numbers use the en dash `–`.
- When a product name contains Korean or Japanese, switch to an equally thin CJK face (for Korean, `AppleSDGothicNeo-Thin` at large sizes and `-Light` in lists). Otherwise the system falls back to Regular, and the mismatch in weight next to Helvetica Thin is jarring.

Type scale (pt): `10 label · 13 caption · 16 body · 22 title · 34 page title · 88 giant numeral`. No intermediate steps.

## 3. Grid and Shape

- 4pt base grid, 20pt page margins.
- Corner radii: tiles 12pt (the mobile website's tile radius is ≈ 2.55% of screen width), keys 8pt, displays 10pt, app icons 8pt. No large pill-shaped buttons.
- No drop shadows. A key signals "pressable" only through a 1.5pt bottom edge one step darker than its face.
- **White keys sit only on the grey body strip; any key placed on a white page uses the `body` grey face.** A white key on a white page loses its top edge, so a back key ends up looking half drawn.
- **Whitespace must be intentional.** No large empty hole is allowed in the middle of a page; a third of the screen left blank reads as a missing component. When a page needs filling, the first choice is another small display: on a TE machine, the screen is where "current state" lives.
- Hairlines are 0.5pt in `rule`.

## 4. Signature Components

1. **Model header** (top of every page): on the left, the model number `ST–1` plus a lowercase word (`signal` / `ask` / `me`); on the right, the date in small type. It reads like a product page header.
2. **((n)) numbering**: sections and lists always use `((01))` in `ink-3`. **It never takes a column of its own.** It sits with the source in the line of small type above the name. A dedicated 34pt column wastes width and reads like line numbers.
3. **Display**: black background, 10pt radius, monospaced type inside, plus **dot-matrix bars**. Each bar is built from 3pt square dots, like the pixel screens of the EP–133 and OP–1; never draw thick solid white bars, which look like a stack of bricks. Unlit dots use 7% white, giving the screen its pixel texture. This is the only place data visualization appears in the app. Dots are white only; the single emphasized bar is orange.
4. **Encoder strip** (TE's most essential signature): the bottom of the OP–1 screen always shows four colored parameters, mapped one-to-one to the blue / green / white / orange knobs on the body. Every display carries a four-cell parameter strip along its bottom edge. Each cell = a small colored circle (the encoder) + a lowercase label + a monospaced value. The four colors have **fixed positions**: cell 1 blue, cell 2 green, cell 3 white, cell 4 orange. **The orange cell must point to the orange thing on the screen** (boards: the index of the orange bar; detail: the multiple). **The strip never repeats a value already set as a giant numeral on the page**; a figure like ×489 is written once. Every cell must carry information. No filler cells, such as a cell that only restates the source.
   - The strip can also be an **action map**: the ask page maps three suggestions + send onto the blue / green / white / orange cells, and the keys below carry dots in the matching colors. The screen explains what each of the four keys does, just as the OP–1 screen labels the function of its four knobs.
   - **Each cell's value is at most 5 characters, or 3 CJK characters.** If it does not fit, write an index (`01` / `02` / `↑`) and leave the full text to the key face. There are no dividers between cells, so long labels will always collide and run together into a single string.
5. **Knob gauge**: each list row has a 24pt knob on the right with a 270° scale. The pointer angle = the position of log(multiple), read together with the number. The outlier (the largest multiple on the board) gets an orange pointer; all others are ink. It turns a column of numbers into a row of "knobs turned to different positions", which reads more like an instrument than numbers alone.
6. **Key**: a square key with a 1.5pt bottom edge one step darker. The bottom navigation is a `body` grey body strip carrying three **white-faced** keys (a white key only looks like an OP–1 field key when it sits on a pale grey body). The current page's key lights a 6pt orange LED in its top-left corner. A key face carries only a short native-language label + one lowercase English word, with no index number.
7. **Action key**: the page-level primary action = one **square** orange key (holding only an arrow or a single character), next to a white key that spells out the action. Never build a full-width orange CTA; it reads as a template at first glance.
8. **Spec list**: a lowercase heading, then "label — value" line by line, separated by hairlines. Modeled on the website's `dimensions and weight` block.
9. **App icon**: placed in a small 8pt-radius frame with a `body` grey fill and a 0.5pt `rule` stroke. Product icons often have white backgrounds; placed directly on a white page, a white-background app icon simply disappears.

## 5. Organizing the Four Pages

- **boards**: model header → giant thin numeral for today's peak multiple + the product name to its right → display (6 dot-matrix bars + encoder strip: signal count / issue number / median multiple / index of the peak) → segmented control (lowercase text + an orange dot under the current item, 13pt) → list. Each row: icon frame on the left; in the middle, the small-type line `((01))  google play`, the name (Helvetica Light 17), a one-line localized description, and two lines of why (`ink-2`); on the right, the knob plus the multiple in thin type.
- **detail**: grey-faced back key + page number → source and icon → oversized thin name + localized secondary name → display (14-day dot-matrix bars + encoder strip: start / end / days / multiple) → `((1)) why it's rising`, `((2)) what it is`, `((3)) specs` → body strip: a white key reading "ask about this direction" + a square orange key →.
- **ask**: oversized thin title + one line of description → **the display is the input field**: small `ready` text in the top-left corner, placeholder text and an orange cursor in the middle, and an encoder strip `01 / 02 / 03 / ↑` along the bottom edge mapping the four keys below → **2×2 pad grid**: three grey-faced keys (blue / green / white dot, thin numeral index, a one-line label, a one-line caption in small type) + a fourth orange "send" key. The label must fit on one line; **never hard-wrap a label by character width**. Narrow pads will otherwise break a short phrase in the middle of a word.
- **me**: model header → status display (model, version, issue number, and a large "signed out" state; encoder strip: records / agent / version / sign-in) → a row of keys: a square orange "sign in" key + a wide grey-faced key reading "phone number + code" → `((1)) settings` spec list rows (each row starts with an encoder dot in the same color as its strip cell) → `((2)) this device` spec list (model / version / issue number / date, modeled on the website's `dimensions and weight`) → a single engraved line at the very bottom: `app name · maker` + four colored dots. Fill the page with spec lists, leave no holes, and do not build a separate nameplate card.

## 6. Don't

- Bold type, gradients, frosted glass, large colored backgrounds, emoji, or large filled-style SF Symbols icons.
- Card shadows.
- Orange as a theme color, flooding buttons and headings.
- Uppercase English labels (TE is lowercase).

## 7. Revision Notes (visual findings folded back into the spec)

### First revision
- **What worked**: large Thin numerals (×489 at 88pt), PingFang Thin large titles, and the small black screen already carried the "lightness" of the TE website.
- **Problem 1: only black, white, and orange remained, which reads as Nothing, not TE.** Half of TE's recognizability comes from the playfulness of the four encoder colors, and they appeared only once, in a corner of the me page. → Added the §4.4 encoder strip and the §4.5 knob gauge.
- **Problem 2: the list was too dense, and the index column on the left wasted width.** → The index moved into the small-type line.
- **Problem 3: white icons disappeared on the white page.** → §4.9 icon frame.
- **Problem 4: grey keys in the bottom bar looked like system buttons, and the full-width orange CTA looked like a template.** → §4.6 body strip + white keys, §4.7 square orange key.
- **Problem 5: three wide grey cards on the ask page looked like an ordinary list, with a large empty area below.** → Replaced with three square pads.
- **Problem 6: the nameplate on the me page was a stroked rounded card, no different from a card in any other app.** → Replaced with an engraved label.

### Second revision
- **What worked**: once the encoder strip went in, the screen immediately looked like an OP–1. The knob gauge turned the list into a row of knobs turned to different positions, the most screenshot-worthy detail in the app. With white keys sitting on the grey body strip, the bottom bar finally looked like the lower half of a machine.
- **Problem 1: a white key placed on a white page lost its top edge.** → §3 white keys only on the body strip.
- **Problem 2: ×489 was written twice, once as the giant numeral and once in the encoder strip, and a "source" cell was pure filler.** → §4.4 the strip never repeats, and the orange cell points to the orange bar.
- **Problem 3: thick horizontal bars looked like a stack of bricks.** → §4.3 dot-matrix bars.
- **Problem 4: the ask and me pages each had a third of the screen empty in the middle.** → §3 whitespace must be intentional; the ask display doubles as the input field, and the me page gains a status display.
- **Problem 5: a Korean product name fell back to Regular, leaving one heavy and one thin face side by side.** → §2 thin faces for CJK names.

### Final polish pass (visible flaws fixed within the same round)
- **What worked**: the dot-matrix screen is the most "TE" stroke in the whole set, and the boards and detail screens would not look out of place on the TE website. The thin Korean face brings a Korean product name to the same weight as Helvetica Thin. On the me page, the "signed out" status display + the square orange key look like the first screen after a machine powers on.
- **Problem 1: long labels in the ask encoder strip ran together into one string.** → §4.4 length limit on each cell's value.
- **Problem 2: three narrow pads hard-wrapped their labels.** → The ask page moved to a 2×2 pad grid; the fourth pad is the orange send key, matching the strip's four colors one-to-one.
- **Problem 3: the me page still had a hole below settings.** → Added the `((2)) this device` spec list and reduced the nameplate to a single engraved line.
