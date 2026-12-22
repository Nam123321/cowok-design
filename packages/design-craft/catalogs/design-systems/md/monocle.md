---
version: v3.1
name: Monocle (inspired) — Briefing Paper
description: "An independent design-language study inspired by Monocle: a printed briefing on warm uncoated stock. Ink-black type, hairline and double rules, lettered section tabs, numbered entries, sturdy old-style serif numerals, and exactly one hit of yellow per screen. Feels like a well-edited magazine page, not an app template."
inspired_by: Monocle (magazine, radio, shop) — study only, no logo, no photography, no font files
colors:
  paper: "#F2EEE4"
  paper-deep: "#E7E1D3"
  ink: "#151515"
  ink-2: "#4D4A44"
  ink-3: "#7A756B"
  rule: "#151515"
  rule-soft: "#CFC7B7"
  yellow: "#FFD21F"
typography:
  masthead: { fontFamily: PingFang SC, fontSize: 26px, fontWeight: 600, letterSpacing: 0px }
  kicker: { fontFamily: Helvetica Neue / PingFang SC, fontSize: 11px, fontWeight: 700, letterSpacing: 1.4px, case: upper }
  name: { fontFamily: Charter Bold (Hangul → Apple SD Gothic Neo), fontSize: 19px, fontWeight: 700, note: "product name before the first colon; 34px on detail" }
  deck: { fontFamily: PingFang SC, fontSize: 15px, fontWeight: 500, lineHeight: 1.45, note: "descriptor after the colon; 19px semibold on detail" }
  headline: { fontFamily: Charter Bold → PingFang SC Semibold fallback, fontSize: 21px, fontWeight: 600, lineHeight: 1.35 }
  title: { fontFamily: Charter Bold → PingFang SC Semibold fallback, fontSize: 16px, fontWeight: 600, lineHeight: 1.4 }
  body: { fontFamily: PingFang SC, fontSize: 15px, fontWeight: 400, lineHeight: 1.55 }
  figure-xl: { fontFamily: Charter (Plantin stand-in), fontSize: 60px, fontWeight: 900, note: "× sign set separately at 0.55× in Roman" }
  figure: { fontFamily: Charter, fontSize: 22px, fontWeight: 700 }
  folio: { fontFamily: Charter Italic, fontSize: 13px, fontWeight: 400 }
rounded:
  everything: 0px
  roundel: 9999px
  icon: 3px
spacing:
  margin: 20px
  rule-heavy: 2px
  rule: 0.5px
  row-gap: 16px
---

# Monocle (inspired) — Briefing Paper · v3.1

All dimensions are iOS points. Reference device iPhone 17 Pro (402 × 874 pt). Light appearance only: Monocle is print.

## 1. Soul (what you would recognize with the logo covered)

Monocle is not "beige plus serif." Its identity comes from **editorial order**:

1. **Paper, not screen.** Warm, uncoated white stock (`paper #F2EEE4`) and ink-black type. No shadows, no rounded corners, no gradients. Hierarchy comes only from weight, size, and rules.
2. **Rules are the skeleton.** A 2pt heavy ink rule opens a section, a 0.5pt hairline separates entries, and a thick-and-thin double rule closes it. Every divider is a rule, never a card.
3. **Lettered sections.** The magazine is organized into A/B/C/D/E (Affairs/Business/Culture/Design/Entertaining); we map the app's five channels directly onto square A–E letter tabs.
4. **Numbers and folios.** Entries are numbered 01–06 in sturdy old-style serif numerals; "01 / 06" in the top-right corner of the detail screen reads like a page number.
5. **One stroke of yellow.** Yellow appears once per screen, like a highlighter or the yellow cord in the shop: the selected state, the block behind the lead figure, the sign-in block. More than one and it turns cheap.
6. **Bilingual typesetting.** The Plantin + Helvetica pairing becomes PingFang SC for Chinese (in Helvetica's role) and Charter for Latin letters and numerals (in Plantin's role). Small English kickers are set in Helvetica Neue Bold, uppercase and tracked, as an accent only.

## 2. Color

| Role | Value | Usage |
|---|---|---|
| paper | #F2EEE4 | All backgrounds |
| paper-deep | #E7E1D3 | Fact boxes, input-area fill |
| ink | #151515 | Type, heavy rules, square letter tabs |
| ink-2 | #4D4A44 | Secondary body text (≈8:1 on paper) |
| ink-3 | #7A756B | Non-critical annotations and unselected tabs only |
| rule-soft | #CFC7B7 | Hairlines inside lists |
| yellow | #FFD21F | Once per screen |

## 3. Typography

- All Chinese text is set in PingFang SC. (iOS ships no Simplified Chinese serif; Hiragino Mincho is missing many Simplified glyphs and must not be used.) Headings are Semibold, body is Regular, with generous line height.
- Numerals and Latin: Charter. (Open-source alternatives: Source Serif 4 / Crimson Pro. The ideal reference face, Plantin, is not bundled.) Multipliers and entry numbers use Charter Black/Bold.
- Kicker: Helvetica Neue Bold 11pt, uppercase, +1.4 tracking. Chinese kickers use PingFang Semibold 11pt, +1 tracking.

## 4. Signature Components

- **Masthead**: a fine folio line at the top, a 2pt heavy rule, the app title set large, and a two-line date on the right.
- **Section tabs**: an 18pt square letter plus the channel name. Selected = ink type on yellow; unselected = ink type in an ink outline.
- **Lead entry**: number 01 and an oversized Charter multiplier, with a yellow highlighter band behind the lower half of the figure; then the title, the reason, a data line, and a bar chart.
- **Numbered rows**: number on the left, title and reason in the middle, a 44pt square icon on the right (3pt radius + 0.5pt ink border), and a single data line beneath.
- **Fact box**: a table opened by a heavy rule, with kickers on the left, Charter values on the right, and hairlines between rows.
- **Roundel**: the only circle allowed — a 1pt ink ring (the lens) containing a Charter numeral. Fill it yellow only when it is the sole yellow on that screen.
- **Tab bar**: text only, with a 0.5pt ink rule along the top. The selected item gets a 2pt ink bar beneath it (not yellow; yellow is reserved for content).

## 5. Layout

- Margins of 20; vertical rhythm in multiples of 8.
- No cards, no shadows, no decorative SF Symbols (only typographic marks such as the arrows → and ‹ are allowed).

## 6. Do / Don't

- Do: let typography do all the work; make the numbers big and hard.
- Don't: rounded cards, gradients, frosted glass, colored icons, yellow scattered everywhere.

## 7. v2 Revisions (after reviewing the first on-device build)

The problem with the first build: everything was **too heavy and too large**, closer to a poster than to Monocle's dense, fine, unhurried page. Revisions:

1. **Turn the volume down a notch.** App title 36→26, detail title 28→24, list title 17→16. Monocle's force comes from contrast (one hard figure against a field of fine type), not from making everything bolder and bigger.
2. **Remove navy.** Dark-blue bars with a black final bar read like a color mistake. Charts use ink only: thin bars (gap ≥3pt) on a 1pt baseline. The one bar that marks the jump is yellow (see 3).
3. **Yellow = "today's moment."** Yellow has exactly one meaning: the instant of the surge. It may appear on both the multiplier's highlighter band and its corresponding final bar (same meaning, same line of sight) and nowhere else. On the Ask screen the send button, and on the Me screen the sign-in block, are the only yellow.
4. **Multiplier typesetting.** The "×" is set separately in Charter Roman at 0.55× the figure size, baseline-aligned; the numerals are Charter Black. The large × in the first build looked clumsy.
5. **Section tabs: lighter, and on a single line.** 14pt square letters. Selected = paper-colored type on ink; unselected = an unboxed letter in ink-3. All five items must fit on one line, never clipped.
6. **List rows rebuilt as briefing entries.** First line: number (Charter Bold) · 22pt small icon · source kicker … multiplier at the far right (Charter Black 22). Below: the title, the reason (two lines), and a data line with a mini bar chart. The multiplier aligns to the right margin and no longer floats.
7. **Titles lead with Charter Bold.** Latin product names in a title are set in Charter, and Chinese falls back automatically to PingFang bold. A serif product name inside a line of sans is the flavor of Monocle's bilingual typesetting. (Fallback weight to be verified on device in the second build.)
8. **Don't say it three times.** Any piece of information appears once per screen. (In the first build, the source name appeared three times on the detail screen, and the "Me" label three times on the Me screen.)
9. **Print end marks.** Add a small solid square ■ after the final paragraph of body text (the magazine end mark), and a folio line at the foot of the page — "App Title · 25 November · 01" — in Charter Italic with small PingFang.
10. **The Me screen as a subscription card.** The sign-in block is a yellow card with a 0.5pt ink border, containing a kicker, "Sign in", a short explanation, and an ink circular arrow roundel on the right. Version information and the colophon follow the list directly, so the lower half of the screen is not left as a blank sheet.

## 8. v3 Revisions (after reviewing the second on-device build)

The second build confirmed it: **a Charter Bold lead with PingFang fallback** is the most Monocle stroke in this language. A Latin product name in bold serif inside a line of Chinese reads as a magazine at once. This revision promotes it from accident to structure:

1. **Split the title into name and deck (the core change).** Break the title at the first half-width colon. Before the colon is the **name** (Charter Bold; 19pt in lists, 34pt on detail); after it is the **deck** (PingFang Medium 15pt; Semibold 19pt on detail). This is the magazine's headline + standfirst structure, and it also eliminates orphaned fragments wrapping onto a line of their own. With no colon, the whole string is the name.
2. **The highlighter marks numerals only.** The yellow band sits behind the multiplier's digits only (not the ×), at a height of 30% of the font size, close to the baseline. It is counted in layout (3pt of padding on each side of the digits) and never crosses the page margins. In the second build the yellow block broke through both margins.
3. **List rows no longer repeat the source.** When all six entries share one source, restating it on every row is noise. First line: number · name … multiplier. Second line: the deck. Third line: the reason (ink-2, two lines). Last line: 20pt icon + metric, start→end + mini bar chart. The source appears once, on the detail screen only.
4. **The Ask screen carries its layout with type size.** Main heading 30→40pt with line height +8, set as cover-style display type. The numbered questions below stay as they are; the input field sits flush to the bottom. White space is composed, not left over.
5. **The Me screen gains a small "Today's Issue" cover.** Using real data (date, weekday, 24 entries, today's highest multiplier), set a small paper-deep cover: a 2pt top rule, a kicker, the app title, a large Charter Black figure, and "See the ranking →". It gives the screen the feel of an object, in place of blank space. The colophon drops to the foot of the page.
6. **Yellow count, re-audited.** Ranking: the lead multiplier's highlighter + its final bar (same meaning). Detail: the same. Ask: the send button. Me: the sign-in card. Every screen still has exactly one yellow moment.

## 9. v3.1 Final Pass (after reviewing the third on-device build)

The third build meets the bar. The name/deck split gives the ranking and detail screens a true magazine headline + standfirst skeleton for the first time; the highlighter marks numerals only and stays inside the margins; the "Today's Issue" cover gives the Me screen its sense of object. Remaining issues and final decisions:

1. **The colophon does not repeat the version number.** In the third build, the Me screen printed "1.0.1" both in the "About" row and in the colophon at the foot of the page — a violation of §7.8. The colophon keeps only the ring + "App Title · Publisher". (Corrected in the final third build.)
2. **The white space on the Ask screen is the permitted maximum.** On the 17 Pro there is roughly 250pt of empty space between the question list and the input field; smaller devices close it up naturally. If it needs tightening further, move the input field directly beneath the question list (a form set into the page) rather than filling the space with decoration.
3. **Two final bars of equal height.** When the last two data points are equal (e.g. 31, 31), only the last bar is yellow; the meaning is still "today." Do not switch to marking the maximum because it looks better.
4. **No Simplified Chinese serif on iOS is a hard constraint.** Chinese never goes into serif. Serif carries only Latin product names, numerals, entry numbers, and folios. If an OFL font can be bundled in future, Noto Serif SC may be trialed for large Chinese headings other than the detail-screen name, but only after an on-device comparison; it is not enabled by default.

## 10. One-Page Cheat Sheet (for the next implementer)

Paper #F2EEE4 · ink #151515 · yellow #FFD21F (one "today's moment" per screen) · 0 radius · 2pt heavy rule to open / 0.5pt hairline between entries / double rule to close · A–E square letter tabs · 01–06 hanging Charter numbers · name in Charter Bold + deck in PingFang · multiplier = small Roman × + Charter Black numerals · bar charts in pure ink, final bar yellow · ■ end mark · folio at the foot of the page · no shadows, no gradients, no frosted glass, no decorative icons.
