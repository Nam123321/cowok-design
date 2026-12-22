# Amie v2 — Mobile Design Specification (inspired by Amie)

> Version v4 (final). An independent design-language study inspired by the calendar and to-do product character of Amie (amie.so). Contains no Amie assets, font files, mascots, or official imagery.

## 0. Soul
**A sheet of warm-white calendar paper in morning light: 99% quiet paper white and ink gray, 1% candy-colored blocks of time. Color grows only on "your things," and every block looks like a soft candy you could pick up with your fingers.**

In Amie's own words: "A little bit of color is more colorful than color everywhere." Cover the logo and you still recognize it, not by any single color value but by three things:
1. A calm monochrome skeleton plus a small number of pastel event blocks (pastel fill / deep ink text of the same hue / one saturated vertical edge).
2. Calendar grammar: the week strip, the today dot, the left time gutter, the red "now" line, the event detail card.
3. Physical delight: circular checkboxes, capsule buttons, soft-shadow lift, small keycap labels, every detail aligned to 4pt.

## 1. Color
| Role | Hex | Usage |
|---|---|---|
| Paper bg | `#FBFAF7` | Global background. Warm white, not pure white |
| Surface | `#FFFFFF` | Lifted cards, the tab capsule, input fields; 1px `#EDEBE6` hairline + a very faint shadow |
| Ink | `#1E1D1B` | Headings, primary button fill |
| Muted | `#8F8C86` | Secondary text, weekdays, time-gutter labels; the lighter `#C4C1BA` for dividers and unselected states |
| Coral accent | `#FF5F57` | Only for: the today dot, the "now" line, and a small touch on one primary action |

**Event pastels (fill / ink / edge triplets, cycled in list order)**
- Cherry `#FFE4E4` / `#C7354B` / `#FF7A8A`
- Tangerine `#FFEBD9` / `#B85B12` / `#FF9F45`
- Lemon `#FFF4C2` / `#8A6A00` / `#F5C518`
- Mint `#DDF4E5` / `#1D7A47` / `#3CC47C`
- Sky `#DFEDFF` / `#1E63C4` / `#4C9BFF`
- Lilac `#ECE6FF` / `#5D3FC4` / `#9B7BFF`

Rules: text inside a block always uses the deep ink of its own hue, never black. No pastel appears outside a block — navigation, headings, and backgrounds all stay monochrome.

## 2. Typography
- Latin / numerals: the character of Inter → on iOS use the system SF Pro (`.system`), with negative tracking at large sizes (-0.8 at 34pt); numerals always use `monospacedDigit`.
- Chinese: the system PingFang SC. No serifs, no display faces.
- A flat hierarchy: 30 bold page header / 17 semibold block title / 15 regular body / 13 medium secondary / 11 semibold uppercase eyebrow (tracking +0.6).
- Open-source alternatives: Inter (SIL OFL), Source Han Sans.

## 3. Shape and Material
- Corner radii: event blocks 10, cards 16, buttons full capsule, app icons 22% continuous corners.
- A 3pt saturated vertical edge on the left of each event block (its corners follow the block).
- Shadows only for things that are "lifted": the tab capsule and the primary card; `black 6% y4 r16` + `black 4% y1 r2`.
- 4pt grid, 20 horizontal page margins.

## 4. Signature Components
- **Week strip**: Mon … Sun plus dates. Today is a solid coral circle with white text; weekend dates drop to `faint`.
- **Calendar switcher**: segments = the sidebar calendar list. **Unselected items carry no colored dot** (five colored dots plus six color blocks is rainbow overload); only the selected item is an ink capsule with a white dot.
- **Time grid (the most important component)**: any "series of things" sits on the grid. A 44pt left gutter holds the ordinal (`01`…`06`, like times of day), a `#EDEBE6` hairline runs full width across the top of each row, event blocks are inset within the grid, and paper white shows between blocks. Without the grid it is only a list of cards, not Amie.
- **Time block**: light pastel fill + 3pt saturated vertical edge + 10 radius; height = 44 + 18·log10(multiplier) (×5.5≈57, ×489≈92). **Empty color inside a block ≤ 40%** — with 52+20·log, the lower half of blocks 03–05 was all empty yellow and empty green, like a form left unfinished. Tiers: <72 gets two lines (icon · name · truncated subtitle · multiplier / data row); ≥72 gets three lines (name · multiplier / subtitle / data row). **Every block has a data row pinned to its bottom** — a single-line block with an empty lower half reads as unfinished. The blank space in the middle of a long block (N°1) is "duration" itself and is allowed; this is the fundamental difference between a calendar block and a card. The "why" does not go inside the block. The block's right edge sits 16 from the screen edge, and blocks need not span the full width: **leave a 16pt paper-white "overflow gutter" on the right** so the grid lines show through and the colored area naturally falls to around 30%.
- **Lifted block (a frozen micro-interaction)**: at most one element per screen is in the "picked up by a finger" state — `scale 1.015`, a 1pt stroke in the same-hue saturated edge color (40%), a `black 12% y12 r22` shadow, and a 22×4 drag handle at the bottom. **No white inner stroke** (it looks like a white frame from a rendering error). On boards, it goes to N°1.
- **Now line**: coral 1.5pt + a 7pt dot. The dot sits on the edge line of the left gutter, the line ends at the block's right edge (it does not enter the overflow gutter), and it never touches a block.
- **All-day bar**: an "all-day" row above the grid that states the day's overall event (`Issue 24 · 6 things worth doing`), like a calendar's all-day event.
- **Event detail row**: an SF icon (gray 15pt, 44 wide) + **the value only**. Do not write redundant labels such as "Release: releasing July 2026". A real calendar's detail row is simply "🕘 Wednesday, November 25", with no field name; if needed, follow the value with a small gray annotation.
- **Mini month calendar**: the sequence must align with real dates — a 14-day sequence ending on 11-25 (Wednesday) starts on 11-12 (Thursday). Each cell shows the date number, the value is expressed through color depth, today has a coral stroke, and today's cell shows the numeric value. Placing the last day on a Sunday is wrong.
- **Circular checkbox**: only for rows that are truly "to-do / checkable"; never shown together with a chevron. Category markers always use the "3pt colored vertical bar" (the event language), **not a small stroked square** (it reads as a checkbox).
- **Tear-off calendar sheet (the only "toy" in the entire app)**: a 168×150 white paper card with a 34pt coral band at the top reading "November · Wednesday", a 64pt bold "25" in the middle, and gray text "Issue 24" below. The whole card is rotated -4°, with real app icons stuck to the paper's corners like stickers (3pt white border, each at its own slight angle, soft shadow). The binding holes sit in the **white margin above** the coral band (leave 10pt of white at the top of the sheet, then a 32pt coral band); **the holes must never overlap text** (such as the "November · Wednesday" label). It turns "today" into something you can touch — Amie's delight is object-like, not gradient-based. Used once only, on ask.
- **Calendar color-ring avatar**: the avatar on me = a paper-white circle + an ink character + an outer ring of 6 arcs in the pastel edge colors (matching the colors of today's 6 items). Color occupies only one thin line.
- **Keycap**: a return keycap at the right of the highlighted row in the command panel (use the SF Symbol `return`; **never the `↩` character** — iOS renders it as a blue emoji keycap). White background, 1px hairline, and a 1.5pt shadow edge one step darker at the bottom. It carries the precision of Amie's "keyboard-first" desktop app.
- **Floating tab capsule**: white background, three icons, the selected item an ink capsule with a label.
- **Fixed bottom bar**: any button bar fixed to the bottom needs a 28pt paper-white fade above it; never cut body content hard in half.
- **One mass of ink per screen**: at most one large solid ink element (primary button / large avatar) per screen; the selected tab capsule does not count.

## 5. The Four Screens
- **boards**: page-header date + Today button → week strip → calendar switcher → all-day bar → time grid (01–06 in descending order of multiplier, N°1 lifted, the now line at the top edge of the first row). **All 6 blocks must land above the tab capsule**; one screen is one complete day.
- **detail**: top bar (back / "List · No. N" / more) → pastel header card whose color follows the item's color in the list (an item ranked 5th → sky blue), with a 48 icon and the name in a row, the tagline below, and a large ×10 multiplier at the bottom right; card height ≤ 150 → detail rows ×3 (values only) → mini month calendar (cell height 30) → notes: why it is rising and what it is (must be fully readable on the first screen) → fade + two capsule buttons at the bottom.
- **ask**: eyebrow → large question → subtitle → the tear-off calendar sheet in the middle (carrying today's 6 real icon stickers, with a note that "today's 6 are also among the 3,000+") → a command-panel card at the bottom: input row on top, three suggestions below (3pt colored vertical bar · title · description), the first one highlighted with a return keycap; the card sits just above the tab bar.
- **me**: color-ring avatar (paper-white circle, an ink initial "G", 6 colored arcs) + "Guest" → sign-in capsule (the only mass of ink on this screen) → a "Today's schedule" agenda card: 6 rows × 44pt, each with a 3pt colored vertical edge · 20pt icon · name · truncated gray tagline · multiplier in the same hue → settings groups (28pt rounded icons on a gray background) → footer close to the bottom.

## 5.5 Color Budget
- Colored area on any screen ≤ 30%; everything other than the pastels is paper white / white / ink / gray.
- Within a block, colored text is reserved for the name and the multiplier; all other text drops to 65% of the same hue.
- Only one coral element per screen (choose one of today / the now line / the send button as the primary).

## 6. Prohibited
- Do not invent timestamps, weather, or headcounts; use only fixture data and calendar facts that can be derived (November 25 is a Wednesday, in the week of 23–29).
- No large gradient backgrounds, no sparkles icon to signify AI, no neon colors, no pastels spread onto the chrome.
- No meaningless empty space: the bottom third of a screen must never be blank paper (a common failure on ask, me, and detail).
- Do not use symbol characters that the system converts to emoji (↩ ↪ ▶ ☀ and so on) as UI graphics; always use SF Symbols or custom drawings.
